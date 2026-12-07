// 窄終端寬度驗證：80 與 56 欄下，定寬單列（GPU/資產/模型/趨勢）不可換行。
// 判準：同一邏輯列的頭尾片段必須出現在同一幀行（captureCharFrame 每行至多 terminal 寬），
// 若發生換行，尾段會掉到下一行，斷言就會失敗。
// 執行：bun test/verify-width.mjs（repo 根目錄執行）
import { testRender } from "@opentui/react/test-utils";
import React from "react";
import { App as OcApp } from "../src/tui/ocstats-app.cjs";
import { App as MiningApp } from "../src/mining/app.cjs";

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
  const s = await testRender(h(App, props), { width: props.width, height: 50 });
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
  if (w === 80) console.log("----- mining@80 -----\n" + mf.split("\n").filter((l) => l.trim()).slice(0, 26).join("\n"));

  const of = await snap(OcApp, { data: ocData, days: 7, interval: 10, loading: false, error: null, width: w }, `OC@${w}`);
  const model = lineWith(of, "nemotron");
  check(`oc@${w} 模型列單行（名稱與花費同行）`, model.includes("訊息") && model.includes("$284.0822"));
  const trend = lineWith(of, "█");
  check(`oc@${w} 趨勢列單行（長條與會話數同行）`, trend.includes("會話"));
  if (w === 80) console.log("----- oc@80 -----\n" + of.split("\n").filter((l) => l.trim()).slice(0, 30).join("\n"));
}

console.log(fails === 0 ? "ALL PASS" : `${fails} FAIL`);
process.exit(fails === 0 ? 0 : 1);
