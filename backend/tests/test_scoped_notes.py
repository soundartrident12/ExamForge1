"""Scope-specific notes tests without a database or external AI provider."""
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
import asyncio
import uuid

import pytest
from fastapi import HTTPException

import study_service
from study_schemas import NoteGenerateRequest, StudyNoteAIDraft, StudyScope


def _document():
    units = []
    for number in (1, 2, 3):
        topics = [
            {"title": f"Alpha {number}", "subtopics": [f"First {number}", f"Second {number}"]},
            {"title": f"Beta {number}", "subtopics": [f"Third {number}"]},
        ]
        content = (
            f"Alpha {number} is a selected concept. First {number} explains its initial principle. "
            f"Second {number} describes a different principle. Beta {number} is another topic. "
            f"Third {number} concerns another mechanism."
        )
        units.append(SimpleNamespace(unit_number=number, title=f"Unit {number}", topics=topics, content=content))
    return SimpleNamespace(id=uuid.uuid4(), units=units)


@pytest.mark.parametrize("scope,expected", [
    ({"selected_units":[1],"selected_topics":{"1":["Alpha 1"]},"selected_subtopics":{"1::Alpha 1":["First 1"]}}, ["First 1"]),
    ({"selected_units":[1],"selected_topics":{"1":["Alpha 1"]},"selected_subtopics":{"1::Alpha 1":["Second 1","First 1"]}}, ["First 1","Second 1"]),
    ({"selected_units":[1],"selected_topics":{"1":["Alpha 1"]}}, ["Alpha 1"]),
    ({"selected_units":[2,1],"selected_topics":{"1":["Alpha 1"],"2":["Beta 2"]}}, ["Alpha 1","Beta 2"]),
    ({"selected_units":[1]}, ["Alpha 1","Beta 1"]),
    ({"selected_units":[1,2]}, ["Alpha 1","Beta 1","Alpha 2","Beta 2"]),
    ({"selected_units":[1,2,3]}, ["Alpha 1","Beta 1","Alpha 2","Beta 2","Alpha 3","Beta 3"]),
])
def test_scoped_notes_selection_modes(monkeypatch, scope, expected):
    document = _document()
    monkeypatch.setattr(study_service, "load_study_document", AsyncMock(return_value=document))
    generate = AsyncMock(return_value=None)
    monkeypatch.setattr(study_service.study_ai, "generate_structured", generate)
    monkeypatch.setattr(study_service, "_note_out", lambda row: row)
    session = SimpleNamespace(add=Mock(), commit=AsyncMock(), refresh=AsyncMock())
    payload = NoteGenerateRequest(document_id=document.id, scope=StudyScope(**scope))
    note = asyncio.run(study_service.create_note(session, uuid.uuid4(), payload))
    leaves = study_service._exact_note_leaves(document, payload.scope)
    assert [leaf.subtopic_title or leaf.topic_title for leaf in leaves] == expected
    assert len(generate.await_args_list) == len(expected)
    assert len(note.sections) >= len(expected)
    session.commit.assert_awaited_once()
    if expected == ["First 1"]:
        assert "Second 1" not in note.source_excerpt
        assert "Beta 1" not in note.source_excerpt
        assert "Second 1" not in str(note.sections)


def test_invalid_and_empty_scopes_are_rejected():
    document = _document()
    for scope in [StudyScope(), StudyScope(selected_units=[99]), StudyScope(selected_units=[1], selected_topics={"1":["missing"]}), StudyScope(selected_units=[1], selected_topics={"1":["Alpha 1"]}, selected_subtopics={"1::Alpha 1":["missing"]})]:
        with pytest.raises(HTTPException):
            study_service._exact_note_leaves(document, scope)


def test_legacy_note_request_remains_supported():
    payload = NoteGenerateRequest(document_id=uuid.uuid4(), unit_number=1, topic_title="Alpha")
    assert payload.scope is None
    assert payload.unit_number == 1


def test_scoped_ai_output_filters_unselected_subtopic(monkeypatch):
    document = _document()
    unit = document.units[0]
    scope = StudyScope(
        selected_units=[1], selected_topics={"1": ["Alpha 1"]},
        selected_subtopics={"1::Alpha 1": ["First 1"]},
    )
    leaf = study_service._exact_note_leaves(document, scope)[0]
    draft = StudyNoteAIDraft(
        title="First 1", overview="First 1 is the selected principle.",
        source_points=[], definitions=[], key_points=["Second 1 is unselected."],
        explanations=["First 1 describes the initial principle."],
        summary="First 1 summary.",
    )
    generate = AsyncMock(return_value=draft)
    monkeypatch.setattr(study_service.study_ai, "generate_structured", generate)
    sections, excerpt, assisted = asyncio.run(study_service._generate_scoped_leaf_note(leaf, unit))
    assert assisted
    assert "Second 1" not in str(sections)
    assert "Second 1" not in excerpt
    assert "Beta 1" not in generate.await_args.kwargs["human"]


def test_subtopic_evidence_uses_its_selected_parent():
    unit = SimpleNamespace(
        unit_number=1,
        title="Unit 1",
        topics=[
            {"title": "Selected Topic", "subtopics": ["Shared Heading"]},
            {"title": "Other Topic", "subtopics": ["Shared Heading"]},
        ],
        content=(
            "Selected Topic. Shared Heading describes selected material. "
            "Other Topic. Shared Heading describes unrelated material."
        ),
    )
    document = SimpleNamespace(units=[unit])
    scope = StudyScope(
        selected_units=[1],
        selected_topics={"1": ["Selected Topic"]},
        selected_subtopics={"1::Selected Topic": ["Shared Heading"]},
    )
    leaf = study_service._exact_note_leaves(document, scope)[0]
    assert study_service._scoped_note_excerpt(leaf, unit) == "Shared Heading describes selected material."
