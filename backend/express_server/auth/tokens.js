import { SignJWT, jwtVerify } from 'jose';

// Session tokens are JWS-signed JWTs (HS256). The signature proves the token comes from this server;
// the session record in MongoDB (_id = jti) makes it possible to end a session before it expires.
export const ISSUER = 'taxintel';
export const AUDIENCE = 'taxintel-app';
const ALGORITHM = 'HS256';
const MIN_SECRET_BYTES = 32;

/** The signing key from JWT_SECRET. Refuses short or missing secrets: a weak key makes every token forgeable. */
export function signingKey(secret) {
  const key = typeof secret === 'string' ? new TextEncoder().encode(secret) : secret;
  if (!(key instanceof Uint8Array) || key.length < MIN_SECRET_BYTES) {
    throw new Error(
      `JWT_SECRET must be at least ${MIN_SECRET_BYTES} bytes. Generate one with: ` +
        `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`,
    );
  }
  return key;
}

/** Signed token for one session. Only ids are inside: a JWT is readable by anyone who has it. */
export function signSession(key, { sessionId, driverId, expiresAt }) {
  return new SignJWT({})
    .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT' })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setSubject(String(driverId))
    .setJti(sessionId)
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(key);
}

/** The claims of a valid token, or null for anything forged, expired, for another audience or not a JWT. */
export async function verifySession(key, token) {
  if (typeof token !== 'string' || !token || token.length > 2048) return null;
  try {
    const { payload } = await jwtVerify(token, key, {
      algorithms: [ALGORITHM], // never accept "none" or a different algorithm chosen by the sender
      issuer: ISSUER,
      audience: AUDIENCE,
      requiredClaims: ['jti', 'sub', 'exp', 'iat'],
    });
    return payload;
  } catch {
    return null;
  }
}
