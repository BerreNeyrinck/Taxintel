"""Gedeelde fixtures: een in-memory MongoDB (mongomock) en een TestClient met een geldige sessie."""

import hashlib
import secrets
from datetime import datetime, timedelta, timezone

import jwt
import mongomock
import pytest
from bson import ObjectId
from fastapi.testclient import TestClient

SECRET = "test-secret-that-is-long-enough-for-hs256!"


@pytest.fixture
def db():
    return mongomock.MongoClient(tz_aware=True).taxintel_test


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setenv("JWT_SECRET", SECRET)
    monkeypatch.setenv("IRAIL_COLLECT_EVERY_MIN", "0")
    from app import db as db_module
    from app.api import hotspots, irail
    from app.main import app

    for module in (irail, hotspots):
        monkeypatch.setattr(module, "get_db", lambda: db)
    app.dependency_overrides[db_module.get_db] = lambda: db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def make_token(secret: str = SECRET, **overrides) -> tuple[str, dict]:
    now = datetime.now(timezone.utc)
    claims = {
        "iss": "taxintel",
        "aud": "taxintel-app",
        "sub": str(ObjectId()),
        "jti": secrets.token_urlsafe(16),
        "iat": now,
        "exp": now + timedelta(hours=1),
        **overrides,
    }
    claims = {k: v for k, v in claims.items() if v is not None}
    return jwt.encode(claims, secret, algorithm="HS256"), claims


@pytest.fixture
def session(db):
    """Maakt een sessie zoals de Express-backend: rij in db.sessions (_id = sha256(jti)) + getekende JWT."""

    def create(expires_in=timedelta(hours=1), **overrides) -> str:
        token, claims = make_token(**overrides)
        db.sessions.insert_one({
            "_id": hashlib.sha256(claims["jti"].encode()).hexdigest(),
            "driverId": ObjectId(claims["sub"]),
            "createdAt": datetime.now(timezone.utc),
            "expiresAt": datetime.now(timezone.utc) + expires_in,
        })
        return token

    return create
