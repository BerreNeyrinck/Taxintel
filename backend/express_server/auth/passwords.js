import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import argon2 from 'argon2';

const scryptAsync = promisify(scrypt);

export const MIN_PASSWORD = 12;
export const MAX_PASSWORD = 128; // hashing is slow on purpose: do not let anyone send a huge password

// Argon2id with the OWASP "first choice" settings (19 MiB, 2 passes). The settings are stored in the hash
// ($argon2id$v=19$m=...,t=...,p=...$salt$hash), so raising them later only needs a change here.
export const ARGON2_OPTIONS = Object.freeze({ type: argon2.argon2id, memoryCost: 19 * 1024, timeCost: 2, parallelism: 1 });

const normalize = (password) => password.normalize('NFKC');

export const isValidPassword = (password) =>
  typeof password === 'string' && password.length >= MIN_PASSWORD && password.length <= MAX_PASSWORD;

export const hashPassword = (password) => argon2.hash(normalize(password), ARGON2_OPTIONS);

// Checked when there is no account (or no password yet), so that takes just as long as a wrong password.
const NO_ACCOUNT = await hashPassword(randomBytes(32).toString('hex'));

/** Older accounts have an scrypt hash: scrypt$N$r$p$salt$hash. They still work and are upgraded at sign-in. */
async function verifyScrypt(password, stored) {
  const [, N, r, p, salt, hash] = stored.split('$');
  const cost = { N: Number(N), r: Number(r), p: Number(p) };
  if (![cost.N, cost.r, cost.p].every(Number.isSafeInteger) || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = await scryptAsync(normalize(password), Buffer.from(salt, 'base64'), expected.length || 32, {
    ...cost,
    maxmem: 256 * cost.N * cost.r,
  });
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}

export async function verifyPassword(password, stored = NO_ACCOUNT) {
  if (typeof password !== 'string' || password.length > MAX_PASSWORD) return false;
  try {
    if (stored.startsWith('scrypt$')) return await verifyScrypt(password, stored);
    return await argon2.verify(stored, normalize(password));
  } catch {
    return false; // a damaged hash in the database is a wrong password, not a server error
  }
}

/** True for hashes that are not argon2id with the current settings: hash them again after a good sign-in. */
export const needsRehash = (stored) =>
  !stored?.startsWith('$argon2id$') || argon2.needsRehash(stored, ARGON2_OPTIONS);
