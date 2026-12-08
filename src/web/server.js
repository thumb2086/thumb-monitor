"use strict";

/**
 * thumb-monitor 統一 Web 伺服器（零框架 http）。
 *
 * 路由：
 *   GET /                     三合一前端（Mining / Trading / OC Stats 三區塊）
 *   GET /api/mining           挖礦快照（直連資料層）
 *   GET /api/trading          交易快照（Hyperliquid + Solana）
 *   GET /api/ocstats?days=N   OC Stats（代理到內嵌 oc-stats 子服務）
 *   /api/stats /api/report …  直接代理給 oc-stats 子服務（相容原前端）
 *
 * 內嵌 oc-stats 子服務以子行程跑（掃描需 worker），本服務只做路由與前端。
 */

const http = require("http");
const path = require("path");
const fs = require("fs");
const { spawn } = require("node:child_process");

const { fetchMining } = require("../mining/data.cjs");

const PORT = parseInt(process.env.THUMB_MONITOR_PORT || process.env.OC_PORT || "4868", 10);
const OC_PORT = parseInt(process.env.THUMB_MONITOR_OC_PORT || "", 10) || PORT + 1; // TUI 內嵌模式與 Web 共用同一個 OC 子服務（由本 server spawn）
const HERE = __dirname;
const OC_DIR = path.join(HERE, "..", "ocstats");
const INDEX = path.join(HERE, "..", "..", "web", "index.html");
const STATIC = path.join(HERE, "..", "..", "web");
// 首頁供應時把 __VERSION__ 換成實際版本號，避免前端寫死版本在發版後漂移
const VERSION = require("../../package.json").version;

let ocChild = null;

let ocRespawnDelay = 2000;

// 子服務退出時自動重啟（退避避免當機循環狂重生），
// 長時間開啟也不會因為子服務陣亡而整頁 OC 掛掉。
function startOc() {
  if (ocChild) return;
  const child = spawn(process.execPath, [path.join(OC_DIR, "server.js")], {
    env: { ...process.env, OC_PORT: String(OC_PORT) },
    stdio: "ignore",
    windowsHide: true,
  });
  ocChild = child;
  child.on("error", () => {});
  child.on("exit", () => {
    if (ocChild === child) ocChild = null;
    const d = ocRespawnDelay;
    ocRespawnDelay = Math.min(ocRespawnDelay * 2, 30000);
    const t = setTimeout(() => startOc(), d);
    if (t.unref) t.unref();
  });
  // 活過 60 秒就重置退避
  const alive = setTimeout(() => { if (ocChild === child) ocRespawnDelay = 2000; }, 60000);
  if (alive.unref) alive.unref();
}

function proxyOc(req, res, u) {
  if (!ocChild) startOc();
  const target = `http://127.0.0.1:${OC_PORT}${u}`;
  const preq = http.request(target, { method: "GET", headers: { "accept-encoding": "identity" } }, (pres) => {
    res.writeHead(pres.statusCode || 502, pres.headers);
    pres.pipe(res);
  });
  preq.setTimeout(20000, () => preq.destroy(new Error("oc-stats 逾時")));
  preq.on("error", () => {
    if (res.headersSent) { res.destroy(); return; }
    res.writeHead(502, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: "oc-stats 子服務未就緒" }));
  });
  preq.end();
}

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

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url || "/", `http://127.0.0.1:${PORT}`).pathname;

  if (u === "/" ) return serveStatic(res, INDEX, true);
  if (u === "/app.js" || u === "/style.css") return serveStatic(res, path.join(STATIC, u.slice(1)));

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

  if (u === "/api/ocstats") {
    const q = new URL(req.url, "http://x").searchParams;
    return proxyOc(req, res, `/api/stats?days=${q.get("days") || "7"}`);
  }

  // 其餘 /api/* 直接代理給 oc-stats（相容原 opencode-statboard 前端/工具）
  if (u.startsWith("/api/")) return proxyOc(req, res, req.url);

  res.writeHead(404);
  res.end("Not Found");
});

startOc();

// 預熱上游連線（TLS／連線池）：伺服器剛啟動時先各打一輪，
// 使用者第一次開頁面就不必等冷連線；失敗不影響服務。
function warmup() {
  import("../trading/api.mjs").then((m) => m.fetchAll({})).catch(() => {});
  try { require("../mining/data.cjs").fetchMining({}).catch(() => {}); } catch (_) {}
}
warmup();

server.listen(PORT, () => {
  console.log(`thumb-monitor web → http://127.0.0.1:${PORT}  (oc-stats 子服務 :${OC_PORT})`);
});

function shutdown() {
  if (ocChild) try { ocChild.kill(); } catch (_) {}
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 3000);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);