from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

TEST_ARTIFACTS = BACKEND_DIR / "test_artifacts"
TEST_ARTIFACTS.mkdir(parents=True, exist_ok=True)

# Must be set before importing config / main. Point TEST_DATABASE_URL at a
# disposable test database when you do not want tests to touch your dev data.
os.environ["DATABASE_URL"] = os.environ.get(
    "TEST_DATABASE_URL",
    os.environ.get(
        "DATABASE_URL",
        "postgresql+asyncpg://qp_user:qp_pass@localhost:5432/question_paper_db",
    ),
)
os.environ["AI_MODE"] = "mock"
os.environ["STORAGE_DIR"] = str(TEST_ARTIFACTS / "storage")
os.environ["OPENROUTER_API_KEY"] = ""
os.environ["OPENROUTER_MODEL"] = "mock-test-model"


@pytest.fixture(scope="session")
def sample_pdf_path() -> Path:
    from sample_data.generate_sample import create_sample_syllabus

    return create_sample_syllabus(TEST_ARTIFACTS / "sample_syllabus.pdf")


@pytest.fixture(scope="session")
def client(sample_pdf_path: Path):
    from fastapi.testclient import TestClient

    import main

    with TestClient(main.app) as test_client:
        yield test_client
