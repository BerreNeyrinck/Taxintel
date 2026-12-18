import { createHash, randomBytes } from 'node:crypto';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { mailTexts } from './mails.js';
import { hashPassword, isValidPassword, needsRehash, verifyPassword } from './passwords.js';
import { signSession, signingKey, verifySession } from './tokens.js';

const MINUTE = 60_000;
const SESSION_MS = 12 * 60 * MINUTE; // one long shift
const RESET_MINUTES = 30;

// Only the hash of a token (or of a session id) is stored: someone who can read the database cannot use it.
const newToken = () => randomBytes(32).toString('base64url');
const hashToken = (token) => createHash('sha256').update(token).digest('hex');

/** Trimmed lowercase address, or '' (matches nobody) for anything that is not a normal string. */
export const cleanEmail = (email) =>
  typeof email === 'string' && email.length <= 254 ? email.trim().toLowerCase() : '';

// One plain address: a list like "a@x.be,b@y.be" would send reset mails to several people.
export const isValidEmail = (email) => /^[^\s@,;:<>()"]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email);

// Letters only, so nobody can put a link or advertisement in the mails we send.
const isValidName = (name) => /^\p{L}[\p{L}\p{M} '’-]{1,59}$/u.test(name);

/** Created at startup, because database/init only runs on an empty database. */
export async function ensureAuthIndexes(db) {
  await db.collection('drivers').createIndex({ email: 1 }, { unique: true });
  for (const name of ['sessions', 'passwordResets']) {
    await db.collection(name).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await db.collection(name).createIndex({ driverId: 1 });
  }
}

/** One-time link to choose a (new) password. The token is after the #, so it never reaches server logs. */
export async function createResetLink(db, driverId, appUrl) {
  const token = newToken();
  await db.collection('passwordResets').insertOne({
    _id: hashToken(token),
    driverId,
    expiresAt: new Date(Date.now() + RESET_MINUTES * MINUTE),
  });
  return `${new URL(appUrl).origin}/reset-password#token=${token}`;
}

export function createAuth({ db, sendMail, appUrl, jwtSecret }) {
  const key = signingKey(jwtSecret);
  const drivers = db.collection('drivers');
  const sessions = db.collection('sessions');
  const passwordResets = db.collection('passwordResets');

  const { origin, protocol } = new URL(appUrl);
  const secure = protocol === 'https:';
  const cookieName = secure ? '__Host-taxintel' : 'taxintel';
  const cookie = { httpOnly: true, sameSite: 'strict', secure, path: '/' };

  const cookieToken = (req) => {
    const pair = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${cookieName}=`));
    return pair ? pair.slice(cookieName.length + 1) : null;
  };

  /** Database id and driver of the session in a validly signed token, or null. */
  async function sessionClaims(req) {
    const claims = await verifySession(key, cookieToken(req));
    return claims && { _id: hashToken(claims.jti), driverId: claims.sub };
  }
  const sessionId = async (req) => (await sessionClaims(req))?._id ?? null;

  async function currentDriver(req) {
    const claims = await sessionClaims(req);
    const session = claims && (await sessions.findOne({ _id: claims._id, expiresAt: { $gt: new Date() } }));
    // The session row decides who is signed in; the token must agree with it.
    if (!session || String(session.driverId) !== claims.driverId) return null;
    return drivers.findOne({ _id: session.driverId });
  }

  const publicDriver = (driver) => driver && { email: driver.email, displayName: driver.displayName };

  /** Blocks requests that another website makes in the driver's browser (CSRF). */
  function sameOrigin(req, res, next) {
    const from = req.headers.origin;
    if (from && from !== origin && !['GET', 'HEAD'].includes(req.method)) {
      return res.status(403).json({ error: 'wrong_origin' });
    }
    next();
  }

  async function requireDriver(req, res, next) {
    req.driver = await currentDriver(req);
    if (!req.driver) return res.status(401).json({ error: 'not_signed_in' });
    next();
  }

  // Behind a reverse proxy, set Express' "trust proxy" or every driver shares the same IP limit.
  const limiter = (minutes, limit, options) =>
    rateLimit({
      windowMs: minutes * MINUTE,
      limit,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: 'too_many_attempts' },
      ...options,
    });
  const byEmail = { keyGenerator: (req) => cleanEmail(req.body?.email) };
  const failedOnly = { skipSuccessfulRequests: true };
  const loginPerEmail = limiter(15, 10, { ...byEmail, ...failedOnly });

  async function startSession(req, res, driver) {
    const jti = newToken();
    const now = Date.now();
    const expiresAt = new Date(now + SESSION_MS);
    const old = await sessionId(req);
    if (old) await sessions.deleteOne({ _id: old });
    await sessions.insertOne({ _id: hashToken(jti), driverId: driver._id, createdAt: new Date(now), expiresAt });
    const token = await signSession(key, { sessionId: jti, driverId: driver._id, expiresAt });
    res.cookie(cookieName, token, { ...cookie, maxAge: SESSION_MS });
    res.json({ driver: publicDriver(driver) });
  }

  const router = express.Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/me', async (req, res) => {
    res.json({ driver: publicDriver(await currentDriver(req)) });
  });

  router.post('/login', limiter(15, 50, failedOnly), loginPerEmail, async (req, res) => {
    const driver = await drivers.findOne({ email: cleanEmail(req.body?.email) });
    if (!(await verifyPassword(req.body?.password, driver?.passwordHash))) {
      return res.status(401).json({ error: 'invalid_credentials' });
    }
    // Older scrypt hashes (or weaker argon2 settings) are upgraded now that we know the password.
    if (needsRehash(driver.passwordHash)) {
      await drivers.updateOne(
        { _id: driver._id, passwordHash: driver.passwordHash },
        { $set: { passwordHash: await hashPassword(req.body.password) } },
      );
    }
    await startSession(req, res, driver);
  });

  // The limit also slows down someone who uses "email_taken" to find out who has an account.
  router.post('/register', limiter(60, 20), async (req, res) => {
    const { name, password } = req.body ?? {};
    const email = cleanEmail(req.body?.email);
    const displayName = typeof name === 'string' ? name.trim() : '';
    if (!isValidName(displayName)) return res.status(400).json({ error: 'invalid_name' });
    if (!isValidEmail(email)) return res.status(400).json({ error: 'invalid_email' });
    if (!isValidPassword(password)) return res.status(400).json({ error: 'weak_password' });

    const driver = { email, displayName, passwordHash: await hashPassword(password), createdAt: new Date() };
    try {
      await drivers.insertOne(driver); // adds driver._id
    } catch (err) {
      if (err.code === 11000) return res.status(409).json({ error: 'email_taken' }); // unique index on email
      throw err;
    }
    await startSession(req, res, driver);
  });

  router.post('/logout', async (req, res) => {
    const _id = await sessionId(req);
    if (_id) await sessions.deleteOne({ _id });
    res.clearCookie(cookieName, cookie);
    res.status(204).end();
  });

  async function mailResetLink(email, lang) {
    const driver = await drivers.findOne({ email });
    if (!driver) return;
    const link = await createResetLink(db, driver._id, appUrl);
    await sendMail({ to: driver.email, ...mailTexts(lang).reset(driver.displayName, link, RESET_MINUTES) });
  }
  const logMailError = (err) => console.error('Sending mail failed:', err.message);

  router.post('/forgot-password', limiter(60, 20), limiter(60, 3, byEmail), (req, res) => {
    // Answer first: neither the response nor its timing shows whether the account exists.
    res.status(202).end();
    mailResetLink(cleanEmail(req.body?.email), req.body?.lang).catch(logMailError);
  });

  router.post('/reset-password', async (req, res) => {
    const { token, password, lang } = req.body ?? {};
    // Before the token is used up, so the driver can try again with a better password.
    if (!isValidPassword(password)) return res.status(400).json({ error: 'weak_password' });

    const reset =
      typeof token === 'string' &&
      (await passwordResets.findOneAndDelete({ _id: hashToken(token), expiresAt: { $gt: new Date() } }));
    if (!reset) return res.status(400).json({ error: 'invalid_token' });

    const driver = await drivers.findOneAndUpdate(
      { _id: reset.driverId },
      { $set: { passwordHash: await hashPassword(password), updatedAt: new Date() } },
    );
    if (!driver) return res.status(400).json({ error: 'invalid_token' });

    // Whoever knew the old password is out: sign out everywhere and drop other reset links.
    await sessions.deleteMany({ driverId: driver._id });
    await passwordResets.deleteMany({ driverId: driver._id });
    await loginPerEmail.resetKey(driver.email);
    res.status(204).end();
    sendMail({ to: driver.email, ...mailTexts(lang).changed(driver.displayName) }).catch(logMailError);
  });

  return { router, sameOrigin, requireDriver };
}
