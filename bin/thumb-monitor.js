#!/usr/bin/env node
"use strict";

/**
 * thumb-monitor 統一入口（minmon）。
 *
 *   minmon            四合一分頁 TUI（Mining / Trading / OC Stats / Social）
 *   minmon --demo     TUI 用示範資料（不需 GPU / 錢包 / DB）
 *   minmon --web      四合一 Web 面板（預設 http://127.0.0.1:24868）
 *   minmon mcp        MCP 伺服器（stdio）：把 Mining/Trading/ML/OC 資料暴露給 agent
 *   minmon init       設定 unMineable API 憑證
 *   minmon check-pool 測試各地區 stratum 端點、挑最快的
 *
 * TUI 底層是 OpenTUI（ESM-only + 原生 FFI），需 Bun；Node 24 無 --experimental-ffi，
 * 所以非 Bun 環境會自動以 bun 重啟自己（偵測不到 bun 才報錯）。--web 純 Node 即可。
 *
 * 選項：--interval <秒> --hl <0x..> --sol <addr> --port <n> --oc-days <1|7|30|-1>
 */

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");

// Windows 上 bun 常以 .cmd/.ps1 shim 存在（npm 全域或 %USERPROFILE%\.bun\bin），
// spawnSync 不會自動解析這些 shim，所以主動把實際可執行檔找出來。
function resolveBun() {
  if (process.platform !== "win32") return "bun";
  const home = os.homedir();
  const appdata = process.env.APPDATA || path.join(home, "AppData", "Roaming");
  const candidates = [
    path.join(home, ".bun", "bin", "bun.exe"),
    // npm 全域安裝時 bun.cmd 實際指向這個真身
    path.join(appdata, "npm", "node_modules", "bun", "bin", "bun.exe"),
    path.join(appdata, "npm", "bun.exe"),
    path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "Microsoft", "WinGet", "Links", "bun.exe"),
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch (_) {}
  }
  // 退路：用 where.exe 查 PATH，優先 .exe（真身）再 .cmd
  const w = spawnSync("where.exe", ["bun"], { stdio: ["ignore", "pipe", "ignore"] });
  const lines = (w.status === 0 && w.stdout ? w.stdout.toString() : "")
    .split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const pick = lines.find((l) => /\.exe$/i.test(l)) || lines.find((l) => /\.cmd$/i.test(l)) || lines[0];
  if (pick) return pick;
  return "bun";
}

function parseArgs(argv) {
  const a = {
    web: false,
    noWeb: false,
    webPort: undefined,
    demo: false,
    interval: 10,
    hl: undefined,
    sol: undefined,
    port: undefined,
    ocDays: 7,
    command: "run",
    poolPort: 3333,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === "init") a.command = "init";
    else if (x === "check-pool") a.command = "check-pool";
    else if (x === "mcp") a.command = "mcp";
    else if (x === "--web") a.web = true;
    else if (x === "--no-web") a.noWeb = true;
    else if (x === "--web-port") a.webPort = parseInt(argv[++i], 10) || a.webPort;
    else if (x === "--demo") a.demo = true;
    else if (x === "--interval") a.interval = parseInt(argv[++i], 10) || a.interval;
    else if (x === "--hl") a.hl = argv[++i];
    else if (x === "--sol") a.sol = argv[++i];
    else if (x === "--port") a.port = parseInt(argv[++i], 10) || a.port;
    else if (x === "--oc-days") a.ocDays = parseInt(argv[++i], 10) || a.ocDays;
    else if (x === "--pool-port") a.poolPort = parseInt(argv[++i], 10) || a.poolPort;
    else if (x === "--help" || x === "-h") a.help = true;
  }
  return a;
}

function help() {
  console.log(`thumb-monitor (minmon) — 四合一監控：Mining · Trading · OC Stats · Social

Usage:
  minmon                 四合一分頁 TUI（需 Bun，未安裝會自動以 bun 重啟）
  minmon --demo          TUI 示範模式（不需 GPU / 錢包 / DB）
  minmon --web           四合一 Web 面板（純 Node）
  minmon mcp             MCP 伺服器（stdio）：Mining/Trading/ML 排行榜/OC Stats 直接給 agent 取用
  minmon init           設定 unMineable API 憑證
  minmon check-pool     測試各地區 stratum 端點、挑最快的

Options:
  --web                  只啟動 Web 面板（預設 http://127.0.0.1:24868）
  --no-web               TUI 啟動時不要同時開 Web（預設會一起開）
  --web-port <n>         TUI 內嵌 Web 的連線埠（預設 24868）
  --demo                 示範資料
  --interval <秒>        更新間隔，預設 10
  --hl <0x..>            Hyperliquid 帳戶地址（預設你的 Phantom EVM）
  --sol <address>        Solana 錢包地址（預設你的 Phantom）
  --port <n>             Web 偏好連線埠（預設 24868，或 THUMB_MONITOR_PORT；被占用或被 Windows 保留時自動往後找可用埠，實際網址見啟動訊息）
  --oc-days <1|7|30|-1>  OC Stats 天數，預設 7
  --pool-port <n>        check-pool 測試的 TCP 埠，預設 3333
  -h, --help             本說明

TUI 鍵盤：←/→ 或 Tab 切分頁 · 1-4 直跳分頁 · r 立即重抓 · q 離開
Web：四區塊 Mining / Trading / OC Stats / Social，定時自動更新

資料源：GPU/miner 本機 API · unMineable · Hyperliquid 公開 API · Solana RPC · opencode.db
唯讀監控，不持私鑰、不下單。
`);
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.help) return help();

  // --- 純 Node 子指令（不需 Bun）---
  if (a.command === "mcp") {
    require("../src/mcp/server.cjs").run();
    return;
  }
  if (a.command === "init") {
    const { runInit } = require("../src/mining/setup.cjs");
    return runInit();
  }
  if (a.command === "check-pool") {
    const { checkPool } = require("../src/mining/checkpool.js");
    return checkPool({ port: a.poolPort });
  }

  if (a.web) {
    if (a.port) process.env.THUMB_MONITOR_PORT = String(a.port);
    require("../src/web/server.js");
    return;
  }

  // --- TUI：需 Bun 的 FFI ---
  const isBun = typeof Bun !== "undefined";
  if (!isBun) {
    const bunPath = resolveBun();
    // Windows 的 .cmd/.ps1 shim 需要 shell 才能執行；.exe 則直接跑。
    const needShell = process.platform === "win32" && !/\.exe$/i.test(bunPath);
    const probe = spawnSync(bunPath, ["--version"], { stdio: "ignore", shell: needShell });
    if (probe.status === 0) {
      const entry = __filename;
      const fwd = process.argv.slice(2);
      const r = spawnSync(bunPath, [entry, ...fwd], { stdio: "inherit", shell: needShell });
      process.exit(r.status == null ? 1 : r.status);
    }
    console.error("分頁 TUI 需要 Bun（OpenTUI 原生 FFI）。請先安裝：winget install Oven-sh.Bun  (或 https://bun.sh)");
    console.error("或改用 Web 面板（純 Node）：minmon --web");
    process.exit(1);
  }

  const { runUnified } = await import("../src/tui/index.mjs");
  await runUnified({ demo: a.demo, interval: a.interval, hl: a.hl, sol: a.sol, ocDays: a.ocDays, web: !a.noWeb, webPort: a.webPort || a.port });
}

main().catch((e) => {
  console.error(e && e.stack ? e.stack : e);
  process.exit(1);
});