"""FastAPI routes for AI Video Generation.

Teacher-owned video generation jobs with progress streaming.
"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse, StreamingResponse

from auth import CurrentTeacher, SessionDep
from config import settings
from models import VideoGeneration
from storage_service import resolve_document_path, resolved_if_present
from video_generation_service import (
    create_video_job,
    get_video_job,
    list_video_jobs,
    run_video_generation_pipeline,
)
from video_schemas import VideoGenerationRequest, VideoGenerationStatus

router = APIRouter(prefix="/api/videos", tags=["videos"])


# ---------------------------------------------------------------------------
# Video generation
# ---------------------------------------------------------------------------


@router.post("/generate", response_model=VideoGenerationStatus, status_code=202)
async def generate_video(
    payload: VideoGenerationRequest,
    background_tasks: BackgroundTasks,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> VideoGenerationStatus:
    """Queue a new AI video generation job."""
    job = await create_video_job(session, teacher.id, payload)
    background_tasks.add_task(run_video_generation_pipeline, session, job.job_id)
    return VideoGenerationStatus(
        job_id=job.job_id,
        status=job.status,
        progress=job.progress,
        current_stage=job.current_stage,
        error_message=job.error_message,
        video_path=job.video_path,
        video_duration=job.video_duration,
        video_file_size=job.video_file_size,
    )


@router.get("", response_model=list[VideoGenerationStatus])
async def list_videos(
    teacher: CurrentTeacher,
    session: SessionDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> list[VideoGenerationStatus]:
    """List all video generation jobs for the current teacher."""
    jobs = await list_video_jobs(session, teacher.id, limit)
    return [
        VideoGenerationStatus(
            job_id=job.job_id,
            status=job.status,
            progress=job.progress,
            current_stage=job.current_stage,
            error_message=job.error_message,
            video_path=job.video_path,
            video_duration=job.video_duration,
            video_file_size=job.video_file_size,
        )
        for job in jobs
    ]


@router.get("/{job_id}", response_model=VideoGenerationStatus)
async def get_video_status(
    job_id: uuid.UUID,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> VideoGenerationStatus:
    """Get the status of a video generation job."""
    job = await get_video_job(session, job_id, teacher.id)
    if job is None:
        raise HTTPException(status_code=404, detail="Video generation job not found")
    return VideoGenerationStatus(
        job_id=job.job_id,
        status=job.status,
        progress=job.progress,
        current_stage=job.current_stage,
        error_message=job.error_message,
        video_path=job.video_path,
        video_duration=job.video_duration,
        video_file_size=job.video_file_size,
    )


@router.get("/{job_id}/stream")
async def stream_video_status(
    job_id: uuid.UUID,
    request: Request,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> StreamingResponse:
    """Stream video generation progress via Server-Sent Events."""
    job = await get_video_job(session, job_id, teacher.id)
    if job is None:
        raise HTTPException(status_code=404, detail="Video generation job not found")

    from sse import subscribe, unsubscribe
    import asyncio
    import json

    queue = subscribe(job_id)

    async def events():
        # Send current status immediately
        yield (
            f"event: status\n"
            f"data: {json.dumps({'status': job.status, 'progress': job.progress, 'stage': job.current_stage, 'error': job.error_message})}\n\n"
        ).encode()

        try:
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15)
                except asyncio.TimeoutError:
                    yield b": keep-alive\n\n"
                    continue

                if event["event"] == "video_progress":
                    yield (
                        f"event: progress\n"
                        f"data: {json.dumps(event['data'])}\n\n"
                    ).encode()
                    if event["data"].get("status") in ("ready", "failed"):
                        break
        finally:
            unsubscribe(job_id, queue)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/{job_id}/status-stream")
async def status_stream(
    job_id: uuid.UUID,
    request: Request,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> StreamingResponse:
    """Alternative status streaming endpoint that works with EventSource (supports token auth via query param)."""
    # Allow token authentication via query parameter for EventSource compatibility
    token = request.query_params.get("token")
    if token:
        from auth import bearer_token, resolve_session
        resolved = await resolve_session(session, token)
        if resolved is None:
            raise HTTPException(status_code=401, detail="Invalid or expired token")
        teacher, _ = resolved

    job = await get_video_job(session, job_id, teacher.id)
    if job is None:
        raise HTTPException(status_code=404, detail="Video generation job not found")

    from sse import subscribe, unsubscribe
    import asyncio
    import json

    queue = subscribe(job_id)

    async def events():
        # Send current status immediately
        yield (
            f"event: status\n"
            f"data: {json.dumps({'status': job.status, 'progress': job.progress, 'stage': job.current_stage, 'error': job.error_message})}\n\n"
        ).encode()

        try:
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15)
                except asyncio.TimeoutError:
                    yield b": keep-alive\n\n"
                    continue

                if event["event"] == "video_progress":
                    yield (
                        f"event: progress\n"
                        f"data: {json.dumps(event['data'])}\n\n"
                    ).encode()
                    if event["data"].get("status") in ("ready", "failed"):
                        break
        finally:
            unsubscribe(job_id, queue)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/{job_id}/download")
async def download_video(
    job_id: uuid.UUID,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> FileResponse:
    """Download the generated video file."""
    job = await get_video_job(session, job_id, teacher.id)
    if job is None:
        raise HTTPException(status_code=404, detail="Video generation job not found")

    if job.status != "ready" or not job.video_path:
        raise HTTPException(status_code=409, detail="Video is not ready for download")

    try:
        path = resolve_document_path(job.video_path)
    except Exception as exc:
        raise HTTPException(status_code=404, detail="Video file not found") from exc

    if not path.is_file():
        raise HTTPException(status_code=404, detail="Video file missing from storage")

    return FileResponse(
        path,
        media_type="video/mp4",
        filename=f"{job.title.replace(' ', '_')}.mp4",
        headers={"Cache-Control": "no-store"},
    )


@router.get("/{job_id}/preview")
async def preview_video(
    job_id: uuid.UUID,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> StreamingResponse:
    """Stream the video for inline preview (supports range requests)."""
    job = await get_video_job(session, job_id, teacher.id)
    if job is None:
        raise HTTPException(status_code=404, detail="Video generation job not found")

    if job.status != "ready" or not job.video_path:
        raise HTTPException(status_code=409, detail="Video is not ready")

    try:
        path = resolve_document_path(job.video_path)
    except Exception as exc:
        raise HTTPException(status_code=404, detail="Video file not found") from exc

    if not path.is_file():
        raise HTTPException(status_code=404, detail="Video file missing from storage")

    # Support range requests for video streaming
    # We'll handle this via a custom streaming response
    return FileResponse(
        path,
        media_type="video/mp4",
        headers={
            "Accept-Ranges": "bytes",
            "Cache-Control": "no-store",
            "Content-Disposition": "inline",
        },
    )


@router.delete("/{job_id}", status_code=204)
async def delete_video(
    job_id: uuid.UUID,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> None:
    """Delete a video generation job and its associated file."""
    job = await session.get(VideoGeneration, job_id)
    if job is None or job.teacher_id != teacher.id:
        raise HTTPException(status_code=404, detail="Video generation job not found")

    # Delete the video file if it exists
    if job.video_path:
        try:
            path = resolve_document_path(job.video_path)
            path.unlink(missing_ok=True)
        except Exception:
            pass  # Best effort

    await session.delete(job)
    await session.commit()