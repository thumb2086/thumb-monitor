// 重現「切到非 Mining 分頁時分頁標籤消失」：小尺寸 80x24、切頁後等資料、捲動後逐次檢查 [Mining] 標籤還在不在。
// 執行：bun test/test-tui-tabbar.mjs（repo 根目錄）
import { testRender } from "@opentui/react/test-utils";
import React from "react";
import { UnifiedFrame } from "../src/tui/index.mjs";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const h = React.createElement;

const setup = await testRender(
  h(UnifiedFrame, {
    renderer: null,
    opts: { interval: 9999, web: false, ocDays: 7 },
    registerRefresh: () => {},
    getRefresh: () => null,
  }),
  { width: 80, height: 24 }
);

const check = async (label) => {
  await setup.renderOnce();
  const f = setup.captureCharFrame();
  const lines = f.split("\n");
  console.log(`=== ${label} ===`);
  console.log(lines.slice(0, 2).join("\n"));
  return {
    mining: f.includes("[Mining]"),
    trading: f.includes("[Trading]"),
    oc: f.includes("[OC Stats]"),
    head: lines.slice(0, 3).join("\n"),
  };
};

try {
  await wait(6000);
  const a = await check("初始 Mining");

  setup.mockInput.pressKey("2");
  await wait(6000);
  const b = await check("切到 Trading");

  setup.mockInput.pressKey("3");
  await wait(10000);
  const c = await check("切到 OC Stats");

  setup.mockInput.pressKey("j");
  setup.mockInput.pressKey("j");
  setup.mockInput.pressKey("j");
  await wait(1500);
  const d = await check("OC 捲動三下後");

  const ok = a.mining && b.mining && c.mining && d.mining;
  console.log("標籤檢查:", JSON.stringify({ a: a.mining, b: b.mining, c: c.mining, d: d.mining }));
  console.log(ok ? "PASS：標籤都在" : "FAIL：標籤消失重現");
} finally {
  setup.renderer.destroy();
}
process.exit(0);
