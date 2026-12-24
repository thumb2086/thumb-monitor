"use strict";

/**
 * minmon MCP 伺服器（stdio）：把 Mining / Trading / ML 排行榜 / OC Stats 資料
 * 直接暴露成 MCP 工具，agent 不必透過 shell 也能取得同一份資料。
 *
 * 協議：JSON-RPC 2.0，每行一個訊息（MCP stdio transport）。
 * 啟動：minmon mcp（OpenCode 設定以 local MCP 伺服器註冊）。
 * stdout 只保留協議訊息；任何 console.log 都改寫到 stderr，避免污染通道。
 */

const PROTOCOL_VERSION = "2025-06-18";
const MAX_TEXT = 200000;

const TOOLS = [
  {
    name: "mining_snapshot",
    description: "挖礦快照：GPU、礦機算力、Pearl 網路、unMineable 餘額/出金門檻與各幣出金預估（ETA）。",
    inputSchema: {
      type: "object",
      properties: {
        coin: { type: "string", description: "主幣（預設設定檔內的幣）" },
        demo: { type: "boolean", description: "用示範資料（不需 GPU/憑證）" },
      },
    },
  },
  {
    name: "trading_snapshot",
    description: "交易快照：Vest Funded + Hyperliquid + Solana 現貨 + ML 排行榜，一次回全部（JSON）。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "mllab_leaderboard",
    description: "ML 排行榜：ml_lab 各變體（設定×紙上帳戶）與 CHAMPION 正式帳戶，按權益排序，<30 筆平倉標樣本不足。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "oc_stats",
    description: "OC Stats：opencode 用量/花費/模型排行摘要（sessions、messages、cost、tokens、cache、每日趨勢）。",
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "number", description: "天數：1/7/30/90，-1 = 全部（預設 7）" },
      },
    },
  },
  {
    name: "oc_report",
    description: "OC Stats 完整報表（含 breakdown 與 pricing；ready=false 表示背景仍在建置）。",
    inputSchema: {
      type: "object",
      properties: { days: { type: "number", description: "天數（預設 7，-1 = 全部）" } },
    },
  },
  {
    name: "oc_quota",
    description: "OpenRouter 額度：帳戶使用量、剩餘額度與免費模型次數。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "web_status",
    description: "minmon Web 面板是否在跑，以及它的網址（預設 http://127.0.0.1:24868/）。",
    inputSchema: { type: "object", properties: {} },
  },
];

function daysOf(args) {
  const d = Number(args && args.days);
  return Number.isFinite(d) ? d : 7;
}

/** Web 面板在跑時直接複用它的 OC 端點（資料層已在 Web 行程掃過），
 *  避免在 MCP 行程內另起 loopback OC 入口、再對同一顆 DB 重掃一次。
 *  探測不到 Web 才回 null，讓呼叫方退回 client.mjs 的 loopback 走法。 */
async function ocViaWeb(path) {
  const port = parseInt(process.env.THUMB_MONITOR_WEB_PORT || "24868", 10) || 24868;
  let probe;
  try {
    probe = await fetch(`http://127.0.0.1:${port}/api/db-info`, { signal: AbortSignal.timeout(2000) });
  } catch (_) {
    return null;
  }
  if (!probe.ok) return null;
  // Web 在跑：直接用它的端點；失敗就把錯誤丟出去，不退回（退回會另掃一次 DB）
  const r = await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`oc web HTTP ${r.status}`);
  return await r.json();
}

async function callTool(name, args) {
  args = args || {};
  switch (name) {
    case "mining_snapshot": {
      const { fetchMining } = require("../mining/data.cjs");
      return fetchMining({ demo: !!args.demo, coin: args.coin || undefined });
    }
    case "trading_snapshot": {
      const mod = await import("../trading/api.mjs");
      return mod.fetchAll({});
    }
    case "mllab_leaderboard": {
      const mod = await import("../trading/api.mjs");
      return mod.fetchMllab();
    }
    case "oc_stats": {
      const viaWeb = await ocViaWeb(`/api/stats?days=${daysOf(args)}`);
      if (viaWeb) return viaWeb;
      const { fetchStats } = await import("../ocstats/client.mjs");
      return fetchStats(daysOf(args));
    }
    case "oc_report": {
      const viaWeb = await ocViaWeb(`/api/report?days=${daysOf(args)}`);
      if (viaWeb) return viaWeb;
      const { fetchReport } = await import("../ocstats/client.mjs");
      return fetchReport(daysOf(args));
    }
    case "oc_quota": {
      const viaWeb = await ocViaWeb("/api/openrouter-quota");
      if (viaWeb) return viaWeb;
      const { fetchQuota } = await import("../ocstats/client.mjs");
      return fetchQuota();
    }
    case "web_status": {
      const port = parseInt(process.env.THUMB_MONITOR_WEB_PORT || "24868", 10) || 24868;
      try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 1500);
        const r = await fetch(`http://127.0.0.1:${port}/`, { signal: ctl.signal });
        clearTimeout(timer);
        return { running: r.ok, url: `http://127.0.0.1:${port}/` };
      } catch (_) {
        return { running: false, url: `http://127.0.0.1:${port}/` };
      }
    }
    default:
      throw new Error(`未知工具：${name}`);
  }
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

async function handle(msg) {
  const { id, method, params } = msg || {};
  const isNotification = id === undefined || id === null;
  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: (params && params.protocolVersion) || PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "minmon", version: require("../../package.json").version },
      },
    });
    return;
  }
  if (method === "notifications/initialized") return;
  if (method === "ping") {
    if (!isNotification) send({ jsonrpc: "2.0", id, result: {} });
    return;
  }
  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    return;
  }
  if (method === "tools/call") {
    const name = params && params.name;
    const args = (params && params.arguments) || {};
    try {
      const r = await callTool(name, args);
      const text = typeof r === "string" ? r : JSON.stringify(r, null, 1);
      send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: text.slice(0, MAX_TEXT) }] } });
    } catch (e) {
      send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `ERROR ${String((e && e.message) || e)}` }], isError: true } });
    }
    return;
  }
  if (!isNotification) {
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
}

/** 啟動 stdio 迴圈（訊息依序處理，慢的工具不會阻塞其他訊息的解析）。 */
function run() {
  // stdout 是協議通道：任何 console.log 一律導到 stderr
  console.log = (...a) => console.error(...a);
  const queue = [];
  let running = false;
  async function pump() {
    if (running) return;
    running = true;
    while (queue.length) {
      const line = queue.shift();
      let msg;
      try {
        msg = JSON.parse(line);
      } catch (_) {
        continue;
      }
      try {
        await handle(msg);
      } catch (e) {
        if (msg && msg.id !== undefined) send({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: String((e && e.message) || e) } });
      }
    }
    running = false;
  }
  let buf = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) queue.push(line);
    }
    pump();
  });
  process.stdin.on("end", () => process.exit(0));
}

module.exports = { run, TOOLS, callTool };
