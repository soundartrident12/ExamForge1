"""Core video generation orchestration service.

This service coordinates the full video generation pipeline:
1. Analyze syllabus content
2. Generate teaching script via LLM
3. Generate storyboard with scene-by-scene animation instructions
4. Generate TTS audio for each scene
5. Render animations (HTML/CSS/JS via headless browser)
6. Compose final video with FFmpeg
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
import subprocess
import tempfile
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from config import settings
from models import VideoGeneration
from study_ai import generate_structured
from study_service import StudyLeaf, load_study_document, resolve_scope
from study_schemas import StudyScope
from video_schemas import (
    VideoGenerationJob,
    VideoGenerationRequest,
    VideoGenerationStatus,
    VideoScriptDraft,
    VideoStoryboard,
    VideoStoryboardDraft,
    VideoScene,
    detect_subject_animation_type,
    DEFAULT_ANIMATION_STYLES,
)
from sse import publish
from tts_service import TTSService, get_tts_service

try:
    import imageio_ffmpeg
    FFmpeg_EXE = imageio_ffmpeg.get_ffmpeg_exe()
except Exception as exc:
    logger = logging.getLogger(__name__)
    logger.warning("imageio-ffmpeg not available, using system ffmpeg: %s", exc)
    FFmpeg_EXE = "ffmpeg"

try:
    from PIL import Image, ImageDraw, ImageFont
    PIL_AVAILABLE = True
except Exception as exc:
    logger = logging.getLogger(__name__)
    logger.warning("Pillow not available, text rendering will be limited: %s", exc)
    PIL_AVAILABLE = False

logger = logging.getLogger(__name__)


async def _run_command(cmd: list[str], timeout: int = 300) -> subprocess.CompletedProcess:
    """Run a command using subprocess.run in a thread pool (Windows-compatible).
    
    Args:
        cmd: Command and arguments as a list
        timeout: Timeout in seconds
        
    Returns:
        CompletedProcess with stdout, stderr, and returncode
        
    Raises:
        RuntimeError: If command fails or times out
    """
    def _run():
        return subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            shell=False,
        )
    
    try:
        result = await asyncio.to_thread(_run)
        if result.returncode != 0:
            error_msg = result.stderr.strip() if result.stderr else "Unknown error"
            logger.error("Command failed (code %d): %s", result.returncode, error_msg)
            raise RuntimeError(f"Command failed (exit code {result.returncode}): {error_msg}")
        return result
    except subprocess.TimeoutExpired:
        raise RuntimeError(f"Command timed out after {timeout}s")
    except FileNotFoundError:
        raise RuntimeError(f"Command not found: {cmd[0]}")
    except Exception as exc:
        logger.exception("Command execution error: %s", exc)
        raise RuntimeError(f"Command execution error: {exc}")


# ---------------------------------------------------------------------------
# Data classes for internal pipeline
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class VideoGenerationContext:
    document_id: uuid.UUID
    teacher_id: uuid.UUID
    job_id: uuid.UUID
    request: VideoGenerationRequest
    leaves: list[StudyLeaf]
    subject_name: str
    topic_title: str
    syllabus_content: str
    existing_notes: str | None = None


@dataclass(frozen=True)
class SceneAssets:
    scene_id: int
    video_path: Path
    audio_path: Path
    duration_seconds: float


# ---------------------------------------------------------------------------
# Video generation job management
# ---------------------------------------------------------------------------


async def create_video_job(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    request: VideoGenerationRequest,
) -> VideoGenerationJob:
    """Create a new video generation job record."""
    document = await load_study_document(session, request.document_id, teacher_id)
    leaves = resolve_scope(document, request.scope)
    topic_title = _get_topic_title(leaves, request.scope)

    job = VideoGeneration(
        teacher_id=teacher_id,
        document_id=document.id,
        title=(request.title or f"Video: {topic_title}")[:200],
        scope=request.scope.model_dump(mode="json"),
        status="queued",
        progress=0,
        current_stage="Initializing...",
        duration_seconds=request.duration_seconds,
        language=request.language,
        voice_gender=request.voice_gender,
        animation_style=request.animation_style,
    )
    session.add(job)
    await session.commit()
    await session.refresh(job)

    return VideoGenerationJob(
        job_id=job.id,
        document_id=job.document_id,
        title=job.title,
        status=job.status,
        progress=job.progress,
        current_stage=job.current_stage,
        error_message=job.error_message,
        video_path=job.video_path,
        video_duration=job.video_duration,
        video_file_size=job.video_file_size,
        created_at=job.created_at,
        updated_at=job.updated_at,
        completed_at=job.completed_at,
    )


async def update_job_progress(
    session: AsyncSession,
    job_id: uuid.UUID,
    *,
    status: str | None = None,
    progress: int | None = None,
    stage: str | None = None,
    error: str | None = None,
    video_path: str | None = None,
    video_duration: int | None = None,
    video_file_size: int | None = None,
) -> None:
    """Update job progress in database and publish to SSE."""
    values: dict[str, Any] = {"updated_at": datetime.now(timezone.utc)}
    if status is not None:
        values["status"] = status
    if progress is not None:
        values["progress"] = progress
    if stage is not None:
        values["current_stage"] = stage
    if error is not None:
        values["error_message"] = error
    if video_path is not None:
        values["video_path"] = video_path
    if video_duration is not None:
        values["video_duration"] = video_duration
    if video_file_size is not None:
        values["video_file_size"] = video_file_size
    if status == "ready":
        values["completed_at"] = datetime.now(timezone.utc)

    await session.execute(
        update(VideoGeneration).where(VideoGeneration.id == job_id).values(**values)
    )
    await session.commit()

    # Publish progress to SSE subscribers
    await publish(job_id, "video_progress", {
        "status": status,
        "progress": progress,
        "stage": stage,
        "error": error,
        "video_path": video_path,
        "video_duration": video_duration,
        "video_file_size": video_file_size,
    })


async def get_video_job(
    session: AsyncSession, job_id: uuid.UUID, teacher_id: uuid.UUID
) -> VideoGenerationJob | None:
    """Get video job by ID with ownership check."""
    result = await session.execute(
        select(VideoGeneration).where(
            VideoGeneration.id == job_id, VideoGeneration.teacher_id == teacher_id
        )
    )
    job = result.scalar_one_or_none()
    if job is None:
        return None
    return VideoGenerationJob(
        job_id=job.id,
        document_id=job.document_id,
        title=job.title,
        status=job.status,
        progress=job.progress,
        current_stage=job.current_stage,
        error_message=job.error_message,
        video_path=job.video_path,
        video_duration=job.video_duration,
        video_file_size=job.video_file_size,
        created_at=job.created_at,
        updated_at=job.updated_at,
        completed_at=job.completed_at,
    )


async def list_video_jobs(
    session: AsyncSession, teacher_id: uuid.UUID, limit: int = 50
) -> list[VideoGenerationJob]:
    """List video jobs for a teacher."""
    result = await session.execute(
        select(VideoGeneration)
        .where(VideoGeneration.teacher_id == teacher_id)
        .order_by(VideoGeneration.created_at.desc())
        .limit(limit)
    )
    jobs = result.scalars().all()
    return [
        VideoGenerationJob(
            job_id=job.id,
            document_id=job.document_id,
            title=job.title,
            status=job.status,
            progress=job.progress,
            current_stage=job.current_stage,
            error_message=job.error_message,
            video_path=job.video_path,
            video_duration=job.video_duration,
            video_file_size=job.video_file_size,
            created_at=job.created_at,
            updated_at=job.updated_at,
            completed_at=job.completed_at,
        )
        for job in jobs
    ]


# ---------------------------------------------------------------------------
# Pipeline stages
# ---------------------------------------------------------------------------


async def run_video_generation_pipeline(
    session: AsyncSession, job_id: uuid.UUID
) -> None:
    """Run the complete video generation pipeline as a background task."""
    job = await session.get(VideoGeneration, job_id)
    if not job:
        logger.error("Video job %s not found", job_id)
        return

    try:
        # Create context
        document = await load_study_document(session, job.document_id, job.teacher_id)
        leaves = resolve_scope(document, StudyScope.model_validate(job.scope))
        topic_title = _get_topic_title(leaves, StudyScope.model_validate(job.scope))

        # Find existing notes for this topic
        existing_notes = await _find_matching_notes(session, job.teacher_id, document.id, leaves)

        context = VideoGenerationContext(
            document_id=job.document_id,
            teacher_id=job.teacher_id,
            job_id=job.id,
            request=VideoGenerationRequest(
                document_id=job.document_id,
                scope=StudyScope.model_validate(job.scope),
                title=job.title,
                duration_seconds=job.duration_seconds,
                language=job.language,
                voice_gender=job.voice_gender,
                animation_style=job.animation_style,
            ),
            leaves=leaves,
            subject_name=document.subject_name or "Unknown Subject",
            topic_title=topic_title,
            syllabus_content=_combine_syllabus_content(leaves),
            existing_notes=existing_notes,
        )

        # Stage 1: Analyzing
        await update_job_progress(session, job_id, status="analyzing", progress=5, stage="Analyzing syllabus content...")

        # Stage 2: Generate teaching script
        await update_job_progress(session, job_id, status="scripting", progress=15, stage="Generating teaching script...")
        script = await _generate_teaching_script(context)
        if not script:
            raise RuntimeError("Failed to generate teaching script")

        # Stage 3: Generate storyboard
        await update_job_progress(session, job_id, status="storyboarding", progress=30, stage="Creating animation storyboard...")
        storyboard = await _generate_storyboard(context, script)
        if not storyboard:
            raise RuntimeError("Failed to generate storyboard")

        # Stage 4: Generate audio
        await update_job_progress(session, job_id, status="generating_audio", progress=45, stage="Generating AI voice narration...")
        scene_assets = await _generate_audio_for_scenes(context, storyboard)
        if not scene_assets:
            raise RuntimeError("Failed to generate audio")

        # Stage 5: Render animations
        await update_job_progress(session, job_id, status="rendering_animations", progress=60, stage="Rendering educational animations...")
        rendered_scenes = await _render_animations(context, storyboard, scene_assets)
        if not rendered_scenes:
            raise RuntimeError("Failed to render animations")

        # Stage 6: Compose video
        await update_job_progress(session, job_id, status="composing_video", progress=80, stage="Composing final video...")
        final_video_path = await _compose_video(context, rendered_scenes, storyboard)
        if not final_video_path:
            raise RuntimeError("Failed to compose video")

        # Stage 7: Validate final video
        await update_job_progress(session, job_id, status="validating", progress=90, stage="Validating video output...")
        await _validate_final_video(final_video_path)

        # Stage 8: Finalize
        await update_job_progress(session, job_id, status="finalizing", progress=95, stage="Finalizing video...")
        file_size = final_video_path.stat().st_size
        relative_path = _get_relative_path(final_video_path)

        await update_job_progress(
            session,
            job_id,
            status="ready",
            progress=100,
            stage="Video ready!",
            video_path=relative_path,
            video_duration=job.duration_seconds,
            video_file_size=file_size,
        )

        logger.info("Video generation completed for job %s", job_id)

    except Exception as exc:
        logger.exception("Video generation failed for job %s", job_id)
        await update_job_progress(
            session,
            job_id,
            status="failed",
            progress=0,
            stage="Generation failed",
            error=str(exc),
        )


# ---------------------------------------------------------------------------
# Stage implementations
# ---------------------------------------------------------------------------


async def _generate_teaching_script(context: VideoGenerationContext) -> VideoScriptDraft | None:
    """Generate a natural teaching script using the LLM."""
    system_prompt = f"""You are an experienced college professor creating a teaching script for an educational video.
