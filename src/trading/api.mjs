"use strict";

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";

/**
 * 交易資料層（真實 API，唯讀）。
 *
 * - Hyperliquid 永續：公開 info 端點 POST https://api.hyperliquid.xyz/info
 *     clearinghouseState  目前持倉、保證金、未實現損益（主 dex + xyz 等 builder dex 分開查）
 *     spotClearinghouseState 現貨 USDC 總額（交易權益 = USDC 總額 + 未實現損益）
 *     portfolio           官方總權益/盈虧歷史（含 Earn，最新一點即目前總額）
 *     userFills           歷史成交（逐筆，含手續費、builder fee、已實現）
 *     userFillsByTime     增量成交（本地快取續抓用，只抓上次之後的新成交）
 * - 成交紀錄本地存儲：~/.thumb-monitor/cache/hyperliquid-fills-<addr>.json，
 *   歷史成交幾乎不變，只增量合併新成交，不必每次全量重抓。
 * - Solana 現貨：公開 RPC getBalance + getTokenAccountsByOwner（jsonParsed）
 *     美元價格用 Jupiter 公開價格 API（非中國服務）
 * - Vest Markets Funded 帳戶：本機用戶端 `vest_api.py info --json`（唯讀查詢；
 *   主 token 過期時以快取 funded token 唯讀查持倉並標示，其餘欄位顯示「—」）
 *
 * 這裡不持私鑰、不下單，純粹把鏈上/交易所公開資料抓回來算帳。
 */

const HL_INFO = "https://api.hyperliquid.xyz/info";
const SOL_RPC = "https://api.mainnet-beta.solana.com";
const JUP_PRICE = "https://lite-api.jup.ag/price/v3";

// 使用者自己的地址（Phantom）。可用環境變數覆寫。
const DEFAULT_HL = "0x0C10F32a118995dA367a17802AB8018C1B656725";
const DEFAULT_SOL = "4SbUiZH3cptdjt421Aq6Ad9BhZ3JPD9XxkbSceeL7deq";

