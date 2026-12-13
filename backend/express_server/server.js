import fs from 'node:fs';
import { createApp } from './app.js';
import { ensureAuthIndexes } from './auth/auth.js';
import { createMailer } from './auth/mailer.js';
import { client, db } from './db.js';
import { ensureFavoriteIndexes } from './favorites/favorites.js';

const PORT = Number(process.env.BACKEND_PORT ?? 8000);
// Where drivers open the app. Used for the links in mails, so never take this from the request.
const APP_URL = process.env.APP_URL ?? `http://localhost:${process.env.FRONTEND_PORT ?? 4200}`;

let app;
try {
  app = createApp({ db, sendMail: createMailer(process.env), appUrl: APP_URL, jwtSecret: process.env.JWT_SECRET });
} catch (err) {
  console.error(err.message);
  await client.close();
  process.exit(1);
}

async function seedEvents() {
  if (!fs.existsSync('/seed-events.json')) return;
  const seed = JSON.parse(fs.readFileSync('/seed-events.json', 'utf8'));
  let inserted = 0;
  for (const raw of seed) {
    const externalId = String(raw.externalId || '');
    if (!externalId || !raw.title || !raw.startsAt || !raw.venue) continue;
    const startsAt = new Date(raw.startsAt);
    const endsAt = raw.endsAt ? new Date(raw.endsAt) : undefined;
    if (Number.isNaN(startsAt.valueOf())) continue;
    const event = {
      source: 'allevents',
      externalId,
      title: raw.title,
      description: raw.description,
      category: raw.category || 'overig',
      startsAt,
      ...(endsAt && !Number.isNaN(endsAt.valueOf()) ? { endsAt } : {}),
      ...(typeof raw.endsAtEstimated === 'boolean' ? { endsAtEstimated: raw.endsAtEstimated } : {}),
      ...(Number.isInteger(raw.expectedAttendance) ? { expectedAttendance: raw.expectedAttendance } : {}),
      venue: raw.venue,
      ...(raw.url ? { url: raw.url } : {}),
      ...(raw.raw ? { raw: raw.raw } : {}),
      fetchedAt: raw.fetchedAt ? new Date(raw.fetchedAt) : new Date(),
    };
    const result = await db.collection('events').updateOne(
      { source: event.source, externalId: event.externalId },
      { $set: event },
      { upsert: true },
    );
    if (result.upsertedCount) inserted++;
  }
  console.log(`Seeded ${inserted} of ${seed.length} events`);
}

await ensureAuthIndexes(db);
await ensureFavoriteIndexes(db);
await seedEvents();

const server = app.listen(PORT, () => console.log(`API listening on :${PORT}`));

// ---------- Graceful shutdown ----------
async function shutdown() {
  server.close();
  await client.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
