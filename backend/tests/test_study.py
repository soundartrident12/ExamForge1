"""End-to-end tests for the additive STUDY module.

These tests use the real FastAPI application and the configured test database.
The existing EXAM tests remain untouched.
"""

from __future__ import annotations

import uuid
from pathlib import Path

PASSWORD = "study-password-123"


def test_timetable_preserves_short_tasks_and_rejects_incomplete_schedules(monkeypatch):
    import asyncio
    from types import SimpleNamespace
    from unittest.mock import AsyncMock, Mock

    import pytest
    from fastapi import HTTPException
    import study_service
    from study_schemas import ScheduleGenerateRequest

    document_id = uuid.uuid4()
    teacher_id = uuid.uuid4()
    plan_id = uuid.uuid4()
    tasks = [
        SimpleNamespace(
            unit_number=1, unit_title="Unit 1", topic_title=title,
            subtopic_title=None, target_minutes=minutes, priority="High",
            kind="study", explanation="", position=position, status="pending",
        )
        for position, (title, minutes) in enumerate([("Short task", 4), ("Next task", 20)])
    ]
    monkeypatch.setattr(study_service, "load_study_document", AsyncMock(return_value=SimpleNamespace(id=document_id)))
    monkeypatch.setattr(study_service, "_load_plan", AsyncMock(return_value=SimpleNamespace(document_id=document_id, tasks=tasks)))
    monkeypatch.setattr(study_service, "_schedule_out", lambda row: row.sessions)
    session = SimpleNamespace(add=Mock(), commit=AsyncMock(), refresh=AsyncMock())
    payload = ScheduleGenerateRequest(
        document_id=document_id, plan_id=plan_id, title="Test timetable",
        start_date=_date(), days=1, daily_start="09:00", daily_end="10:00",
        break_minutes=10,
    )

    sessions = asyncio.run(study_service.create_schedule(session, teacher_id, payload))
    assert [(item["topic_title"], item["start_time"], item["end_time"]) for item in sessions] == [
        ("Short task", "09:00", "09:04"),
        ("Next task", "09:14", "09:34"),
    ]

    session.add.reset_mock()
    with pytest.raises(HTTPException, match="cannot fit all plan tasks"):
        asyncio.run(study_service.create_schedule(session, teacher_id, payload.model_copy(update={"daily_end": "09:05"})))
    session.add.assert_not_called()


def _unique_email(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10]}@example.com"


def _upload(client, sample_pdf_path: Path, subject: str) -> dict:
    with sample_pdf_path.open("rb") as handle:
        response = client.post(
            "/api/upload",
            files={"file": ("syllabus.pdf", handle, "application/pdf")},
            data={
                "subject_name": subject,
                "course_code": "ST101",
                "institution_name": "Study Test University",
            },
        )
    assert response.status_code == 201, response.text
    return response.json()


def _date(offset: int = 0) -> str:
    from datetime import date, timedelta

    return (date.today() + timedelta(days=offset)).isoformat()


def test_study_routes_require_login() -> None:
    from fastapi.testclient import TestClient

    import main

    with TestClient(main.app) as anon:
        assert anon.get("/api/study/dashboard").status_code == 401
        assert anon.get("/api/study/plans").status_code == 401
        assert anon.get("/api/study/mind-maps").status_code == 401
        assert anon.get("/api/study/notes").status_code == 401
        assert anon.get("/api/study/flashcard-decks").status_code == 401
        assert anon.get("/api/study/quizzes").status_code == 401
        assert anon.post("/api/study/plans/generate", json={}).status_code == 401


