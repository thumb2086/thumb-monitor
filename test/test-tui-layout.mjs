// 版面檢查：把 mining / trading 分頁的整個畫面存成文字檔，檢查底部是否還有大片空白。
import { testRender } from "@opentui/react/test-utils";
import React from "react";
import fs from "node:fs";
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
const dump = (name, frame) => {
  fs.writeFileSync(`C:/Users/CPXru/.work/frame-${name}.txt`, frame);
  const lines = frame.split("\n");
  const nonEmpty = lines.filter((l) => l.trim()).length;
  console.log(name, "rows:", lines.length, "nonEmpty:", nonEmpty);
  console.log("tail:", JSON.stringify(lines.slice(-4).map((l) => l.trim())));
};

try {
  await wait(6000);
  await setup.renderOnce();
  dump("mining", setup.captureCharFrame());
  setup.mockInput.pressKey("TAB");
  await wait(7000);
  await setup.renderOnce();
  dump("trading", setup.captureCharFrame());
} finally {
  setup.renderer.destroy();
  process.exit(0);
}
