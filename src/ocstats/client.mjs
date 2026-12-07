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
export async function ensureServer() {
  if (child && port) return port;
  port = pickPort();
  child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, OC_PORT: String(port) },
    stdio: "ignore",
    windowsHide: true,
  });
  child.on("error", () => {});
  child.on("exit", () => {
    child = null;
    port = null;
  });

  // 等 /api/db-info 回應（最輕量、不觸發掃描）
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/db-info`);
      if (r.ok) return port;
    } catch {
      /* 還沒起來 */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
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