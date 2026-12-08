// oc-stats 客戶端：確保內嵌的 oc-stats 服務在跑，並向它要 /api/stats。
// 挖礦/交易直連資料層；OC Stats 走 HTTP（掃描需 worker，放在子行程裡跑）。

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, "server.js");

let child = null;
let port = null;

function pickPort() {
  return 4900 + Math.floor(Math.random() * 90); // 4900–4989 避免撞 4868
}

/** 啟動 oc-stats 子行程（只一次），等它開始回應。 */
async function waitDbInfo(p, timeoutMs = 15000) {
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
 * 確保共用的 oc-stats 子服務在跑（只一次）。
 * THUMB_MONITOR_OC_PORT 有設時用那個 port；THUMB_MONITOR_OC_EXTERNAL=1 表示子服務由 Web server 持有，
 * 這裡只連線等待、不 spawn 第二個（舊寫法 TUI 與 Web 各 spawn 一個、兩顆程序同時全量掃同一顆 DB）。
 */
export async function ensureServer() {
  if (child && port) return port;
  const envPort = parseInt(process.env.THUMB_MONITOR_OC_PORT || "", 10);
  if (envPort > 0 && process.env.THUMB_MONITOR_OC_EXTERNAL === "1") {
    port = envPort;
    if (await waitDbInfo(port)) return port;
    throw new Error("oc-stats 服務未就緒（共用連接埠 " + port + "）");
  }
  port = envPort > 0 ? envPort : pickPort();
  const proc = spawn(process.execPath, [SERVER], {
    env: { ...process.env, OC_PORT: String(port) },
    stdio: "ignore",
    windowsHide: true,
  });
  child = proc;
  proc.on("error", () => {});
  proc.on("exit", () => {
    if (child === proc) { child = null; port = null; }
  });
  if (await waitDbInfo(port, 8000)) return port;
  throw new Error("oc-stats 服務啟動逾時");
}

/** 取 /api/stats?days=N。 */
export async function fetchStats(days = 7) {
  const p = await ensureServer();
  const r = await fetch(`http://127.0.0.1:${p}/api/stats?days=${days}`);
  if (!r.ok) throw new Error(`oc-stats HTTP ${r.status}`);
  return r.json();
}

/** 取 OpenRouter 額度（子服務 /api/openrouter-quota）。 */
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

/** 關掉子行程（TUI 離開時呼叫）。 */
export function stopServer() {
  if (child) {
    try {
      child.kill();
    } catch {
      /* 已退出 */
    }
  }
  child = null;
  port = null;
}