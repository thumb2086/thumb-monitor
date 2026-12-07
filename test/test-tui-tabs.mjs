// TUI 分頁切換實測：掛載真正的 UnifiedFrame，按 Tab/→/數字鍵看畫面是否切換。
// 執行：bun test/test-tui-tabs.mjs（repo 根目錄執行）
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
  { width: 150, height: 46 }
);

try {
  await wait(6000);
  await setup.renderOnce();
  const f0 = setup.captureCharFrame();
  console.log("=== 初始分頁 ===");
  console.log(f0.split("\n").slice(0, 3).join("\n"));

  setup.mockInput.pressKey("TAB");
  await wait(6000);
  await setup.renderOnce();
  const f1 = setup.captureCharFrame();
  console.log("=== 按 Tab 後 ===");
  console.log(f1.split("\n").slice(0, 3).join("\n"));

  setup.mockInput.pressKey("ARROW_RIGHT");
  await wait(4000);
  await setup.renderOnce();
  const f2 = setup.captureCharFrame();
  console.log("=== 按 → 後 ===");
  console.log(f2.split("\n").slice(0, 3).join("\n"));

  setup.mockInput.pressKey("1");
  await wait(4000);
  await setup.renderOnce();
  const f3 = setup.captureCharFrame();
  console.log("=== 按 1 後 ===");
  console.log(f3.split("\n").slice(0, 3).join("\n"));

  const ok = f0.includes("mining") && f1.includes("trading") && f3.includes("mining");
  console.log(ok ? "PASS：分頁可切換" : "FAIL：分頁沒切換");
  console.log("畫面高度(行)：", f1.split("\n").length, " 內容行數：", f1.split("\n").filter((l) => l.trim()).length);
} finally {
  setup.renderer.destroy();
}
process.exit(0);
