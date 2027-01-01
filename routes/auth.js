import crypto from "crypto";
import express from "express";
import jwt from "jsonwebtoken";
import pg from "pg";
import { OAuth2Client } from "google-auth-library";

const router = express.Router();
const { Pool } = pg;

const JWT_SECRET = process.env.JWT_SECRET || "dev-secret-change-me";
const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
    })
  : null;

const googleClient = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_REDIRECT_URI
);

const redirectUri =
  process.env.GOOGLE_REDIRECT_URI ||
  "https://cinepulse-backend-ehns.onrender.com/api/auth/google/callback";

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash) return false;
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

function signToken(user) {
  return jwt.sign({ sub: user.id, email: user.email }, JWT_SECRET, {
    expiresIn: "30d",
  });
}

const ALLOWED_MOBILE_PREFIXES = ["cinepulse://", "exp://", "exps://"];

function sanitizeReturnUrl(raw) {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const matched = ALLOWED_MOBILE_PREFIXES.some((prefix) =>
    trimmed.toLowerCase().startsWith(prefix)
  );
  if (!matched) return null;
  try {
    new URL(trimmed);
    return trimmed;
  } catch {
    return null;
  }
}

function createOAuthState(platform, returnUrl = null) {
  const nonce = crypto.randomBytes(16).toString("hex");
  const payload = Buffer.from(
    JSON.stringify({ platform, returnUrl, nonce, ts: Date.now() })
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", JWT_SECRET)
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

function createOAuthState(platform) {
  const nonce = crypto.randomBytes(16).toString("hex");
  const payload = Buffer.from(
    JSON.stringify({ platform, nonce, ts: Date.now() })
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", JWT_SECRET)
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

function verifyOAuthState(state) {
  if (!state || typeof state !== "string") return null;
  const [payload, sig] = state.split(".");
  if (!payload || !sig) return null;
  const expected = crypto
    .createHmac("sha256", JWT_SECRET)
    .update(payload)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8")
    );
    if (!parsed?.ts || Date.now() - parsed.ts > 10 * 60 * 1000) return null;
    return parsed;
  } catch {
    return null;
  }
}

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

export async function ensureUsersTable() {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT,
      google_sub TEXT UNIQUE,
      avatar_url TEXT,
      auth_provider TEXT NOT NULL DEFAULT 'local',
      reset_token_hash TEXT,
      reset_token_expires_at TIMESTAMPTZ,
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

// GET /api/auth/google
router.get("/google", (req, res) => {
  try {
    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
      return res.status(500).json({ error: "Google OAuth not configured" });
    }

   const platform = req.query.platform === "mobile" ? "mobile" : "web";
   const returnUrl =
         platform === "mobile"
        ? sanitizeReturnUrl(req.query.returnUrl) || "cinepulse://auth"
        : null;
    const state = createOAuthState(platform, returnUrl);

    const url = googleClient.generateAuthUrl({
      access_type: "online",
      scope: ["openid", "email", "profile"],
      state,
      prompt: "select_account",
      redirect_uri: redirectUri,
    });

    return res.redirect(url);
  } catch (err) {
    console.error("google oauth start error:", err);
    return res
      .status(500)
      .json({ error: err.message || "OAuth start failed" });
  }
});

// GET /api/auth/google/callback
router.get("/google/callback", async (req, res) => {
  const appUrl = (
    process.env.APP_URL || "https://cine-pulse-web.vercel.app"
  ).replace(/\/$/, "");

  const { code, state } = req.query;
 const verifiedState = verifyOAuthState(String(state || ""));
const isMobile = verifiedState?.platform === "mobile";
const mobileRedirect =
  sanitizeReturnUrl(verifiedState?.returnUrl) || "cinepulse://auth";
const redirectBase = isMobile ? mobileRedirect : appUrl;
const errorPrefix = `${redirectBase}${redirectBase.includes("?") ? "&" : "?"}`;

  if (!code || !verifiedState) {
    return res.redirect(`${errorPrefix}authError=invalid_oauth_state`);
  }

  try {
    if (!pool) {
      return res.redirect(`${errorPrefix}authError=db_unavailable`);
    }
    await ensureUsersTable();

    const { tokens } = await googleClient.getToken({
      code: String(code),
      redirect_uri: redirectUri,
    });

    const ticket = await googleClient.verifyIdToken({
      idToken: tokens.id_token,
      audience: process.env.GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();

    if (!payload?.sub || !payload?.email || !payload.email_verified) {
      return res.redirect(`${errorPrefix}authError=email_not_verified`);
    }

    const email = payload.email.toLowerCase();
    const googleSub = payload.sub;
    const name = payload.name || email.split("@")[0];
    const avatarUrl = payload.picture || null;

    let { rows } = await pool.query(
      `SELECT id, name, email, avatar_url, created_at
       FROM users
       WHERE google_sub = $1 OR LOWER(email) = $2
       LIMIT 1`,
      [googleSub, email]
    );

    let user = rows[0];
    if (!user) {
      const inserted = await pool.query(
        `INSERT INTO users (name, email, google_sub, avatar_url, auth_provider)
         VALUES ($1, $2, $3, $4, 'google')
         RETURNING id, name, email, avatar_url, created_at`,
        [name, email, googleSub, avatarUrl]
      );
      user = inserted.rows[0];
    } else {
      await pool.query(
        `UPDATE users
         SET google_sub = COALESCE(google_sub, $1),
             avatar_url = COALESCE($2, avatar_url)
         WHERE id = $3`,
        [googleSub, avatarUrl, user.id]
      );
    }

    const token = signToken(user);
    const successUrl = isMobile
  ? `${redirectBase}#authToken=${encodeURIComponent(token)}`
  : `${redirectBase}/#authToken=${encodeURIComponent(token)}`;
return res.redirect(successUrl);
  } catch (err) {
    console.error("google oauth callback error:", err);
    return res.redirect(`${errorPrefix}authError=oauth_failed`);
  }
});

// POST /api/auth/forgot-password
router.post("/forgot-password", async (req, res) => {
  const email = String(req.body?.email || "")
    .trim()
    .toLowerCase();
  const genericMsg = {
    message:
      "If an account exists for that email, a reset link has been sent.",
  };
  if (!email) return res.json(genericMsg);
  if (!pool) return res.status(500).json({ error: "Database not configured" });

  try {
    const { rows } = await pool.query(
      "SELECT id, email, password_hash FROM users WHERE LOWER(email) = $1",
      [email]
    );
    if (!rows.length || !rows[0].password_hash) {
      return res.json(genericMsg);
    }

    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 20 * 60 * 1000);

    await pool.query(
      `UPDATE users
       SET reset_token_hash = $1, reset_token_expires_at = $2
       WHERE id = $3`,
      [tokenHash, expiresAt, rows[0].id]
    );

    const baseUrl = (
      process.env.APP_URL || "https://cine-pulse-web.vercel.app"
    ).replace(/\/$/, "");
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
    return res
      .status(400)
      .json({ error: "Invalid token or password (min 8 chars)." });
  }

  try {
    const tokenHash = hashToken(String(token));
    const { rows } = await pool.query(
      `SELECT id FROM users
       WHERE reset_token_hash = $1
         AND reset_token_expires_at > NOW()`,
      [tokenHash]
    );
    if (!rows.length) {
      return res
        .status(400)
        .json({ error: "Reset link is invalid or expired." });
    }

    const passwordHash = hashPassword(newPassword);

    await pool.query(
      `UPDATE users
       SET password_hash = $1,
           reset_token_hash = NULL,
           reset_token_expires_at = NULL
       WHERE id = $2`,
      [passwordHash, rows[0].id]
    );

    return res.json({ message: "Password updated. You can sign in now." });
  } catch (err) {
    console.error("reset-password error:", err);
    return res.status(500).json({ error: "Could not reset password." });
  }
});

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

    const existing = await pool.query(
      "SELECT id, auth_provider FROM users WHERE LOWER(email) = $1",
      [email]
    );
    if (existing.rows.length > 0) {
      const isGoogle = existing.rows[0].auth_provider === "google";
      return res.status(409).json({
        error: isGoogle
          ? "An account with this email already exists. Please continue with Google."
          : "Email already in use",
      });
    }

    const passwordHash = hashPassword(password);
    const { rows } = await pool.query(
      `INSERT INTO users (name, email, password_hash, auth_provider)
       VALUES ($1, $2, $3, 'local')
       RETURNING id, name, email, avatar_url, created_at`,
      [name, email, passwordHash]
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
      "SELECT id, name, email, password_hash, avatar_url, created_at FROM users WHERE LOWER(email) = $1",
      [email]
    );
    const user = rows[0];
    if (!user) {
      return res.status(401).json({ error: "Invalid email or password" });
    }
    if (!user.password_hash) {
      return res.status(400).json({
        error:
          "This account uses Google Sign-In. Please continue with Google.",
      });
    }
    if (!verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    const token = signToken(user);
    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        avatar_url: user.avatar_url,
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
      "SELECT id, name, email, avatar_url, created_at FROM users WHERE id = $1",
      [req.user.id]
    );
    if (!rows[0]) return res.status(404).json({ error: "User not found" });
    res.json({ user: rows[0] });
  } catch (err) {
    next(err);
  }
});

export default router;