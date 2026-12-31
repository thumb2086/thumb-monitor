"use strict";

/**
 * minmon MCP 伺服器（stdio）：把挖礦、交易、社群與 OC Stats 資料
 * 直接暴露成 MCP 工具，agent 不必透過 shell 也能取得同一份資料。
 *
 * 協議：JSON-RPC 2.0，每行一個訊息（MCP stdio transport）。
 * 啟動：minmon mcp（OpenCode 設定以 local MCP 伺服器註冊）。
 * stdout 只保留協議訊息；任何 console.log 都改寫到 stderr，避免污染通道。
 */

const PROTOCOL_VERSION = "2025-06-18";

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
    name: "market_snapshot",
    description: "透過本機 Minmon Web 取得即時報價；指定標的時附上最近最多 48 根 15 分鐘 K 線。",
    inputSchema: { type: "object", properties: { coin: { type: "string", description: "標的短名，例如 BTC 或 ETH" } } },
  },
  {
    name: "social_snapshot",
    description: "社群分頁：各平台今日、7 日、30 日與累計筆數、14 日趨勢、最近 60 筆觀看及 Threads 帳戶指標與最近 20 篇貼文。僅在需要查詢個人社群紀錄時使用。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "social_history",
    description: "唯讀分頁查詢本機同步的觀看紀錄或 Threads 貼文與互動數，由新到舊。沿用相同篩選，將 nextCursor 傳入 cursor，直到回傳 null。",
    inputSchema: { type: "object", required: ["kind"], properties: {
      kind: { type: "string", enum: ["watches", "posts"] },
      platform: { type: "string", description: "僅限觀看紀錄，例如 YouTube、Instagram、Threads、X、Facebook" },
      limit: { type: "integer", minimum: 1, maximum: 100, default: 25 },
      cursor: { type: "string", description: "上頁的 nextCursor" },
    } },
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
    description: "OC Stats 分頁報表，含費用、代理、供應商與前 20 個工作階段。ready=false 表示背景仍在建置。",
    inputSchema: {
      type: "object",
      properties: { days: { type: "number", description: "天數（預設 7，-1 = 全部）" } },
    },
  },
  {
    name: "oc_quota",
    description: "OpenRouter 額度、免費模型次數及 KeyRuo 共用餘額與已連接金鑰的今日和累計用量。",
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

/** Web 面板在跑時直接複用它的端點（資料層已在 Web 行程掃過），
 *  避免在 MCP 行程內另起 loopback OC 入口、再對同一顆 DB 重掃一次。
 *  探測不到 Web 才回 null，讓呼叫方退回 client.mjs 的 loopback 走法。 */
const webPort = () => parseInt(process.env.THUMB_MONITOR_WEB_PORT || process.env.THUMB_MONITOR_PORT || process.env.OC_PORT || '24868',10) || 24868;
async function viaWeb(path) {
  const port = webPort();
  let probe;
  try {
    probe = await fetch(`http://127.0.0.1:${port}/api/db-info`, { signal: AbortSignal.timeout(2000) });
  } catch (_) {
    return null;
  }
  if (!probe.ok) return null;
  // Web 在跑：直接用它的端點；失敗就把錯誤丟出去，不退回（退回會另掃一次 DB）
  const r = await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`本機面板 HTTP ${r.status}`);
  return await r.json();
}

