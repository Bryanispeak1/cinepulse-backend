import express from "express";
import crypto from "crypto";
import pg from "pg";
import { requireAuth } from "./auth.js";

const { Pool } = pg;
const router = express.Router();
const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
    })
  : null;

// Ensure the shared_watchlists table exists on startup
async function ensureSharedTable() {
  if (!pool) return;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS shared_watchlists (
  id SERIAL PRIMARY KEY,
  share_code VARCHAR(12) UNIQUE NOT NULL,
  owner_id TEXT NOT NULL,
  title VARCHAR(100) NOT NULL DEFAULT 'My Watchlist',
  movies JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
    `);
  } catch (err) {
    console.error("Failed to ensure shared_watchlists table:", err.message);
  }
}

ensureSharedTable();

// POST /api/share (Protected) — Create a shareable snapshot of a watchlist
router.post("/", requireAuth, async (req, res) => {
  if (!pool) {
    return res.status(503).json({ error: "Database not configured" });
  }

  try {
    const { title, movies } = req.body;

    if (!Array.isArray(movies) || movies.length === 0) {
      return res
        .status(400)
        .json({ error: "Add at least one movie before sharing your watchlist." });
    }

    const cleanTitle =
      typeof title === "string" && title.trim()
        ? title.trim().slice(0, 100)
        : "My Watchlist";

    const shareCode = crypto.randomBytes(4).toString("hex");
    const ownerId = req.user.id || req.user.userId;

    await pool.query(
      `INSERT INTO shared_watchlists (share_code, owner_id, title, movies)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [shareCode, ownerId, cleanTitle, JSON.stringify(movies)],
    );

    const frontendUrl = (process.env.FRONTEND_URL || "http://localhost:5173").replace(
      /\/+$/,
      "",
    );

    return res.status(201).json({
      shareCode,
      title: cleanTitle,
      url: `${frontendUrl}/shared/${shareCode}`,
    });
  } catch (err) {
    console.error("POST /api/share error:", err);
    return res.status(500).json({ error: "Could not create shareable link." });
  }
});

// GET /api/share/:code (Public) — Fetch a shared watchlist by its code
router.get("/:code", async (req, res) => {
  if (!pool) {
    return res.status(503).json({ error: "Database not configured" });
  }

  try {
    const code = String(req.params.code || "").trim();
    if (!code) {
      return res.status(400).json({ error: "Invalid share code." });
    }

const result = await pool.query(
  `SELECT share_code, owner_id, title, movies, created_at
   FROM shared_watchlists
   WHERE share_code = $1
   LIMIT 1`,
  [code],
);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Shared watchlist not found." });
    }

    const row = result.rows[0];
    return res.json({
      shareCode: row.share_code,
      title: row.title,
      ownerId: row.owner_id,
      movies: row.movies || [],
      createdAt: row.created_at,
    });
  } catch (err) {
    console.error("GET /api/share/:code error:", err);
    return res.status(500).json({ error: "Could not load shared watchlist." });
  }
});

export default router;