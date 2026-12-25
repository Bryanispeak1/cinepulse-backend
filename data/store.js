import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATABASE_URL = process.env.DATABASE_URL;
let pool = null;
let initialized = false;

if (DATABASE_URL) {
  pool = new Pool({
    connectionString: DATABASE_URL,
    ssl: { rejectUnauthorized: false }, // required for Neon & Render Postgres
  });
}

async function ensureTable() {
  if (!pool || initialized) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_store (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);
  initialized = true;
}

export async function readJson(name, fallback = {}) {
  // Use Postgres when DATABASE_URL is configured
  if (pool) {
    await ensureTable();
    const { rows } = await pool.query(
      "SELECT value FROM app_store WHERE key = $1",
      [name],
    );
    return rows.length > 0 ? rows[0].value : fallback;
  }

  // Fallback to local JSON file when developing offline without DATABASE_URL
  const filePath = path.join(__dirname, `${name}.json`);
  try {
    const raw = await fs.readFile(filePath, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === "ENOENT") return fallback;
    throw err;
  }
}

export async function writeJson(name, data) {
  // Use Postgres when DATABASE_URL is configured
  if (pool) {
    await ensureTable();
    await pool.query(
      `
      INSERT INTO app_store (key, value, updated_at)
      VALUES ($1, $2::jsonb, NOW())
      ON CONFLICT (key)
      DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
      `,
      [name, JSON.stringify(data)],
    );
    return;
  }

  // Fallback to local JSON file
  const filePath = path.join(__dirname, `${name}.json`);
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), "utf-8");
}
