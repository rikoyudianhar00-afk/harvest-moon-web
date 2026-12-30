// Fungsi serverless Vercel: proxy ke API publik GameBanana (apiv11) untuk mod
// Harvest Moon. Menghindari CORS, memakai cache, dan tidak melakukan scrape,
// login, atau melewati CAPTCHA. Unduhan tetap lewat halaman resmi GameBanana.

const GB_BASE = "https://gamebanana.com/apiv11";
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_MODS = 12;
const SEARCH_URL = "https://gamebanana.com/search?_sSearchString=Harvest%20Moon%20Back%20to%20Nature&_sModelName=Mod";
const UA = "harvest-moon-web/1.0 (static fan player; GameBanana apiv11 proxy)";

let cache = { at: 0, data: null };

export function stripHtml(text, limit = 220) {
  const plain = String(text || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= limit) return plain;
  return plain.slice(0, limit - 1).trimEnd() + "…";
}

export function normalizeMod(record, profile) {
  const game = (profile && profile._aGame) || record._aGame || {};
  const category = (profile && profile._aRootCategory) || record._aRootCategory || {};
  const submitter = (profile && profile._aSubmitter) || record._aSubmitter || {};
  const id = Number(record._idRow || profile?._idRow || 0);
  const profileUrl = record._sProfileUrl || profile?._sProfileUrl || `https://gamebanana.com/mods/${id}`;
  return {
    id,
    name: record._sName || profile?._sName || "(tanpa nama)",
    author: submitter._sName || "Anonim",
    category: category._sName || "Lainnya",
    game: game._sName || "",
    gameUrl: game._sProfileUrl || "",
    description: stripHtml(profile?._sText || record._sText || ""),
    profileUrl,
    downloadUrl: profileUrl,
    hasFiles: record._bHasFiles !== false,
    dateAdded: Number(record._tsDateAdded || 0) * 1000 || null,
  };
}

async function gbFetch(path, fetchImpl, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(GB_BASE + path, {
      headers: { Accept: "application/json", "User-Agent": UA },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`GameBanana API membalas ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ambil daftar mod Harvest Moon dari GameBanana.
 * GameBanana belum punya halaman khusus Harvest Moon: Back to Nature (PS1),
 * jadi daftar diambil dari game Harvest Moon yang ada di GameBanana.
 */
export async function fetchGameBananaData(options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const gamesRes = await gbFetch("/Util/Game/NameMatch?_sName=Harvest%20Moon", fetchImpl);
  const games = (gamesRes._aRecords || [])
    .filter((g) => /harvest moon/i.test(g._sName || ""))
    .map((g) => ({ id: g._idRow, name: g._sName, profileUrl: g._sProfileUrl }));

  const dedicated = games.find((g) => /back to nature/i.test(g.name)) || null;
  const targets = dedicated ? [dedicated] : games.slice(0, 4);

  const modLists = await Promise.all(
    targets.map(async (game) => {
      try {
        const res = await gbFetch(
          `/Mod/Index?_aFilters%5BGeneric_Game%5D=${encodeURIComponent(game.id)}&_nPage=1&_nPerpage=20`,
          fetchImpl,
        );
        return { game, records: (res._aRecords || []).filter((r) => r._sModelName === "Mod" || r._idRow) };
      } catch {
        return { game, records: [] };
      }
    }),
  );

  const seen = new Set();
  const records = [];
  for (const list of modLists) {
    for (const rec of list.records) {
      const id = Number(rec._idRow);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      records.push({ rec, game: list.game });
    }
  }

  const selected = records.slice(0, MAX_MODS);
  const mods = await Promise.all(
    selected.map(async ({ rec, game }) => {
      let profile = null;
      try {
        profile = await gbFetch(`/Mod/${encodeURIComponent(rec._idRow)}/ProfilePage`, fetchImpl);
      } catch {
        profile = null;
      }
      const mod = normalizeMod({ ...rec, _aGame: rec._aGame || { _idRow: game.id, _sName: game.name, _sProfileUrl: game.profileUrl } }, profile);
      return mod;
    }),
  );

  return {
    ok: true,
    source: "GameBanana apiv11",
    dedicatedGamePage: !!dedicated,
    note: dedicated
      ? "Daftar mod dari halaman game Harvest Moon: Back to Nature di GameBanana."
      : "GameBanana belum punya halaman khusus Harvest Moon: Back to Nature (PS1). Daftar ini diambil dari game Harvest Moon yang tersedia di GameBanana; unduhan tetap lewat halaman resmi GameBanana.",
    games: targets.map((g) => {
      const list = modLists.find((l) => l.game.id === g.id);
      return { ...g, modCount: list ? list.records.length : 0 };
    }),
    mods,
    searchUrl: SEARCH_URL,
    fetchedAt: Date.now(),
  };
}

function cacheIsFresh() {
  return cache.data && Date.now() - cache.at < CACHE_TTL_MS;
}

/** Handler Vercel: GET /api/gamebanana (opsional ?refresh=1). */
export default async function handler(req, res) {
  if (req.method && req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.setHeader("allow", "GET");
    res.end(JSON.stringify({ ok: false, error: "Metode tidak didukung.", searchUrl: SEARCH_URL }));
    return;
  }
  const url = new URL(req.url || "/api/gamebanana", "https://localhost");
  const refresh = url.searchParams.get("refresh") === "1";

  if (!refresh && cacheIsFresh()) {
    res.statusCode = 200;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.setHeader("cache-control", "public, s-maxage=600, stale-while-revalidate=86400");
    res.setHeader("x-cache", "HIT");
    res.end(JSON.stringify(cache.data));
    return;
  }

  try {
    const data = await fetchGameBananaData();
    if (refresh) data.fetchedAt = Date.now();
    cache = { at: Date.now(), data };
    res.statusCode = 200;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.setHeader("cache-control", "public, s-maxage=600, stale-while-revalidate=86400");
    res.setHeader("x-cache", "MISS");
    res.end(JSON.stringify(data));
  } catch (error) {
    res.statusCode = 502;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.setHeader("cache-control", "no-store");
    res.end(
      JSON.stringify({
        ok: false,
        error: "Gagal mengambil data dari GameBanana: " + (error.message || String(error)),
        searchUrl: SEARCH_URL,
      }),
    );
  }
}
