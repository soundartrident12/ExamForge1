# ExamForge Database Skill

Use PostgreSQL in development and production with async SQLAlchemy. Persist
uploaded syllabus/unit text, structured topics and subtopics, selected topic
identifiers, selected units, dynamic maximum marks, generation progress, and
each generated question plus its answer key.

Schema changes must be forward-compatible for existing local databases and
must not rewrite or delete existing records. Optional fields should remain
nullable/defaulted so old papers continue to load and export. Automated tests
may use in-memory SQLite only through the test configuration.

Persist enough unit-completion state to replay completed SSE units after a
client reconnects, including the generated questions and answers in their
deterministic order.
