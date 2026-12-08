// 右鍵複製驗證：滑鼠選取狀態下按右鍵（button=2）應呼叫 copySelection（OSC52＋清除選取）並顯示提示；
// 左鍵點擊不應觸發複製。用假 renderer 注入 UnifiedFrame（testRender 的真 renderer 只負責派發滑鼠事件）。
// 執行：bun test/test-tui-rightclick.mjs（repo 根目錄）
import { testRender } from "@opentui/react/test-utils";
import React from "react";
import { UnifiedFrame } from "../src/tui/index.mjs";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const h = React.createElement;

let oscText = null;
let cleared = false;
const fakeRenderer = {
  width: 100,
  height: 40,
  hasSelection: () => true,
  getSelection: () => ({ getSelectedText: () => "測試選取文字" }),
  copyToClipboardOSC52: (t) => { oscText = t; },
  clearSelection: () => { cleared = true; },
  destroy: () => {},
};

const setup = await testRender(
  h(UnifiedFrame, {
    renderer: fakeRenderer,
    opts: { interval: 9999, web: false, ocDays: 7 },
    registerRefresh: () => {},
    getRefresh: () => null,
  }),
  { width: 100, height: 40 }
);

const settle = async () => {
  await wait(600);
  await setup.renderOnce();
  return setup.captureCharFrame();
};

try {
  await wait(2500);
  // 左鍵：不應複製
  await setup.mockMouse.click(5, 5, 0);
  const f1 = await settle();
  const leftOk = oscText === null && !f1.includes("已複製到剪貼簿");
  console.log(leftOk ? "PASS 左鍵不觸發複製" : `FAIL 左鍵誤觸發 osc=${oscText}`);

  // 右鍵（button=2）：應複製
  await setup.mockMouse.click(5, 5, 2);
  const f2 = await settle();
  const rightOk = oscText === "測試選取文字" && cleared && f2.includes("已複製到剪貼簿");
  console.log(rightOk ? "PASS 右鍵複製成功（OSC52＋清除選取＋提示）" : `FAIL 右鍵未複製 osc=${oscText} cleared=${cleared} frame=${f2.split("\n")[0]}`);
  process.exitCode = leftOk && rightOk ? 0 : 1;
} finally {
  setup.renderer.destroy();
}
process.exit(process.exitCode || 0);
