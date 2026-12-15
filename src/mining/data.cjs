"use strict";

/**
 * 挖礦資料聚合層（供分頁式 OpenTUI 用）。
 *
 * 重用既有的 gpu.js / miner.js / pool.js（CommonJS），把一次更新所需的
 * GPU、miner、Pearl 網路、unMineable 池/資產/事件抓齊，回一個正規化快照。
 * 純讀，不持私鑰做寫入動作。
 */

const { queryGpus } = require("./gpu.js");
const { querySrbmizerStats, queryXmrigStats } = require("./miner.js");
const {
  loadCredentials,
  getCoinStats,
  getWorkers,
  getEvents,
  getAssets,
  getWithdrawSettings,
  getPearlStatus,
} = require("./pool.js");

function demoGpu() {
  const t = Date.now() / 1000;
  return [
    {
      index: 0,
      name: "NVIDIA GeForce RTX 3060 Ti",
      tempC: 72 + Math.sin(t / 30) * 1.5,
      powerW: 223 + Math.sin(t / 17) * 4,
      powerLimitW: 240,
      coreClockMhz: 1890,
      memClockMhz: 9251,
      fanPercent: 81,
      utilization: 100,
      memUsedMiB: 1400,
      memTotalMiB: 8192,
      memTempC: null,
    },
    {
      index: 1,
      name: "NVIDIA GeForce GTX 1660 Ti",
      tempC: 61 + Math.sin(t / 25) * 1.2,
      powerW: 55 + Math.sin(t / 13) * 2,
      powerLimitW: 120,
      coreClockMhz: 1400,
      memClockMhz: 6000,
      fanPercent: 60,
      utilization: 100,
      memUsedMiB: 900,
      memTotalMiB: 6144,
      memTempC: null,
    },
  ];
}

function demoMiner(coin) {
  const t = Date.now() / 1000;
  return {
    source: "demo",
    rigName: "demo-rig",
    version: "3.8.0",
    algorithm: "pearlhash",
    difficulty: 4194304,
    accepted: Math.floor(t / 45),
    rejected: 0,
    avgFindTime: 42,
    hashrate1m: (66.8 + Math.sin(t / 20) * 1.2) * 1e12,
    hashrate15m: 66.5e12,
    hashrate1h: 66.3e12,
    latency: 12,
    poolUptimeSec: t % 86400,
    perGpuHashrateHs: { gpu1: 41.2e12, gpu2: 25.6e12 },
  };
}

/**
 * 出金收益速率（每天入帳量）：取「最近 24h 速率」與「7 天平均速率」兩者較慢者。
 * 7 天平均已包含關機、打遊戲、算力不穩的時段（實際入帳被稀釋），
 * 只看 24h 會在剛好滿速挖的那天低估出金時間；取 min 後，近一天滿速時用
 * 7 天平均（source="7d"）、近一天因故偏低時用 24h（source="24h"），
 * 兩邊缺一就用另一邊。source: "24h" | "7d" | null（拿不到速率）
 */
function withdrawRatePerDay(stats) {
  if (!stats || !stats.rewarded) return { rate: 0, source: null };
  const r24 = parseFloat(stats.rewarded.past_24h || "0");
  const r7avg = parseFloat(stats.rewarded.past_7d || "0") / 7;
  if (r24 > 0 && r7avg > 0) {
    return r24 <= r7avg ? { rate: r24, source: "24h" } : { rate: r7avg, source: "7d" };
  }
  if (r24 > 0) return { rate: r24, source: "24h" };
  if (r7avg > 0) return { rate: r7avg, source: "7d" };
  return { rate: 0, source: null };
}

/**
 * 出金預估時間：剩餘門檻 ÷ 每日收益速率。
 * 速率取不到時用主幣有效速率（24h/7d 較慢者）×（該幣獎勵比例 ÷ 主幣獎勵比例）推估（source="ratio"）。
 * status: ready 已達門檻 | estimating 推估中 | never 速率為 0（暫無入帳）| unknown 門檻未知。
 */
