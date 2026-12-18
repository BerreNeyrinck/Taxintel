"""Aanmelding voor de FastAPI-service: dezelfde JWS-sessietoken (HS256) als de Express-backend.

De Express-backend zet bij het aanmelden een HttpOnly-cookie met een getekende JWT. Via de proxy van de
frontend (/ai -> deze service) stuurt de browser die cookie ook hierheen. Voor /docs of curl kan dezelfde
token ook als 'Authorization: Bearer <token>'.

Een token is pas geldig als
  1. de handtekening klopt met JWT_SECRET (enkel HS256, nooit 'none'),
  2. issuer, audience en vervaldatum kloppen, en
  3. de sessie nog in MongoDB staat (afmelden of wachtwoord-reset beëindigt ze meteen).
"""

import hashlib
import logging
import os
from datetime import datetime, timezone

import jwt
from fastapi import Depends, HTTPException, Request
from fastapi.security import APIKeyCookie, HTTPAuthorizationCredentials, HTTPBearer
from pymongo.database import Database

from app.db import get_db

log = logging.getLogger("uvicorn.error")

ALGORITHM = "HS256"
ISSUER = "taxintel"
AUDIENCE = "taxintel-app"
MIN_SECRET_BYTES = 32
COOKIE_NAMES = ("__Host-taxintel", "taxintel")  # https / http, zoals in auth.js
MAX_TOKEN_LENGTH = 2048

# Enkel voor de documentatie (/docs toont dan een 'Authorize'-knop); de echte controle staat in require_driver.
_bearer = HTTPBearer(auto_error=False, description="De JWT uit de taxintel-cookie")
_cookie = APIKeyCookie(name="taxintel", auto_error=False, description="Sessiecookie van de Express-backend")


def jwt_secret() -> bytes | None:
    """JWT_SECRET uit de omgeving, of None als die ontbreekt of te kort is (dan wordt alles geweigerd)."""
    secret = os.environ.get("JWT_SECRET", "").encode()
    return secret if len(secret) >= MIN_SECRET_BYTES else None


def token_from(request: Request, bearer: HTTPAuthorizationCredentials | None) -> str | None:
    if bearer and bearer.scheme.lower() == "bearer":
        return bearer.credentials
    for name in COOKIE_NAMES:
        if value := request.cookies.get(name):
            return value
    return None


def verify_token(token: str | None, secret: bytes) -> dict | None:
    """De claims van een geldige token, of None voor alles wat vervalst, verlopen of geen JWT is."""
    if not token or len(token) > MAX_TOKEN_LENGTH:
        return None
    try:
        return jwt.decode(
            token,
            secret,
            algorithms=[ALGORITHM],
            issuer=ISSUER,
            audience=AUDIENCE,
            options={"require": ["exp", "iat", "iss", "aud", "sub", "jti"]},
        )
    except jwt.InvalidTokenError:
        return None


def session_hash(jti: str) -> str:
    return hashlib.sha256(jti.encode()).hexdigest()


def require_driver(
    request: Request,
    bearer: HTTPAuthorizationCredentials | None = Depends(_bearer),
    _cookie_doc: str | None = Depends(_cookie),
    db: Database = Depends(get_db),
) -> str:
    """FastAPI-dependency: geeft het driver-id terug, of 401. Zonder (sterke) JWT_SECRET: 503."""
    secret = jwt_secret()
    if secret is None:
        log.error("JWT_SECRET ontbreekt of is korter dan %d bytes: alle beveiligde endpoints weigeren", MIN_SECRET_BYTES)
        raise HTTPException(503, "authenticatie is niet geconfigureerd")
    claims = verify_token(token_from(request, bearer), secret)
    unauthorized = HTTPException(401, "niet aangemeld", headers={"WWW-Authenticate": "Bearer"})
    if claims is None:
        raise unauthorized
    session = db.sessions.find_one(
        {"_id": session_hash(claims["jti"]), "expiresAt": {"$gt": datetime.now(timezone.utc)}},
        {"driverId": 1},
    )
    if not session or str(session["driverId"]) != claims["sub"]:
        raise unauthorized
    return claims["sub"]
