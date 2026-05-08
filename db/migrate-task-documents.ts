// Migration — link schedule tasks to docs in public.documents (the API's
// table) without copying or syncing them. Lives in `schedule.task_documents`
// alongside schedule's other tables; document_id has no FK because the
// row's lifecycle belongs to the API.
//
// Standalone — does not import @/db so we can load env BEFORE the pool.

import { config } from "dotenv";
config();

import { Pool } from "pg";

(async () => {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`CREATE SCHEMA IF NOT EXISTS schedule;`);
    await client.query(`SET LOCAL search_path TO schedule, public;`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS task_documents (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL,
        task_uid UUID NOT NULL REFERENCES tasks(task_uid) ON DELETE CASCADE,
        document_id UUID NOT NULL,
        attached_by TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (task_uid, document_id)
      );
    `);
    await client.query(
      `CREATE INDEX IF NOT EXISTS idx_task_documents_task ON task_documents(task_uid);`
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS idx_task_documents_doc ON task_documents(document_id);`
    );

    await client.query("COMMIT");
    console.log("✓ schedule.task_documents migration complete");
  } catch (e) {
    await client.query("ROLLBACK");
    console.error("migration failed:", e);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
})();