function socialHistory({kind, platform, limit=25, cursor}) {
  const watches=kind==='watches';
  if (!watches && kind!=='posts') throw new Error('請指定 watches 或 posts');
  if (!Number.isInteger(limit) || limit<1 || limit>100) throw new Error('每頁限 1 至 100 筆');
  const time=watches?'visited_at':'timestamp';
  const columns=watches?'id, visited_at, platform, kind, title, url':'id, timestamp, media_type, text, permalink';
  const filters=[], params=[];
  if (platform!=null) {
    if (!watches || typeof platform!=='string' || !platform.trim()) throw new Error('平台篩選僅供觀看紀錄使用');
    filters.push('platform = ? COLLATE NOCASE'); params.push(platform.trim());
  }
  if (cursor!=null) {
    const parts=typeof cursor==='string' && cursor.split('|');
    if (parts.length!==3 || parts[0]!==kind || !/^\d+$/.test(parts[2])) throw new Error('分頁游標無效');
    filters.push(`(${time}, id) < (?, ?)`); params.push(parts[1],parts[2]);
  }
  const db=require('../web/social-data.cjs').socialDb(watches?'watched.db':'meta.db');
  if (!db) return {available:false,rows:[],nextCursor:null};
  try {
    // 表名已限於兩個固定選項；時間相同時以識別碼排序，避免跨頁漏列。
    const where=filters.length?'WHERE '+filters.join(' AND '):'';
    const rows=db.prepare(`SELECT ${columns} FROM ${kind} ${where} ORDER BY ${time} DESC, id DESC LIMIT ?`).all(...params,limit+1);
    const more=rows.length>limit;
    if (more) rows.pop();
    if (!watches) {
      const metrics=db.prepare('SELECT metric, value FROM post_insights WHERE post_id=?');
      for (const row of rows) row.metrics=Object.fromEntries(metrics.all(row.id).map(m=>[m.metric,m.value]));
    }
    const last=rows.at(-1);
    return {available:true,rows,nextCursor:more?`${kind}|${last[time]}|${last.id}`:null};
  } finally { db.close(); }
}

async function callTool(name, args) {
  args = args || {};
  switch (name) {
    case "mining_snapshot": {
      if (!args.demo && !args.coin) {
        const snapshot=await viaWeb('/api/mining');
        if(snapshot?.data) return snapshot.data;
      }
      const { fetchMining } = require("../mining/data.cjs");
      return fetchMining({ demo: !!args.demo, coin: args.coin || undefined });
    }
    case "trading_snapshot": {
      const snapshot=await viaWeb('/api/trading');
      if(snapshot?.data) return snapshot.data;
      const mod = await import("../trading/api.mjs");
      return mod.fetchAll({});
    }
    case 'market_snapshot': {
      const coin=String(args.coin??'').trim().toUpperCase();
      if (coin && !/^[A-Z0-9]{1,24}$/.test(coin)) throw new Error('請使用標的短名');
      const [mids,candles]=await Promise.all([viaWeb('/api/mids'),coin?viaWeb(`/api/candles?coin=${coin}&interval=15m`):null]);
      if (!mids) throw new Error('請先啟動 Minmon Web 以取得市場資料');
      return coin?{mids,coin,interval:'15m',candles}: {mids};
    }
    case 'social_snapshot': {
      const snapshot=await viaWeb('/api/social');
      return snapshot?.data || require('../web/social-data.cjs').readSocial();
    }
    case 'social_history': return socialHistory(args);
    case "mllab_leaderboard": {
      const mod = await import("../trading/api.mjs");
      return mod.fetchMllab();
    }
    case "oc_stats": {
      const snapshot = await viaWeb(`/api/stats?days=${daysOf(args)}`);
      if (snapshot) return snapshot;
      const { fetchStats } = await import("../ocstats/client.mjs");
      return fetchStats(daysOf(args));
    }
    case "oc_report": {
      const snapshot = await viaWeb(`/api/report?days=${daysOf(args)}`);
      if (snapshot) return snapshot;
      const { fetchReport } = await import("../ocstats/client.mjs");
      return fetchReport(daysOf(args));
    }
    case "oc_quota": {
      const snapshot = await viaWeb("/api/openrouter-quota");
      if (snapshot) {
        if (snapshot.keyruo?.pending) snapshot.keyruo=await viaWeb('/api/keyruo-usage');
        return snapshot;
      }
      const { fetchQuota } = await import("../ocstats/client.mjs");
      return fetchQuota();
    }
    case "web_status": {
      const port = webPort();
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
      // 保留完整 JSON，避免截斷交易歷史或大型報表。
      const text = typeof r === "string" ? r : JSON.stringify(r);
      send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }] } });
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
