// 出金預估時間（computeWithdrawEta）單元測試：bun test/test-withdraw-eta.mjs
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { computeWithdrawEta, withdrawRatePerDay } = require("../src/mining/data.cjs");

let fails = 0;
function check(label, cond) {
  console.log(`${cond ? "PASS" : "FAIL"} ${label}`);
  if (!cond) fails++;
}
const NOW = 1700000000000;

// 兩者取較慢者：24h 0.5 < 7d 平均 1.0 → 用 24h
let r = withdrawRatePerDay({ rewarded: { past_24h: "0.5", past_7d: "7" } });
check("24h/7d 取慢者(24h)", r.rate === 0.5 && r.source === "24h");
// 近一天滿速 1.0、7 天平均 0.5（含關機/遊戲稀釋）→ 用 7d 平均
r = withdrawRatePerDay({ rewarded: { past_24h: "1.0", past_7d: "3.5" } });
check("24h/7d 取慢者(7d)", r.rate === 0.5 && r.source === "7d");
// 24h 為 0 退回 7d 平均
r = withdrawRatePerDay({ rewarded: { past_24h: "0", past_7d: "3.5" } });
check("7d 平均備援", r.rate === 0.5 && r.source === "7d");
// 無資料
r = withdrawRatePerDay(null);
check("無 stats 速率 0", r.rate === 0 && r.source === null);

// 已達門檻
let e = computeWithdrawEta(
  { coin: "LTC", amount: "0.02", threshold: 0.01 },
  { now: NOW, statsByCoin: { LTC: { rewarded: { past_24h: "0" } } } }
);
check("已達門檻 ready", e.status === "ready" && e.etaDays === 0 && e.remaining === 0);

// 24h 推估：剩 2（3−1）÷ 0.5/天 = 4 天
e = computeWithdrawEta(
  { coin: "ETH", amount: "1", threshold: 3 },
  { now: NOW, statsByCoin: { ETH: { rewarded: { past_24h: "0.5", past_7d: "0" } } } }
);
check("24h 推估 4 天", e.status === "estimating" && Math.abs(e.etaDays - 4) < 1e-9 && e.source === "24h" && e.etaAt === NOW + 4 * 86400000);

// 7d 備援推估
e = computeWithdrawEta(
  { coin: "ETH", amount: "1", threshold: 3 },
  { now: NOW, statsByCoin: { ETH: { rewarded: { past_24h: "0", past_7d: "3.5" } } } }
);
check("7d 推估 4 天", e.status === "estimating" && Math.abs(e.etaDays - 4) < 1e-9 && e.source === "7d");

// 速率 0 → never
e = computeWithdrawEta(
  { coin: "BNB", amount: "0.004", threshold: 0.01 },
  { now: NOW, statsByCoin: { BNB: { rewarded: { past_24h: "0", past_7d: "0" } } } }
);
check("無收益 never", e.status === "never" && e.etaDays === null && Math.abs(e.remaining - 0.006) < 1e-12);

// 門檻未知
e = computeWithdrawEta({ coin: "X", amount: "1", threshold: 0 }, { now: NOW, statsByCoin: {} });
check("門檻未知 unknown", e.status === "unknown" && e.etaAt === null);

// ratio 兜底：主幣 24h=9、主幣比例 0.9、此幣比例 0.1 → 速率 1/天；剩 2 → 2 天
e = computeWithdrawEta(
  { coin: "LTC", amount: "0", threshold: 2, reward_ratio: "0.1" },
  {
    now: NOW,
    statsByCoin: {},
    mainStats: { rewarded: { past_24h: "9" } },
    mainCoin: "DOGE",
    mainRatio: 0.9,
  }
);
check("ratio 推估", e.status === "estimating" && e.source === "ratio" && Math.abs(e.etaDays - 2) < 1e-9);

// 主幣本身不走 ratio 兜底（主幣速率拿不到就是 never）
e = computeWithdrawEta(
  { coin: "DOGE", amount: "0", threshold: 30, reward_ratio: "0.9" },
  { now: NOW, statsByCoin: {}, mainStats: { rewarded: { past_24h: "9" } }, mainCoin: "DOGE", mainRatio: 0.9 }
);
check("主幣不吃 ratio 兜底", e.status === "never");

console.log(fails === 0 ? "ALL PASS" : `${fails} FAIL`);
process.exit(fails ? 1 : 0);
