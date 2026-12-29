"use strict";

/**
 * thumb-monitor 統一 TUI 入口（ESM，因 @opentui/* 是 ESM-only）。
 *
 * 單一 minmon 指令、頂部分頁：[Mining] [Trading] [OC Stats] [Social]。
 *   - Mining / Trading：直連資料層（fetchMining / fetchAll）。
 *   - OC Stats：經 monitor 自己的 Web 埠（或 --no-web 時的 loopback）原生取 /api/stats。
 *   - Social：同一 Web 埠的 /api/social（Threads 指標＋跨平台觀看紀錄）。
 *
 * 鍵盤：←/→ 或 Tab 切分頁、q 離開、r 立即重抓、Ctrl+C 或右鍵複製滑鼠選取（Ctrl+C 無選取時離開）。
 * 需 Bun 的 FFI（Node 24 無 --experimental-ffi）；由 src/index.js 以 bun 重啟後叫起。
 */

import { createCliRenderer, MouseButton } from "@opentui/core";
import { createRoot, useKeyboard } from "@opentui/react";
import React, { useEffect, useRef, useState, useCallback } from "react";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { fetchAll } from "../trading/api.mjs";
import { fetchStats, fetchQuota, fetchReport, fetchSocial, stopServer } from "../ocstats/client.mjs";
import portutil from "../portutil.cjs";
import { App as MiningApp, h } from "../mining/app.cjs";
import { App as TradingApp } from "../trading/app.cjs";
import { App as OcApp } from "./ocstats-app.cjs";
import { App as SocialApp } from "./social-app.cjs";

const require = createRequire(import.meta.url);
const { findFreePort } = portutil;
const VERSION = require("../../package.json").version;
const { fetchMining } = require("../mining/data.cjs");
const HERE = path.dirname(fileURLToPath(import.meta.url));

// TUI 啟動時同時起 Web 面板（免額外引數）。port 由 opts.webPort / --web-port / 預設 24868，
// 實際綁定前先由 runUnified 探得可用埠（躲開被占用的埠與 Windows 保留範圍）。
let webChild = null;

/** Web 行程執行檔：Web 是純 Node 設計，用 Node 跑（TUI 本身才需要 Bun 的 FFI）。 */
function resolveNodeExe() {
  if (process.env.THUMB_MONITOR_NODE) return process.env.THUMB_MONITOR_NODE;
  const known = "C:\\Program Files\\nodejs\\node.exe";
  try { if (fs.existsSync(known)) return known; } catch (_) {}
  const base = path.basename(process.execPath || "").toLowerCase();
  if (base && !base.startsWith("bun")) return process.execPath;
  return "node";
}

/** 開 log 檔案的 append fd；開不了就退回 ignore，絕不讓 log 寫入弄壞 TUI 畫面。 */
function openLogFd(name) {
  try {
    const dir = path.join(os.homedir(), ".thumb-monitor", "logs");
    fs.mkdirSync(dir, { recursive: true });
    return fs.openSync(path.join(dir, name), "a");
  } catch (_) {
    return "ignore";
  }
}

function startWeb(port) {
  if (webChild) return;
  try {
    const outFd = openLogFd("web.log");
    const errFd = outFd === "ignore" ? "ignore" : openLogFd("web.log");
    // detached + unref：Web 是獨立常駐服務，TUI 按 q／Ctrl+C 退出後要繼續跑（使用者 2026-12-16 明示）。
    // 重新開啟 TUI 時由 probeExistingWeb 偵測並重用同一個 Web，不會再起第二個。
    webChild = spawn(resolveNodeExe(), [path.join(HERE, "..", "web", "server.js")], {
      env: { ...process.env, THUMB_MONITOR_PORT: String(port) },
      stdio: ["ignore", outFd, errFd],
      windowsHide: true,
      detached: true,
    });
    webChild.unref();
    webChild.on("error", () => {});
    webChild.on("exit", () => { webChild = null; });
  } catch (_) {}
}

/**
 * 探測既有 Web 是否已在該埠運行（TUI 重開時重用，不另起第二個）。
 * 以首頁是否含 minmon 字樣辨識，避免把其他占用同埠的服務當成自己的。
 */
export async function probeExistingWeb(port) {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 800);
    const r = await fetch(`http://127.0.0.1:${port}/`, { signal: ctl.signal });
    clearTimeout(timer);
    if (!r.ok) return false;
    const txt = await r.text();
    return /minmon/i.test(txt);
  } catch (_) {
    return false;
  }
}

const C = {
  bg: "#0b0e14",
  panel: "#11151f",
  border: "#1f2633",
  text: "#cdd6e0",
  dim: "#6b7686",
  green: "#4ade80",
  cyan: "#38bdf8",
  yellow: "#fbbf24",
  accent: "#38bdf8",
  faint: "#5b6b84",
  strong: "#e8eef7",
  panelAlt: "#17202f",
};

