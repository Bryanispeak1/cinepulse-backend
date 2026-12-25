import { Router } from "express";
import { readWatchlist, writeWatchlist } from "../data/store.js";

const router = Router();
const key = `${req.user.id}:watchlist`;
const data = await readJson(key, { items: [] });

// Temporary in-memory store (resets when server restarts)
let watchlist = [];

// GET /api/watchlist
router.get("/", async (req, res, next) => {
  try {
    const items = await readWatchlist();
    res.json({ items });
  } catch (error) {
    next(error);
  }
});

// POST /api/watchlist
router.post("/", async (req, res, next) => {
  try {
    const { movieId, title, posterPath = null, rating = null } = req.body;

    if (!movieId || !title) {
      return res.status(400).json({ error: "movieId and title are required" });
    }

    const items = await readWatchlist();
    const exists = items.some(
      (item) => String(item.movieId) === String(movieId),
    );
    if (exists) {
      return res.status(409).json({ error: "Movie already in watchlist" });
    }

    const entry = {
      movieId: String(movieId),
      title,
      posterPath,
      rating,
      addedAt: new Date().toISOString(),
    };

    items.push(entry);
    await writeWatchlist(items);
    res.status(201).json({ item: entry });
  } catch (err) {
    next(err);
  }
});

// PUT /api/watchlist/:movieId
router.put("/:movieId", async (req, res, next) => {
  try {
    const { movieId } = req.params;
    const items = await readWatchlist();
    const index = items.findIndex(
      (item) => String(item.movieId) === String(movieId),
    );

    if (index === -1) {
      return res.status(404).json({ error: "Movie not found in watchlist" });
    }

    const { title, posterPath, rating } = req.body;
    items[index] = {
      ...items[index],
      ...(title !== undefined ? { title } : {}),
      ...(posterPath !== undefined ? { posterPath } : {}),
      ...(rating !== undefined ? { rating } : {}),
      updatedAt: new Date().toISOString(),
    };

    await writeWatchlist(items);
    res.json({ item: items[index] });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/watchlist/:movieId
router.delete("/:movieId", async (req, res, next) => {
  try {
    const { movieId } = req.params;
    const items = await readWatchlist();
    const nextItems = items.filter(
      (item) => String(item.movieId) !== String(movieId),
    );

    if (nextItems.length === items.length) {
      return res.status(404).json({ error: "Movie not found in watchlist" });
    }

    await writeWatchlist(nextItems);
    res.json({ deleted: true, movieId });
  } catch (err) {
    next(err);
  }
});

export default router;
