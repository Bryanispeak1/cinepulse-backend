import fs from "node:fs/promises";
import path from "node:path";

const DATA_DIR = path.resolve("data");

function getFilePath(name) {
  return path.join(DATA_DIR, `${name}.json`);
}

async function ensureFile(name, fallbackData) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const filePath = getFilePath(name);

  try {
    await fs.access(filePath);
  } catch {
    await fs.writeFile(filePath, JSON.stringify(fallbackData, null, 2), "utf8");
  }

  return filePath;
}

export async function readJson(name, fallbackData) {
  const filePath = await ensureFile(name, fallbackData);
  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw);
}

export async function writeJson(name, data) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(getFilePath(name), JSON.stringify(data, null, 2), "utf8");
}

// Keep existing watchlist helpers working
export async function readWatchlist() {
  const data = await readJson("watchlist", { items: [] });
  return Array.isArray(data.items) ? data.items : [];
}

export async function writeWatchlist(items) {
  await writeJson("watchlist", { items });
}
