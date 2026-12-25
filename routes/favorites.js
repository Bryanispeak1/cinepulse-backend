import { Router } from "express";
import { readJson, writeJson } from "../data/store.js";

const router = Router();
const key = `${req.user.id}:watchlist`;
const data = await readJson(key, { items: [] });

// GET /api/favorites
router.get("/", async (req, res, next) => {
  try {
    const data = await readJson("favorites", { items: [] });
    res.json({ items: Array.isArray(data.items) ? data.items : [] });
  } catch (err) {
    next(err);
  }
});

// POST /api/favorites
router.post("/", async (req, res, next) => {
  try {
    const { movieId, title, posterPath = null, releaseDate = null } = req.body;

    if (!movieId || !title) {
      return res.status(400).json({ error: "movieId and title are required" });
    }

    const data = await readJson("favorites", { items: [] });
    const items = Array.isArray(data.items) ? data.items : [];

    if (items.some((item) => String(item.movieId) === String(movieId))) {
      return res.status(409).json({ error: "Movie already in favorites" });
    }

    const entry = {
      movieId: String(movieId),
      title,
      posterPath,
      releaseDate,
      addedAt: new Date().toISOString(),
    };

    items.push(entry);
    await writeJson("favorites", { items });
    res.status(201).json({ item: entry });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/favorites/:movieId
router.delete("/:movieId", async (req, res, next) => {
  try {
    const { movieId } = req.params;
    const data = await readJson("favorites", { items: [] });
    const items = Array.isArray(data.items) ? data.items : [];
    const nextItems = items.filter(
      (item) => String(item.movieId) !== String(movieId),
    );

    if (nextItems.length === items.length) {
      return res.status(404).json({ error: "Movie not found in favorites" });
    }

    await writeJson("favorites", { items: nextItems });
    res.json({ deleted: true, movieId });
  } catch (err) {
    next(err);
  }
});

export default router;
