# 架構

thumb-monitor 是一個 monorepo，把三個原本的獨立專案整併成單一 `minmon` 指令與單一 Web 面板：

- 原本 `mining-monitor`（GPU 挖礦 TUI）
- 原本交易面板（Hyperliquid + Solana）
- 原本 `opencode-statboard` / oc-stats（opencode 用量統計）——現已完全原生併入 monitor，獨立專案不再是執行期依賴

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
│  ├─ ocstats/              OC Stats 原生資料層（原 oc-stats 全部功能併入）
│  │  ├─ server.js          資料層核心：掃描/歸因/報表 + HTTP 處理器 handleHttpRequest（由 Web 原生掛載）
│  │  ├─ attr-worker.js     worker_threads 重掃描
│  │  ├─ pricing.js         模型定價表
│  │  ├─ check-lib.js
│  │  └─ client.mjs         連 Web 埠（或 TUI 行程內 loopback）取 /api/stats、/api/social（供統一 TUI）
│  ├─ portutil.cjs           找可用埠（跳過被占用與系統保留範圍）
│  ├─ tui/                  統一 TUI
│  │  ├─ index.mjs          分頁 shell（Mining/Trading/OC Stats/Social）+ 鍵盤
│  │  ├─ ocstats-app.cjs    OC Stats 面板
│  │  └─ social-app.cjs     Social 面板（Threads＋觀看紀錄）
│  └─ web/
│     ├─ server.js          統一 Web 伺服器（路由 + 四合一前端）
│     └─ social-data.cjs    Social 資料唯讀層（.work/social/*.db，Web 與 loopback 共用）
└─ web/index.html           四合一前端（Mining/Trading/OC Stats/Social 四區塊）
```

## 資料流

兩種呈現共用同一批資料層：

- **TUI**（`src/tui/index.mjs`，ESM + OpenTUI）
  - Mining：`require("../mining/data.cjs").fetchMining(opts)` 直連。
  - Trading：`import("../trading/api.mjs").fetchAll({hl,sol})` 直連。
  - OC Stats：`src/ocstats/client.mjs` 連到 monitor 自己的 Web 埠（TUI 啟動時先探得可用埠）取 `/api/stats`；`--no-web` 時改在 TUI 行程內起 loopback 入口掛載同一個處理器。全程不 spawn 子服務。
  - Social：同一條路取 `/api/social`（Threads 指標＋跨平台觀看紀錄，唯讀 `.work/social/*.db`）；`--no-web` 時由 loopback 以 `src/web/social-data.cjs` 原生供應，與 Web 行程同一份查詢邏輯。
  - 為何 OC 不直接在 TUI 行程呼叫資料函式：TUI 與 Web 是兩個行程，資料層只在其中一個初始化（預設 Web 行程），另一個走本機 HTTP，避免兩顆行程對同一顆 DB 重複全量掃描；重掃本身仍由資料層的 worker thread 執行，請求路徑只讀快取。

- **Web**（`src/web/server.js`，純 Node http）
  - `/api/mining` → `fetchMining`
  - `/api/trading` → `import("../trading/api.mjs").fetchAll`
  - `/api/social` → 唯讀 `.work/social/*.db`（tools/social 的 Python 同步器每 10 分鐘寫入）
  - `/api/ocstats` 與其他 `/api/*` → 在 Web 行程內原生呼叫 OC 處理器 `handleHttpRequest`（無子行程、無第二個埠）
  - `/` → `web/index.html` 四區塊前端，每 10s 輪詢各 endpoint。
  - 綁埠：偏好 24868（舊預設 4868 位於常保留範圍內故改用）只綁 `127.0.0.1`；被占用（EADDRINUSE）或被系統保留（EACCES，如 Hyper-V 的 4847–4946）時自動往後找可用埠，啟動訊息印出實際網址。

## 入口與執行環境

`bin/thumb-monitor.js`：

- `--web`：直接 `require("../src/web/server.js")`，純 Node。
- 預設 TUI：OpenTUI 是 ESM-only + 原生 FFI。Node 24 無 `--experimental-ffi`（需 26.4+），所以非 Bun 環境用 `spawnSync(bun, [__filename, ...])` 重啟；偵測不到 bun 才報錯並提示改用 `--web`。

## 設計原則

- **唯讀**：沒有任何下單、轉帳、寫鏈的程式碼。交易面板只讀公開鏈上/交易所資料。
- **零框架**：Web 伺服器（含原生 OC 路由）都用 Node 內建 http，前端單檔無框架。
- **共用資料層**：TUI 與 Web 共用同一批資料層；OC 資料層由 Web 行程（或 `--no-web` 時的 TUI 行程）單一初始化，呈現邏輯不重複。
- **效能**：OC Stats 掃描只在資料層的 worker thread 跑，請求路徑只讀快取結果。
- **埠容錯**：偏好埠不可用（占用或系統保留）自動往後找，實際埠以啟動訊息為準；子行程的 stdout/stderr 一律寫 log 檔（`~/.thumb-monitor/logs/`），不吞錯誤、也不弄髒 TUI 畫面。