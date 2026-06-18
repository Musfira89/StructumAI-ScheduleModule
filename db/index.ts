import { Pool } from 'pg';
import 'dotenv/config';

// Which Postgres schema the scheduling tables live in.
//   - Local / standalone dev → "public" (DB_SCHEMA unset). Existing data that
//     was created in public stays readable, so local dev shows real data.
//   - Shared platform DB     → set DB_SCHEMA=schedule (in .env.production) so
//     the module's `tasks`/`schedules`/etc. don't collide with the platform's
//     own public.* tables on structum_ai_dev_db.
// Sanitized to a bare identifier because it is interpolated into SET search_path.
export const DB_SCHEMA =
  (process.env.DB_SCHEMA?.trim() || 'public').replace(/[^a-zA-Z0-9_]/g, '') || 'public';

// search_path: for a namespaced deploy we still append `public` so the project
// switcher's explicit `public.projects` reads resolve; for local we just use public.
const SEARCH_PATH = DB_SCHEMA === 'public' ? 'public' : `${DB_SCHEMA}, public`;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production'
    ? { rejectUnauthorized: true }
    : false,
  max: 5,
  idleTimeoutMillis: 10000,
  // Serverless Postgres (Neon/RDS) sleeps; the first query after wake can take
  // several seconds. 15s avoids a cold-start 500 on the first request (guide 5.5).
  connectionTimeoutMillis: 15000,
});

pool.on('connect', (client) => {
  client.query(`SET search_path TO ${SEARCH_PATH}`).catch(() => {
    // Schema may not exist yet on cold-start. ensureRuntimeSchema creates
    // it; subsequent connections will find it. A failed SET here is
    // tolerable because the next CREATE SCHEMA call will install it.
  });
});

export default pool;
