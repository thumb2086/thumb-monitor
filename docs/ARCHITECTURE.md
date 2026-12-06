# 架構

thumb-monitor 是一個 monorepo，把三個原本的獨立專案整併成單一 `minmon` 指令與單一 Web 面板：

- 原本 `mining-monitor`（GPU 挖礦 TUI）
- 原本交易面板（Hyperliquid + Solana）
- 原本 `opencode-statboard` / oc-stats（opencode 用量統計）

## 目錄

```
thumb-monitor/
├─ bin/thumb-monitor.js     入口：解析 --web/--demo，TUI 時以 bun 重啟
├─ src/
│  ├─ mining/               挖礦資料層 + OpenTUI 面板
│  │  ├─ gpu.js miner.js pool.js checkpool.js   底層抓取（CJS）
│  │  ├─ data.cjs           fetchMining() → 正規化快照
│  │  └─ app.cjs            OpenTUI React 面板
│  ├─ trading/              交易資料層 + 面板
│  │  ├─ api.mjs            fetchAll() → {hyper, solana}
│  │  ├─ app.cjs            OpenTUI React 面板
│  │  └─ index.mjs          獨立交易 TUI（被統一 TUI 重用 api/app）
│  ├─ ocstats/              內嵌 opencode-statboard 子服務
│  │  ├─ server.js          零框架 http 伺服器（掃描 opencode.db）
│  │  ├─ attr-worker.js     worker_threads 重掃描
│  │  ├─ pricing.js         模型定價表
│  │  ├─ check-lib.js
│  │  └─ client.mjs         spawn 子服務 + 取 /api/stats（供統一 TUI）
│  ├─ tui/                  統一 TUI
│  │  ├─ index.mjs          分頁 shell（Mining/Trading/OC Stats）+ 鍵盤
│  │  └─ ocstats-app.cjs    OC Stats 面板
│  └─ web/
│     └─ server.js          統一 Web 伺服器（路由 + 三合一前端）
└─ web/index.html           三合一前端（Mining/Trading/OC Stats 三區塊）
```

## 資料流

兩種呈現共用同一批資料層：

- **TUI**（`src/tui/index.mjs`，ESM + OpenTUI）
  - Mining：`require("../mining/data.cjs").fetchMining(opts)` 直連。
  - Trading：`import("../trading/api.mjs").fetchAll({hl,sol})` 直連。
  - OC Stats：`src/ocstats/client.mjs` spawn `server.js` 子行程，HTTP 取 `/api/stats`。
  - 為何分兩種走法：Mining/Trading 資料層輕量、可程序中直接呼叫；OC Stats 掃描必須在 worker（避免阻塞、避免請求路徑跑全掃），所以走子服務 HTTP。

- **Web**（`src/web/server.js`，純 Node http）
  - `/api/mining` → `fetchMining`
  - `/api/trading` → `import("../trading/api.mjs").fetchAll`
  - `/api/ocstats` 與其他 `/api/*` → 代理到內嵌 oc-stats 子服務（`OC_PORT = PORT+1`）
  - `/` → `web/index.html` 三區塊前端，每 10s 輪詢三個 endpoint。

## 入口與執行環境

`bin/thumb-monitor.js`：

- `--web`：直接 `require("../src/web/server.js")`，純 Node。
- 預設 TUI：OpenTUI 是 ESM-only + 原生 FFI。Node 24 無 `--experimental-ffi`（需 26.4+），所以非 Bun 環境用 `spawnSync(bun, [__filename, ...])` 重啟；偵測不到 bun 才報錯並提示改用 `--web`。

## 設計原則

- **唯讀**：沒有任何下單、轉帳、寫鏈的程式碼。交易面板只讀公開鏈上/交易所資料。
- **零框架**：Web 伺服器與 oc-stats 子服務都用 Node 內建 http，前端單檔無框架。
- **共用資料層**：TUI 與 Web 呼叫同一批 `fetch*` 函式，呈現邏輯不重複。
- **效能**：OC Stats 掃描只在子服務的 worker 跑，請求路徑只讀快取結果。