/**
 * TUI 執行期間禁止任何輸出印到終端畫面：console 與未捕捉例外一律寫入記錄檔。
 * 原因：OpenTUI 使用 alternate screen，任何寫入 stdout/stderr 的字都會蓋掉畫面，
 * 長時間運行後累積成亂碼與畫面消失（2026-12-07 實測回報）。
 * 記錄檔：~/.thumb-monitor/logs/tui.log（超過 2MB 自動輪替為 tui.log.old）。
 * 開發時可用 THUMB_MONITOR_KEEP_CONSOLE=1 恢復原始行為。
 */
function silenceConsoleToLog() {
  if (process.env.THUMB_MONITOR_KEEP_CONSOLE) return;
  try {
    const dir = path.join(os.homedir(), ".thumb-monitor", "logs");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "tui.log");
    try {
      if (fs.statSync(file).size > 2 * 1024 * 1024) fs.renameSync(file, file + ".old");
    } catch (_) {}
    const write = (level, args) => {
      try {
        const msg = args.map((a) => (a instanceof Error ? a.stack || a.message : typeof a === "string" ? a : JSON.stringify(a))).join(" ");
        fs.appendFileSync(file, `[${new Date().toISOString()}] ${level} ${msg}\n`);
      } catch (_) {}
    };
    for (const lvl of ["log", "info", "warn", "error", "debug"]) console[lvl] = (...a) => write(lvl.toUpperCase(), a);
    process.on("uncaughtException", (e) => write("UNCAUGHT", [e]));
    process.on("unhandledRejection", (e) => write("UNHANDLED", [e]));
  } catch (_) {}
}

const TABS = ["Mining", "Trading", "OC Stats", "Social"];

function TabBar({ active, copied }) {
  return h(
    "box",
    { style: { flexDirection: "row", backgroundColor: C.panel, paddingLeft: 1, paddingRight: 1 } },
    h("text", { fg: C.cyan, wrapMode: "none", truncate: true }, "\u25c6 "),
    ...TABS.map((t, i) =>
      h(
        "box",
        {
          key: t,
          style: {
            paddingLeft: 2,
            paddingRight: 2,
            marginRight: 1,
            backgroundColor: i === active ? C.cyan : C.panel,
          },
        },
        h("text", { fg: i === active ? C.bg : C.dim }, `[${t}]`)
      )
    ),
    // 版本號常駐右側，任何分頁都看得到現在跑的是哪一版
    h("box", { style: { flexGrow: 1 } }),
    copied
      ? h("text", { fg: C.green, wrapMode: "none", truncate: true }, "已複製到剪貼簿")
      : h("text", { fg: C.dim, wrapMode: "none", truncate: true }, `v${VERSION}`)
  );
}

function Root({ opts, registerRefresh, tab, setTab, ocDays, ocSort, renderer, sbRefs, copied, onRightClickCopy }) {
  const [data, setData] = useState({ mining: null, trading: null, oc: null, heat: null, quota: null, report: null, social: null });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setError(null);
    try {
      if (tab === 0) {
        const m = await fetchMining(opts);
        setData((d) => ({ ...d, mining: m }));
      } else if (tab === 1) {
        const t = await fetchAll({ hl: opts.hl, sol: opts.sol });
        setData((d) => ({ ...d, trading: t }));
      } else if (tab === 3) {
        const s = await fetchSocial();
        setData((d) => ({ ...d, social: s }));
      } else {
        const [o, heat, quota, rep] = await Promise.all([
          fetchStats(ocDays || 7),
          fetchStats(90).catch(() => null),
          fetchQuota().catch(() => null),
          fetchReport(ocDays || 7).catch(() => null),
        ]);
        setData((d) => ({
          ...d,
          oc: o,
          heat: heat && heat.trend ? heat.trend : d.heat,
          quota: quota || d.quota,
          report: rep && rep.ready && rep.report ? rep.report : d.report,
        }));
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
      busy.current = false;
    }
  }, [tab, ocDays, opts]);

  useEffect(() => {
    registerRefresh(refresh);
    refresh();
    // 週期性更新：同時肩負「保持事件迴圈存活」的責任——
    // 沒有這個 timer，TUI 渲染完就會因事件迴圈空掉而立即退出。
    const ms = Math.max(1, Number(opts.interval) || 10) * 1000;
    const id = setInterval(() => refresh(), ms);
    return () => clearInterval(id);
  }, [refresh, registerRefresh, opts.interval]);

  // 終端寬度每次渲染時現讀 renderer（Root 每次抓資料都會重繪，寬度至遲一個更新週期內跟上 resize）
  const termW = renderer?.width || 100;
  // 高度同理現讀：scrollbox 需要明確高度（見各 app 的 sbH），否則內容超高時分頁標籤會被擠出畫面
  const termH = renderer?.height || 40;

  let panel;
  if (tab === 0) panel = h(MiningApp, { data: data.mining, interval: opts.interval, loading, error, width: termW, height: termH, sbRef: sbRefs?.[0] });
  else if (tab === 1) panel = h(TradingApp, { data: data.trading, interval: opts.interval, loading, error, width: termW, height: termH, sbRef: sbRefs?.[1] });
  else if (tab === 3) panel = h(SocialApp, { data: data.social, interval: opts.interval, loading, error, width: termW, height: termH, sbRef: sbRefs?.[3] });
  else panel = h(OcApp, { data: data.oc, days: ocDays || 7, sortKey: ocSort || "cost", interval: opts.interval, loading, error, width: termW, height: termH, heatTrend: data.heat, quota: data.quota, report: data.report, sbRef: sbRefs?.[2] });

  return h(
    "box",
    {
      style: { flexGrow: 1, flexDirection: "column", backgroundColor: C.bg },
      // 右鍵複製：滑鼠選取後按右鍵即複製（與 Ctrl+C 共用 copySelection）；其他按鈕不攔截，維持選字/捲動
      onMouseDown: (ev) => {
        if (ev && ev.button === (MouseButton?.RIGHT ?? 2)) {
          try { ev.preventDefault?.(); } catch (_) {}
          try { ev.stopPropagation?.(); } catch (_) {}
          onRightClickCopy?.();
        }
      },
    },
    h(TabBar, { active: tab, copied }),
    panel
  );
}

