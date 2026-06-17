import { Pool } from 'pg';
import 'dotenv/config';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production'
    ? { rejectUnauthorized: true }
    : false,
  max: 5,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 5000,
});

// Schedule's tables (schedules, calendars, tasks, dependencies, etc.) live
// in their own `schedule` Postgres schema to avoid colliding with the API's
// `public.tasks` table on the shared structum_ai_dev_db.
//
// Setting search_path to `schedule, public` on every new connection means:
//   - CREATE TABLE / SELECT against unqualified `schedules` → schedule.schedules
//   - CREATE TABLE / SELECT against unqualified `tasks` → schedule.tasks
//   - The project switcher reads `public.projects` with an explicit schema
//     qualifier to bypass the search path entirely.
pool.on('connect', (client) => {
  client.query('SET search_path TO schedule, public').catch(() => {
    // Schema may not exist yet on cold-start. ensureRuntimeSchema creates
    // it; subsequent connections will find it. A failed SET here is
    // tolerable because the next CREATE SCHEMA call will install it.
  });
});

export default pool;
