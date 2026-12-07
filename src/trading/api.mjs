"use strict";

/**
 * 交易資料層（真實 API，唯讀）。
 *
 * - Hyperliquid 永續：公開 info 端點 POST https://api.hyperliquid.xyz/info
 *     clearinghouseState  目前持倉、保證金、未實現損益
 *     userFills           歷史成交（逐筆，含手續費、builder fee、已實現）
 *     meta                標的名稱對照
 * - Solana 現貨：公開 RPC getBalance + getTokenAccountsByOwner（jsonParsed）
 *     美元價格用 Jupiter 公開價格 API（非中國服務）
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

/**
 * 取得永續帳戶全貌：當前倉位 + 歷史成交統計。
 * @returns {Promise<object>} { account, positions, stats, byCoin }
 */
export async function fetchHyperliquid(user = DEFAULT_HL) {
  const addr = user || process.env.HL_ADDRESS || DEFAULT_HL;
  const [state, fills] = await Promise.all([
    hlInfo({ type: "clearinghouseState", user: addr }),
    hlInfo({ type: "userFills", user: addr }).catch(() => []),
  ]);

  const positions = (state.assetPositions || [])
    .map((ap) => {
      const p = ap.position || {};
      return {
        coin: p.coin,
        side: parseFloat(p.szi || "0") >= 0 ? "LONG" : "SHORT",
        size: Math.abs(parseFloat(p.szi || "0")),
        entry: parseFloat(p.entryPx || "0"),
        mark: parseFloat(p.positionValue || "0") / (parseFloat(p.szi || "0") || 1),
        value: parseFloat(p.positionValue || "0"),
        uPnl: parseFloat(p.unrealizedPnl || "0"),
        roe: parseFloat(p.returnOnEquity || "0") * 100,
        margin: parseFloat(p.marginUsed || "0"),
        liq: parseFloat(p.liquidationPx || "0") || null,
        leverage: p.leverage ? p.leverage.value : null,
        reduceOnly: !!p.reduceOnly,
      };
    })
    .filter((p) => p.size > 0);

  const account = {
    value: parseFloat(state.marginSummary?.accountValue || "0"),
    marginUsed: parseFloat(state.marginSummary?.totalMarginUsed || "0"),
    withdrawable: parseFloat(state.withdrawable || "0"),
  };

  return { account, positions, fills, stats: summarizeFills(fills) };
}

/** 依成交逐筆聚合：勝率、已實現、手續費、各標的分帳。 */
function summarizeFills(fills) {
  if (!Array.isArray(fills) || fills.length === 0) {
    return { trades: 0, wins: 0, losses: 0, winRate: 0, realized: 0, fees: 0, builder: 0, net: 0, liquidations: 0, volume: 0, maxDrawdown: 0, equityCurve: [], byCoin: {} };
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

  // 最大回撤：依時間順序累積淨損益（已實現 − 手續費 − builder），取峰到谷的最大跌幅（金額，美元）
  const chronological = [...fills].sort((a, b) => (a.time || 0) - (b.time || 0));
  let cum = 0;
  let peak = 0;
  let maxDrawdown = 0;
  const equityCurve = [];
  for (const f of chronological) {
    cum += parseFloat(f.closedPnl || "0") - parseFloat(f.fee || "0") - parseFloat(f.builderFee || "0");
    equityCurve.push({ t: f.time || 0, cum: Math.round(cum * 10000) / 10000 });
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
    liquidations,
    volume,
    maxDrawdown,
    equityCurve,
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

/** 一次抓齊兩邊，單邊失敗不影響另一邊。 */
export async function fetchAll({ hl, sol } = {}) {
  const [hyper, solana] = await Promise.all([
    fetchHyperliquid(hl).catch((e) => ({ error: e.message, positions: [], account: {}, stats: null })),
    fetchSolana(sol).catch((e) => ({ error: e.message, tokens: [], sol: 0, totalUsd: 0 })),
  ]);
  return { hyper, solana, at: Date.now() };
}