function computeWithdrawEta(asset, ctx = {}) {
  const now = ctx.now || Date.now();
  const balance = parseFloat(asset?.amount ?? asset?.balance ?? "0") || 0;
  const threshold = parseFloat(asset?.threshold ?? asset?.min_withdrawal_threshold ?? "0") || 0;
  let { rate, source } = withdrawRatePerDay(ctx.statsByCoin?.[asset?.coin]);
  if (!(rate > 0) && ctx.mainStats && asset?.coin !== ctx.mainCoin) {
    // 與主推估同一口徑：主幣有效速率也取 24h/7d 較慢者（已含不穩與關機稀釋）
    const mainRate = withdrawRatePerDay(ctx.mainStats).rate;
    const ratio = parseFloat(asset?.reward_ratio ?? "0") || 0;
    const mainRatio = parseFloat(ctx.mainRatio ?? "0") || 0;
    if (mainRate > 0 && ratio > 0 && mainRatio > 0) {
      rate = (mainRate * ratio) / mainRatio;
      source = "ratio";
    }
  }
  if (!(threshold > 0)) {
    return { status: "unknown", remaining: null, ratePerDay: rate || null, etaDays: null, etaAt: null, source };
  }
  const remaining = Math.max(0, threshold - balance);
  if (remaining <= 0) {
    return { status: "ready", remaining: 0, ratePerDay: rate || null, etaDays: 0, etaAt: now, source };
  }
  if (!(rate > 0)) {
    return { status: "never", remaining, ratePerDay: 0, etaDays: null, etaAt: null, source };
  }
  const etaDays = remaining / rate;
  return { status: "estimating", remaining, ratePerDay: rate, etaDays, etaAt: now + etaDays * 86400000, source };
}

/**
 * 抓一次挖礦快照。
 * @param {object} opts
 * @param {boolean} opts.demo
 * @param {string} opts.coin
 * @param {number} opts.threshold
 * @param {number} opts.srbminerPort
 * @param {number} opts.xmrigPort
 * @param {string} [opts.apiKey]
 * @param {string} [opts.apiSecret]
 * @returns {Promise<object>} 正規化快照
 */
