"""Learning workflow checks against the configured disposable PostgreSQL schema."""
from datetime import datetime, timedelta, timezone
import uuid

from learning_service import date_bounds, local_zone, next_review
from study_service import focus_slots


def test_focus_windows_and_rating_intervals():
    assert focus_slots(540, 120, 10) == [(540, 45), (595, 45), (650, 10)]
    assert focus_slots(1370, 60, 0) == [(1370, 45), (1415, 15)]
    now = datetime(2026, 12, 24, 9, tzinfo=timezone.utc)
    zone = local_zone("Asia/Kolkata")
    assert date_bounds(now.date(), "week") == (now.date() - timedelta(days=3), now.date() + timedelta(days=3))
    for rating, interval in {"Again": timedelta(minutes=10), "Hard": timedelta(days=1), "Good": timedelta(days=3), "Easy": timedelta(days=7)}.items():
        assert next_review(now, rating, 0, None, zone) == now + interval
    assert next_review(now, "Easy", 4, (now + timedelta(days=2)).date(), zone) < now + timedelta(days=2)


def test_timed_plan_recall_and_progress(client, sample_pdf_path, monkeypatch):
    import study_service

    with sample_pdf_path.open("rb") as source:
        upload = client.post("/api/upload", files={"file": ("learning-qa.pdf", source, "application/pdf")},
                             data={"subject_name": "Disposable Learning QA"})
    assert upload.status_code == 201, upload.text
    doc = upload.json()
    unit = next(unit for unit in doc["units"] if unit["topics"])
    number = unit["unit_number"]
    topic = unit["topics"][0]["title"]
    scope = {"selected_units": [number], "selected_topics": {str(number): [topic]}}
    today = datetime.now(timezone.utc).date()
    end = today + timedelta(days=3)
    plan_request = {
        "document_id": doc["document_id"], "scope": scope, "title": "Learning QA plan",
        "start_date": str(today), "end_date": str(end), "daily_hours": 2,
        "preferred_start": "09:00", "break_minutes": 10,
    }
    response = client.post("/api/study/plans/generate", json=plan_request)
    assert response.status_code == 201, response.text
    plan = response.json()
    assert {task["topic_title"] for task in plan["tasks"]} == {topic}
    assert {task["kind"] for task in plan["tasks"]} == {"study", "practice", "revision"}
    for date_string in {task["scheduled_date"] for task in plan["tasks"]}:
        pairs = sorted((task["start_minute"], task["target_minutes"]) for task in plan["tasks"] if task["scheduled_date"] == date_string)
        assert all(first[0] + first[1] <= second[0] for first, second in zip(pairs, pairs[1:]))
        assert any(second[0] - (first[0] + first[1]) == 10 for first, second in zip(pairs, pairs[1:]))
        assert pairs[0][0] >= 540 and pairs[-1][0] + pairs[-1][1] <= 660
    task, another = plan["tasks"][:2]
    update = f"/api/study/plans/{plan['id']}/tasks/{task['id']}"
    invalid = client.patch(update, json={"scheduled_date": another["scheduled_date"], "start_minute": another["start_minute"]})
    assert invalid.status_code == 422
    assert client.patch(update, json={"notes": "A saved session note."}).status_code == 200
    assert client.patch(update, json={"start_session": True}).status_code == 200

    class Later(datetime):
        @classmethod
        def now(cls, tz=None):
            return super().now(tz) + timedelta(seconds=90)

    with monkeypatch.context() as patch:
        patch.setattr(study_service, "datetime", Later)
        finished = client.patch(update, json={"status": "completed"})
    assert finished.status_code == 200, finished.text
    assert client.patch(update, json={"status": "completed"}).status_code == 200

    query = {"document_id": doc["document_id"], "scope": scope, "timezone": "UTC", "period": "all"}
    url = "/api/study/learning/snapshot"
    stats = client.post(url, json={**query, "view": "progress"})
    assert stats.status_code == 200, stats.text
    stats = stats.json()
    assert stats["coverage"] == {"completed": 1, "total": 1}
    assert min(task["target_minutes"] * 60, 90) <= stats["study_seconds"] <= min(task["target_minutes"] * 60, 100)
    assert sum(day["seconds"] for day in stats["activity"]) == stats["study_seconds"]
    dashboard = client.get("/api/study/dashboard")
    assert dashboard.status_code == 200, dashboard.text
    dashboard = dashboard.json()
    assert dashboard["active_plan"]["id"] == plan["id"]
    completed_today = [item for item in dashboard["today_tasks"] if item["id"] == task["id"]]
    assert completed_today and completed_today[0]["status"] == "completed"

    quiz = client.post("/api/study/quizzes/generate", json={**plan_request, "question_count": 4})
    assert quiz.status_code == 201, quiz.text
    quiz = quiz.json()
    answers = {question["id"]: ("B" if question["correct_option"] == "A" else "A") for question in quiz["questions"]}
    attempt = client.post(f"/api/study/quizzes/{quiz['id']}/attempts", json={"answers": answers})
    assert attempt.status_code == 201, attempt.text
    revision = client.post(url, json={**query, "view": "revision", "practice": True})
    assert revision.status_code == 200, revision.text
    queue = revision.json()["queue"]
    assert queue and queue[0]["status"] == "Weak Topic" and queue[0]["answer"]
    recall = {**query, "unit_number": number, "topic_title": topic,
              "subtopic_title": queue[0]["subtopic_title"], "rating": "Again", "request_id": str(uuid.uuid4())}
    saved = client.post("/api/study/learning/recall", json=recall)
    assert saved.status_code == 200, saved.text
    assert client.post("/api/study/learning/recall", json=recall).json() == saved.json()
    stale = client.post("/api/study/learning/recall", json={**recall, "request_id": str(uuid.uuid4())})
    assert stale.status_code == 409
    after = client.post(url, json=query).json()
    assert len(after["history"]) == 1
    assert after["quiz"] == {"correct": 0, "graded": len(quiz["questions"])}
    assert after["reviews"]["completed"] == 1
    assert after["mastery"][0]["score"] == 0
    assert after["mastery"][0]["needs_attention"]
    assert after["study_seconds"] == stats["study_seconds"]
    assert client.get(f"/api/study/plans/{plan['id']}").json()["tasks"][0]["status"] == "completed"
    assert client.post(url, json={**query, "scope": {"selected_units": [999]}}).status_code == 422
