// 窄終端寬度驗證：80 與 56 欄下，定寬單列（GPU/資產/模型/趨勢）不可換行。
// 判準：同一邏輯列的頭尾片段必須出現在同一幀行（captureCharFrame 每行至多 terminal 寬），
// 若發生換行，尾段會掉到下一行，斷言就會失敗。
// 執行：bun test/verify-width.mjs（repo 根目錄執行）
import { testRender } from "@opentui/react/test-utils";
import React from "react";
import fs from "node:fs";
import { App as OcApp } from "../src/tui/ocstats-app.cjs";
import { App as MiningApp } from "../src/mining/app.cjs";
import { App as TradingApp } from "../src/trading/app.cjs";
import { UnifiedFrame } from "../src/tui/index.mjs";

const h = React.createElement;

const ocData = {
  ok: true,
  loading: false,
  generatedAt: Date.now(),
  trendReady: true,
  data: {
    overview: { sessions: 1220, messages: 154033, days: 188 },
    cost: { total: 288.6726, avgDay: 1.5355, savedTotal: 6237.92, input: 1994959982, output: 72324551, reasoning: 35765219, cacheRead: 56294460590, avgTokensSession: 1839939 },
    tools: [],
    models: [
      { name: "nvidia/nvidia/nemotron-3-ultra-550b-a55b", messages: 20549, cost: 284.0822 },
      { name: "cloudflare-workers-ai/@cf/zai-org/glm-4.7-flash", messages: 47, cost: 0.1037 },
    ],
  },
  models: [{ name: "nvidia/nvidia/nemotron-3-ultra-550b-a55b", messages: 20549, cost: 284.0822 }],
  trend: {
    sessions: [0, 12, 14, 52, 10, 14, 30],
    cost: [0, 0.0001, 0.0002, 0.0392, 0.0311, 0.0006, 0.0012],
    labels: ["12/7", "12/6", "12/5", "12/4", "12/3", "12/2", "12/1"],
  },
};

const miningData = {
  coin: "DOGE",
  hasCreds: true,
  at: Date.now(),
  miner: { hashrate1m: 62.27e12, hashrate15m: 60.96e12, hashrate1h: 61.76e12, accepted: 33, rejected: 0, difficulty: 2097152, latency: 105, perGpuHashrateHs: { "0": 62.31e12 } },
  pearl: { blockHeight: 153671, difficulty: 68724556, inSync: true },
  pool: { balance: 0, threshold: 30, rewarded24h: 0, rewarded7d: 0, paid: 182.733, workersOnline: 1, workersTotal: 1, autoWithdraw: false },
  gpuRows: [{ index: 0, name: "NVIDIA GeForce RTX 3060 Ti", hashrateTh: 62.31, tempC: 74, powerW: 222, powerLimitW: 225, fanPercent: 83, coreClockMhz: 1890, memClockMhz: 9251, utilization: 100 }],
  assets: [
    { coin: "DOGE", main: true, network: "DOGE", autoWithdraw: false, amount: "0", threshold: 30, reward_ratio: null },
    { coin: "USDT", network: "ETH", autoWithdraw: true, amount: "6.453897", threshold: 28, reward_ratio: "0.15" },
    { coin: "ETH", network: "ETH", autoWithdraw: false, amount: "0.00091843", threshold: 0.025, reward_ratio: "0.75" },
    { coin: "LTC", network: "LTC", autoWithdraw: true, amount: "0.00120158", threshold: 0.00075, reward_ratio: "0.1" },
    { coin: "BNB", network: "BSC", autoWithdraw: false, amount: "0.00477351", threshold: 0.01, reward_ratio: "0" },
  ],
  hashHistory: Array.from({ length: 30 }, (_, i) => ({ t: Date.now() - (29 - i) * 10000, h: (58 + Math.sin(i / 3) * 4 + i * 0.1) * 1e12 })),
  diffHistory: Array.from({ length: 30 }, (_, i) => ({ t: Date.now() - (29 - i) * 10000, d: Math.round(6.6e7 + Math.sin(i / 4) * 2e6 + i * 3e4) })),
};

function fillTs(hh, mm) {
  const d = new Date();
  d.setHours(hh, mm, 0, 0);
  return d.getTime();
}

