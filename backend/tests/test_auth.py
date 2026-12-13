"""De FastAPI-service accepteert enkel de getekende sessietoken van de Express-backend."""

import base64
import json

import jwt
import pytest
from datetime import datetime, timedelta, timezone

from app.auth import verify_token
from tests.conftest import SECRET, make_token

PROTECTED = ["/irail/stations", "/irail/disturbances", "/irail/crowding", "/irail/movements", "/hotspots"]


def b64(value: dict) -> str:
    return base64.urlsafe_b64encode(json.dumps(value).encode()).rstrip(b"=").decode()


@pytest.mark.parametrize("path", PROTECTED)
def test_protected_endpoints_need_a_session(client, path):
    res = client.get(path)
    assert res.status_code == 401
    assert res.headers["www-authenticate"] == "Bearer"


def test_collect_needs_a_session(client):
    assert client.post("/irail/collect").status_code == 401


def test_health_stays_open(client, monkeypatch):
    from app import main

    monkeypatch.setattr(main, "get_db", lambda: type("Db", (), {"command": lambda self, _: {"ok": 1}})())
    assert client.get("/health").json() == {"status": "ok"}


def test_accepts_the_session_cookie(client, session):
    client.cookies.set("taxintel", session())
    assert client.get("/irail/stations").status_code == 200


def test_accepts_the_secure_cookie_name(client, session):
    client.cookies.set("__Host-taxintel", session())
    assert client.get("/irail/stations").status_code == 200


def test_accepts_a_bearer_token(client, session):
    res = client.get("/irail/stations", headers={"Authorization": f"Bearer {session()}"})
    assert res.status_code == 200


def test_refuses_a_token_signed_with_another_secret(client, session):
    token = session(secret="an-attacker-guessed-this-secret-wrong!!")
    assert client.get("/irail/stations", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_refuses_a_token_with_a_changed_payload(client, session):
    header, payload, signature = session().split(".")
    claims = json.loads(base64.urlsafe_b64decode(payload + "=="))
    forged = f"{header}.{b64({**claims, 'sub': 'someone-else'})}.{signature}"
    assert client.get("/irail/stations", headers={"Authorization": f"Bearer {forged}"}).status_code == 401


def test_refuses_an_unsigned_token(client, session):
    payload = session().split(".")[1]
    none = f"{b64({'alg': 'none', 'typ': 'JWT'})}.{payload}."
    assert client.get("/irail/stations", headers={"Authorization": f"Bearer {none}"}).status_code == 401


def test_refuses_other_algorithms():
    token, _ = make_token()
    hs512 = jwt.encode(jwt.decode(token, SECRET, algorithms=["HS256"], audience="taxintel-app"), SECRET, algorithm="HS512")
    assert verify_token(hs512, SECRET.encode()) is None


def test_refuses_an_expired_token(client, session):
    past = datetime.now(timezone.utc) - timedelta(minutes=5)
    token = session(iat=past - timedelta(hours=1), exp=past)  # de sessierij bestaat nog wel
    assert client.get("/irail/stations", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_refuses_a_token_for_another_issuer_or_audience(client, session):
    for claims in ({"iss": "evil"}, {"aud": "other-app"}):
        token = session(**claims)
        assert client.get("/irail/stations", headers={"Authorization": f"Bearer {token}"}).status_code == 401


@pytest.mark.parametrize("missing", ["jti", "sub", "exp", "iat"])
def test_refuses_a_token_without_required_claims(missing):
    token, _ = make_token(**{missing: None})
    assert verify_token(token, SECRET.encode()) is None


def test_refuses_a_valid_token_after_sign_out(client, session, db):
    token = session()
    db.sessions.delete_many({})
    assert client.get("/irail/stations", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_refuses_a_valid_token_when_the_session_expired_in_the_database(client, session):
    token = session(expires_in=timedelta(seconds=-1))
    assert client.get("/irail/stations", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_refuses_a_session_of_another_driver(client, session, db):
    token = session()
    db.sessions.update_many({}, {"$set": {"driverId": "someone-else"}})
    assert client.get("/irail/stations", headers={"Authorization": f"Bearer {token}"}).status_code == 401


@pytest.mark.parametrize("value", ["made-up", "a.b.c", "x" * 5000, ""])
def test_refuses_garbage(client, value):
    client.cookies.set("taxintel", value)
    assert client.get("/irail/stations").status_code == 401


@pytest.mark.parametrize("secret", [None, "too-short"])
def test_refuses_everything_without_a_strong_secret(client, session, monkeypatch, secret):
    token = session()
    if secret is None:
        monkeypatch.delenv("JWT_SECRET")
    else:
        monkeypatch.setenv("JWT_SECRET", secret)
    assert client.get("/irail/stations", headers={"Authorization": f"Bearer {token}"}).status_code == 503


def test_docs_offer_an_authorize_button(client):
    schemes = client.get("/openapi.json").json()["components"]["securitySchemes"]
    assert {"HTTPBearer", "APIKeyCookie"} <= set(schemes)
