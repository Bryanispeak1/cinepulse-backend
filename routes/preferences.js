import { Router } from "express";
import { readJson, writeJson } from "../data/store.js";

const router = Router();
const DEFAULT_PREFS = {
  festiveMode: true,
  holidayFilter: "all",
  updatedAt: null,
};

// GET /api/preferences
router.get("/", async (req, res, next) => {
  try {
    const prefs = await readJson("preferences", DEFAULT_PREFS);
    res.json(prefs);
  } catch (err) {
    next(err);
  }
  function getPreferencesKey(req) {
    const userId = req.user?.id ?? "guest";
    return `${userId}:preferences`;
  }
});

// PUT /api/preferences
router.put("/", async (req, res, next) => {
  try {
    const current = await readJson("preferences", DEFAULT_PREFS);
    const { festiveMode, holidayFilter } = req.body;

    const updated = {
      ...current,
      ...(typeof festiveMode === "boolean" ? { festiveMode } : {}),
      ...(typeof holidayFilter === "string" ? { holidayFilter } : {}),
      updatedAt: new Date().toISOString(),
    };

    await writeJson("preferences", updated);
    res.json(updated);
  } catch (err) {
    next(err);
  }
  function getPreferencesKey(req) {
    const userId = req.user?.id ?? "guest";
    return `${userId}:preferences`;
  }
});

export default router;
