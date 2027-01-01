import express from "express";
import cors from "cors";
import "dotenv/config";
import preferencesRouter from "./routes/preferences.js";
import favoritesRouter from "./routes/favorites.js";
import historyRouter from "./routes/history.js";
import watchlistRouter from "./routes/watchlist.js";
import authRouter, { requireAuth } from "./routes/auth.js";
import shareRouter from "./routes/share.js";
import cookieParser from "cookie-parser";

const app = express();

const allowedOrigins = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  process.env.FRONTEND_URL,
]
  .filter(Boolean)
  .map((url) => url.replace(/\/+$/, ""));

  app.use(cookieParser());
  
app.set("trust proxy", 1);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

app.use(express.json());
app.use("/api/share", shareRouter);
app.use("/api/auth", authRouter);
app.use("/api/watchlist", requireAuth, watchlistRouter);
app.use("/api/favorites", requireAuth, favoritesRouter);
app.use("/api/history", requireAuth, historyRouter);
app.use("/api/preferences", requireAuth, preferencesRouter);

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
