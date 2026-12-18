// Shared by the test files. Every file uses its own database, because node --test runs files at the same time.
import { MongoClient } from 'mongodb';
import { createApp } from '../app.js';

export const APP_URL = 'http://localhost:4200';
export const JWT_SECRET = 'test-secret-that-is-long-enough-for-hs256!';

/** Needs an empty MongoDB that may be wiped: docker run --rm -d -p 127.0.0.1:27018:27017 mongo:8.0 */
export const mongoClient = () =>
  new MongoClient(process.env.TEST_MONGO_URL ?? 'mongodb://localhost:27018', { serverSelectionTimeoutMS: 3000 });

/** Starts the app on a free port. Returns the server and its base URL. */
export async function listen(options) {
  const app = createApp({ appUrl: APP_URL, jwtSecret: JWT_SECRET, sendMail: async () => {}, ...options });
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  return { server, url: `http://localhost:${server.address().port}` };
}

export const cookieOf = (res) => res.headers.get('set-cookie').split(';')[0];
