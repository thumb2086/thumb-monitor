"use strict";

/**
 * thumb-monitor 統一 Web 伺服器（零框架 http，單埠）。
 *
 * 路由：
 *   GET /                     三合一前端（Mining / Trading / OC Stats 三區塊）
 *   GET /api/mining           挖礦快照（直連資料層）
 *   GET /api/trading          交易快照（Vest Funded + Hyperliquid + Solana）
 *   GET /api/ocstats?days=N   OC Stats（原生呼叫內嵌 OC 資料層）
 *   /api/stats /api/report …  其餘 OC 端點同樣原生掛載（相容舊 oc-stats 前端）
 *
 * OC 不再是另起的子服務行程：本 server 直接 require ../ocstats/server.js
 * 的 handleHttpRequest 處理其 /api/* 路由，並以 initOcService 做資料層預熱。
 * 好處是全程只有一個對外埠，不再有「Web 埠 +1 被系統保留」的死結。
 *
 * 埠偏好 24868（舊預設 4868 位於 Hyper-V 常保留的 4847–4946 範圍內，故改用 24868），
 * 綁定失敗（EADDRINUSE/EACCES，Windows 保留範圍回 EACCES）時自動往後找可用埠，
 * 並在啟動訊息印出實際網址。只綁 127.0.0.1（文件與預設用法都是本機存取）。
 */

const http = require("http");
const path = require("path");
const fs = require("fs");

const { fetchMining } = require("../mining/data.cjs");
const ocService = require("../ocstats/server.js");

const PORT = parseInt(process.env.THUMB_MONITOR_PORT || process.env.OC_PORT || "24868", 10);
let actualPort = PORT;
const HERE = __dirname;
const INDEX = path.join(HERE, "..", "..", "web", "index.html");
const STATIC = path.join(HERE, "..", "..", "web");
// 首頁供應時把 __VERSION__ 換成實際版本號，避免前端寫死版本在發版後漂移
const VERSION = require("../../package.json").version;

function sendJson(res, data, status = 200) {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };

// 短 TTL 快取：前端 10 秒刷新一輪、多分頁同時開時只打一次上游（失敗不快取）
const apiCache = new Map();
function cachedApi(key, ttlMs, producer) {
  const hit = apiCache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.promise;
  const promise = (async () => producer())();
  apiCache.set(key, { at: Date.now(), promise });
  promise.catch(() => apiCache.delete(key));
  return promise;
}

function serveStatic(res, file, isIndex = false) {
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(isIndex ? data.toString("utf8").replaceAll("__VERSION__", VERSION) : data);
  });
}