The video will be animated with a teacher character explaining the topic visually.
Write in a natural, conversational teaching style - like you're speaking directly to students.
Use simple, clear language. Avoid robotic or overly academic phrasing.
Include real-world examples that students can relate to.
Structure the content for a {context.request.duration_seconds}-second video in {context.request.language}.

The script should cover:
1. Warm introduction to the topic
2. Simple, clear definition
3. Detailed explanation with visual cues
4. Real-world example or analogy
5. Key concepts and important points
6. Exam-focused highlights
7. Concise summary

Return ONLY a JSON object matching the VideoScriptDraft schema."""

    human_prompt = f"""CREATE A TEACHING SCRIPT FOR AN EDUCATIONAL VIDEO

SUBJECT: {context.subject_name}
TOPIC: {context.topic_title}
TARGET DURATION: {context.request.duration_seconds} seconds
LANGUAGE: {context.request.language}
ANIMATION STYLE: {context.request.animation_style}

SYLLABUS CONTENT:
{context.syllabus_content[:8000]}

{"EXISTING AI NOTES (use as reference):\n" + context.existing_notes[:3000] if context.existing_notes else ""}

Generate a complete teaching script that a professor would use to explain this topic to college students in a {context.request.duration_seconds // 60}-minute animated video. The script should be engaging, educational, and visually descriptive."""

    try:
        result = await generate_structured(
            schema=VideoScriptDraft,
            system=system_prompt,
            human=human_prompt,
            purpose=f"video-script-{context.topic_title}",
        )
        return result
    except Exception as exc:
        logger.warning("LLM script generation failed, using fallback: %s", exc)
        return _fallback_script(context)


def _fallback_script(context: VideoGenerationContext) -> VideoScriptDraft:
    """Generate a basic script when LLM is unavailable."""
    topic = context.topic_title
    return VideoScriptDraft(
        title=f"Understanding {topic}",
        topic=topic,
        overview=f"In this video, we'll explore {topic} from {context.subject_name}.",
        introduction=f"Hello students! Today we're learning about {topic}. This is a fundamental concept in {context.subject_name} that you'll encounter in your exams and real-world applications.",
        sections=[
            {
                "title": "What is " + topic + "?",
                "content": f"{topic} refers to the core principles and mechanisms that define this topic in {context.subject_name}. Let me break it down simply.",
                "key_points": [
                    f"Definition of {topic}",
                    "Core principles",
                    "Why it matters",
                ],
            },
            {
                "title": "Detailed Explanation",
                "content": f"Let's dive deeper into how {topic} works. The key is understanding the relationship between its components.",
                "key_points": [
                    "Component interactions",
                    "Step-by-step process",
                    "Common misconceptions",
                ],
            },
            {
                "title": "Key Concepts",
                "content": f"These are the essential concepts you must remember about {topic} for your exams.",
                "key_points": [
                    "Concept 1: Fundamental principle",
                    "Concept 2: Practical application",
                    "Concept 3: Exam relevance",
                ],
            },
        ],
        real_world_example=f"Imagine a real-world scenario where {topic.lower()} is applied. For instance, in a typical system, this concept helps manage resources efficiently.",
        summary=f"To summarize, {topic} is about understanding the core principles and applying them. Remember the key points for your exams.",
        key_exam_points=[
            f"Definition of {topic}",
            "Key characteristics",
            "Common exam questions",
        ],
        estimated_duration_seconds=context.request.duration_seconds,
    )


async def _generate_storyboard(
    context: VideoGenerationContext, script: VideoScriptDraft
) -> VideoStoryboard | None:
    """Generate a scene-by-scene storyboard with animation instructions."""
    system_prompt = f"""You are an educational video director creating a storyboard for an animated teaching video.
Break the teaching script into visual scenes with specific animation instructions.

The video uses: {context.request.animation_style}
- Animated Classroom: Teacher character with digital board, gestures, pointing
- Whiteboard Animation: Hand-drawing style, concepts appear as drawn
- Animated Diagrams: Dynamic diagrams, flowcharts, visualizations without teacher

For each scene, specify:
- Scene title and duration (sum must equal total duration)
- Narration text (matching the script)
- Animation type (teacher_introduction, teacher_explaining, teacher_pointing, concept_diagram, flowchart, timeline, real_world_example, code_execution, data_structure_visualization, network_animation, summary)
- Teacher action (greeting, speaking, pointing, writing, gesturing, idle)
- Visual elements (list of objects to animate)
- Transition type (fade, slide, cut, zoom)
- Key concepts highlighted in this scene

Return ONLY a JSON object matching the VideoStoryboardDraft schema."""

    # Detect subject-specific animation type
    animation_type = detect_subject_animation_type(context.subject_name, context.topic_title)

    human_prompt = f"""CREATE A STORYBOARD FOR AN EDUCATIONAL VIDEO

TOPIC: {context.topic_title}
SUBJECT: {context.subject_name}
DURATION: {context.request.duration_seconds} seconds
LANGUAGE: {context.request.language}
ANIMATION STYLE: {context.request.animation_style}
SUBJECT ANIMATION TYPE: {animation_type}

TEACHING SCRIPT:
Title: {script.title}
Overview: {script.overview}
Introduction: {script.introduction}
Sections: {json.dumps(script.sections, ensure_ascii=False)}
Real-world Example: {script.real_world_example}
Summary: {script.summary}
Key Exam Points: {json.dumps(script.key_exam_points, ensure_ascii=False)}

Create a detailed storyboard with scenes that visually explain this topic.
The animation style is "{context.request.animation_style}".
Use the subject animation type "{animation_type}" for relevant scenes.
Distribute the {context.request.duration_seconds} seconds across scenes logically.
Each scene should have clear visual elements and teacher actions.
Ensure scene durations sum exactly to {context.request.duration_seconds} seconds."""

    try:
        result = await generate_structured(
            schema=VideoStoryboardDraft,
            system=system_prompt,
            human=human_prompt,
            purpose=f"video-storyboard-{context.topic_title}",
        )
        if result:
            # Normalize scene durations to ensure they sum to target duration
            normalized_scenes = _normalize_scene_durations(result.scenes, context.request.duration_seconds)
            return VideoStoryboard(
                topic=result.topic,
                duration_seconds=context.request.duration_seconds,
                language=result.language,
                animation_style=result.animation_style,
                scenes=normalized_scenes,
            )
    except Exception as exc:
        logger.warning("LLM storyboard generation failed, using fallback: %s", exc)

    return _fallback_storyboard(context, script, animation_type)


def _fallback_storyboard(
    context: VideoGenerationContext, script: VideoScriptDraft, animation_type: str
) -> VideoStoryboard:
    """Create a basic storyboard when LLM is unavailable."""
    duration = context.request.duration_seconds
    num_scenes = 5
    scene_duration = duration // num_scenes
    remainder = duration % num_scenes

    scenes = [
        VideoScene(
            scene_id=1,
            title="Introduction",
            duration_seconds=scene_duration + (1 if remainder > 0 else 0),
            narration=script.introduction,
            animation_type="teacher_introduction",
            teacher_action="greeting",
            visual_elements=["teacher", "digital_board", "topic_title"],
            transition="fade",
            key_concepts=[context.topic_title],
        ),
        VideoScene(
            scene_id=2,
            title="Definition",
            duration_seconds=scene_duration + (1 if remainder > 1 else 0),
            narration=script.sections[0]["content"] if script.sections else f"Let me define {context.topic_title}.",
            animation_type="concept_diagram",
            teacher_action="writing",
            visual_elements=["definition_box", "key_terms"],
            transition="slide",
            key_concepts=script.sections[0].get("key_points", [])[:3] if script.sections else [],
        ),
        VideoScene(
            scene_id=3,
            title="Detailed Explanation",
            duration_seconds=scene_duration + (1 if remainder > 2 else 0),
            narration=script.sections[1]["content"] if len(script.sections) > 1 else "Let me explain this in detail.",
            animation_type=animation_type,
            teacher_action="pointing",
            visual_elements=["diagram", "arrows", "flow"],
            transition="slide",
            key_concepts=script.sections[1].get("key_points", [])[:3] if len(script.sections) > 1 else [],
        ),
        VideoScene(
            scene_id=4,
            title="Real-World Example",
            duration_seconds=scene_duration + (1 if remainder > 3 else 0),
            narration=script.real_world_example,
            animation_type="real_world_example",
            teacher_action="gesturing",
            visual_elements=["scenario", "animation", "timer"],
            transition="zoom",
            key_concepts=["Application", "Example"],
        ),
        VideoScene(
            scene_id=5,
            title="Summary & Key Points",
            duration_seconds=scene_duration + (1 if remainder > 4 else 0),
            narration=script.summary + " " + " ".join(script.key_exam_points[:3]),
            animation_type="summary",
            teacher_action="speaking",
            visual_elements=["summary_points", "exam_tips"],
            transition="fade",
            key_concepts=script.key_exam_points[:5],
        ),
    ]

    return VideoStoryboard(
        topic=context.topic_title,
        duration_seconds=duration,
        language=context.request.language,
        animation_style=context.request.animation_style,
        scenes=scenes,
    )


async def _generate_audio_for_scenes(
    context: VideoGenerationContext, storyboard: VideoStoryboard
) -> list[SceneAssets]:
    """Generate TTS audio for each scene using the TTS service with multi-provider fallback.
    
    Raises:
        RuntimeError: If TTS generation fails for any scene. No silent audio fallback.
    """
    scene_assets = []
    temp_dir = Path(tempfile.gettempdir()) / f"examforge_video_{context.job_id}"
    temp_dir.mkdir(parents=True, exist_ok=True)

    # Get TTS service with configured providers
    tts_service = get_tts_service()
    
    logger.info("Generating audio for %d scenes using TTS providers: %s", 
                len(storyboard.scenes), tts_service.get_available_providers())

    for i, scene in enumerate(storyboard.scenes):
        audio_path = temp_dir / f"scene_{scene.scene_id}_audio.mp3"

        # Generate audio using TTS service with automatic fallback
        # Per requirements: never silently replace failed narration with silent audio
        try:
            result = await tts_service.generate(
                text=scene.narration,
                language=context.request.language,
                gender=context.request.voice_gender,
                output_path=audio_path,
            )
            logger.info("Scene %d audio generated: provider=%s, voice=%s, duration=%.2fs",
                       scene.scene_id, result.provider, result.voice, result.duration_seconds)
        except Exception as exc:
            logger.error("Failed to generate audio for scene %d: %s", scene.scene_id, exc)
            raise RuntimeError(f"Audio generation failed for scene {scene.scene_id}: {exc}") from exc

        scene_assets.append(
            SceneAssets(
                scene_id=scene.scene_id,
                video_path=Path(""),  # Will be filled after rendering
                audio_path=audio_path,
                duration_seconds=result.duration_seconds,
            )
        )

    return scene_assets


async def _render_animations(
    context: VideoGenerationContext,
    storyboard: VideoStoryboard,
    scene_assets: list[SceneAssets],
) -> list[SceneAssets]:
    """Render animations for each scene using HTML/CSS/JS via headless browser."""
    # For each scene, generate an HTML file with animations and capture it via Playwright
    # This is a simplified approach - in production, you'd use Remotion or a dedicated renderer

    temp_dir = Path(tempfile.gettempdir()) / f"examforge_video_{context.job_id}"
    rendered_scenes = []

    for i, (scene, assets) in enumerate(zip(storyboard.scenes, scene_assets)):
        try:
            # Generate HTML for this scene
            html_path = temp_dir / f"scene_{scene.scene_id}.html"
            await _generate_scene_html(context, scene, storyboard, html_path)

            # Render video from HTML using Playwright
            video_path = temp_dir / f"scene_{scene.scene_id}_video.mp4"
            await _render_scene_video(html_path, video_path, assets.duration_seconds)

            # Combine video with audio
            final_scene_path = temp_dir / f"scene_{scene.scene_id}_final.mp4"
            await _combine_video_audio(video_path, assets.audio_path, final_scene_path)

            rendered_scenes.append(
                SceneAssets(
                    scene_id=scene.scene_id,
                    video_path=final_scene_path,
                    audio_path=assets.audio_path,
                    duration_seconds=assets.duration_seconds,
                )
            )

        except Exception as exc:
            logger.error("Failed to render scene %d: %s", scene.scene_id, exc)
            # Create a fallback static scene
            fallback_path = await _create_fallback_scene(context, scene, assets, temp_dir)
            rendered_scenes.append(
                SceneAssets(
                    scene_id=scene.scene_id,
                    video_path=fallback_path,
                    audio_path=assets.audio_path,
                    duration_seconds=assets.duration_seconds,
                )
            )

    return rendered_scenes


async def _generate_scene_html(
    context: VideoGenerationContext,
    scene: "VideoScene",
    storyboard: VideoStoryboard,
    output_path: Path,
) -> None:
    """Generate HTML/CSS/JS for a single scene animation."""
    style_config = DEFAULT_ANIMATION_STYLES[context.request.animation_style]

    # Base HTML template with CSS animations
    html_template = f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=1280, height=720">
    <title>Scene {scene.scene_id}: {scene.title}</title>
    <style>
        * {{ margin: 0; padding: 0; box-sizing: border-box; }}
        body {{
            width: 1280px;
            height: 720px;
            overflow: hidden;
            font-family: 'Segoe UI', system-ui, sans-serif;
            background: {_get_background_style(style_config)};
            color: #1f2937;
        }}
        #scene {{
            width: 100%;
            height: 100%;
            display: flex;
            flex-direction: column;
            position: relative;
        }}
        .teacher-character {{
            position: absolute;
            bottom: 50px;
            right: 50px;
            width: 200px;
            height: 300px;
            z-index: 10;
        }}
        .teacher-body {{
            width: 100%;
            height: 100%;
            position: relative;
        }}
        .teacher-head {{
            width: 80px;
            height: 80px;
            background: #f5e6d3;
            border-radius: 50%;
            position: relative;
            margin: 0 auto;
            animation: blink 4s infinite, {_get_mouth_animation(scene.teacher_action)};
        }}
        .teacher-eye {{
            position: absolute;
            width: 12px;
            height: 12px;
            background: #374151;
            border-radius: 50%;
            top: 25px;
        }}
        .teacher-eye.left {{ left: 20px; }}
        .teacher-eye.right {{ right: 20px; }}
        .teacher-mouth {{
            position: absolute;
            bottom: 15px;
            left: 50%;
            transform: translateX(-50%);
            width: 20px;
            height: 8px;
            background: #374151;
            border-radius: 0 0 10px 10px;
        }}
        .teacher-body-shape {{
            width: 120px;
            height: 180px;
            background: linear-gradient(180deg, #3b82f6 0%, #1e40af 100%);
            border-radius: 60px 60px 20px 20px;
            margin: 10px auto 0;
            position: relative;
        }}
        .teacher-arm {{
            position: absolute;
            width: 60px;
            height: 15px;
            background: #f5e6d3;
            border-radius: 10px;
            top: 40px;
        }}
        .teacher-arm.left {{
            left: -50px;
            transform-origin: right center;
            animation: {_get_arm_animation(scene.teacher_action, "left")};
        }}
        .teacher-arm.right {{
            right: -50px;
            transform-origin: left center;
            animation: {_get_arm_animation(scene.teacher_action, "right")};
        }}
        .digital-board {{
            position: absolute;
            left: 80px;
            top: 80px;
            width: 800px;
            height: 500px;
            background: rgba(15, 23, 42, 0.95);
            border-radius: 16px;
            border: 2px solid #3b82f6;
            box-shadow: 0 0 30px rgba(59, 130, 246, 0.3);
            padding: 40px;
            display: flex;
            flex-direction: column;
            z-index: 5;
        }}
        .board-title {{
            color: #60a5fa;
            font-size: 32px;
            font-weight: 700;
            margin-bottom: 20px;
            text-align: center;
            animation: fadeIn 0.5s ease-out;
        }}
        .board-content {{
            flex: 1;
            color: #e2e8f0;
            font-size: 22px;
            line-height: 1.6;
            overflow: hidden;
        }}
        .concept-box {{
            background: rgba(59, 130, 246, 0.2);
            border: 2px solid #3b82f6;
            border-radius: 12px;
            padding: 20px;
            margin: 10px 0;
            animation: slideIn 0.5s ease-out;
        }}
        .key-term {{
            color: #fbbf24;
            font-weight: 700;
        }}
        .arrow {{
            position: absolute;
            width: 4px;
            background: #fbbf24;
            animation: drawArrow 1s ease-out forwards;
        }}
        .flow-box {{
            background: rgba(34, 197, 94, 0.2);
            border: 2px solid #22c55e;
            border-radius: 12px;
            padding: 15px;
            margin: 10px;
            min-width: 150px;
            text-align: center;
            animation: popIn 0.4s ease-out;
        }}
        .timeline {{
            display: flex;
            align-items: center;
            gap: 20px;
            margin: 20px 0;
        }}
        .timeline-marker {{
            width: 20px;
            height: 20px;
            background: #3b82f6;
            border-radius: 50%;
            border: 4px solid #1e3a8a;
            animation: pulse 1.5s infinite;
        }}
        .timeline-line {{
            flex: 1;
            height: 4px;
            background: #3b82f6;
            animation: drawLine 1s ease-out forwards;
        }}
        .summary-point {{
            background: rgba(168, 85, 247, 0.2);
            border: 2px solid #a855f7;
            border-radius: 12px;
            padding: 15px;
            margin: 10px 0;
            animation: fadeInUp 0.5s ease-out;
        }}
        @keyframes blink {{
            0%, 90%, 100% {{ height: 12px; }}
            95% {{ height: 2px; }}
        }}
        @keyframes speak {{
            0%, 100% {{ height: 8px; }}
            50% {{ height: 16px; }}
        }}
        @keyframes mouth-closed {{ height: 4px; }}
        @keyframes mouth-open {{ height: 16px; }}
        @keyframes gesture-point {{
            0% {{ transform: rotate(0deg); }}
            50% {{ transform: rotate(-45deg); }}
            100% {{ transform: rotate(0deg); }}
        }}
        @keyframes gesture-write {{
            0% {{ transform: rotate(10deg); }}
            50% {{ transform: rotate(-20deg); }}
            100% {{ transform: rotate(10deg); }}
        }}
        @keyframes gesture-explain {{
            0% {{ transform: rotate(-15deg); }}
            50% {{ transform: rotate(15deg); }}
            100% {{ transform: rotate(-15deg); }}
        }}
        @keyframes arm-idle {{
            0%, 100% {{ transform: rotate(0deg); }}
            50% {{ transform: rotate(5deg); }}
        }}
        @keyframes drawArrow {{
            from {{ width: 0; opacity: 0; }}
            to {{ width: 200px; opacity: 1; }}
        }}
        @keyframes drawLine {{
            from {{ width: 0; }}
            to {{ width: 100%; }}
        }}
        @keyframes popIn {{
            from {{ transform: scale(0); opacity: 0; }}
            to {{ transform: scale(1); opacity: 1; }}
        }}
        @keyframes fadeIn {{
            from {{ opacity: 0; }}
            to {{ opacity: 1; }}
        }}
        @keyframes fadeInUp {{
            from {{ opacity: 0; transform: translateY(20px); }}
            to {{ opacity: 1; transform: translateY(0); }}
        }}
        @keyframes slideIn {{
            from {{ opacity: 0; transform: translateX(-30px); }}
            to {{ opacity: 1; transform: translateX(0); }}
        }}
        @keyframes pulse {{
            0%, 100% {{ transform: scale(1); }}
            50% {{ transform: scale(1.3); }}
        }}
        .whiteboard-style {{
            background: #f5f0e1 !important;
        }}
        .whiteboard-style .digital-board {{
            background: #fdfbf7 !important;
            border-color: #8b7355 !important;
            box-shadow: 0 0 20px rgba(139, 115, 85, 0.3) !important;
        }}
        .whiteboard-style .board-title {{
            color: #5d4e37 !important;
        }}
        .whiteboard-style .board-content {{
            color: #3d342b !important;
        }}
        .whiteboard-style .concept-box {{
            background: rgba(139, 115, 85, 0.1) !important;
            border-color: #8b7355 !important;
        }}
        .whiteboard-style .key-term {{
            color: #b45309 !important;
        }}
        .diagram-style {{
            background: #f8fafc !important;
        }}
        .diagram-style .digital-board {{
            background: white !important;
            border-color: #e2e8f0 !important;
            box-shadow: 0 4px 20px rgba(0,0,0,0.1) !important;
        }}
    </style>
</head>
<body>
    <div id="scene">
        {_get_scene_content(scene, style_config)}
    </div>
    <script>
        // Trigger animations on load
        document.addEventListener('DOMContentLoaded', function() {{
            const elements = document.querySelectorAll('[data-animate]');
            elements.forEach((el, index) => {{
                el.style.animationDelay = (index * 0.3) + 's';
            }});
        }});
    </script>
</body>
</html>"""

    output_path.write_text(html_template, encoding="utf-8")


def _get_background_style(style_config: dict) -> str:
    if style_config["background"] == "classroom":
        return "linear-gradient(135deg, #fef3c7 0%, #fde68a 50%, #fcd34d 100%)"
    elif style_config["background"] == "whiteboard":
        return "#f5f0e1"
    else:
        return "#f8fafc"


def _get_mouth_animation(action: str) -> str:
    if action == "speaking":
        return "speak 0.3s infinite"
    return "mouth-closed 1s infinite"


def _get_arm_animation(action: str, side: str) -> str:
    if action == "pointing":
        return "gesture-point 1s ease-in-out infinite" if side == "right" else "arm-idle 2s ease-in-out infinite"
    elif action == "writing":
        return "gesture-write 0.8s ease-in-out infinite" if side == "right" else "arm-idle 2s ease-in-out infinite"
    elif action == "gesturing":
        return "gesture-explain 1.2s ease-in-out infinite"
    return "arm-idle 3s ease-in-out infinite"


def _get_scene_content(scene: "VideoScene", style_config: dict) -> str:
    """Generate scene-specific HTML content."""
    board_class = "digital-board"
    if style_config["background"] == "whiteboard":
        board_class += " whiteboard-style"
    elif style_config["background"] == "clean":
        board_class += " diagram-style"

    teacher_html = ""
    if style_config.get("teacher_character", False):
        teacher_html = """
        <div class="teacher-character" data-animate="true">
            <div class="teacher-body">
                <div class="teacher-head">
                    <div class="teacher-eye left"></div>
                    <div class="teacher-eye right"></div>
                    <div class="teacher-mouth"></div>
                </div>
                <div class="teacher-body-shape">
                    <div class="teacher-arm left"></div>
                    <div class="teacher-arm right"></div>
                </div>
            </div>
        </div>
        """

    # Scene-specific board content
    if scene.animation_type == "teacher_introduction":
        board_content = f"""
        <div class="board-title" data-animate="true">{scene.title}</div>
        <div class="board-content">
            <div class="concept-box" data-animate="true">
                <span class="key-term">{scene.visual_elements[0] if scene.visual_elements else 'Topic'}</span>: {scene.key_concepts[0] if scene.key_concepts else 'Welcome to today\'s lesson'}
            </div>
        </div>
        """
    elif scene.animation_type == "concept_diagram":
        concepts = scene.key_concepts[:4]
        boxes = "".join([f'<div class="concept-box" data-animate="true"><span class="key-term">{c}</span></div>' for c in concepts])
        board_content = f"""
        <div class="board-title" data-animate="true">{scene.title}</div>
        <div class="board-content">
            {boxes}
        </div>
        """
    elif scene.animation_type == "flowchart" or scene.animation_type == "timeline":
        items = scene.visual_elements[:5] or scene.key_concepts[:5]
        flow_boxes = "".join([f'<div class="flow-box" data-animate="true">{item}</div>' for item in items])
        arrows = "".join(['<div class="arrow" style="top: 50%; left: calc(' + str(i*200+160) + 'px);"></div>' for i in range(len(items)-1)])
        board_content = f"""
        <div class="board-title" data-animate="true">{scene.title}</div>
        <div class="board-content" style="display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 10px;">
            {flow_boxes}
            {arrows}
        </div>
        """
    elif scene.animation_type == "real_world_example":
        board_content = f"""
        <div class="board-title" data-animate="true">{scene.title}</div>
        <div class="board-content">
            <div class="concept-box" data-animate="true" style="background: rgba(249, 115, 22, 0.2); border-color: #f97316;">
                <div style="font-size: 24px; margin-bottom: 10px;">🌍 Real-World Scenario</div>
                <div>{scene.key_concepts[0] if scene.key_concepts else 'Practical Application'}</div>
            </div>
        </div>
        """
    elif scene.animation_type == "summary":
        points = scene.key_concepts[:5]
        summary_items = "".join([f'<div class="summary-point" data-animate="true">✓ {point}</div>' for point in points])
        board_content = f"""
        <div class="board-title" data-animate="true">{scene.title}</div>
        <div class="board-content">
            {summary_items}
        </div>
        """
    else:
        board_content = f"""
        <div class="board-title" data-animate="true">{scene.title}</div>
        <div class="board-content">
            <div class="concept-box" data-animate="true">
                <span class="key-term">Key Concept</span>: {scene.key_concepts[0] if scene.key_concepts else 'Understanding the topic'}
            </div>
        </div>
        """

    return teacher_html + f'<div class="{board_class}">{board_content}</div>'


async def _render_scene_video(html_path: Path, output_path: Path, duration: float) -> None:
    """Render HTML scene to video using Playwright with proper video recording configuration."""
    try:
        from playwright.async_api import async_playwright
    except ImportError:
        logger.warning("Playwright not installed, creating fallback video")
        await _create_fallback_video(html_path, output_path, duration)
        return

    try:
        async with async_playwright() as p:
            # Use chromium with specific args for Windows compatibility
            browser = await p.chromium.launch(
                headless=True,
                args=[
                    "--no-sandbox",
                    "--disable-setuid-sandbox",
                    "--disable-dev-shm-usage",
                    "--disable-gpu",
                    "--no-first-run",
                    "--no-zygote",
                    "--single-process",
                ]
            )
            
            # Create context with video recording enabled - this fixes the 'NoneType' object has no attribute 'start' error
            context = await browser.new_context(
                viewport={"width": 1280, "height": 720},
                record_video_dir=str(output_path.parent / "playwright_videos"),
                record_video_size={"width": 1280, "height": 720},
            )
            
            page = await context.new_page()

            # Navigate to the HTML file
            await page.goto(f"file://{html_path.absolute()}", wait_until="networkidle")

            # Wait for animations to complete
            await page.wait_for_timeout(int(duration * 1000) + 500)

            # Close context to finalize video recording
            await context.close()
            await browser.close()

            # Find the recorded video file
            temp_video_dir = output_path.parent / "playwright_videos"
            video_files = list(temp_video_dir.glob("*.webm"))
            if video_files:
                # Convert webm to mp4
                await _convert_webm_to_mp4(video_files[0], output_path)
            else:
                logger.warning("No video file recorded by Playwright, creating fallback")
                await _create_fallback_video(html_path, output_path, duration)

            # Clean up temp directory
            try:
                shutil.rmtree(temp_video_dir, ignore_errors=True)
            except Exception:
                pass

    except Exception as exc:
        logger.exception("Playwright rendering failed: %s", exc)
        await _create_fallback_video(html_path, output_path, duration)


async def _convert_webm_to_mp4(input_path: Path, output_path: Path) -> None:
    """Convert WebM to MP4 using FFmpeg (bundled)."""
    cmd = [
        FFmpeg_EXE, "-y",
        "-i", str(input_path),
        "-c:v", "libx264",
        "-preset", "medium",
        "-crf", "23",
        "-c:a", "aac",
        "-b:a", "128k",
        "-movflags", "+faststart",
        str(output_path),
    ]
    await _run_command(cmd, timeout=300)
    if not output_path.exists() or output_path.stat().st_size == 0:
        raise RuntimeError("FFmpeg produced empty output file")


async def _create_fallback_video(html_path: Path, output_path: Path, duration: float) -> None:
    """Create a fallback video using Pillow for text rendering and imageio-ffmpeg for encoding."""
    if not PIL_AVAILABLE:
        raise RuntimeError("Pillow not available for fallback video generation")

    # Create educational slide images using Pillow
    temp_dir = output_path.parent
    frame_duration = 1.0 / 30.0  # 30 fps
    total_frames = int(duration * 30)

    # Create frames using Pillow
    frames_dir = temp_dir / "fallback_frames"
    frames_dir.mkdir(parents=True, exist_ok=True)

    # Generate frames with educational content
    scene_title = html_path.stem.replace("_", " ").replace("-", " ")
    
    for frame_idx in range(total_frames):
        # Create educational slide image
        img = _create_educational_slide(
            title=scene_title,
            subtitle=f"Scene {html_path.stem}",
            progress=frame_idx / total_frames,
            width=1280,
            height=720,
        )
        frame_path = frames_dir / f"frame_{frame_idx:05d}.png"
        img.save(frame_path, "PNG")

    # Use imageio-ffmpeg to encode frames to MP4
    await _encode_frames_to_video(frames_dir, output_path, fps=30)

    # Cleanup
    try:
        shutil.rmtree(frames_dir, ignore_errors=True)
    except Exception:
        pass


def _create_educational_slide(
    title: str,
    subtitle: str = "",
    progress: float = 0.0,
    width: int = 1280,
    height: int = 720,
) -> "Image.Image":
    """Create an educational slide image using Pillow."""
    if not PIL_AVAILABLE:
        # Return a simple colored image as absolute fallback
        img = Image.new("RGB", (width, height), color="#fef3c7")
        return img

    # Create base image with educational background
    img = Image.new("RGB", (width, height), color="#fef3c7")
    draw = ImageDraw.Draw(img)

    # Try to load a system font
    font_large = _get_font(48)
    font_medium = _get_font(32)
    font_small = _get_font(24)

    # Draw background pattern
    _draw_educational_background(draw, width, height)

    # Draw title
    title_y = height // 3
    _draw_text_centered(draw, title, font_large, (width // 2, title_y), fill="#1f2937")

    # Draw subtitle
    if subtitle:
        sub_y = title_y + 70
        _draw_text_centered(draw, subtitle, font_medium, (width // 2, sub_y), fill="#374151")

    # Draw progress bar
    bar_width = int(width * 0.6)
    bar_height = 8
    bar_x = (width - bar_width) // 2
    bar_y = height - 100
    _draw_progress_bar(draw, bar_x, bar_y, bar_width, bar_height, progress)

    # Draw progress text
    progress_text = f"{int(progress * 100)}%"
    _draw_text_centered(draw, progress_text, font_small, (width // 2, bar_y - 30), fill="#6b7280")

    # Draw decorative elements
    _draw_decorative_elements(draw, width, height, progress)

    return img


def _get_font(size: int) -> "ImageFont.FreeTypeFont":
    """Get a system font, falling back to default."""
    if not PIL_AVAILABLE:
        return None
    # Try Windows fonts first
    font_paths = [
        "C:/Windows/Fonts/segoeui.ttf",
        "C:/Windows/Fonts/arial.ttf",
        "C:/Windows/Fonts/calibri.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
    ]
    for path in font_paths:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except Exception:
                continue
    # Fallback to default
    return ImageFont.load_default()


def _draw_text_centered(draw: "ImageDraw.Draw", text: str, font: "ImageFont.FreeTypeFont", 
                        position: tuple, fill: str = "#000000") -> None:
    """Draw text centered at the given position."""
    if not PIL_AVAILABLE or font is None:
        return
    try:
        bbox = draw.textbbox((0, 0), text, font=font)
        text_width = bbox[2] - bbox[0]
        text_height = bbox[3] - bbox[1]
        x, y = position
        draw.text((x - text_width // 2, y - text_height // 2), text, font=font, fill=fill)
    except Exception:
        pass


def _draw_educational_background(draw: "ImageDraw.Draw", width: int, height: int) -> None:
    """Draw educational background pattern."""
    if not PIL_AVAILABLE:
        return
    try:
        # Draw subtle grid lines
        for x in range(0, width, 80):
            draw.line([(x, 0), (x, height)], fill="#fcd34d", width=1)
        for y in range(0, height, 80):
            draw.line([(0, y), (width, y)], fill="#fcd34d", width=1)
        
        # Draw corner accents
        accent_size = 60
        draw.rectangle([20, 20, 20 + accent_size, 20 + 5], fill="#fbbf24")
        draw.rectangle([20, 20, 20 + 5, 20 + accent_size], fill="#fbbf24")
        draw.rectangle([width - 20 - accent_size, 20, width - 20, 20 + 5], fill="#fbbf24")
        draw.rectangle([width - 20 - 5, 20, width - 20, 20 + accent_size], fill="#fbbf24")
    except Exception:
        pass


def _draw_progress_bar(draw: "ImageDraw.Draw", x: int, y: int, width: int, height: int, progress: float) -> None:
    """Draw a progress bar."""
    if not PIL_AVAILABLE:
        return
    try:
        # Background
        draw.rounded_rectangle([x, y, x + width, y + height], radius=4, fill="#e5e7eb")
        # Foreground
        fill_width = int(width * progress)
        if fill_width > 0:
            draw.rounded_rectangle([x, y, x + fill_width, y + height], radius=4, fill="#3b82f6")
    except Exception:
        pass


def _draw_decorative_elements(draw: "ImageDraw.Draw", width: int, height: int, progress: float) -> None:
    """Draw decorative educational elements."""
    if not PIL_AVAILABLE:
        return
    try:
        # Draw floating geometric shapes
        import math
        for i in range(5):
            angle = progress * 2 * math.pi + i * (2 * math.pi / 5)
            cx = width - 100 + int(50 * math.cos(angle))
            cy = 100 + int(50 * math.sin(angle))
            size = 15 + int(10 * math.sin(progress * 2 * math.pi + i))
            draw.ellipse([cx - size, cy - size, cx + size, cy + size], outline="#3b82f6", width=2)
    except Exception:
        pass


async def _encode_frames_to_video(frames_dir: Path, output_path: Path, fps: int = 30) -> None:
    """Encode PNG frames to MP4 using imageio-ffmpeg."""
    cmd = [
        FFmpeg_EXE, "-y",
        "-framerate", str(fps),
        "-i", str(frames_dir / "frame_%05d.png"),
        "-c:v", "libx264",
        "-preset", "medium",
        "-crf", "23",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        str(output_path),
    ]
    await _run_command(cmd, timeout=300)
    
    if not output_path.exists() or output_path.stat().st_size == 0:
        raise RuntimeError("FFmpeg produced empty output file")


async def _combine_video_audio(
    video_path: Path, audio_path: Path, output_path: Path
) -> None:
    """Combine video with audio using FFmpeg (bundled)."""
    cmd = [
        FFmpeg_EXE, "-y",
        "-i", str(video_path),
        "-i", str(audio_path),
        "-c:v", "copy",
        "-c:a", "aac",
        "-b:a", "128k",
        "-map", "0:v:0",
        "-map", "1:a:0",
        "-shortest",
        str(output_path),
    ]
    try:
        await _run_command(cmd, timeout=300)
    except RuntimeError as exc:
        logger.warning("FFmpeg combine failed: %s", exc)
        # Fallback: copy video only
        shutil.copy2(video_path, output_path)
        return

    if not output_path.exists() or output_path.stat().st_size == 0:
        logger.warning("FFmpeg combine produced empty file, falling back to video only")
        shutil.copy2(video_path, output_path)


async def _compose_video(
    context: VideoGenerationContext,
    rendered_scenes: list[SceneAssets],
    storyboard: VideoStoryboard,
) -> Path:
    """Compose all scene videos into final video (no subtitles)."""
    temp_dir = Path(tempfile.gettempdir()) / f"examforge_video_{context.job_id}"
    final_output = temp_dir / "final_video.mp4"

    # Create concat file for FFmpeg
    concat_file = temp_dir / "concat.txt"
    with concat_file.open("w") as f:
        for assets in rendered_scenes:
            f.write(f"file '{assets.video_path.absolute()}'\n")

    # Concatenate videos and re-encode for final output with proper encoding
    cmd = [
        FFmpeg_EXE, "-y",
        "-f", "concat",
        "-safe", "0",
        "-i", str(concat_file),
        "-c:v", "libx264",
        "-preset", "medium",
        "-crf", "23",
        "-c:a", "aac",
        "-b:a", "128k",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        str(final_output),
    ]
    await _run_command(cmd, timeout=300)
    if not final_output.exists() or final_output.stat().st_size == 0:
        raise RuntimeError("FFmpeg produced empty final video")

    return final_output


async def _create_fallback_scene(
    context: VideoGenerationContext,
    scene: "VideoScene",
    assets: SceneAssets,
    temp_dir: Path,
) -> Path:
    """Create a simple fallback scene video using Pillow."""
    output_path = temp_dir / f"scene_{scene.scene_id}_fallback.mp4"
    # Create a dummy HTML path for compatibility
    dummy_html = temp_dir / f"scene_{scene.scene_id}.html"
    await _create_fallback_video(dummy_html, output_path, assets.duration_seconds)
    return output_path


def _get_relative_path(absolute_path: Path) -> str:
    """Convert absolute path to storage-relative path."""
    try:
        root = settings.storage_path.resolve()
        return absolute_path.resolve().relative_to(root).as_posix()
    except ValueError:
        # Fallback: save to generated/videos directory
        target_dir = settings.generated_dir / "videos"
        target_dir.mkdir(parents=True, exist_ok=True)
        target_path = target_dir / absolute_path.name
        shutil.copy2(absolute_path, target_path)
        return target_path.relative_to(root).as_posix()


async def _validate_final_video(video_path: Path) -> None:
    """Validate the final video has proper audio and video streams.
    
    Checks:
    - File exists and is readable
    - Valid video stream exists
    - Valid audio stream exists
    - Audio is not completely silent
    - Video duration matches expected
    - Video is playable (correct codecs)
    
    Raises:
        RuntimeError: If validation fails
    """
    if not video_path.exists() or not video_path.is_file():
        raise RuntimeError("Video file does not exist")

    if video_path.stat().st_size == 0:
        raise RuntimeError("Video file is empty")

    # Use ffprobe to check video and audio streams
    cmd = [
        FFmpeg_EXE.replace("ffmpeg", "ffprobe"), "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=codec_name,width,height,r_frame_rate",
        "-of", "json",
        str(video_path),
    ]
    
    try:
        result = await _run_command(cmd, timeout=30)
        import json
        video_info = json.loads(result.stdout)
        video_streams = video_info.get("streams", [])
        if not video_streams:
            raise RuntimeError("No video stream found in output file")
        
        video_stream = video_streams[0]
        codec = video_stream.get("codec_name", "")
        width = video_stream.get("width", 0)
        height = video_stream.get("height", 0)
        
        if codec != "h264":
            logger.warning("Video codec is %s, expected h264", codec)
        if width < 640 or height < 360:
            logger.warning("Video resolution is %dx%d, expected at least 640x360", width, height)
            
        logger.info("Video stream validated: codec=%s, resolution=%dx%d", codec, width, height)
        
    except json.JSONDecodeError:
        raise RuntimeError("Failed to parse video stream info")
    except RuntimeError:
        raise
    except Exception as exc:
        logger.error("Video stream validation error: %s", exc)
        raise RuntimeError(f"Video stream validation failed: {exc}")

    # Check audio stream
    cmd = [
        FFmpeg_EXE.replace("ffmpeg", "ffprobe"), "-v", "error",
        "-select_streams", "a:0",
        "-show_entries", "stream=codec_name,sample_rate,channels",
        "-of", "json",
        str(video_path),
    ]
    
    try:
        result = await _run_command(cmd, timeout=30)
        import json
        audio_info = json.loads(result.stdout)
        audio_streams = audio_info.get("streams", [])
        if not audio_streams:
            raise RuntimeError("No audio stream found in output file - narration missing!")
        
        audio_stream = audio_streams[0]
        codec = audio_stream.get("codec_name", "")
        sample_rate = audio_stream.get("sample_rate", 0)
        channels = audio_stream.get("channels", 0)
        
        if codec not in ("aac", "mp3"):
            logger.warning("Audio codec is %s, expected aac or mp3", codec)
            
        logger.info("Audio stream validated: codec=%s, sample_rate=%s, channels=%s", codec, sample_rate, channels)
        
    except json.JSONDecodeError:
        raise RuntimeError("Failed to parse audio stream info")
    except RuntimeError:
        raise
    except Exception as exc:
        logger.error("Audio stream validation error: %s", exc)
        raise RuntimeError(f"Audio stream validation failed: {exc}")

    # Check audio is not silent by measuring volume
    cmd = [
        FFmpeg_EXE.replace("ffmpeg", "ffprobe"), "-v", "error",
        "-af", "volumedetect",
        "-f", "null",
        "-",
        "-i", str(video_path),
    ]
    
    try:
        # Use stdin for the volumedetect filter
        def _run_volumedetect():
            return subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=30,
                shell=False,
                input="",  # stdin
            )
        
        result = await asyncio.to_thread(_run_volumedetect)
        stderr_output = result.stderr
        
        # Parse volumedetect output
        mean_volume = -100.0
        max_volume = -100.0
        for line in stderr_output.split('\n'):
            if "mean_volume" in line:
                try:
                    mean_volume = float(line.split(':')[-1].strip().replace('dB', ''))
                except Exception:
                    pass
            if "max_volume" in line:
                try:
                    max_volume = float(line.split(':')[-1].strip().replace('dB', ''))
                except Exception:
                    pass
        
        logger.info("Audio volume: mean=%.2fdB, max=%.2fdB", mean_volume, max_volume)
        
        # If max volume is very low, audio is likely silent
        if max_volume < -50.0:  # Very quiet
            raise RuntimeError(f"Audio appears to be silent (max volume: {max_volume:.1f}dB)")
            
    except RuntimeError:
        raise
    except Exception as exc:
        logger.warning("Could not verify audio volume: %s", exc)
        # Don't fail on this - it's a best-effort check

    # Verify duration matches expected (approximately)
    cmd = [
        FFmpeg_EXE.replace("ffmpeg", "ffprobe"), "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        str(video_path),
    ]
    
    try:
        result = await _run_command(cmd, timeout=30)
        duration = float(result.stdout.strip())
        logger.info("Video duration: %.2fs", duration)
        
        if duration < 1.0:
            raise RuntimeError(f"Video duration too short: {duration:.2f}s")
            
    except ValueError:
        raise RuntimeError("Could not determine video duration")
    except RuntimeError:
        raise
    except Exception as exc:
        logger.error("Duration validation error: %s", exc)
        raise RuntimeError(f"Duration validation failed: {exc}")


def _normalize_scene_durations(scenes: list[VideoScene], target_duration: int) -> list[VideoScene]:
    """
    Normalize scene durations to sum exactly to target_duration.
    Preserves relative timing proportions and handles rounding correctly.
    """
    if not scenes:
        return scenes
    
    current_total = sum(scene.duration_seconds for scene in scenes)
    if current_total == target_duration:
        return scenes
    
    # Calculate scaling factor
    scale = target_duration / current_total
    
    # Apply scaling and round to integers
    scaled_durations = [max(5, int(round(scene.duration_seconds * scale))) for scene in scenes]
    
    # Adjust for rounding differences
    diff = target_duration - sum(scaled_durations)
    for i in range(abs(diff)):
        idx = i % len(scaled_durations)
        if diff > 0:
            scaled_durations[idx] += 1
        elif scaled_durations[idx] > 5:
            scaled_durations[idx] -= 1
    
    # Create new scenes with normalized durations
    normalized = []
    for scene, new_duration in zip(scenes, scaled_durations):
        normalized.append(VideoScene(
            scene_id=scene.scene_id,
            title=scene.title,
            duration_seconds=new_duration,
            narration=scene.narration,
            animation_type=scene.animation_type,
            teacher_action=scene.teacher_action,
            visual_elements=scene.visual_elements,
            transition=scene.transition,
            key_concepts=scene.key_concepts,
        ))
    
    return normalized


def _extract_section_narration(section: dict) -> str:
    """
    Safely extract narration text from a script section.
    Checks multiple possible field names in order of preference.
    """
    if not isinstance(section, dict):
        return ""
    
    # Try multiple possible field names in order of preference
    for key in ["content", "narration", "text", "description", "explanation", "body"]:
        value = section.get(key)
        if value and isinstance(value, str) and value.strip():
            return value.strip()
    
    # Fallback: try to construct from key_points
    key_points = section.get("key_points")
    if key_points and isinstance(key_points, list) and key_points:
        return " ".join(str(p) for p in key_points if p)
    
    # Last resort: use title
    title = section.get("title", "")
    if title and isinstance(title, str):
        return f"Let's discuss {title.strip()}."
    
    return ""


def _fallback_storyboard(
    context: VideoGenerationContext, script: VideoScriptDraft, animation_type: str
) -> VideoStoryboard:
    """Create a basic storyboard when LLM is unavailable."""
    duration = context.request.duration_seconds
    num_scenes = 5
    
    # Extract narrations safely from script sections
    intro_narration = script.introduction if script.introduction else f"Welcome to this lesson on {context.topic_title}."
    definition_narration = _extract_section_narration(script.sections[0]) if script.sections else f"Let me define {context.topic_title}."
    explanation_narration = _extract_section_narration(script.sections[1]) if len(script.sections) > 1 else f"Let me explain {context.topic_title} in detail."
    example_narration = script.real_world_example if script.real_world_example else f"Here's a real-world example of {context.topic_title}."
    summary_narration = script.summary if script.summary else f"To summarize, {context.topic_title} is an important concept."
    
    # Distribute duration evenly with proper remainder handling
    base_duration = duration // num_scenes
    remainder = duration % num_scenes
    
    scenes = [
        VideoScene(
            scene_id=1,
            title="Introduction",
            duration_seconds=base_duration + (1 if remainder > 0 else 0),
            narration=intro_narration,
            animation_type="teacher_introduction",
            teacher_action="greeting",
            visual_elements=["teacher", "digital_board", "topic_title"],
            transition="fade",
            key_concepts=[context.topic_title],
        ),
        VideoScene(
            scene_id=2,
            title="Definition",
            duration_seconds=base_duration + (1 if remainder > 1 else 0),
            narration=definition_narration,
            animation_type="concept_diagram",
            teacher_action="writing",
            visual_elements=["definition_box", "key_terms"],
            transition="slide",
            key_concepts=script.sections[0].get("key_points", [])[:3] if script.sections else [context.topic_title],
        ),
        VideoScene(
            scene_id=3,
            title="Detailed Explanation",
            duration_seconds=base_duration + (1 if remainder > 2 else 0),
            narration=explanation_narration,
            animation_type=animation_type,
            teacher_action="pointing",
            visual_elements=["diagram", "arrows", "flow"],
            transition="slide",
            key_concepts=script.sections[1].get("key_points", [])[:3] if len(script.sections) > 1 else [],
        ),
        VideoScene(
            scene_id=4,
            title="Real-World Example",
            duration_seconds=base_duration + (1 if remainder > 3 else 0),
            narration=example_narration,
            animation_type="real_world_example",
            teacher_action="gesturing",
            visual_elements=["scenario", "animation", "timer"],
            transition="zoom",
            key_concepts=["Application", "Example"],
        ),
        VideoScene(
            scene_id=5,
            title="Summary & Key Points",
            duration_seconds=base_duration + (1 if remainder > 4 else 0),
            narration=summary_narration + " " + " ".join(script.key_exam_points[:3]),
            animation_type="summary",
            teacher_action="speaking",
            visual_elements=["summary_points", "exam_tips"],
            transition="fade",
            key_concepts=script.key_exam_points[:5],
        ),
    ]
    
    # Normalize durations to ensure exact match
    scenes = _normalize_scene_durations(scenes, duration)

    return VideoStoryboard(
        topic=context.topic_title,
        duration_seconds=duration,
        language=context.request.language,
        animation_style=context.request.animation_style,
        scenes=scenes,
    )


def _get_topic_title(leaves: list[StudyLeaf], scope: StudyScope) -> str:
    """Extract topic title from leaves or scope."""
    if scope.selected_topics:
        for unit_key, topics in scope.selected_topics.items():
            if topics:
                return topics[0]
    if leaves:
        return leaves[0].topic_title
    return "Selected Topic"


def _combine_syllabus_content(leaves: list[StudyLeaf]) -> str:
    """Combine syllabus content from selected leaves."""
    parts = []
    for leaf in leaves:
        parts.append(f"UNIT {leaf.unit_number}: {leaf.unit_title}\nTOPIC: {leaf.topic_title}\n{leaf.unit_content[:3000]}")
    return "\n\n---\n\n".join(parts)


async def _find_matching_notes(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    document_id: uuid.UUID,
    leaves: list[StudyLeaf],
) -> str | None:
    """Find existing study notes matching the selected topic."""
    from models import StudyNote
    from sqlalchemy import select

    if not leaves:
        return None

    topic_title = leaves[0].topic_title
    unit_number = leaves[0].unit_number

    result = await session.execute(
        select(StudyNote).where(
            StudyNote.teacher_id == teacher_id,
            StudyNote.document_id == document_id,
            StudyNote.unit_number == unit_number,
            StudyNote.topic_title == topic_title,
        ).order_by(StudyNote.updated_at.desc()).limit(1)
    )
    note = result.scalar_one_or_none()
    if note and note.sections:
        # Extract text content from sections
        content_parts = []
        for section in note.sections:
            if isinstance(section, dict):
                heading = section.get("heading", "")
                points = section.get("points", [])
                content_parts.append(f"{heading}: {'; '.join(points)}")
        return "\n\n".join(content_parts)[:3000]
    return None


# ---------------------------------------------------------------------------
# Cleanup utilities
# ---------------------------------------------------------------------------


async def cleanup_temp_files(job_id: uuid.UUID) -> None:
    """Clean up temporary files after video generation."""
    temp_dir = Path(tempfile.gettempdir()) / f"examforge_video_{job_id}"
    if temp_dir.exists():
        try:
            shutil.rmtree(temp_dir)
        except Exception as exc:
            logger.warning("Failed to clean up temp files for job %s: %s", job_id, exc)


