"""Scoped learning analytics and recall, built from owned study records."""
from __future__ import annotations

from collections import defaultdict
from dataclasses import replace
from datetime import date, datetime, time, timedelta, timezone
import re
from typing import Literal
import uuid
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from models import FlashcardDeck, LearningEvent, PracticeQuiz, QuizAttempt, RevisionPlan, StudyPlan, StudyPlanTask, StudySchedule
from study_schemas import Flashcard, StudyScope
from study_service import (
    _exact_note_leaves, _ordered_units, _saved_questions, _scoped_note_excerpt, _topic_rows,
    flashcard_reference, load_study_document, lock_learning_owner,
)

Rating = Literal["Again", "Hard", "Good", "Easy"]
Period = Literal["today", "week", "month", "last30", "all"]
Topic = tuple[int, str, str | None]
RATING_SCORE = {"Again": 0, "Hard": 40, "Good": 80, "Easy": 100}
INTERVALS = {"Again": timedelta(minutes=10), "Hard": timedelta(days=1),
             "Good": timedelta(days=3), "Easy": timedelta(days=7)}


class LearningQuery(BaseModel):
    document_id: uuid.UUID
    scope: StudyScope
    timezone: str = Field(default="UTC", max_length=100)
    period: Period = "week"
    practice: bool = False
    view: Literal["revision", "progress"] = "revision"


class RecallInput(LearningQuery):
    unit_number: int
    topic_title: str = Field(min_length=1, max_length=255)
    subtopic_title: str | None = Field(default=None, max_length=255)
    rating: Rating
    request_id: uuid.UUID
    previous_id: uuid.UUID | None = None


def local_zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        raise HTTPException(422, "Choose a valid timezone.") from None


def date_bounds(today: date, period: Period) -> tuple[date | None, date | None]:
    if period == "today":
        return today, today
    if period == "week":
        monday = today - timedelta(days=today.weekday())
        return monday, monday + timedelta(days=6)
    if period == "month":
        first = today.replace(day=1)
        next_month = (first + timedelta(days=32)).replace(day=1)
        return first, next_month - timedelta(days=1)
    if period == "last30":
        return today - timedelta(days=29), today
    return None, None


def next_review(now: datetime, rating: Rating, streak: int, exam: date | None, zone: ZoneInfo) -> datetime:
    factor = min(4.0, 1 + streak * 0.35) if rating in ("Good", "Easy") else 1
    due = now + INTERVALS[rating] * factor
    if exam and rating != "Again" and exam > now.astimezone(zone).date():
        exam_start = datetime.combine(exam, time.min, zone)
        due = min(due, max(now + timedelta(hours=1), exam_start - timedelta(hours=12)))
    return due


def topic_dict(key: Topic) -> dict:
    return {"unit_number": key[0], "topic_title": key[1], "subtopic_title": key[2]}


def matches(key: Topic, leaves: dict[Topic, object]) -> bool:
    return key in leaves or (key[0], key[1], None) in leaves


def exam_date(document) -> date | None:
    try:
        return date.fromisoformat(document.exam_date or "")
    except ValueError:
        return None


def parse_time(value: str) -> datetime:
    return datetime.fromisoformat(value)


def revision_seed(when: datetime, key: Topic, title: str, **metadata) -> dict:
    return {**topic_dict(key), "due_at": when, "reason": title, **metadata}


def recall_question(leaf, unit, question, flashcard) -> dict:
    if question:
        return {
            "question": question.text,
            "options": question.options,
            "answer": question.options["ABCD".index(question.correct_option)],
            "explanation": question.explanation,
        }
    if flashcard:
        return {"question": flashcard.front, "answer": flashcard.back, "explanation": "From your saved flashcards."}
    name = leaf.subtopic_title or leaf.topic_title
    excerpt = _scoped_note_excerpt(leaf, unit, limit=480)
    answer = excerpt or f"The extracted outline lists {name} under {leaf.topic_title} in Unit {leaf.unit_number}."
    if not leaf.subtopic_title and not excerpt and leaf.topic_subtopics:
        answer = "The extracted outline lists: " + ", ".join(leaf.topic_subtopics) + "."
    return {
        "question": f"What can you recall about {name} from Unit {leaf.unit_number}?",
        "answer": answer,
        "explanation": "From the extracted syllabus." if excerpt else "Use the original syllabus to check details beyond the outline.",
    }