// ── Social：Threads 指標 + 跨平台觀看紀錄 ──────────────────────────────
// 資料由 tools/social 的 Python 同步器寫入 .work/social/*.db（每 10 分鐘），
// 這裡只做唯讀查詢；DB 不存在時回傳空結構讓前端顯示空狀態，不報錯。
// 查詢邏輯抽在 src/web/social-data.cjs：Web 行程與 TUI --no-web 的 loopback 共用同一份。
const { readSocial } = require("./social-data.cjs");

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url || "/", `http://127.0.0.1:${actualPort}`).pathname;

  if (u === "/") return serveStatic(res, INDEX, true);
  if (u === "/app.js" || u === "/style.css") return serveStatic(res, path.join(STATIC, u.slice(1)));
  // favicon 交給 OC 處理器（內嵌小圖），避免瀏覽器自動請求時 console 報 404
  if (u === "/favicon.ico") return ocService.handleHttpRequest(req, res);

  if (u === "/api/mining") {
    try {
      const q = new URL(req.url, "http://x").searchParams;
      const snap = await cachedApi("mining:" + req.url, 5000, () => fetchMining({
        demo: q.get("demo") === "1",
        coin: q.get("coin") || undefined,
        threshold: q.get("threshold") ? parseFloat(q.get("threshold")) : undefined,
      }));
      return sendJson(res, { ok: true, data: snap });
    } catch (e) {
      return sendJson(res, { ok: false, error: e.message }, 500);
    }
  }

  if (u === "/api/trading") {
    try {
      const q = new URL(req.url, "http://x").searchParams;
      const snap = await cachedApi("trading:" + req.url, 5000, async () => {
        const mod = await import("../trading/api.mjs");
        return mod.fetchAll({ hl: q.get("hl") || undefined, sol: q.get("sol") || undefined });
      });
      return sendJson(res, { ok: true, data: snap });
    } catch (e) {
      return sendJson(res, { ok: false, error: e.message }, 500);
    }
  }

  // 即時報價：Vest 公開 exchangeInfo（免授權唯讀）→ symbol/displaySymbol/短名 → lastMid.price。
  // 前端 5 秒輪詢、伺服器端再快取 5 秒，畫面價格與未實現損益共用同一來源。
  if (u === "/api/mids") {
    try {
      const snap = await cachedApi("mids", 5000, async () => {
        const r = await fetch("https://api-gateway.hz.vestmarkets.com/v3/exchangeInfo", { headers: { "User-Agent": "Mozilla/5.0" } });
        if (!r.ok) throw new Error("HTTP " + r.status);
        const j = await r.json();
        const out = {};
        const put = (k, v) => { if (k && v !== undefined && v !== null && v !== "") out[String(k).toUpperCase()] = String(v); };
        for (const s of (Array.isArray(j.symbols) ? j.symbols : [])) {
          const price = s && s.lastMid ? s.lastMid.price : undefined;
          if (price === undefined || price === null || price === "") continue;
          const disp = String(s.displaySymbol || "").toUpperCase();
          const sym = String(s.symbol || "").toUpperCase();
          put(disp, price); put(sym, price);
          put(disp.replace(/-USD-PERP$/, "").replace(/-PERP$/, ""), price);
          put(sym.replace(/-USD-PERP$/, "").replace(/-PERP$/, ""), price);
          put(disp.replace(/[^A-Z0-9]/g, ""), price);
          put(sym.replace(/[^A-Z0-9]/g, ""), price);
          put(disp.replace(/-PERP$/, "").replace(/-USD$/, ""), price);
        }
        out.ts = Date.now();
        return out;
      });
      return sendJson(res, snap);
    } catch (e) {
      return sendJson(res, { error: e.message }, 502);
    }
  }

  // K 線代理：加密貨幣走 Hyperliquid 主站；Vest 股票/商品（AAPL-PERP、GOLD-PERP 等）在主站
  // 無此幣種時改走 HL xyz dex 備援。全部失敗回空陣列（HTTP 200），前端以即時報價畫平線退回。
  if (u === "/api/candles") {
    const q = new URL(req.url, "http://x").searchParams;
    try {
      const rows = await cachedApi("candles:" + req.url, 15000, async () => {
        const raw = String(q.get("coin") || "ETH").toUpperCase().trim();
        const interval = q.get("interval") || "15m";
        const end = Date.now();
        const bareOf = (x) => {
          let t = String(x || "").toUpperCase().trim().replace(/-USD-PERP$/, "").replace(/-PERP$/, "").replace(/[^A-Z0-9]/g, "");
          if (t.endsWith("USDC")) t = t.slice(0, -4);
          return t || "ETH";
        };
        const XYZ_MAP = { AAPL: "xyz:AAPL", GOLD: "xyz:GOLD", GC: "xyz:GOLD", BRENT: "xyz:BRENTOIL", BZ: "xyz:BRENTOIL", BRENTOIL: "xyz:BRENTOIL", WTI: "xyz:CL", CL: "xyz:CL" };
        const candidates = [];
        if (raw.includes(":")) candidates.push(raw);
        else {
          const bare = bareOf(raw);
          candidates.push(bare);
          const xyz = XYZ_MAP[bare] || "xyz:" + bare;
          if (!candidates.includes(xyz)) candidates.push(xyz);
        }
        for (const coin of candidates) {
          try {
            const r = await fetch("https://api.hyperliquid.xyz/info", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ type: "candleSnapshot", req: { coin, interval, startTime: end - 12 * 3600 * 1000, endTime: end } }),
            });
            if (!r.ok) continue;
            const j = await r.json();
            if (Array.isArray(j) && j.length) return j.slice(-48);
          } catch (_) { /* 換下一個候選 */ }
        }
        return [];
      });
      return sendJson(res, rows);
    } catch (e) {
      return sendJson(res, [], 200);
    }
  }

  if (u === "/api/social") {
    try {
      const snap = await cachedApi("social", 5000, () => readSocial());
      return sendJson(res, { ok: true, data: snap });
    } catch (e) {
      return sendJson(res, { ok: false, error: e.message }, 500);
    }
  }

  if (u === "/api/ocstats") {
    const q = new URL(req.url, "http://x").searchParams;
    req.url = `/api/stats?days=${q.get("days") || "7"}`;
    return ocService.handleHttpRequest(req, res);
  }

  // 其餘 /api/* 全部原生交給 OC 資料層（stats/report/db-info/quota/backups…）
  if (u.startsWith("/api/")) return ocService.handleHttpRequest(req, res);

  res.writeHead(404);
  res.end("Not Found");
});

/** 綁定單一埠：成功 resolve 埠號，失敗以錯誤碼 reject（不啟動伺服器）。 */
function listenOnce(port) {
  return new Promise((resolve, reject) => {
    const onError = (e) => { cleanup(); reject(e); };
    const onListening = () => { cleanup(); resolve(port); };
    const cleanup = () => {
      server.removeListener("error", onError);
      server.removeListener("listening", onListening);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, "127.0.0.1");
  });
}

/**
 * 從偏好埠開始往後綁：被占用（EADDRINUSE）或被系統保留（EACCES）
 * 都跳下一個，直到成功或試滿上限。網路本身的其他錯誤直接往上拋。
 */
async function listenWithFallback(preferred, maxTries = 500) {
  let lastErr = null;
  for (let i = 0; i < maxTries; i++) {
    const p = preferred + i;
    if (p > 65535) break;
    try {
      return await listenOnce(p);
    } catch (e) {
      lastErr = e;
      if (e.code !== "EADDRINUSE" && e.code !== "EACCES") throw e;
    }
  }
  throw lastErr || new Error(`找不到可用埠（自 ${preferred} 起試了 ${maxTries} 個）`);
}

async function start() {
  actualPort = await listenWithFallback(PORT);
  const note = actualPort !== PORT ? `（偏好埠 ${PORT} 不可用，已自動改用 ${actualPort}）` : "";
  console.log(`thumb-monitor web → http://127.0.0.1:${actualPort} ${note}`);
}

start().catch((e) => {
  console.error(`Web 伺服器啟動失敗: ${e && e.message || e}`);
  process.exit(1);
});

// OC 資料層背景初始化：綁埠後立刻開始，初始化期間 /api/stats 由處理器
// 回 loading 狀態與快取資料，不會等掃描完才開始服務。
ocService.initOcService().catch((e) => {
  console.error(`OC 資料層初始化失敗: ${e && e.message || e}`);
});

// 預熱上游連線（TLS／連線池）：伺服器剛啟動時先各打一輪，
// 使用者第一次開頁面就不必等冷連線；失敗不影響服務。
function warmup() {
  import("../trading/api.mjs").then((m) => m.fetchAll({})).catch(() => {});
  try { require("../mining/data.cjs").fetchMining({}).catch(() => {}); } catch (_) {}
}
warmup();

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 3000);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
