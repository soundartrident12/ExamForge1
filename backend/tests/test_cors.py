from __future__ import annotations

from fastapi.testclient import TestClient


ALLOWED_ORIGINS = (
    "http://localhost:3000",
    "http://127.0.0.1:3000",
)


def _preflight(client: TestClient, origin: str, method: str = "GET"):
    return client.options(
        "/api/auth/me",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": method,
            "Access-Control-Request-Headers": "content-type",
        },
    )


def test_localhost_preflight_allows_credentials():
    from main import app

    with TestClient(app) as client:
        response = _preflight(client, ALLOWED_ORIGINS[0])

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == ALLOWED_ORIGINS[0]
    assert response.headers["access-control-allow-credentials"] == "true"
    assert "GET" in response.headers["access-control-allow-methods"]
    assert "content-type" in response.headers["access-control-allow-headers"].lower()


def test_loopback_preflight_allows_credentials():
    from main import app

    with TestClient(app) as client:
        response = _preflight(client, ALLOWED_ORIGINS[1])

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == ALLOWED_ORIGINS[1]
    assert response.headers["access-control-allow-credentials"] == "true"


def test_unrelated_origin_is_not_granted_credentialed_access():
    from main import app

    with TestClient(app) as client:
        response = _preflight(client, "http://example.com")

    assert response.status_code == 400
    assert response.headers.get("access-control-allow-origin") != "http://example.com"


def test_auth_me_returns_unauthorized_with_cors_headers():
    from main import app

    with TestClient(app) as client:
        response = client.get(
            "/api/auth/me",
            headers={"Origin": ALLOWED_ORIGINS[0]},
        )

    assert response.status_code == 401
    assert response.json()["detail"] == "Sign in to continue."
    assert response.headers["access-control-allow-origin"] == ALLOWED_ORIGINS[0]
    assert response.headers["access-control-allow-credentials"] == "true"


def test_registration_preflight_and_validation_have_cors_headers():
    from main import app

    with TestClient(app) as client:
        preflight = _preflight(client, ALLOWED_ORIGINS[0], method="POST")
        response = client.post(
            "/api/auth/register",
            json={"email": "not-an-email", "password": "short"},
            headers={"Origin": ALLOWED_ORIGINS[0]},
        )

    assert preflight.status_code == 200
    assert preflight.headers["access-control-allow-origin"] == ALLOWED_ORIGINS[0]
    assert preflight.headers["access-control-allow-credentials"] == "true"
    assert response.status_code == 422
    assert response.headers["access-control-allow-origin"] == ALLOWED_ORIGINS[0]
    assert response.headers["access-control-allow-credentials"] == "true"