export async function runUnified(opts = {}) {
  // 先接管所有輸出：TUI 畫面不容許任何字寫入終端（見 silenceConsoleToLog）
  silenceConsoleToLog();
  // useMouse 必須開啟：scrollbox 的滾輪捲動只在滑鼠開啟時才送得到（onMouseScroll）。
  // 複製文字：滑鼠選取後按右鍵或 Ctrl+C（見 copySelection）；Shift+拖曳仍可用終端原生選字。
  const renderer = await createCliRenderer({ exitOnCtrlC: true, backgroundColor: C.bg, useMouse: true });
  // 同時啟動 Web 面板（偏好 24868；--web=false 可關）。
  // 先探得真正可用的埠再啟動：偏好埠可能被占用或落在 Windows 保留範圍
  // （舊預設 4868 位於 4847–4946 整段綁不上，故預設改 24868）時自動往後找。
  // OC 資料層由 Web 行程原生持有（同一埠的 /api/*），client 連這個埠即可；
  // --no-web 時 client 改在 TUI 行程內起 loopback 原生入口，資料層仍只初始化一次。
  const preferredWebPort = Number(opts.webPort) || 24868;
  if (opts.web !== false) {
    // 上次 TUI 退出後留下的 Web 還在同一埠就重用（Web 常駐、不隨 TUI 結束）；
    // 只有在該埠沒有自己的 Web 時才探新埠並啟動新行程。
    const reuse = await probeExistingWeb(preferredWebPort);
    const actualWebPort = reuse ? preferredWebPort : await findFreePort(preferredWebPort);
    process.env.THUMB_MONITOR_WEB_PORT = String(actualWebPort);
    if (!reuse) startWeb(actualWebPort);
  } else {
    delete process.env.THUMB_MONITOR_WEB_PORT;
  }
  // 預熱其他分頁的資料源（不等待結果）：先建立上游連線、拉起 OC 子服務，
  // 切到 Trading／OC 分頁時就不用等冷連線與子服務啟動。
  fetchAll({ hl: opts.hl, sol: opts.sol }).catch(() => {});
  fetchStats(opts.ocDays || 7).catch(() => {});
  fetchStats(90).catch(() => {});
  fetchQuota().catch(() => {});
  fetchReport(opts.ocDays || 7).catch(() => {});
  fetchSocial().catch(() => {});
  const ctx = { refresh: null };

  const root = createRoot(renderer);
  root.render(
    h(UnifiedFrame, {
      renderer,
      opts,
      registerRefresh: (fn) => { ctx.refresh = fn; },
      getRefresh: () => ctx.refresh,
    })
  );

  return new Promise((resolve) => {
    process.on("exit", () => {
      // Web 常駐：TUI 結束時只收自己的 loopback OC 入口，不碰 detached 的 Web 行程
      stopServer();
      resolve();
    });
  });
}

/**
 * 把目前滑鼠選取文字送進剪貼簿（OSC52 + Windows 宿主備援），成功回 true。
 * Ctrl+C 與右鍵共用；無選取回 false。
 */
