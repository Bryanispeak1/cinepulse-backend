import crypto from "crypto";
import express from "express";
import jwt from "jsonwebtoken";
import pg from "pg";

const router = express.Router();
const { Pool } = pg;

const JWT_SECRET = process.env.JWT_SECRET || "dev-secret-change-me";
const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
    })
  : null;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  const [salt, originalHex] = String(storedHash).split(":");
  if (!salt || !originalHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, "hex");
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

// POST /api/auth/forgot-password
router.post("/forgot-password", async (req, res) => {

  async function sendResetEmail({ to, resetUrl }) {
  if (!process.env.RESEND_API_KEY) {
    if (process.env.NODE_ENV !== "production") {
      console.log("[DEV] Password reset URL:", resetUrl);
    }
    return;
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: process.env.MAIL_FROM || "onboarding@resend.dev",
      to: [to],
      subject: "Reset your Cine-Pulse password",
      html: `
        <p>We received a request to reset your Cine-Pulse password.</p>
        <p><a href="${resetUrl}">Reset Password</a> (expires in 20 minutes)</p>
        <p>If you didn't request this, you can ignore this email.</p>
      `,
    }),
  });

  if (!res.ok) {
    const details = await res.text().catch(() => "");
    throw new Error(`Resend error (${res.status}): ${details}`);
  }
}

  const email = String(req.body?.email || "").trim().toLowerCase();
  const genericMsg = {
    message: "If an account exists for that email, a reset link has been sent.",
  };
  if (!email) return res.json(genericMsg);
  if (!pool) return res.status(500).json({ error: "Database not configured" });

  try {
    const { rows } = await pool.query(
      "SELECT id, email FROM users WHERE LOWER(email) = $1",
      [email],
    );
    console.log("forgot-password hit:", {
      email,
      found: rows.length > 0,
      hasResendKey: Boolean(process.env.RESEND_API_KEY),
    });
    if (!rows.length) return res.json(genericMsg);;

    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 20 * 60 * 1000); // 20 min

    await pool.query(
      `UPDATE users
       SET reset_token_hash = $1, reset_token_expires_at = $2
       WHERE id = $3`,
      [tokenHash, expiresAt, rows[0].id],
    );
 console.log("forgot-password hit:", { email, found: rows.length > 0, hasResendKey: !!process.env.RESEND_API_KEY });
    const baseUrl = (process.env.APP_URL || "https://cine-pulse-web.vercel.app").replace(/\/$/, "");
    const resetUrl = `${baseUrl}/?resetToken=${rawToken}`;

     await sendResetEmail({ to: rows[0].email, resetUrl });

    if (process.env.NODE_ENV !== "production") {
      console.log("[DEV] Password reset URL:", resetUrl);
    }
    return res.json(genericMsg);
  } catch (err) {
    console.error("forgot-password error:", err);
    return res.status(500).json({ error: "Could not process request." });
  }
});

// POST /api/auth/reset-password
router.post("/reset-password", async (req, res) => {
  const { token, newPassword } = req.body || {};
  if (!token || typeof newPassword !== "string" || newPassword.length < 8) {
    return res.status(400).json({ error: "Invalid token or password (min 8 chars)." });
  }

  try {
    const tokenHash = hashToken(String(token));
    const { rows } = await pool.query(
      `SELECT id FROM users
       WHERE reset_token_hash = $1
         AND reset_token_expires_at > NOW()`,
      [tokenHash],
    );
    if (!rows.length) {
      return res.status(400).json({ error: "Reset link is invalid or expired." });
    }

    const passwordHash = await hashPassword(newPassword);

    await pool.query(
      `UPDATE users
       SET password_hash = $1,
           reset_token_hash = NULL,
           reset_token_expires_at = NULL
       WHERE id = $2`,
      [passwordHash, rows[0].id],
    );

    return res.json({ message: "Password updated. You can sign in now." });
  } catch (err) {
    console.error("reset-password error:", err);
    return res.status(500).json({ error: "Could not reset password." });
  }
});

function signToken(user) {
  return jwt.sign({ sub: user.id, email: user.email }, JWT_SECRET, {
    expiresIn: "30d",
  });
}

export async function ensureUsersTable() {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);
}

export function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: "Authentication required" });
  }
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = { id: payload.sub, email: payload.email };
    return next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
}

router.post("/signup", async (req, res, next) => {
  try {
    if (!pool)
      return res.status(500).json({ error: "Database not configured" });
    await ensureUsersTable();

    const name = String(req.body?.name || "").trim();
    const email = String(req.body?.email || "")
      .trim()
      .toLowerCase();
    const password = String(req.body?.password || "");

    if (!name || !email || password.length < 8) {
      return res.status(400).json({
        error: "Name, valid email, and password (8+ chars) are required",
      });
    }

    const existing = await pool.query("SELECT id FROM users WHERE email = $1", [
      email,
    ]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: "Email already in use" });
    }

    const passwordHash = hashPassword(password);
    const { rows } = await pool.query(
      `INSERT INTO users (name, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, name, email, created_at`,
      [name, email, passwordHash],
    );

    const user = rows[0];
    const token = signToken(user);
    res.status(201).json({ token, user });
  } catch (err) {
    next(err);
  }
});

router.post("/login", async (req, res, next) => {
  try {
    if (!pool)
      return res.status(500).json({ error: "Database not configured" });
    await ensureUsersTable();

    const email = String(req.body?.email || "")
      .trim()
      .toLowerCase();
    const password = String(req.body?.password || "");

    const { rows } = await pool.query(
      "SELECT id, name, email, password_hash, created_at FROM users WHERE email = $1",
      [email],
    );
    const user = rows[0];
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    const token = signToken(user);
    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        created_at: user.created_at,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get("/me", requireAuth, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      "SELECT id, name, email, created_at FROM users WHERE id = $1",
      [req.user.id],
    );
    if (!rows[0]) return res.status(404).json({ error: "User not found" });
    res.json({ user: rows[0] });
  } catch (err) {
    next(err);
  }
});

export default router;