def quiz_reference(unit, question) -> Topic | None:
    if unit is None:
        return None
    rows = _topic_rows(unit)
    text = question.text.casefold()
    def mentioned(title: str) -> bool:
        return bool(re.search(r"(?<!\w)" + re.escape(title.casefold()) + r"(?!\w)", text))
    candidates = [row for row in rows if row["title"] == question.topic_title]
    if not candidates:
        candidates = [row for row in rows if mentioned(row["title"])]
    if len(candidates) != 1:
        return None
    row = candidates[0]
    explicit = question.subtopic_title
    if explicit in row["subtopics"]:
        return unit.unit_number, row["title"], explicit
    subtopics = [sub for sub in row["subtopics"] if mentioned(sub)]
    if not subtopics and question.text.startswith("Which subtopic is listed under"):
        correct = question.options["ABCD".index(question.correct_option)]
        if correct in row["subtopics"]:
            subtopics = [correct]
    return unit.unit_number, row["title"], subtopics[0] if len(subtopics) == 1 else None


async def learning_snapshot(session: AsyncSession, teacher_id: uuid.UUID, query: LearningQuery) -> dict:
    zone = local_zone(query.timezone)
    now = datetime.now(timezone.utc)
    today = now.astimezone(zone).date()
    first, last = date_bounds(today, query.period)
    document = await load_study_document(session, query.document_id, teacher_id)
    leaves = {(leaf.unit_number, leaf.topic_title, leaf.subtopic_title): leaf for leaf in _exact_note_leaves(document, query.scope)}
    units = {unit.unit_number: unit for unit in _ordered_units(document)}

    def performance_topic(key: Topic) -> Topic:
        parent = (key[0], key[1], None)
        return parent if parent in leaves else key

    def inside(day: date) -> bool:
        return (first is None or day >= first) and (last is None or day <= last)

    def day_of(moment: datetime) -> date:
        return moment.astimezone(zone).date()

    events = (await session.scalars(
        select(LearningEvent).where(LearningEvent.teacher_id == teacher_id, LearningEvent.document_id == document.id)
        .order_by(LearningEvent.occurred_at, LearningEvent.id)
    )).all()
    seeds: dict[Topic, dict] = {}
    reviews: dict[Topic, LearningEvent] = {}
    linked_legacy: set[str] = set()
    linked_cards: set[str] = set()
    time_by_day: dict[date, int] = defaultdict(int)
    covered: set[tuple[int, str]] = set()
    samples: dict[Topic, dict[str, list[float]]] = defaultdict(lambda: defaultdict(list))
    completed_reviews = due_reviews = 0
    recent_reviews = []
    recorded_study = {row.id for row in events if row.kind == "study"}

    def seed(key: Topic, entry: dict):
        if key not in seeds or entry["due_at"] < seeds[key]["due_at"]:
            seeds[key] = entry

    for row in events:
        key = (row.unit_number, row.topic_title, row.subtopic_title)
        if not matches(key, leaves):
            continue
        event_day = day_of(row.occurred_at)
        detail = row.details
        if row.kind == "study":
            seed(key, revision_seed(row.occurred_at + timedelta(days=1), key, "Completed study session"))
            if inside(event_day):
                covered.add(key[:2])
            seconds = max(0, int(detail.get("seconds", 0)))
            start = parse_time(detail["started_at"]) if detail.get("started_at") else row.occurred_at
            while seconds:
                activity_day = day_of(start)
                midnight = datetime.combine(activity_day + timedelta(days=1), time.min, zone).astimezone(timezone.utc)
                chunk = min(seconds, max(1, int((midnight - start).total_seconds())))
                if inside(activity_day):
                    time_by_day[activity_day] += chunk
                start += timedelta(seconds=chunk)
                seconds -= chunk
        elif row.kind == "recall":
            reviews[key] = row
            if detail.get("legacy_id"):
                linked_legacy.add(detail["legacy_id"])
            if inside(day_of(parse_time(detail["scheduled_for"]))):
                due_reviews += 1
                if inside(event_day):
                    completed_reviews += 1
            if inside(event_day):
                samples[performance_topic(key)]["revision"].append(RATING_SCORE[detail["rating"]])
            recent_reviews.append({**topic_dict(key), "rating": detail["rating"], "at": row.occurred_at, "next_due": detail["due_at"]})
        elif row.kind == "flashcard":
            linked_cards.add(detail.get("card", ""))
            rating = detail["rating"]
            seed(key, revision_seed(row.occurred_at + INTERVALS[rating], key, f"Flashcard recall rated {rating.lower()}"))
            if inside(event_day):
                samples[performance_topic(key)]["flashcard"].append(RATING_SCORE[rating])

    if query.view == "revision" or query.period == "all":
        # Historical plans did not record when a completion happened.
        # They can seed recall and count toward all-time coverage only.
        tasks = (await session.scalars(select(StudyPlanTask).join(StudyPlan).where(
            StudyPlan.teacher_id == teacher_id, StudyPlan.document_id == document.id,
            StudyPlanTask.status == "completed",
        ))).all()
        for task in tasks:
            if uuid.uuid5(uuid.NAMESPACE_URL, f"examforge:study-task:{task.id}") in recorded_study:
                continue
            key = (task.unit_number, task.topic_title, task.subtopic_title)
            if matches(key, leaves):
                seed(key, revision_seed(now, key, "Previously completed study session"))
                if query.period == "all":
                    covered.add(key[:2])
        schedules = (await session.scalars(select(StudySchedule).where(
            StudySchedule.teacher_id == teacher_id, StudySchedule.document_id == document.id,
        ))).all()
        for schedule in schedules:
            for item in schedule.sessions or []:
                key = (item.get("unit_number"), item.get("topic_title"), item.get("subtopic_title"))
                if item.get("completed") and matches(key, leaves):
                    seed(key, revision_seed(now, key, "Previously completed timetable session"))
                    if query.period == "all":
                        covered.add(key[:2])

    legacy_plans = (await session.scalars(select(RevisionPlan).where(
        RevisionPlan.teacher_id == teacher_id, RevisionPlan.document_id == document.id,
    ))).all()
    for plan in legacy_plans:
        for item in plan.items or []:
            key = (item["unit_number"], item["topic_title"], item.get("subtopic_title"))
            if not matches(key, leaves) or item.get("id") in linked_legacy:
                continue
            scheduled = date.fromisoformat(item["revision_date"])
            if inside(scheduled):
                due_reviews += 1
                completed_reviews += int(bool(item.get("completed")))
            if not item.get("completed") and key not in reviews:
                seed(key, revision_seed(datetime.combine(scheduled, time.min, zone), key, "Saved revision activity", legacy_id=item["id"]))

    for key, row in reviews.items():
        due = parse_time(row.details["due_at"])
        if inside(day_of(due)):
            due_reviews += 1
        seeds[key] = revision_seed(due, key, "Scheduled from your last recall rating", previous_id=row.id)

    quiz_rows = (await session.execute(
        select(QuizAttempt, PracticeQuiz)
        .join(PracticeQuiz, QuizAttempt.quiz_id == PracticeQuiz.id)
        .where(QuizAttempt.teacher_id == teacher_id, PracticeQuiz.teacher_id == teacher_id, PracticeQuiz.document_id == document.id)
        .order_by(QuizAttempt.submitted_at, QuizAttempt.id)
    )).all()
    graded = correct = 0
    last_quiz: dict[Topic, float] = {}
    quiz_total: dict[Topic, list[float]] = defaultdict(list)
    missed_questions = {}
    question_cache = {}
    for attempt, quiz in quiz_rows:
        if quiz.id not in question_cache:
            question_cache[quiz.id] = [(question, quiz_reference(units.get(question.unit_number), question))
                                       for question in _saved_questions(quiz.questions)]
        attempt_scores: dict[Topic, list[float]] = defaultdict(list)
        for question, key in question_cache[quiz.id]:
            if key is None or not matches(key, leaves):
                continue
            score = 100 if (attempt.answers or {}).get(question.id) == question.correct_option else 0
            bucket = performance_topic(key)
            quiz_total[bucket].append(score)
            if score == 0:
                missed_questions[key] = question
                if key not in reviews or attempt.submitted_at > reviews[key].occurred_at:
                    seed(key, revision_seed(attempt.submitted_at, key, "Incorrect quiz answer", previous_id=reviews[key].id if key in reviews else None))
            if inside(day_of(attempt.submitted_at)):
                graded += 1
                correct += score == 100
                samples[bucket]["quiz"].append(score)
                attempt_scores[bucket].append(score)
        for key, scores in attempt_scores.items():
            last_quiz[key] = sum(scores) / len(scores)

    decks = (await session.scalars(select(FlashcardDeck).where(
        FlashcardDeck.teacher_id == teacher_id, FlashcardDeck.document_id == document.id,
    ))).all()
    recall_cards = {}
    for deck in decks:
        for raw in deck.cards or []:
            card = Flashcard.model_validate(raw)
            key = flashcard_reference(document, card)
            if key is None or not matches(key, leaves):
                continue
            recall_cards.setdefault(key, card)
            if card.last_reviewed_at and card.reviews_count and f"{deck.id}:{card.id}" not in linked_cards:
                if key not in reviews:
                    due = datetime.combine(card.due_date, time.min, zone) if card.due_date else card.last_reviewed_at
                    seed(key, revision_seed(due, key, "Saved flashcard review"))
                if inside(day_of(card.last_reviewed_at)):
                    samples[performance_topic(key)]["flashcard"].append(100 if card.known else 0)

    weak = {key for key, scores in quiz_total.items() if len(scores) >= 2 and sum(scores) / len(scores) < 70}
    if query.practice:
        for key in leaves:
            seeds.setdefault(key, revision_seed(now, key, "Practice selected material"))
    queue = []
    if query.view == "revision":
        for key, entry in seeds.items():
            leaf = leaves.get(key) or leaves.get((key[0], key[1], None))
            if leaf is None:
                continue
            if key[2] and leaf.subtopic_title is None:
                leaf = replace(leaf, subtopic_title=key[2], topic_subtopics=(key[2],))
            due = entry["due_at"]
            review = reviews.get(key)
            status = (
                "Overdue" if day_of(due) < today else "Due Today" if due <= now
                else "Completed" if review and day_of(review.occurred_at) == today else "Upcoming"
            )
            if status == "Due Today" and performance_topic(key) in weak and not review:
                status = "Weak Topic"
            question = recall_question(leaf, units[key[0]], missed_questions.get(key), recall_cards.get(key))
            queue.append({**entry, **question, "status": status})
        priority = {"Overdue": 0, "Due Today": 1, "Weak Topic": 2, "Upcoming": 3, "Completed": 4}
        queue.sort(key=lambda row: (priority[row["status"]], row["due_at"], row["unit_number"], row["topic_title"]))

    # Each available evidence source contributes equally. Missing sources are omitted.
    mastery = []
    for key, sources in samples.items():
        means = [sum(values) / len(values) for values in sources.values() if values]
        if means:
            mastery.append({**topic_dict(key), "score": round(sum(means) / len(means)), "last_quiz": round(last_quiz[key]) if key in last_quiz else None,
                            "needs_attention": len(sources.get("quiz", [])) >= 2 and sum(sources["quiz"]) / len(sources["quiz"]) < 70})
    mastery.sort(key=lambda row: (row["unit_number"], row["topic_title"], row["subtopic_title"] or ""))
    dates = sorted(time_by_day)
    if first and last:
        dates = [first + timedelta(days=i) for i in range((last - first).days + 1)]
    return {
        "coverage": {"completed": len(covered), "total": len({key[:2] for key in leaves})},
        "quiz": {"correct": correct, "graded": graded},
        "reviews": {"completed": completed_reviews, "due": due_reviews},
        "study_seconds": sum(time_by_day.values()),
        "activity": [{"date": day, "seconds": time_by_day[day]} for day in dates],
        "mastery": mastery, "queue": queue, "history": recent_reviews[-100:][::-1],
    }