def test_study_plan_lifecycle_and_exports(client, sample_pdf_path: Path) -> None:
    document = _upload(client, sample_pdf_path, f"Study Plan Subject {uuid.uuid4().hex[:6]}")
    document_id = document["document_id"]
    assert len(document["units"]) == 5

    invalid = client.post(
        "/api/study/plans/generate",
        json={
            "document_id": document_id,
            "title": "Invalid plan",
            "start_date": _date(5),
            "end_date": _date(1),
            "daily_hours": 2,
        },
    )
    assert invalid.status_code == 422, invalid.text

    created = client.post(
        "/api/study/plans/generate",
        json={
            "document_id": document_id,
            "title": "Five day study plan",
            "start_date": _date(),
            "end_date": _date(4),
            "daily_hours": 2,
        },
    )
    assert created.status_code == 201, created.text
    plan = created.json()
    assert plan["title"] == "Five day study plan"
    assert plan["status"] == "active"
    assert plan["task_count"] == len(plan["tasks"]) > 0
    assert plan["planned_minutes"] > 0
    assert plan["summary"]["disclaimer"].startswith("Priority levels")
    assert {task["kind"] for task in plan["tasks"]} <= {
        "study",
        "practice",
        "revision",
    }
    assert all(task["scheduled_date"] >= plan["start_date"] for task in plan["tasks"])
    assert all(task["scheduled_date"] <= plan["end_date"] for task in plan["tasks"])

    plan_id = plan["id"]
    reopened = client.get(f"/api/study/plans/{plan_id}")
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["task_count"] == plan["task_count"]

    listed = client.get("/api/study/plans")
    assert listed.status_code == 200
    assert plan_id in {item["id"] for item in listed.json()}

    task_id = plan["tasks"][0]["id"]
    task_update = client.patch(
        f"/api/study/plans/{plan_id}/tasks/{task_id}",
        json={"status": "completed", "notes": "Finished during the test"},
    )
    assert task_update.status_code == 200, task_update.text
    updated = task_update.json()
    task = next(item for item in updated["tasks"] if item["id"] == task_id)
    assert task["status"] == "completed"
    assert task["notes"] == "Finished during the test"
    assert updated["completed_count"] == 1

    outside_window = client.patch(
        f"/api/study/plans/{plan_id}/tasks/{task_id}",
        json={"scheduled_date": _date(60)},
    )
    assert outside_window.status_code == 422, outside_window.text

    renamed = client.patch(
        f"/api/study/plans/{plan_id}", json={"title": "Renamed plan", "status": "completed"}
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["title"] == "Renamed plan"
    assert renamed.json()["status"] == "completed"

    pdf = client.get(f"/api/study/plans/{plan_id}/export/pdf")
    assert pdf.status_code == 200, pdf.text
    assert pdf.headers["content-type"].startswith("application/pdf")
    assert pdf.content.startswith(b"%PDF")

    docx = client.get(f"/api/study/plans/{plan_id}/export/docx")
    assert docx.status_code == 200, docx.text
    assert docx.content.startswith(b"PK")

    dashboard = client.get("/api/study/dashboard")
    assert dashboard.status_code == 200, dashboard.text
    assert dashboard.json()["progress"]["plan_count"] >= 1

    progress = client.get("/api/study/progress")
    assert progress.status_code == 200, progress.text
    assert progress.json()["completed_tasks"] >= 1

    deleted = client.delete(f"/api/study/plans/{plan_id}")
    assert deleted.status_code == 204, deleted.text
    assert client.get(f"/api/study/plans/{plan_id}").status_code == 404


def test_study_mind_map_and_time_allocation(client, sample_pdf_path: Path) -> None:
    document = _upload(client, sample_pdf_path, f"Study Map Subject {uuid.uuid4().hex[:6]}")
    document_id = document["document_id"]

    mapped = client.post(
        "/api/study/mind-maps/generate",
        json={
            "document_id": document_id,
            "title": "Whole syllabus map",
            "scope": {"selected_units": [1, 2]},
        },
    )
    assert mapped.status_code == 201, mapped.text
    mind_map = mapped.json()
    map_id = mind_map["id"]
    assert mind_map["title"] == "Whole syllabus map"
    assert len(mind_map["nodes"]) >= 4
    node_ids = [node["id"] for node in mind_map["nodes"]]
    assert len(node_ids) == len(set(node_ids))
    assert all(node["type"] in {"root", "unit", "topic", "subtopic"} for node in mind_map["nodes"])
    assert sum(1 for node in mind_map["nodes"] if node.get("parentId") is None) == 1
    assert {node["unit_number"] for node in mind_map["nodes"] if node.get("parentId") is not None} <= {1, 2}

    nodes = mind_map["nodes"]
    nodes[0]["label"] = "Edited Unit"
    nodes.append(
        {
            "id": f"custom-{uuid.uuid4().hex[:6]}",
            "parentId": nodes[0]["id"],
            "label": "Teacher-added idea",
            "type": "topic",
            "unit_number": 1,
            "position": {"x": 20, "y": 30},
            "collapsed": False,
        }
    )
    saved = client.put(
        f"/api/study/mind-maps/{map_id}", json={"title": "Edited map", "nodes": nodes}
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["title"] == "Edited map"
    assert saved.json()["nodes"][0]["label"] == "Edited Unit"

    reopened = client.get(f"/api/study/mind-maps/{map_id}")
    assert reopened.status_code == 200
    assert reopened.json()["nodes"][-1]["label"] == "Teacher-added idea"

    duplicate_nodes = [nodes[0], nodes[0]]
    duplicate = client.put(
        f"/api/study/mind-maps/{map_id}", json={"nodes": duplicate_nodes}
    )
    assert duplicate.status_code == 422, duplicate.text

    exported = client.get(f"/api/study/mind-maps/{map_id}/export")
    assert exported.status_code == 200
    assert exported.headers["content-type"].startswith("application/json")
    assert b"Teacher-added idea" in exported.content

    allocation = client.post(
        "/api/study/time-allocations/generate",
        json={
            "document_id": document_id,
            "title": "Ten hour allocation",
            "total_hours": 10,
            "days": 5,
            "start_date": _date(),
            "scope": {"selected_units": [1, 2]},
        },
    )
    assert allocation.status_code == 201, allocation.text
    allocation_body = allocation.json()
    allocation_id = allocation_body["id"]
    assert allocation_body["total_minutes"] == 600
    assert allocation_body["allocated_minutes"] <= 600
    assert allocation_body["allocations"]

    overage = [
        {
            "id": item["id"],
            "unit_number": item["unit_number"],
            "unit_title": item.get("unit_title"),
            "topic_title": item["topic_title"],
            "subtopic_title": item.get("subtopic_title"),
            "minutes": 800,
            "category": item["category"],
            "priority": item["priority"],
            "rationale": item["rationale"],
        }
        for item in allocation_body["allocations"][:1]
    ]
    rejected = client.put(
        f"/api/study/time-allocations/{allocation_id}", json={"allocations": overage}
    )
    assert rejected.status_code == 422, rejected.text

    allowed = client.put(
        f"/api/study/time-allocations/{allocation_id}",
        json={"allocations": overage, "allow_overage": True},
    )
    assert allowed.status_code == 200, allowed.text
    assert allowed.json()["allocated_minutes"] == 800
    assert allowed.json()["remaining_minutes"] == 0

    assert client.delete(f"/api/study/time-allocations/{allocation_id}").status_code == 204
    assert client.delete(f"/api/study/mind-maps/{map_id}").status_code == 204


def test_study_schedule_and_revision_lifecycle(client, sample_pdf_path: Path) -> None:
    document = _upload(client, sample_pdf_path, f"Study Calendar Subject {uuid.uuid4().hex[:6]}")
    document_id = document["document_id"]

    plan_response = client.post(
        "/api/study/plans/generate",
        json={
            "document_id": document_id,
            "title": "Calendar source plan",
            "start_date": _date(),
            "end_date": _date(4),
            "daily_hours": 2,
        },
    )
    assert plan_response.status_code == 201, plan_response.text
    plan_id = plan_response.json()["id"]

    # A short first task must not prevent the remaining tasks from being scheduled.
    first_task = plan_response.json()["tasks"][0]
    shortened = client.patch(
        f"/api/study/plans/{plan_id}/tasks/{first_task['id']}",
        json={"target_minutes": 4},
    )
    assert shortened.status_code == 200, shortened.text

    too_short = client.post(
        "/api/study/schedules/generate",
        json={
            "document_id": document_id,
            "plan_id": plan_id,
            "title": "Insufficient timetable",
            "start_date": _date(),
            "days": 1,
            "daily_start": "09:00",
            "daily_end": "09:05",
            "break_minutes": 0,
        },
    )
    assert too_short.status_code == 422, too_short.text

    schedule = client.post(
        "/api/study/schedules/generate",
        json={
            "document_id": document_id,
            "plan_id": plan_id,
            "title": "Five day timetable",
            "start_date": _date(),
            "days": 5,
            "daily_start": "09:00",
            "daily_end": "17:00",
            "break_minutes": 10,
        },
    )
    assert schedule.status_code == 201, schedule.text
    schedule_body = schedule.json()
    schedule_id = schedule_body["id"]
    assert schedule_body["sessions"]
    assert schedule_body["sessions"][0]["start_time"] == "09:00"
    assert schedule_body["sessions"][0]["end_time"] == "09:04"
    assert all(
        session["end_time"] > session["start_time"]
        for session in schedule_body["sessions"]
    )

    first_session = schedule_body["sessions"][0]
    session_update = client.patch(
        f"/api/study/schedules/{schedule_id}/sessions/{first_session['id']}",
        json={"completed": True, "notes": "Completed session"},
    )
    assert session_update.status_code == 200, session_update.text
    updated_session = next(
        item
        for item in session_update.json()["sessions"]
        if item["id"] == first_session["id"]
    )
    assert updated_session["completed"] is True
    assert updated_session["notes"] == "Completed session"

    resaved = client.put(
        f"/api/study/schedules/{schedule_id}", json={"title": "Renamed timetable"}
    )
    assert resaved.status_code == 200, resaved.text
    assert resaved.json()["title"] == "Renamed timetable"

    revision = client.post(
        "/api/study/revision-plans/generate",
        json={
            "document_id": document_id,
            "title": "Revision cycle",
            "start_date": _date(),
            "end_date": _date(6),
            "scope": {"selected_units": [1, 2]},
        },
    )
    assert revision.status_code == 201, revision.text
    revision_body = revision.json()
    revision_id = revision_body["id"]
    assert revision_body["total_count"] >= 2
    assert revision_body["completed_count"] == 0
    revision_item = revision_body["items"][0]
    item_update = client.patch(
        f"/api/study/revision-plans/{revision_id}/items/{revision_item['id']}",
        json={"completed": True, "notes": "Recalled from memory"},
    )
    assert item_update.status_code == 200, item_update.text
    assert item_update.json()["completed_count"] == 1

    invalid_date = client.patch(
        f"/api/study/revision-plans/{revision_id}/items/{revision_item['id']}",
        json={"revision_date": _date(30)},
    )
    assert invalid_date.status_code == 422, invalid_date.text

    assert client.delete(f"/api/study/revision-plans/{revision_id}").status_code == 204
    assert client.delete(f"/api/study/schedules/{schedule_id}").status_code == 204
    assert client.delete(f"/api/study/plans/{plan_id}").status_code == 204


def test_study_notes_flashcards_and_quizzes(client, sample_pdf_path: Path) -> None:
    document = _upload(client, sample_pdf_path, f"Study Practice Subject {uuid.uuid4().hex[:6]}")
    document_id = document["document_id"]
    unit_number = document["units"][0]["unit_number"]
    topic_title = (
        document["units"][0]["topics"][0]["title"]
        if document["units"][0].get("topics")
        else None
    )

    note = client.post(
        "/api/study/notes/generate",
        json={
            "document_id": document_id,
            "unit_number": unit_number,
            "topic_title": topic_title,
            "title": "Unit one study notes",
        },
    )
    assert note.status_code == 201, note.text
    note_body = note.json()
    note_id = note_body["id"]
    assert note_body["sections"]
    assert any(section["origin"] == "source" for section in note_body["sections"])
    assert note_body["generation_source"] == "study-engine"

    edited_sections = note_body["sections"]
    edited_sections[0]["points"].append("Teacher-added revision reminder")
    note_update = client.patch(
        f"/api/study/notes/{note_id}",
        json={"title": "Edited study notes", "sections": edited_sections},
    )
    assert note_update.status_code == 200, note_update.text
    assert note_update.json()["title"] == "Edited study notes"
    assert "Teacher-added revision reminder" in note_update.json()["sections"][0]["points"]

    note_pdf = client.get(f"/api/study/notes/{note_id}/export/pdf")
    assert note_pdf.status_code == 200
    assert note_pdf.content.startswith(b"%PDF")
    note_docx = client.get(f"/api/study/notes/{note_id}/export/docx")
    assert note_docx.status_code == 200
    assert note_docx.content.startswith(b"PK")

    deck = client.post(
        "/api/study/flashcard-decks/generate",
        json={
            "document_id": document_id,
            "title": "Unit one flashcards",
            "scope": {"selected_units": [unit_number]},
            "card_count": 6,
        },
    )
    assert deck.status_code == 201, deck.text
    deck_body = deck.json()
    deck_id = deck_body["id"]
    assert 0 < len(deck_body["cards"]) <= 6
    card = deck_body["cards"][0]
    reviewed = client.patch(
        f"/api/study/flashcard-decks/{deck_id}/cards/{card['id']}",
        json={"known": True},
    )
    assert reviewed.status_code == 200, reviewed.text
    assert reviewed.json()["known_count"] == 1

    cards = reviewed.json()["cards"]
    cards.append(
        {
            "id": f"custom-card-{uuid.uuid4().hex[:6]}",
            "front": "Teacher-added prompt",
            "back": "Teacher-added answer",
            "source": "Manual",
            "origin": "source",
            "known": False,
        }
    )
    deck_update = client.patch(
        f"/api/study/flashcard-decks/{deck_id}", json={"cards": cards}
    )
    assert deck_update.status_code == 200, deck_update.text
    assert deck_update.json()["total_count"] == len(cards)

    quiz = client.post(
        "/api/study/quizzes/generate",
        json={
            "document_id": document_id,
            "title": "Unit one practice quiz",
            "scope": {"selected_units": [unit_number]},
            "question_count": 8,
        },
    )
    assert quiz.status_code == 201, quiz.text
    quiz_body = quiz.json()
    quiz_id = quiz_body["id"]
    assert len(quiz_body["questions"]) == 8
    assert all(len(question["options"]) == 4 for question in quiz_body["questions"])
    answers = {
        question["id"]: question["correct_option"]
        for question in quiz_body["questions"]
    }
    attempt = client.post(
        f"/api/study/quizzes/{quiz_id}/attempts", json={"answers": answers}
    )
    assert attempt.status_code == 201, attempt.text
    attempt_body = attempt.json()
    assert attempt_body["score"] == attempt_body["total"] == 8
    assert attempt_body["percentage"] == 100.0
    assert all(result["is_correct"] for result in attempt_body["results"])

    attempts = client.get(f"/api/study/quizzes/{quiz_id}/attempts")
    assert attempts.status_code == 200
    assert len(attempts.json()) == 1

    dashboard = client.get("/api/study/dashboard")
    assert dashboard.status_code == 200, dashboard.text
    dashboard_body = dashboard.json()
    assert dashboard_body["progress"]["notes_count"] >= 1
    assert dashboard_body["progress"]["flashcard_total"] >= 1
    assert dashboard_body["progress"]["quiz_attempts"] >= 1
    assert any(item["id"] == note_id for item in dashboard_body["recent_notes"])

    assert client.delete(f"/api/study/quizzes/{quiz_id}").status_code == 204
    assert client.delete(f"/api/study/flashcard-decks/{deck_id}").status_code == 204
    assert client.delete(f"/api/study/notes/{note_id}").status_code == 204


def test_study_teacher_isolation(client, sample_pdf_path: Path) -> None:
    document = _upload(client, sample_pdf_path, f"Study Owner Subject {uuid.uuid4().hex[:6]}")
    document_id = document["document_id"]
    plan = client.post(
        "/api/study/plans/generate",
        json={
            "document_id": document_id,
            "title": "Owner only plan",
            "start_date": _date(),
            "end_date": _date(2),
            "daily_hours": 1,
        },
    )
    assert plan.status_code == 201, plan.text
    plan_id = plan.json()["id"]

    assert client.post("/api/auth/logout").status_code == 204
    other_email = _unique_email("study-intruder")
    registered = client.post(
        "/api/auth/register", json={"email": other_email, "password": PASSWORD}
    )
    assert registered.status_code == 201, registered.text

    assert client.get(f"/api/study/plans/{plan_id}").status_code == 404
    assert client.patch(f"/api/study/plans/{plan_id}", json={"title": "Hijacked"}).status_code == 404
    assert client.delete(f"/api/study/plans/{plan_id}").status_code == 404
    assert client.get(f"/api/study/plans/{plan_id}/export/pdf").status_code == 404

    generated = client.post(
        "/api/study/plans/generate",
        json={
            "document_id": document_id,
            "title": "Cross teacher plan",
            "start_date": _date(),
            "end_date": _date(2),
            "daily_hours": 1,
        },
    )
    assert generated.status_code == 404, generated.text

    progress = client.get("/api/study/progress")
    assert progress.status_code == 200
    assert progress.json()["plan_count"] == 0
    assert progress.json()["syllabus_count"] == 0

    # Restore the shared pytest teacher for any later tests.
    assert client.post("/api/auth/logout").status_code == 204