const tradingData = {
  at: Date.now(),
  hyper: {
    account: { value: 3.13, marginUsed: 3.13 },
    positions: [
      { coin: "BTC", side: "LONG", leverage: 10, size: 0.00032, entry: 45933, mark: 47552, uPnl: 0.501, roe: 34.2, liq: 41913 },
      { coin: "ETH", side: "LONG", leverage: 10, size: 0.0074, entry: 1466.8, mark: 1480.2, uPnl: 0.099, roe: 9.1, liq: 1347.9 },
    ],
    stats: {
      trades: 119, wins: 31, losses: 31, winRate: 50, realized: -1.485, fees: 2.853, builder: 1.705, net: -6.044, liquidations: 4,
      byCoin: [
        { coin: "xyz:NVDA", fills: 20, fees: 0.192, realized: 1.006 },
        { coin: "BTC", fills: 72, fees: 2.217, realized: -1.403 },
      ],
      equityCurve: Array.from({ length: 24 }, (_, i) => ({ t: fillTs(1, i) || Date.now(), cum: Math.round((Math.sin(i / 4) * 2 - i * 0.22) * 10000) / 10000 })),
    },
    fills: [
      { time: fillTs(23, 44), tid: 1, coin: "BTC", side: "S", dir: "Close Long", px: "47552.00", sz: "0.00105", closedPnl: "-0.017" },
      { time: fillTs(22, 31), tid: 2, coin: "TSLA", side: "B", dir: "Close Short", px: "360.51", sz: "0.034", closedPnl: "0.372" },
      { time: fillTs(20, 44), tid: 3, coin: "xyz:NVDA", side: "S", dir: "Open Short", px: "139.29", sz: "0.185", closedPnl: "0.696" },
    ],
  },
  solana: { sol: 0.0136, solPrice: 61.55, totalUsd: 0.84, tokens: [{ mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", amount: 1.5, valueUsd: 1.5 }] },
  mllab: {
    minSample: 30,
    rows: [
      { id: "v15", source: "CHAMPION", threshold: 0.55, mkt: false, leaves: 31, sl: 0.05, tp: 0.08, sides: "both", closes: 35, wins: 21, winRate: 60, expectancy: 0.42, equity: 1014.7, drawdownPct: 0.4, sampleLow: false, championLive: true, rank: 1 },
      { id: "v6", source: "grid", threshold: 0.45, mkt: false, leaves: 63, sl: 0.05, tp: 0.12, sides: "short", closes: 1, wins: 1, winRate: 100, expectancy: 0.47, equity: 1000.47, drawdownPct: 0, sampleLow: true, championLive: false, rank: null },
    ],
  },
  vest: {
    state: "ok", mainTokenExpired: false, fundedAvailable: true,
    balance: 438.92, collateral: 61.95, equityEst: 500.87, pnlCum: 0.87, ddRemaining: 10.87,
    floor: 490, initialCapital: 500, ordersCount: 0,
    positions: [{ positionId: "test-pos-1", symbol: "ETH-PERP", side: "long", quantity: 0.21, openPrice: 1475.05, leverage: "5", collateral: 61.95, fee: 0.031, takeProfits: [{ triggerPrice: "1483.60", status: "awaiting" }], stopLosses: [{ triggerPrice: "1472", status: "awaiting" }] }],
  },
};

let fails = 0;
function check(label, cond) {
  console.log(`${cond ? "PASS" : "FAIL"} ${label}`);
  if (!cond) fails++;
}
function lineWith(frame, needle) {
  return frame.split("\n").find((l) => l.includes(needle)) || "";
}

async function snap(App, props, label) {
  const s = await testRender(h(App, { height: 100, ...props }), { width: props.width, height: 100 });
  try {
    await new Promise((r) => setTimeout(r, 800));
    await s.renderOnce();
    return s.captureCharFrame();
  } finally {
    s.renderer.destroy();
  }
}

for (const w of [80, 56]) {
  const mf = await snap(MiningApp, { data: miningData, interval: 10, loading: false, error: null, width: w }, `MINING@${w}`);
  const gpu = lineWith(mf, "#0");
  check(`mining@${w} GPU 列單行（算力與 util 同行）`, gpu.includes("TH/s") && gpu.includes("util"));
  const usdt = lineWith(mf, "USDT");
  check(`mining@${w} 資產列單行（幣別與餘額同行）`, usdt.includes("餘額"));
  check(`mining@${w} 獎勵事件面板存在`, mf.includes("獎勵事件"));
  check(`mining@${w} 算力曲線列存在`, mf.includes("算力曲線"));
  check(`mining@${w} 算力曲線含盲文折線`, /[\u2800-\u28ff]/.test(mf));
  if (w === 80) console.log("----- mining@80 -----\n" + mf.split("\n").filter((l) => l.trim()).slice(0, 26).join("\n"));

  const of = await snap(OcApp, { data: ocData, days: 7, interval: 10, loading: false, error: null, width: w }, `OC@${w}`);
  const model = lineWith(of, "nemotron");
  check(`oc@${w} 模型列單行（名稱與花費同行）`, model.includes("訊息") && model.includes("$284.0822"));
  const trend = lineWith(of, "會話");
  check(`oc@${w} 趨勢列單行（長條與會話數同行）`, /[@#█▉▊▋▌▍▎▏▆▇]/.test(trend));
  const tokbar = of.split("\n").find((l) => l.includes("總 ") && /[@#█▉▊▋▌▍▎▏▆▇]/.test(l)) || "";
  check(`oc@${w} Token 堆疊條（長條與總量同行）`, /[@#█▉▊▋▌▍▎▏▆▇]/.test(tokbar));
  const spark = lineWith(of, "sessions ");
  check(`oc@${w} 趨勢 sparkline（sessions 列含盲文曲線且吃滿寬）`, /[\u2800-\u28ff]/.test(spark) && spark.trimEnd().length >= w - 18, `len=${spark.trimEnd().length}`);
  if (w === 80) console.log("----- oc@80 -----\n" + of.split("\n").filter((l) => l.trim()).slice(0, 30).join("\n"));
}

for (const w of [160, 80, 56]) {
  const tf = await snap(TradingApp, { data: tradingData, interval: 10, loading: false, error: null, width: w }, `TRADING@${w}`);
  const fill = lineWith(tf, "23:44");
  check(`trading@${w} 成交列單行（時間與方向價格同行）`, fill.includes("SELL") && fill.includes("$"));
  check(`trading@${w} Vest 面板存在（與 Hyperliquid 並存）`, tf.includes("Vest Funded") && tf.includes("剩餘回撤額度"));
  check(`trading@${w} ML 排行榜存在（CHAMPION 列與樣本不足標註）`, tf.includes("ML 排行榜") && tf.includes("CHAMPION") && tf.includes("樣本不足"));
  const mlEq = lineWith(tf, "v15");
  check(`trading@${w} ML 列保留尾端權益（不被設定欄截斷）`, mlEq.includes("1,014.70") || mlEq.includes("1014.70"));
  if (w >= 80) {
    const vpos = lineWith(tf, "ETH-PERP");
    check(`trading@${w} Vest 持倉列單行（TP/SL 與 awaiting 同行）`, vpos.includes("TP $1483.60") && vpos.includes("SL $1472.00") && vpos.includes("awaiting"));
    const pos = lineWith(tf, "ROE");
    check(`trading@${w} 持倉列單行（未實現與 ROE 同行）`, pos.includes("未實現"));
    const byc = lineWith(tf, "xyz:NV");
    check(`trading@${w} 分帳列單行（幣種與損益同行）`, byc.includes("$1.01"));
    check(`trading@${w} 淨損益曲線含盲文折線`, /[\u2800-\u28ff]/.test(tf));
  }
  if (w === 160) console.log("----- trading@160 -----\n" + tf.split("\n").filter((l) => l.trim()).slice(0, 34).join("\n"));
}

// 版本號常駐顯示：UnifiedFrame 的 TabBar 右側應出現目前 package.json 的版本
{
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const s = await testRender(
    h(UnifiedFrame, { renderer: null, opts: { interval: 9999, web: false, ocDays: 7 }, registerRefresh: () => {}, getRefresh: () => null }),
    { width: 100, height: 24 }
  );
  try {
    await new Promise((r) => setTimeout(r, 1200));
    await s.renderOnce();
    const frame = s.captureCharFrame();
    check(`TabBar 顯示版本號 v${pkg.version}`, frame.includes(`v${pkg.version}`));
  } finally {
    s.renderer.destroy();
  }
}

console.log(fails === 0 ? "ALL PASS" : `${fails} FAIL`);
process.exit(fails === 0 ? 0 : 1);
