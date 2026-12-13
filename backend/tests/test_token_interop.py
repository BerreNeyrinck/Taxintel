"""Een token van de Express-backend (jose, Node) moet hier geldig zijn: zelfde secret, algoritme en claims."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from app.auth import verify_token
from tests.conftest import SECRET

EXPRESS = Path(__file__).resolve().parents[1] / "express_server"

pytestmark = pytest.mark.skipif(
    not shutil.which("node") or not (EXPRESS / "node_modules" / "jose").exists(),
    reason="node of express_server/node_modules ontbreekt (npm install in backend/express_server)",
)

SCRIPT = """
import { signSession, signingKey } from './auth/tokens.js';
const token = await signSession(signingKey(process.argv[1]), {
  sessionId: 'jti-from-node', driverId: '65f0c0ffee0000000000beef', expiresAt: new Date(Date.now() + 60000),
});
console.log(JSON.stringify({ token }));
"""


def node_token(secret: str) -> str:
    out = subprocess.run(
        ["node", "--input-type=module", "-e", SCRIPT, secret], cwd=EXPRESS, capture_output=True, text=True, check=True
    )
    return json.loads(out.stdout)["token"]


def test_python_accepts_a_token_signed_by_express():
    claims = verify_token(node_token(SECRET), SECRET.encode())
    assert claims["jti"] == "jti-from-node"
    assert claims["sub"] == "65f0c0ffee0000000000beef"


def test_python_refuses_an_express_token_with_another_secret():
    assert verify_token(node_token("another-secret-that-is-also-long-enough!!"), SECRET.encode()) is None
