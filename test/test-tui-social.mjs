// Social 分頁實測：掛載真正的 UnifiedFrame 按 4 直跳 Social（--no-web 走 loopback 的
// /api/social 讀 .work/social 真實 DB），再直接掛 SocialApp 用固定資料檢查各面板欄位。
// 執行：bun test/test-tui-social.mjs（repo 根目錄執行）
import { testRender } from "@opentui/react/test-utils";
import React from "react";
import { UnifiedFrame } from "../src/tui/index.mjs";
import { App as SocialApp } from "../src/tui/social-app.cjs";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const h = React.createElement;
let pass = 0, fail = 0;
const check = (label, ok) => { console.log(`${ok ? "PASS" : "FAIL"}：${label}`); ok ? pass++ : fail++; };

// ── 1) UnifiedFrame：按 4 切到 Social，資料走 loopback /api/social ──
const setup = await testRender(
  h(UnifiedFrame, {
    renderer: null,
    opts: { interval: 9999, web: false, ocDays: 7 },
    registerRefresh: () => {},
    getRefresh: () => null,
  }),
  { width: 150, height: 46 }
);

try {
  await wait(4000);
  setup.mockInput.pressKey("4");
  await wait(6000);
  await setup.renderOnce();
  const f = setup.captureCharFrame();
  const lines = f.split("\n");
  console.log("=== 按 4 後 Social 頁（前 8 行） ===");
  console.log(lines.slice(0, 8).join("\n"));
  check("分頁列含 [Social]", f.includes("[Social]"));
  check("顯示 minmon · social 標題", f.includes("minmon · social"));
  check("Threads 追蹤者 KPI 在", f.includes("Threads 追蹤者"));
  check("平台統計面板在", f.includes("平台統計"));
  check("近 14 天觀看面板在", f.includes("近 14 天觀看"));
} finally {
  setup.renderer.destroy();
}

// ── 2) 直接掛 SocialApp：固定資料，檢查面板與欄位渲染（80/120/160 三種寬度） ──
const mock = {
  ok: true,
  data: {
    updated: new Date().toISOString(),
    threads: {
      account: { id: "1", username: "thumb2086" },
      totals: { followers_count: 50, likes: 31, replies: 7 },
      daily: [["2026-12-28", 8321], ["2026-12-29", 655]],
      posts: [
        { id: "p1", timestamp: "2026-12-29T22:35:11+08:00", text: "測試貼文第一行\n第二行", metrics: { views: 209, likes: 1, replies: 2, reposts: 3, shares: 4 } },
        { id: "p2", timestamp: "2026-12-28T10:00:00+08:00", text: "單行貼文", metrics: { views: 100, likes: 0, replies: 0, reposts: 0, shares: 0 } },
      ],
    },
    watched: {
      total: 47740,
      platforms: [
        { platform: "YouTube", today: 78, d7: 509, d30: 4781, total: 24521 },
        { platform: "Instagram", today: 195, d7: 667, d30: 3748, total: 17113 },
      ],
      daily14: [["2026-12-28", 538], ["2026-12-29", 330]],
      recent: [
        { visited_at: "2026-12-29 23:26:46", platform: "Threads", kind: "貼文", title: "(1) 測試標題", url: "https://x" },
        { visited_at: "2026-12-29 22:00:00", platform: "YouTube", kind: "影片", title: "測試影片標題", url: "https://y" },
      ],
    },
  },
};

for (const w of [80, 120, 160]) {
  const s = await testRender(h(SocialApp, { data: mock, interval: 10, loading: false, error: null, width: w, height: 100 }), { width: w, height: 100 });
  try {
    await wait(300);
    await s.renderOnce();
    const mf = s.captureCharFrame();
    check(`social@${w} 帳號 @thumb2086`, mf.includes("@thumb2086"));
    check(`social@${w} 最新一日瀏覽 655`, mf.includes("655") && mf.includes("2026-12-29"));
    check(`social@${w} 觀看總數 47.7K`, mf.includes("47.7K"));
    check(`social@${w} 平台列 YouTube`, mf.includes("YouTube"));
    check(`social@${w} 最近看過含標題`, mf.includes("測試標題"));
    check(`social@${w} 貼文瀏覽數 209`, mf.includes("209"));
    check(`social@${w} Threads 貼文面板`, mf.includes("Threads 貼文"));
    if (w === 80) console.log("----- social@80 -----\n" + mf.split("\n").filter((l) => l.trim()).slice(0, 30).join("\n"));
  } finally {
    s.renderer.destroy();
  }
}

console.log(`\n結果：${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
