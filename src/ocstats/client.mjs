// oc-stats 客戶端（原生版）：不再 spawn 任何子行程，也沒有第二個 OC 埠。
// 兩種走法都連到 monitor 自己的東西：
//   1. TUI 已啟動 Web 面板時（THUMB_MONITOR_WEB_PORT 有值，由 TUI 先探得可用埠）：
//      直接連 Web 伺服器的埠，其 /api/* 由 Web 行程內的 OC 資料層原生處理。
//   2. TUI 用 --no-web 時：在本行程內起一個 loopback HTTP 入口掛載同一個
//      OC 處理器（只綁 127.0.0.1 探得的可用埠），資料層一樣只初始化一次。

import { createServer } from "node:http";
import { createRequire } from "node:module";

import portutil from "../portutil.cjs";

const require = createRequire(import.meta.url);
const { findFreePort } = portutil;

let basePort = null;
let loopbackServer = null;
let loopbackPromise = null;

/** 等待目標埠的 /api/db-info 可回應（Web 行程或 loopback 都走同一支端點）。 */
async function waitDbInfo(p, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${p}/api/db-info`);
      if (r.ok) return true;
    } catch { /* 還沒起來 */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

/**
 * 確保 OC 資料入口可用（只初始化一次）。
 * 有 THUMB_MONITOR_WEB_PORT 時只等待 Web 行程，不在 TUI 行程重複初始化資料層
 * （避免兩顆行程對同一顆 DB 各掃一輪）；沒有時在本行程起 loopback 原生入口。
 */
export async function ensureServer() {
  if (basePort) return basePort;
  const webPort = parseInt(process.env.THUMB_MONITOR_WEB_PORT || "", 10);
  if (webPort > 0) {
    if (await waitDbInfo(webPort)) {
      basePort = webPort;
      return basePort;
    }
    throw new Error("monitor Web 服務未就緒（埠 " + webPort + "）");
  }
  if (loopbackPromise) return loopbackPromise;
  loopbackPromise = (async () => {
    const ocService = require("./server.js");
    const port = await findFreePort(4900);
    const srv = createServer((req, res) => {
      // --no-web 時 Social 端點由 loopback 原生供應（與 Web 行程同一份 readSocial，
      // 抽在 src/web/social-data.cjs），其餘 /api/* 照舊交給 OC 資料層。
      const u = new URL(req.url || "/", "http://127.0.0.1").pathname;
      if (u === "/api/social") {
        try {
          const snap = require("../web/social-data.cjs").readSocial();
          const body = JSON.stringify({ ok: true, data: snap });
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
          res.end(body);
        } catch (e) {
          res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, error: (e && e.message) || String(e) }));
        }
        return;
      }
      ocService.handleHttpRequest(req, res);
    });
    await new Promise((resolve, reject) => {
      srv.once("error", reject);
      srv.listen(port, "127.0.0.1", resolve);
    });
    loopbackServer = srv;
    basePort = port;
    // 先綁埠再初始化：初始化期間 /api/db-info 已可回應、/api/stats 回 loading。
    ocService.initOcService().catch((e) => {
      console.error(`OC 資料層初始化失敗: ${e && e.message || e}`);
    });
    if (await waitDbInfo(port)) return port;
    throw new Error("OC loopback 服務啟動逾時");
  })();
  try {
    return await loopbackPromise;
  } catch (e) {
    loopbackPromise = null;
    if (loopbackServer) {
      try { loopbackServer.close(); } catch { /* 已關閉 */ }
      loopbackServer = null;
    }
    basePort = null;
    throw e;
  }
}

/** 取 /api/stats?days=N。 */
export async function fetchStats(days = 7) {
  const p = await ensureServer();
  const r = await fetch(`http://127.0.0.1:${p}/api/stats?days=${days}`);
  if (!r.ok) throw new Error(`oc-stats HTTP ${r.status}`);
  return r.json();
}

/** 取 OpenRouter 額度（/api/openrouter-quota）。 */
export async function fetchQuota() {
  const p = await ensureServer();
  const r = await fetch(`http://127.0.0.1:${p}/api/openrouter-quota`);
  if (!r.ok) throw new Error(`oc quota HTTP ${r.status}`);
  return r.json();
}

/** 取報表（含 breakdown/pricing；ready=false 表示還在背景建置）。 */
export async function fetchReport(days = 7) {
  const p = await ensureServer();
  const r = await fetch(`http://127.0.0.1:${p}/api/report?days=${days}`);
  if (!r.ok) throw new Error(`oc report HTTP ${r.status}`);
  return r.json();
}

/** 取 Social（Threads 指標＋跨平台觀看紀錄；Web 行程的 /api/social，--no-web 時走 loopback）。 */
export async function fetchSocial() {
  const p = await ensureServer();
  const r = await fetch(`http://127.0.0.1:${p}/api/social`);
  if (!r.ok) throw new Error(`social HTTP ${r.status}`);
  return r.json();
}

/** 關掉 loopback 入口（Web 行程由 TUI 的 stopWeb 負責，這裡不碰）。 */
export function stopServer() {
  if (loopbackServer) {
    try { loopbackServer.close(); } catch { /* 已關閉 */ }
    loopbackServer = null;
  }
  loopbackPromise = null;
  basePort = null;
}