async function hlInfo(body) {
  const res = await fetch(HL_INFO, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Hyperliquid ${res.status}`);
  return res.json();
}

async function solRpc(method, params) {
  const res = await fetch(SOL_RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`Solana RPC ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(`Solana RPC: ${json.error.message}`);
  return json.result;
}

/** 取多個 mint 的美元價格（Jupiter）。key 為 mint 小寫。 */
async function jupPrices(mints) {
  if (mints.length === 0) return {};
  const ids = mints.join(",");
  const res = await fetch(`${JUP_PRICE}?ids=${ids}`);
  if (!res.ok) return {};
  const json = await res.json();
  const out = {};
  for (const m of mints) {
    const row = json[m];
    if (row && row.usdPrice != null) out[m.toLowerCase()] = row.usdPrice;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Hyperliquid
// ---------------------------------------------------------------------------

// 成交本地快取：歷史成交不會改，只會新增。用 userFillsByTime 增量續抓，
// 程序重啟後讀磁碟快取，不必每次全量打 userFills。
const fillCacheMem = new Map();

function fillCachePath(addr) {
  const dir = process.env.THUMB_MONITOR_CACHE_DIR || path.join(os.homedir(), ".thumb-monitor", "cache");
  fs.mkdirSync(dir, { recursive: true });
  const h = crypto.createHash("sha1").update(addr.toLowerCase()).digest("hex").slice(0, 12);
  return path.join(dir, `hyperliquid-fills-${h}.json`);
}

// tid 是成交唯一識別；無 tid 時以時間+訂單+幣種+價格+數量+hash 組鍵去重
function fillKey(f) {
  return f.tid != null ? `t${f.tid}` : `${f.time}|${f.oid || ""}|${f.coin}|${f.px}|${f.sz}|${f.hash || ""}`;
}

function loadFillCache(addr) {
  const hit = fillCacheMem.get(addr);
  if (hit) return hit;
  let entry = { fills: [], lastTime: 0, lastCheck: 0 };
  try {
    const o = JSON.parse(fs.readFileSync(fillCachePath(addr), "utf8"));
    if (Array.isArray(o.fills) && o.fills.length) {
      entry.fills = o.fills;
      entry.lastTime = o.lastTime || o.fills[o.fills.length - 1]?.time || 0;
    }
  } catch { /* 尚無快取 */ }
  fillCacheMem.set(addr, entry);
  return entry;
}

function persistFillCache(addr, entry) {
  try {
    const p = fillCachePath(addr);
    const tmp = `${p}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, address: addr, updatedAt: Date.now(), lastTime: entry.lastTime, fills: entry.fills }));
    fs.renameSync(tmp, p); // 原子替換：讀到一半的舊檔不會變半截 JSON
  } catch { /* 快取寫入失敗不影響本次資料，下次再續抓 */ }
}

async function loadFills(addr) {
  const entry = loadFillCache(addr);
  const now = Date.now();
  // 60 秒內用記憶體快取就好（TUI/Web 兩個程序輪流刷新也不會重複打增量端點）
  if (entry.fills.length && now - entry.lastCheck < 60000) return entry.fills;
  entry.lastCheck = now;
  try {
    if (entry.fills.length && entry.lastTime > 0) {
      // 增量：只抓上次最後一筆往前緩衝 2 分鐘到現在的新成交，合併去重
      const fresh = await hlInfo({
        type: "userFillsByTime",
        user: addr,
        startTime: Math.max(0, entry.lastTime - 120000),
        endTime: now,
        aggregateByTime: false,
      });
      if (Array.isArray(fresh) && fresh.length) {
        const map = new Map(entry.fills.map((f) => [fillKey(f), f]));
        let changed = false;
        for (const f of fresh) {
          const k = fillKey(f);
          if (!map.has(k)) { map.set(k, f); changed = true; }
        }
        if (changed) {
          entry.fills = [...map.values()].sort((a, b) => (a.time || 0) - (b.time || 0));
          entry.lastTime = entry.fills[entry.fills.length - 1]?.time || entry.lastTime;
          persistFillCache(addr, entry);
        }
      }
    } else {
      const fresh = await hlInfo({ type: "userFills", user: addr });
      if (Array.isArray(fresh) && fresh.length) {
        entry.fills = fresh.slice().sort((a, b) => (a.time || 0) - (b.time || 0));
        entry.lastTime = entry.fills[entry.fills.length - 1]?.time || 0;
        persistFillCache(addr, entry);
      }
    }
  } catch (e) {
    if (!entry.fills.length) throw e;
    // 增量失敗就用本地快取（舊資料也比空白好），下次刷新再續抓
  }
  return entry.fills;
}

// 官方總權益快取（portfolio 端點歷史點約 2 小時一筆，60 秒內不重打）
const portfolioCache = new Map();
async function loadPortfolio(addr) {
  const hit = portfolioCache.get(addr);
  if (hit && Date.now() - hit.at < 60000) return hit.val;
  try {
    const rows = await hlInfo({ type: "portfolio", user: addr });
    const all = Array.isArray(rows) ? rows.find((r) => r[0] === "allTime") : null;
    const lastVal = (arr) => {
      const last = Array.isArray(arr) ? arr.at(-1) : null;
      if (Array.isArray(last)) return parseFloat(last[1] || "0") || null;
      if (typeof last === "string") return parseFloat(last.split(" ")[1] || "0") || null;
      return null;
    };
    const val = all ? {
      totalEquity: lastVal(all[1]?.accountValueHistory),
      officialPnl: lastVal(all[1]?.pnlHistory),
    } : null;
    if (val) portfolioCache.set(addr, { at: Date.now(), val });
    return val;
  } catch {
    return hit ? hit.val : null;
  }
}

/**
 * 取得永續帳戶全貌：各 dex 持倉（主 dex + xyz 等）+ 現貨 USDC 權益 + 歷史成交統計。
 * @returns {Promise<object>} { account, positions, fills, stats }
 */
export async function fetchHyperliquid(user = DEFAULT_HL) {
  const addr = user || process.env.HL_ADDRESS || DEFAULT_HL;
  const fills = await loadFills(addr);

  // 要查的 dex：主 dex + 成交紀錄裡出現過的 builder dex 前綴（xyz:TSLA 等）+ 保底 xyz
  const dexSet = new Set([""]);
  for (const f of fills) {
    const m = /^([a-z][a-z0-9]*):/.exec(f.coin || "");
    if (m) dexSet.add(m[1]);
  }
  dexSet.add("xyz");
  const dexes = [...dexSet];

  const [dexStates, spot, portfolio] = await Promise.all([
    Promise.all(dexes.map(async (dex) => {
      try {
        const state = await hlInfo({ type: "clearinghouseState", user: addr, ...(dex ? { dex } : {}) });
        return { dex, state };
      } catch {
        return { dex, state: null };
      }
    })),
    hlInfo({ type: "spotClearinghouseState", user: addr }).catch(() => null),
    loadPortfolio(addr),
  ]);

  const positions = [];
  let marginUsedSum = 0;
  let withdrawableSum = 0;
  const byDex = {};
  for (const { dex, state } of dexStates) {
    if (!state) continue;
    const ms = state.marginSummary || {};
    const av = parseFloat(ms.accountValue || "0");
    byDex[dex || "main"] = av;
    marginUsedSum += parseFloat(ms.totalMarginUsed || "0");
    withdrawableSum += parseFloat(state.withdrawable || "0");
    for (const ap of state.assetPositions || []) {
      const p = ap.position || {};
      const size = Math.abs(parseFloat(p.szi || "0"));
      if (!(size > 0)) continue;
      positions.push({
        coin: p.coin,
        dex: dex || "main",
        side: parseFloat(p.szi || "0") >= 0 ? "LONG" : "SHORT",
        size,
        entry: parseFloat(p.entryPx || "0"),
        mark: parseFloat(p.positionValue || "0") / (parseFloat(p.szi || "0") || 1),
        value: parseFloat(p.positionValue || "0"),
        uPnl: parseFloat(p.unrealizedPnl || "0"),
        roe: parseFloat(p.returnOnEquity || "0") * 100,
        margin: parseFloat(p.marginUsed || "0"),
        liq: parseFloat(p.liquidationPx || "0") || null,
        leverage: p.leverage ? p.leverage.value : null,
        reduceOnly: !!p.reduceOnly,
      });
    }
  }

  const unrealSum = positions.reduce((s, p) => s + (p.uPnl || 0), 0);
  const usdc = (spot?.balances || []).find((b) => b.coin === "USDC");
  const spotUsdc = usdc ? parseFloat(usdc.total || "0") : null;
  const spotAvail = Array.isArray(spot?.tokenToAvailableAfterMaintenance)
    ? parseFloat(spot.tokenToAvailableAfterMaintenance.find(([tok]) => tok === 0)?.[1] || "0")
    : null;

  const account = {
    // 交易權益：現貨 USDC 總額（含已押保證金）+ 全部 dex 未實現損益；現貨抓不到才退回各 dex 帳戶值加總
    value: spotUsdc != null ? spotUsdc + unrealSum : Object.values(byDex).reduce((s, v) => s + v, 0),
    marginUsed: marginUsedSum || positions.reduce((s, p) => s + (p.margin || 0), 0),
    withdrawable: spotAvail != null ? spotAvail : withdrawableSum,
    spotUsdc,
    spotHold: usdc ? parseFloat(usdc.hold || "0") : null,
    byDex,
    totalEquity: portfolio ? portfolio.totalEquity : null,
    officialPnl: portfolio ? portfolio.officialPnl : null,
  };

  return { account, positions, fills, stats: summarizeFills(fills) };
}

/** 依成交逐筆聚合：勝率、已實現、手續費、各標的分帳。 */
function summarizeFills(fills) {
  if (!Array.isArray(fills) || fills.length === 0) {
    return { trades: 0, wins: 0, losses: 0, winRate: 0, realized: 0, fees: 0, builder: 0, net: 0, pnlExBuilder: 0, liquidations: 0, volume: 0, maxDrawdown: 0, equityCurve: [], equityCurveExBuilder: [], byCoin: {} };
  }
  let realized = 0;
  let fees = 0;
  let builder = 0;
  let wins = 0;
  let losses = 0;
  let liquidations = 0;
  let volume = 0;
  const byCoin = {};

  for (const f of fills) {
    const fee = parseFloat(f.fee || "0");
    const closed = parseFloat(f.closedPnl || "0");
    const isLiq = f.liquidation != null;
    fees += fee;
    builder += parseFloat(f.builderFee || "0");
    volume += Math.abs(parseFloat(f.px || "0") * parseFloat(f.sz || "0"));
    realized += closed;
    if (isLiq) liquidations++;

    // 以「平倉那筆」的 closedPnl 判定勝負（closedPnl 非 0 視為一次平倉結果）
    if (closed !== 0) {
      if (closed > 0) wins++;
      else losses++;
    }
    const c = f.coin || "?";
    if (!byCoin[c]) byCoin[c] = { coin: c, realized: 0, fees: 0, fills: 0 };
    byCoin[c].realized += closed;
    byCoin[c].fees += fee;
    byCoin[c].fills += 1;
  }

  // 最大回撤與損益曲線：依時間順序累積（已實現 − 手續費 − builder），取峰到谷的最大跌幅。
  // 官方頁面「盈虧」不含 builder fee，另存一條不含 builder 的曲線 equityCurveExBuilder 對照（Phantom 同口徑）。
  const chronological = [...fills].sort((a, b) => (a.time || 0) - (b.time || 0));
  let cum = 0;
  let cumEx = 0;
  let peak = 0;
  let maxDrawdown = 0;
  const equityCurve = [];
  const equityCurveExBuilder = [];
  for (const f of chronological) {
    cum += parseFloat(f.closedPnl || "0") - parseFloat(f.fee || "0") - parseFloat(f.builderFee || "0");
    cumEx += parseFloat(f.closedPnl || "0") - parseFloat(f.fee || "0");
    equityCurve.push({ t: f.time || 0, cum: Math.round(cum * 10000) / 10000 });
    equityCurveExBuilder.push({ t: f.time || 0, cum: Math.round(cumEx * 10000) / 10000 });
    if (cum > peak) peak = cum;
    if (peak - cum > maxDrawdown) maxDrawdown = peak - cum;
  }
  const closes = wins + losses;
  return {
    trades: fills.length,
    wins,
    losses,
    winRate: closes > 0 ? (wins / closes) * 100 : 0,
    realized,
    fees,
    builder,
    net: realized - fees - builder,
    pnlExBuilder: realized - fees,
    liquidations,
    volume,
    maxDrawdown,
    equityCurve,
    equityCurveExBuilder,
    byCoin: Object.values(byCoin).sort((a, b) => b.realized - a.realized),
  };
}

// ---------------------------------------------------------------------------
// Solana 現貨
// ---------------------------------------------------------------------------

/**
 * 取得 Solana 錢包現貨：SOL 餘額 + SPL 代幣（含美元估值）。
 * @returns {Promise<object>} { sol, tokens, totalUsd }
 */
export async function fetchSolana(user = DEFAULT_SOL) {
  const addr = user || process.env.SOL_ADDRESS || DEFAULT_SOL;
  const [balanceRes, tokenAccounts] = await Promise.all([
    solRpc("getBalance", [addr]).catch(() => null),
    solRpc("getTokenAccountsByOwner", [addr, { programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" }, { encoding: "jsonParsed" }]).catch(() => ({ value: [] })),
  ]);
  const lamports = balanceRes && typeof balanceRes === "object" ? balanceRes.value || 0 : 0;

  const tokens = [];
  const mintSet = new Set();
  for (const acc of tokenAccounts.value || []) {
    const info = acc.account?.data?.parsed?.info || {};
    const amt = parseFloat(info.tokenAmount?.uiAmountString || "0");
    if (amt <= 0) continue;
    const mint = info.mint;
    tokens.push({ mint, amount: amt, symbol: null, usd: 0, valueUsd: 0 });
    if (mint) mintSet.add(mint);
  }

  // 取價格（SOL 包裝 mint + 各代幣）
  const solMint = "So11111111111111111111111111111111111111112";
  const prices = await jupPrices([solMint, ...mintSet]);
  const solPrice = prices[solMint.toLowerCase()] || 0;
  const sol = (lamports || 0) / 1e9;

  let totalUsd = sol * solPrice;
  for (const t of tokens) {
    const p = prices[(t.mint || "").toLowerCase()] || 0;
    t.usd = p;
    t.valueUsd = p * t.amount;
    totalUsd += t.valueUsd;
  }
  tokens.sort((a, b) => b.valueUsd - a.valueUsd);

  return { sol, solPrice, tokens: tokens.slice(0, 8), totalUsd, address: addr };
}

// ---------------------------------------------------------------------------
// Vest Markets（Funded 帳戶，唯讀）
// ---------------------------------------------------------------------------

const VEST_API_PY = process.env.VEST_API_PY || "C:\\Users\\CPXru\\.thumb-work\\vest_api.py";
// Vest 查詢走本機 python 用戶端（token 只留在用戶端檔內，monitor 不經手、不顯示）。
// 結果快取 60 秒：TUI 每 10 秒刷新一次也不會重複啟動 python / 重打上游。
const vestCache = { at: 0, val: null, promise: null };

function vestExec(args) {
  return new Promise((resolve) => {
    const py = process.env.VEST_PYTHON || "python";
    execFile(py, [VEST_API_PY, ...args], { timeout: 45000, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
      resolve({ err, stdout: String(stdout || "") });
    });
  });
}

function normalizeVest(data, at) {
  const positions = (data.positions || []).map((p) => ({
    positionId: p.positionId,
    symbol: p.symbol,
    side: p.side,
    quantity: parseFloat(p.quantity || "0") || 0,
    openPrice: parseFloat(p.openPrice || "0") || 0,
    leverage: p.leverage || null,
    collateral: parseFloat(p.collateral || "0") || 0,
    fee: parseFloat(p.fee || "0") || 0,
    takeProfits: (p.takeProfits || []).map((x) => ({ triggerPrice: x.triggerPrice, status: x.status })),
    stopLosses: (p.stopLosses || []).map((x) => ({ triggerPrice: x.triggerPrice, status: x.status })),
  }));
  const balance = data.balance != null ? parseFloat(data.balance) : null;
  const collateral = positions.reduce((s, p) => s + p.collateral, 0);
  // 權益估約 = 可用餘額 + 持倉抵押（未含未實現損益；Vest info 的 pnl 欄位不可靠，不納入）
  const equityEst = balance != null && Number.isFinite(balance) ? balance + collateral : null;
  const floor = parseFloat(data.capital?.max_drawdown_limit || "") || 490;
  const initial = parseFloat(data.capital?.initial_capital || "") || 500;
  const orders = data.orders;
  return {
    state: data.mainTokenExpired ? "token_expired_readonly" : "ok",
    mainTokenExpired: !!data.mainTokenExpired,
    fundedAvailable: !!data.fundedAvailable,
    balance: Number.isFinite(balance) ? balance : null,
    collateral,
    equityEst,
    floor,
    initialCapital: initial,
    pnlCum: equityEst != null ? equityEst - initial : null,
    ddRemaining: equityEst != null ? equityEst - floor : null,
    maxLeverage: data.capital?.max_leverage || null,
    positions,
    ordersCount: Array.isArray(orders) ? orders.length : orders == null ? 0 : 1,
    at,
  };
}

/**
 * 取得 Vest Funded 帳戶快照（權益估約、剩餘回撤額度、持倉含 TP/SL 在簿狀態）。
 * 單邊失敗不影響 HL/Solana：失敗時回 error 版物件，畫面顯示原因而非空白。
 */
export async function fetchVest() {
  const now = Date.now();
  if (vestCache.val && now - vestCache.at < 60000) return vestCache.val;
  if (vestCache.promise) return vestCache.promise;
  vestCache.promise = (async () => {
    let val;
    try {
      const { err, stdout } = await vestExec(["info", "--json"]);
      const line = stdout.split(/\r?\n/).map((s) => s.trim()).filter((s) => s.startsWith("{")).pop();
      if (line) {
        val = normalizeVest(JSON.parse(line), Date.now());
      } else if (stdout.includes("MAIN_TOKEN_EXPIRED_RECAPTURE_NEEDED")) {
        val = { state: "token_expired_readonly", mainTokenExpired: true, fundedAvailable: false, error: "主token過期，需瀏覽器重截後才可查詢/下單", balance: null, collateral: 0, equityEst: null, floor: 490, initialCapital: 500, pnlCum: null, ddRemaining: null, maxLeverage: null, positions: [], ordersCount: 0, at: Date.now() };
      } else {
        val = { state: "error", mainTokenExpired: false, fundedAvailable: false, error: (err && err.message ? String(err.message).slice(0, 120) : "vest_api.py 無輸出"), balance: null, collateral: 0, equityEst: null, floor: 490, initialCapital: 500, pnlCum: null, ddRemaining: null, maxLeverage: null, positions: [], ordersCount: 0, at: Date.now() };
      }
    } catch (e) {
      val = { state: "error", mainTokenExpired: false, fundedAvailable: false, error: String((e && e.message) || e).slice(0, 120), balance: null, collateral: 0, equityEst: null, floor: 490, initialCapital: 500, pnlCum: null, ddRemaining: null, maxLeverage: null, positions: [], ordersCount: 0, at: Date.now() };
    }
    vestCache.at = Date.now();
    vestCache.val = val;
    vestCache.promise = null;
    return val;
  })();
  return vestCache.promise;
}

// ---------------------------------------------------------------------------
// ML 排行榜（本機 ml_lab 紙上帳戶 + ml_live CHAMPION 正式帳戶，唯讀）
// ---------------------------------------------------------------------------

const ML_DIR = process.env.ML_LAB_DIR || "C:\\Users\\CPXru\\.thumb-work\\ml_lab";
const ML_LIVE_DIR = process.env.ML_LIVE_DIR || "C:\\Users\\CPXru\\.thumb-work\\ml_live";
const MIN_SAMPLE = 30; // 平倉筆數 <30 標「樣本不足」、不參與排名
const mlCache = { at: 0, val: null };

function readJsonFile(p) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
}

function normSide(v) {
  const s = String(v || "").toLowerCase();
  return s === "long" || s === "short" || s === "both" ? s : null;
}

function summarizeTrades(trades) {
  const arr = Array.isArray(trades) ? trades : [];
  let wins = 0;
  let sum = 0;
  for (const t of arr) {
    const pnl = Number(t && t.pnl) || 0;
    sum += pnl;
    if (pnl > 0) wins++;
  }
  const n = arr.length;
  return { closes: n, wins, winRate: n ? (wins / n) * 100 : null, expectancy: n ? sum / n : null, net: sum };
}

function rowsFromVariant(v, st, live) {
  const id = String(v.id || "");
  const isChamp = String(v.source || "").toUpperCase() === "CHAMPION";
  const s = summarizeTrades(st && st.trades);
  const sidesSet = new Set();
  for (const t of (Array.isArray(st && st.trades) ? st.trades : [])) { const x = normSide(t.side); if (x) sidesSet.add(x); }
  for (const p of Object.values((st && st.positions) || {})) { const x = normSide(p && p.side); if (x) sidesSet.add(x); }
  const sides = normSide(v.sides) || (sidesSet.size > 1 ? "both" : [...sidesSet][0] || null);
  const equity = st && st.equity != null && Number.isFinite(Number(st.equity)) ? Number(st.equity) : null;
  const peak = st && st.peak != null ? Number(st.peak) : null;
  return {
    id,
    source: isChamp ? "CHAMPION" : (v.source || (v.gen ? "sieve" : "grid")),
    threshold: v.threshold ?? null,
    mkt: !!v.mkt,
    leaves: v.leaves ?? null,
    sl: v.sl ?? null,
    tp: v.tp ?? null,
    sides,
    closes: s.closes,
    wins: s.wins,
    winRate: s.winRate,
    expectancy: s.expectancy,
    equity,
    drawdownPct: equity != null && peak > 0 ? ((peak - equity) / peak) * 100 : null,
    sampleLow: s.closes < MIN_SAMPLE,
    championLive: !!(isChamp && live),
    rank: null,
  };
}

/**
 * 讀 ml_lab 排行榜：variants.json 的設定 × state_<id>.json 紙上帳戶；
 * source=CHAMPION 的變體改讀 ml_live/state.json（正式帳戶，存在時優先）。
 * 排序：權益高→低；只有平倉筆數 >= MIN_SAMPLE 才參與排名（rank 1..n，其餘 null）。
 * 30 秒快取；檔案缺席時回空清單（不捏造資料）。
 */
export async function fetchMllab() {
  if (mlCache.val && Date.now() - mlCache.at < 30000) return mlCache.val;
  const variants = readJsonFile(path.join(ML_DIR, "variants.json"));
  const live = readJsonFile(path.join(ML_LIVE_DIR, "state.json"));
  const rows = [];
  if (Array.isArray(variants)) {
    for (const v of variants) {
      const id = String((v && v.id) || "");
      if (!id) continue;
      const isChamp = String(v.source || "").toUpperCase() === "CHAMPION";
      const st = (isChamp && live) ? live : readJsonFile(path.join(ML_DIR, `state_${id}.json`));
      rows.push(rowsFromVariant(v, st, live));
    }
  }
  rows.sort((a, b) => (b.equity ?? -Infinity) - (a.equity ?? -Infinity));
  let rank = 0;
  for (const row of rows) if (!row.sampleLow) row.rank = ++rank;
  const val = { rows, minSample: MIN_SAMPLE, at: Date.now(), backtest: null };
  mlCache.at = Date.now();
  mlCache.val = val;
  return val;
}

/** 一次抓齊四邊（Hyperliquid+Vest+Solana+ML 排行榜），單邊失敗不影響其他邊。 */
export async function fetchAll({ hl, sol, vest = true } = {}) {
  const [hyper, solana, vestSnap, mllab] = await Promise.all([
    fetchHyperliquid(hl).catch((e) => ({ error: e.message, positions: [], account: {}, stats: null })),
    fetchSolana(sol).catch((e) => ({ error: e.message, tokens: [], sol: 0, totalUsd: 0 })),
    vest ? fetchVest().catch((e) => ({ state: "error", mainTokenExpired: false, fundedAvailable: false, error: e.message, positions: [], ordersCount: 0 })) : Promise.resolve(null),
    fetchMllab().catch(() => ({ rows: [], minSample: MIN_SAMPLE, at: Date.now(), backtest: null })),
  ]);
  return { hyper, solana, vest: vestSnap, mllab, at: Date.now() };
}