async def rate_recall(session: AsyncSession, teacher_id: uuid.UUID, payload: RecallInput) -> dict:
    zone = local_zone(payload.timezone)
    await lock_learning_owner(session, teacher_id)
    document = await load_study_document(session, payload.document_id, teacher_id)
    leaves = {(leaf.unit_number, leaf.topic_title, leaf.subtopic_title): leaf for leaf in _exact_note_leaves(document, payload.scope)}
    key = (payload.unit_number, payload.topic_title, payload.subtopic_title)
    if not matches(key, leaves):
        raise HTTPException(422, "This review is outside your applied selection.")
    if key not in leaves:
        # A whole topic can include a subtopic, but validate that it actually belongs to the syllabus.
        leaf = leaves[(key[0], key[1], None)]
        if key[2] not in leaf.topic_subtopics:
            raise HTTPException(422, "The subtopic does not exist in this syllabus.")
    event_id = uuid.uuid5(uuid.NAMESPACE_URL, f"examforge:recall:{teacher_id}:{payload.request_id}")
    existing = await session.get(LearningEvent, event_id)
    if existing is not None:
        if existing.document_id != document.id or (existing.unit_number, existing.topic_title, existing.subtopic_title) != key:
            raise HTTPException(409, "This review request was already used.")
        return {"due_at": existing.details["due_at"]}
    latest = await session.scalar(select(LearningEvent).where(
        LearningEvent.teacher_id == teacher_id, LearningEvent.document_id == document.id,
        LearningEvent.kind == "recall", LearningEvent.unit_number == key[0],
        LearningEvent.topic_title == key[1], LearningEvent.subtopic_title == key[2],
    ).order_by(LearningEvent.occurred_at.desc(), LearningEvent.id.desc()).limit(1))
    if (latest.id if latest else None) != payload.previous_id:
        raise HTTPException(409, "This review changed. Reload the queue and try again.")

    now = datetime.now(timezone.utc)
    streak = int(latest.details.get("streak", 0)) if latest else 0
    due = next_review(now, payload.rating, streak, exam_date(document), zone)
    # Resolve the effective due date server-side so the client cannot alter reporting.
    snapshot = await learning_snapshot(session, teacher_id, payload.model_copy(update={"view": "revision"}))
    current = next((row for row in snapshot["queue"] if (row["unit_number"], row["topic_title"], row["subtopic_title"]) == key), None)
    scheduled = current["due_at"] if current else now
    details = {"rating": payload.rating, "streak": streak + 1 if payload.rating in ("Good", "Easy") else 0,
               "scheduled_for": scheduled.isoformat(), "due_at": due.isoformat()}
    if current and current.get("legacy_id"):
        details["legacy_id"] = current["legacy_id"]
    session.add(LearningEvent(id=event_id, teacher_id=teacher_id, document_id=document.id, kind="recall",
                              occurred_at=now, details=details, **topic_dict(key)))
    await session.commit()
    return {"due_at": due}