export function copySelection(renderer) {
  try {
    if (!renderer?.hasSelection) return false;
    const sel = renderer.getSelection();
    const txt = sel?.getSelectedText ? sel.getSelectedText() : sel?.text || "";
    if (!txt) return false;
    try { renderer.copyToClipboardOSC52?.(txt); } catch (_) {}
    // Windows 宿主剪貼簿備援：文字經 stdin 餵入，避免引號轉義問題。
    // 注意：stdin 進 PS 時若用 $input 逐行讀，會以主控台 OEM/Big5 編碼解碼 UTF-8 bytes，
    // CJK 變亂碼且因 spawn 較慢會覆寫 OSC52 的正確文字（實測複製中文全壞、ASCII 正常）。
    // 改讀原始 bytes 並明確以 UTF-8 解碼，兩條路徑寫入同內容、不再互相覆寫成亂碼。
    try {
      const psScript = "$s=[Console]::OpenStandardInput(); $m=New-Object System.IO.MemoryStream; $s.CopyTo($m); $t=[Text.Encoding]::UTF8.GetString($m.ToArray()); Set-Clipboard -Value $t";
      const ps = spawn("powershell.exe", ["-NoProfile", "-Command", psScript], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
      ps.on("error", () => {});
      if (ps.stdin) { ps.stdin.on("error", () => {}); ps.stdin.end(txt); }
    } catch (_) {}
    try { renderer.clearSelection(); } catch (_) {}
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * 統一介面根元件（module 層級，方便測試掛載）。
 * 分頁狀態放這裡，鍵盤回呼才拿得到 setTab（先前放在子元件造成 ReferenceError）。
 */
export function UnifiedFrame({ renderer, opts = {}, registerRefresh, getRefresh }) {
  const [tab, setTab] = useState(0);
  const [ocDays, setOcDays] = useState(opts.ocDays || 7);
  const [ocSort, setOcSort] = useState("cost");
  const [copied, setCopied] = useState(false);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  // 每頁一個 scrollbox ref（PgDn/j/k 捲動整頁；ref 由各 app 掛到外層 scrollbox）
  const sbRefs = [useRef(null), useRef(null), useRef(null), useRef(null)];
  // 複製目前選取並顯示提示（Ctrl+C 與右鍵共用）
  const doCopy = () => {
    if (!copySelection(renderer)) return false;
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
    return true;
  };
  useKeyboard((key) => {
    const n = (key.name || "").toLowerCase();
    // 複製選取：有選取範圍時 Ctrl+C（或 Ctrl+Shift+C）先複製再清除；無選取才離開。
    // 終端選字由 OpenTUI 原生滑鼠選取處理（useMouse:true），這裡只負責把選取文字送進剪貼簿。
    if ((key.ctrl && n === "c") || (key.ctrl && key.shift && n === "c")) {
      if (doCopy()) return;
      // 無選取：Ctrl+C 維持離開行為（Web 常駐，不隨 TUI 關閉）
      try { stopServer(); } catch (_) {}
      try { renderer.destroy(); } catch (_) {}
      return;
    }
    if (n === "q") {
      // 只關 TUI 本身與其 loopback OC 入口；Web 是獨立常駐服務，繼續在 24868 運行
      stopServer();
      renderer.destroy();
    } else if (n === "r") {
      const fn = typeof getRefresh === "function" ? getRefresh() : null;
      if (fn) fn();
    } else if (n === "tab" || n === "right") {
      setTab((t) => (t + 1) % TABS.length);
    } else if (n === "left") {
      setTab((t) => (t + TABS.length - 1) % TABS.length);
    } else if (n === "1" || n === "2" || n === "3" || n === "4") {
      setTab(Number(n) - 1);
    } else if (n === "d" && tabRef.current === 2) {
      // OC 頁面內切換統計週期：1d → 7d → 30d → all(-1) 循環
      setOcDays((d) => (d === 1 ? 7 : d === 7 ? 30 : d === 30 ? -1 : 1));
    } else if (n === "s" && tabRef.current === 2) {
      // OC 頁面內循環模型排序：花費 → 訊息 → Input → Output → Cache 讀 → 速度
      const keys = ["cost", "messages", "input", "output", "cacheRead", "speed"];
      setOcSort((k) => keys[(keys.indexOf(k) + 1) % keys.length]);
    } else if (n === "pagedown" || n === "page-down" || n === "j") {
      sbRefs[tabRef.current]?.current?.scrollBy(12);
    } else if (n === "pageup" || n === "page-up" || n === "k") {
      sbRefs[tabRef.current]?.current?.scrollBy(-12);
    } else if (n === "home") {
      sbRefs[tabRef.current]?.current?.scrollTo(0);
    } else if (n === "end") {
      sbRefs[tabRef.current]?.current?.scrollTo(1e9);
    }
  });
  return h(Root, { opts, registerRefresh, tab, setTab, ocDays, ocSort, renderer, sbRefs, copied, onRightClickCopy: doCopy });
}