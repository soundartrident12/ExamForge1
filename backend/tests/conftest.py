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
# When TEST_DATABASE_URL is not set, isolate tests in a dedicated PostgreSQL
# schema (`pytest_test`) so dev records in `public` are never polluted.
if "TEST_DATABASE_URL" in os.environ:
    os.environ["DATABASE_URL"] = os.environ["TEST_DATABASE_URL"]
else:
    os.environ["DATABASE_URL"] = os.environ.get(
        "DATABASE_URL",
        "postgresql+asyncpg://qp_user:qp_pass@localhost:5432/question_paper_db",
    )
    os.environ.setdefault("DATABASE_SCHEMA", "pytest_test")
os.environ["AI_MODE"] = "mock"
os.environ["STORAGE_DIR"] = str(TEST_ARTIFACTS / "storage")
os.environ["OPENROUTER_API_KEY"] = ""
os.environ["OPENROUTER_MODEL"] = "mock-test-model"


@pytest.fixture(scope="session")
def sample_pdf_path() -> Path:
    from sample_data.generate_sample import create_sample_syllabus

    return create_sample_syllabus(TEST_ARTIFACTS / "sample_syllabus.pdf")


TEST_TEACHER_EMAIL = "pytest.teacher@example.com"
TEST_TEACHER_PASSWORD = "pytest-password-123"


def _authenticate(test_client) -> None:
    """Sign the test client in, registering the teacher on first use."""
    credentials = {
        "email": TEST_TEACHER_EMAIL,
        "password": TEST_TEACHER_PASSWORD,
    }
    response = test_client.post("/api/auth/login", json=credentials)
    if response.status_code == 200:
        return
    response = test_client.post(
        "/api/auth/register",
        json={**credentials, "full_name": "Pytest Teacher"},
    )
    assert response.status_code in (201, 409), response.text
    if response.status_code == 409:
        response = test_client.post("/api/auth/login", json=credentials)
        assert response.status_code == 200, response.text


@pytest.fixture()
def client(sample_pdf_path: Path):
    from fastapi.testclient import TestClient

    import main

    with TestClient(main.app) as test_client:
        _authenticate(test_client)
        yield test_client
