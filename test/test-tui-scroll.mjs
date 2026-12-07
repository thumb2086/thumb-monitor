// TUI 頁面捲動驗證：Trading「最近成交」全量渲染（40 筆），外層 scrollbox 可捲動，
// 捲到底看得到尾段成交、回到頂部又看得到帳戶總覽。鍵盤 PgDn/j/k 由 UnifiedFrame
// 處理（與已測試的分頁鍵同一條回呼路徑），此測試直接操作傳入的 sbRef 驗證捲動機制。
// 執行：bun test/test-tui-scroll.mjs（repo 根目錄執行）
import { testRender } from "@opentui/react/test-utils";
import React from "react";
import { App as TradingApp } from "../src/trading/app.cjs";

const h = React.createElement;
let fails = 0;
function check(label, cond) {
  console.log(`${cond ? "PASS" : "FAIL"} ${label}`);
  if (!cond) fails++;
}

// 40 筆成交，價格唯一（100 + i*11.11），最舊一筆為 533.29
const fills = [];
for (let i = 0; i < 40; i++) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  fills.push({
    time: d.getTime() - i * 60000,
    tid: i,
    coin: "BTC",
    side: i % 2 ? "S" : "B",
    dir: "Close Long",
    px: (100 + i * 11.11).toFixed(2),
    sz: "0.001",
    closedPnl: "0.001",
  });
}
const data = {
  at: Date.now(),
  hyper: {
    account: { value: 3.13, marginUsed: 3.13 },
    positions: [],
    stats: { trades: 40, wins: 1, losses: 1, winRate: 50, realized: 0, fees: 0, builder: 0, net: 0, liquidations: 0, byCoin: [] },
    fills,
  },
  solana: { sol: 0, solPrice: 0, totalUsd: 0, tokens: [] },
};

const sbRef = React.createRef();
const s = await testRender(h(TradingApp, { data, interval: 10, loading: false, error: null, width: 80, height: 20, sbRef }), { width: 80, height: 20 });
try {
  const settle = async () => {
    await new Promise((r) => setTimeout(r, 300));
    await s.renderOnce();
    return s.captureCharFrame();
  };
  await new Promise((r) => setTimeout(r, 800));
  const f1 = await settle();
  check("scrollbox ref 已掛載", !!sbRef.current);
  check("內容高度超過視窗（可捲動）", (sbRef.current?.scrollHeight || 0) > 20);
  check("捲動前第一頁看得到帳戶總覽", f1.includes("Hyperliquid"));
  check("捲動前看不到尾段成交（533.29）", !f1.includes("533.29"));

  sbRef.current.scrollBy(1000);
  const f2 = await settle();
  check("捲到底看得到尾段成交（533.29）", f2.includes("533.29"));

  sbRef.current.scrollTo(0);
  const f3 = await settle();
  check("回到頂部看得到帳戶總覽", f3.includes("Hyperliquid"));
  check("回到頂部看不到尾段成交", !f3.includes("533.29"));
} finally {
  s.renderer.destroy();
}

console.log(fails === 0 ? "ALL PASS" : `${fails} FAIL`);
process.exit(fails === 0 ? 0 : 1);