// 算力歷史（程序內累積）：每次 fetchMining 成功記一筆 1m 算力，給 TUI sparkline 與 Web 曲線圖用。
// 上限 120 筆（約 20 分鐘 @10s 間隔），舊資料自動淘汰。
const liveHashHistory = [];
const liveDiffHistory = [];
function demoDiffHistory(base) {
  const now = Date.now();
  const pts = [];
  for (let i = 59; i >= 0; i--) {
    const w = 1 + 0.02 * Math.sin(i / 6.1) + 0.008 * Math.sin(i / 2.3);
    pts.push({ t: now - i * 10000, d: Math.round(base * w) });
  }
  pts.push({ t: now, d: base });
  return pts;
}
function demoHashHistory(baseHs) {
  const now = Date.now();
  const pts = [];
  for (let i = 59; i >= 0; i--) {
    const w = 0.86 + 0.1 * Math.sin(i / 5.3) + 0.05 * Math.sin(i / 1.7);
    pts.push({ t: now - i * 10000, h: Math.round(baseHs * w) });
  }
  pts.push({ t: now, h: baseHs });
  return pts;
}
async function fetchMining(opts = {}) {
  const {
    demo = false,
    coin = "DOGE",
    threshold = 30,
    srbminerPort = 60130,
    xmrigPort = 60070,
    apiKey,
    apiSecret,
  } = opts;

  const creds = demo ? null : loadCredentials({ apiKey, apiSecret });

  // --- GPU（與礦機／Pearl／礦池探測並行） ---
  const gpusPromise = demo ? Promise.resolve(demoGpu()) : queryGpus();

  // --- Miner（與 GPU／Pearl／礦池並行探測） ---
  const minerPromise = (async () => {
    if (demo) return demoMiner(coin);
    const m = await querySrbmizerStats({ port: srbminerPort });
    return m || queryXmrigStats({ port: xmrigPort });
  })();

  // --- Pearl 網路（並行探測） ---
  const pearlPromise = demo
    ? Promise.resolve({
        blockHeight: 137839 + Math.floor((Date.now() % 3600000) / 120000),
        difficulty: 51798493 + Math.random() * 1000,
        lastBlockTime: new Date().toISOString(),
        inSync: true,
      })
    : getPearlStatus();

  // --- 池 / 資產 / 事件（與 GPU／礦機／Pearl 探測並行） ---
  const poolPackPromise = (async () => {
  let pool = {};
  let events = null;
  let assets = null;
  let etaCtx = null;
  if (demo) {
    pool = {
      balance: 24.28 + (Date.now() % 1000000) / 100000000,
      threshold,
      rewarded24h: 11.67,
      rewarded7d: 23.8,
      paid: 0,
    };
    assets = [
      { coin, amount: "24.2804", reward_ratio: "0.9", is_active: true, main: true, network: coin, min_withdrawal_threshold: threshold },
      { coin: "LTC", amount: "0.0004", reward_ratio: "0.1", is_active: true, network: "LTC", min_withdrawal_threshold: 0.00075 },
      { coin: "USDT", amount: "0.2438", reward_ratio: "0", is_active: true, network: "TRX", autoWithdraw: true, min_withdrawal_threshold: 1.5 },
    ];
    events = {
      events: [
        { type: "reward", timestamp: Math.floor((Date.now() - 5 * 60 * 1000) / 1000), amount: 0.04654432, coin },
        { type: "reward", timestamp: Math.floor((Date.now() - 10 * 60 * 1000) / 1000), amount: 0.04623057, coin },
      ],
    };
    etaCtx = {
      statsByCoin: { [coin]: { rewarded: { past_24h: String(pool.rewarded24h), past_7d: String(pool.rewarded7d) } } },
      mainStats: { rewarded: { past_24h: String(pool.rewarded24h) } },
      mainCoin: coin,
      mainRatio: parseFloat(assets[0]?.reward_ratio || "0") || 0,
    };
  } else if (creds) {
    const mainWdPromise = getWithdrawSettings(creds, coin).catch(() => null);
    const asPromise = getAssets(creds).catch(() => null);
    // 資產清單一回來就先發其餘幣別的出金設定，與 stats／workers／events 並行等待，
    // 不等整批第一階段全部完成才發第二批。
    const othersPromise = asPromise.then((as0) =>
      Promise.all(
        [...new Set((as0 || []).map((a) => a.coin).filter((c) => c !== coin))].map((c) =>
          getWithdrawSettings(creds, c).catch(() => null)
        )
      )
    );
    // 每幣收益速率（出金預估用）：與出金設定並行抓各幣 stats 的 rewarded 實績
    const statsOthersPromise = asPromise.then((as0) =>
      Promise.all(
        [...new Set((as0 || []).map((a) => a.coin).filter((c) => c !== coin))].map((c) =>
          getCoinStats(creds, c).catch(() => null)
        )
      )
    );
    const [stats, workers, ev, as] = await Promise.all([
      getCoinStats(creds, coin).catch(() => null),
      getWorkers(creds, "page=1").catch(() => null),
      getEvents(creds, 1).catch(() => null),
      asPromise,
    ]);
    // 出金門檻是「每幣 × 每個已存地址」各自設定，/assets 的
    // min_withdrawal_threshold 只是該幣的網路最低值（例如 USDT 在 TRX 是 1.5），
    // 實際套用要看 /assets/{coin}/withdraw/address 的 payment_threshold。
    const liveCoins = [...new Set((as || []).map((a) => a.coin).filter((c) => c !== coin))];
    const wds = await othersPromise;
    const otherStats = await statsOthersPromise;
    const statsByCoin = { [coin]: stats || null };
    liveCoins.forEach((c, i) => {
      if (otherStats[i]) statsByCoin[c] = otherStats[i];
    });
    const withdrawByCoin = {};
    const mainWd = await mainWdPromise;
    if (mainWd) withdrawByCoin[coin] = mainWd;
    liveCoins.forEach((c, i) => {
      if (wds[i]) withdrawByCoin[c] = wds[i];
    });
    const liveThreshold = withdrawByCoin[coin]
      ? parseFloat(withdrawByCoin[coin].payment_threshold || "0")
      : 0;
    if (stats) {
      pool = {
        balance: parseFloat(stats.balance || "0"),
        threshold: liveThreshold || threshold,
        rewarded24h: parseFloat(stats.rewarded?.past_24h || "0"),
        rewarded7d: parseFloat(stats.rewarded?.past_7d || "0"),
        paid: parseFloat(stats.paid || "0"),
        autoWithdraw: !!withdrawByCoin[coin]?.auto_withdraw,
      };
    }
    events = ev;
    // 每幣只有一個出金門檻（已存地址的 payment_threshold）；主幣 DOGE 比照
    // 其他幣併入同一張資產表，不在礦池面板另外顯示一條獨立進度。
    const dogeW = withdrawByCoin[coin];
    const mainRaw = (as || []).find((a) => a.coin === coin);
    assets = [
      {
        coin,
        amount: String(stats ? stats.balance || "0" : "0"),
        reward_ratio: mainRaw?.reward_ratio ?? null,
        is_active: true,
        main: true,
        threshold: liveThreshold || threshold,
        network: dogeW?.network || coin,
        autoWithdraw: !!dogeW?.auto_withdraw,
      },
      ...(as || [])
        .filter((a) => a.coin !== coin)
        .map((a) => {
          const w = withdrawByCoin[a.coin];
          const live = w ? parseFloat(w.payment_threshold || "0") : 0;
          return {
            ...a,
            threshold: live || parseFloat(a.min_withdrawal_threshold || "0"),
            network: w?.network || a.network || null,
            autoWithdraw: !!w?.auto_withdraw,
          };
        }),
    ];
    etaCtx = {
      statsByCoin,
      mainStats: stats,
      mainCoin: coin,
      mainRatio: parseFloat(mainRaw?.reward_ratio || "0") || 0,
    };
    if (workers && Array.isArray(workers.workers)) {
      pool.workersOnline = workers.workers.filter((w) => w.online).length;
      pool.workersTotal = workers.workers.length;
    }
  }
  // 出金預估時間：每幣各算一份掛在 asset.withdrawEta（剩餘門檻 ÷ 每日收益速率）
  if (etaCtx && Array.isArray(assets)) {
    assets = assets.map((a) => ({ ...a, withdrawEta: computeWithdrawEta(a, etaCtx) }));
  }
  return { pool, events, assets };
  })();

  const [gpus, miner, pearl, poolPack] = await Promise.all([gpusPromise, minerPromise, pearlPromise, poolPackPromise]);
  const { pool, events, assets } = poolPack;

  // 把 per-GPU 算力對到 nvidia-smi 的 GPU 序列
  let gpuRows;
  if (miner && miner.perGpuHashrateHs && Object.keys(miner.perGpuHashrateHs).length > 0) {
    const keys = Object.keys(miner.perGpuHashrateHs).sort(
      (a, b) => parseInt(a.replace(/\D/g, ""), 10) - parseInt(b.replace(/\D/g, ""), 10)
    );
    gpuRows = gpus.map((g, i) => {
      const k = keys[i];
      const hs = k != null ? miner.perGpuHashrateHs[k] : null;
      return { ...g, hashrateTh: hs != null ? hs / 1e12 : null };
    });
  } else if (miner && miner.hashrate1m) {
    const per = miner.hashrate1m / 1e12 / Math.max(gpus.length, 1);
    gpuRows = gpus.map((g) => ({ ...g, hashrateTh: per }));
  } else {
    gpuRows = gpus.map((g) => ({ ...g, hashrateTh: null }));
  }

  // 算力歷史：正式模式把這次 1m 算力記入程序內緩衝；demo 模式直接合成一條曲線
  let hashHistory;
  if (demo) {
    hashHistory = demoHashHistory(miner && miner.hashrate1m ? miner.hashrate1m : 6e13);
  } else {
    if (miner && miner.hashrate1m) {
      liveHashHistory.push({ t: Date.now(), h: miner.hashrate1m });
      if (liveHashHistory.length > 120) liveHashHistory.shift();
    }
    hashHistory = [...liveHashHistory];
  }

  // 網路難度歷史（比照算力歷史，上限 120 筆）
  let diffHistory;
  if (demo) {
    diffHistory = demoDiffHistory(pearl && pearl.difficulty ? pearl.difficulty : 51798493);
  } else {
    if (pearl && pearl.difficulty) {
      liveDiffHistory.push({ t: Date.now(), d: pearl.difficulty });
      if (liveDiffHistory.length > 120) liveDiffHistory.shift();
    }
    diffHistory = [...liveDiffHistory];
  }

  return {
    gpuRows,
    miner,
    pearl,
    pool,
    events,
    assets,
    coin,
    threshold,
    hasCreds: !!creds,
    credsSource: creds ? creds.source : null,
    hashHistory,
    diffHistory,
    at: Date.now(),
  };
}

module.exports = { fetchMining, computeWithdrawEta, withdrawRatePerDay };