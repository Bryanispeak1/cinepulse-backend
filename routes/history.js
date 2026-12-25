import { Router } from "express";
import { readJson, writeJson } from "../data/store.js";

const router = Router();
const MAX_HISTORY = 20;
const key = `${req.user.id}:watchlist`;
const data = await readJson(key, { items: [] });
// GET /api/history
router.get("/", async (req, res, next) => {
  try {
    const data = await readJson("history", { items: [] });
    res.json({ items: Array.isArray(data.items) ? data.items : [] });
  } catch (err) {
    next(err);
  }
});

// POST /api/history
router.post("/", async (req, res, next) => {
  try {
    const { movieId, title, posterPath = null, mediaType = "movie" } = req.body;

    if (!movieId || !title) {
      return res.status(400).json({ error: "movieId and title are required" });
    }

    const data = await readJson("history", { items: [] });
    const items = Array.isArray(data.items) ? data.items : [];

    // Remove older entry so it moves to the front
    const filtered = items.filter(
      (item) => String(item.movieId) !== String(movieId),
    );
    const entry = {
      movieId: String(movieId),
      title,
      posterPath,
      mediaType,
      watchedAt: new Date().toISOString(),
    };

    const nextItems = [entry, ...filtered].slice(0, MAX_HISTORY);
    await writeJson("history", { items: nextItems });
    res.status(201).json({ item: entry });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/history/:movieId (remove single item)
router.delete("/:movieId", async (req, res, next) => {
  try {
    const { movieId } = req.params;
    const data = await readJson("history", { items: [] });
    const items = Array.isArray(data.items) ? data.items : [];
    const nextItems = items.filter(
      (item) => String(item.movieId) !== String(movieId),
    );

    if (nextItems.length === items.length) {
      return res.status(404).json({ error: "Item not found in history" });
    }

    await writeJson("history", { items: nextItems });
    res.json({ deleted: true, movieId });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/history (clear all)
router.delete("/", async (req, res, next) => {
  try {
    await writeJson("history", { items: [] });
    res.json({ cleared: true });
  } catch (err) {
    next(err);
  }
});

export default router;
