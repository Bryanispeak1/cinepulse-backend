import express from "express";
import cors from "cors";
import "dotenv/config";
import preferencesRouter from "./routes/preferences.js";
import favoritesRouter from "./routes/favorites.js";
import historyRouter from "./routes/history.js";
import authRouter, { requireAuth } from "./routes/auth.js";

app.use("/api/auth", authRouter);
app.use("/api/watchlist", requireAuth, watchlistRouter);
app.use("/api/favorites", requireAuth, favoritesRouter);
app.use("/api/history", requireAuth, historyRouter);
app.use("/api/preferences", requireAuth, preferencesRouter);

const app = express();
const PORT = process.env.PORT || 4000;

const allowedOrigins = (
  process.env.CORS_ORIGINS || "http://localhost:5173,http://localhost:3000"
)
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      // Allow non-browser tools (curl, Thunder Client, mobile/native requests without Origin)
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error("Not allowed by CORS"));
    },
  }),
);
app.use(express.json());
import watchlistRouter from "./routes/watchlist.js";
app.use("/api/watchlist", watchlistRouter);
app.use("/api/preferences", preferencesRouter);
app.use("/api/favorites", favoritesRouter);
app.use("/api/history", historyRouter);

app.get("/api/health", (req, res) => {
  res.json({ ok: true, service: "cinepulse-backend" });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
