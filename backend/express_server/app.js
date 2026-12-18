import express from 'express';
import helmet from 'helmet';
import { createAuth } from './auth/auth.js';
import { createFavorites } from './favorites/favorites.js';

/** The Express app, without database connection or port, so the tests can run it too. */
export function createApp({ db, sendMail, appUrl, jwtSecret }) {
  const app = express();
  app.disable('x-powered-by');
  // Security headers (nosniff, frame-ancestors 'none', no referrer, ...). The API only answers JSON,
  // so the strictest content security policy is fine.
  app.use(
    helmet({
      contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      crossOriginResourcePolicy: { policy: 'same-origin' },
      frameguard: { action: 'deny' },
    }),
  );
  app.use(express.json({ limit: '20kb' })); // the largest real body is a saved route

  const { router: authRouter, sameOrigin, requireDriver } = createAuth({ db, sendMail, appUrl, jwtSecret });
  app.use('/api', sameOrigin);
  app.use('/api/auth', authRouter);
  app.use('/api/favorites', requireDriver, createFavorites(db));

  app.get('/api/health', async (_req, res) => {
    try {
      await db.command({ ping: 1 });
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  app.get('/api/events', requireDriver, async (_req, res) => {
    try {
      const events = await db
        .collection('events')
        .find(
          {},
          {
            projection: {
              source: 1,
              externalId: 1,
              title: 1,
              description: 1,
              category: 1,
              startsAt: 1,
              endsAt: 1,
              endsAtEstimated: 1,
              expectedAttendance: 1,
              venue: 1,
              url: 1,
            },
          },
        )
        .limit(200)
        .toArray();
      res.json(events);
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to load events' });
    }
  });

  // Express' own error page shows a stack trace outside production.
  app.use((err, _req, res, _next) => {
    const status = err.status ?? 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'server_error' : 'bad_request' });
  });

  return app;
}
