# thumb-monitor (minmon)

四合一終端機 / Web 監控面板，單一指令 `minmon`：

| 分頁 | 資料源 | 內容 |
|---|---|---|
| **Mining** | 本機 GPU（nvidia-smi）、SRBMiner/XMRig 本地 API、unMineable、Pearl 網路 | 算力、GPU 溫度/功耗/時脈、接受/拒絕 shares、池餘額與出金門檻、各幣出金預估時間、資產 |
| **Trading** | Vest Markets API（本機 `vest_api.py info --json` 唯讀查詢）、Hyperliquid 公開 API、Solana RPC + Jupiter 價格、本機 `ml_lab`/`ml_live` 檔案 | Vest Funded 權益估約/累計盈虧/剩餘回撤額度/持倉（含 TP/SL 在簿狀態）、Hyperliquid 帳戶淨值、持倉與未實現損益、歷史勝率/已實現/手續/爆倉、Solana 現貨、ML 排行榜（變體設定×紙上帳戶，按權益排序，<30 筆平倉標「樣本不足」不排名，CHAMPION 列讀正式帳戶）。Web Trading 另有：5 秒即時報價層（價格/浮動損益/權益，JSON 結構與即時值分層不互相覆蓋）、15 秒更新 15m K 線（畫進場/TP/SL 水平線、關注清單可鎖定）、市場/績效兩頁自動輪播（預設 30 秒，`?rotate=N` 調整、`?rotate=0` 關閉並回到一般版面） |
| **OC Stats** | 本機 opencode.db、KeyRuo 用量 API | 每日 Token 趨勢、含與不含快取的單日峰值、各模型成本排行、KeyRuo 可用餘額與每日回饋試算 |
| **Social** | `.work/social/*.db`（tools/social 的 Python 同步器每 10 分鐘寫入） | Threads 追蹤者/最新一日瀏覽/貼文互動數、跨平台觀看紀錄（近 14 天趨勢、平台統計、最近看過） |

唯讀監控：**不持私鑰、不下單、不轉帳**。所有資料都是抓來看，沒有任何寫入交易或鏈上動作的程式碼。

---

## 安裝

```bash
npm install -g thumb-monitor
```

需求：

- **Node ≥ 18**（Web 面板 `--web` 純 Node 即可）。
- **Bun ≥ 1.3.14**：分頁 TUI 底層是 OpenTUI（原生 FFI）。Node 24 無 `--experimental-ffi`，所以 `minmon` 在沒有 Bun 時會自動以 `bun` 重啟自己；偵測不到 Bun 才會提示安裝（`winget install Oven-sh.Bun` 或 https://bun.sh）。

## 使用

```bash
minmon                  # 四合一分頁 TUI（Mining / Trading / OC Stats / Social），同時自動起 Web
minmon --demo           # 示範模式（不需 GPU / 錢包 / DB）
minmon --web            # 只開四合一 Web 面板（http://127.0.0.1:24868）
minmon mcp              # MCP 伺服器（stdio），讓 agent 直接取得 Mining/Trading/ML/OC 資料
minmon --no-web         # TUI 但不自動起 Web
minmon init             # 設定 unMineable API 憑證（存到 ~/.mining-monitor.json 並驗證）
minmon check-pool       # 測試各地區 stratum 端點、推薦最快的
```

### 選項

| 選項 | 說明 |
|---|---|
| `--web` | 只啟動 Web 面板（預設 http://127.0.0.1:24868） |
| `--no-web` | TUI 啟動時不要同時開 Web（預設兩者一起開） |
| `--web-port <n>` | TUI 內嵌 Web 的連線埠（預設 24868）。Web 為獨立常駐服務：TUI 按 `q`／Ctrl+C 退出後仍在該埠繼續運行；重開 TUI 時若偵測到同埠已有自己的 Web 會直接重用，不再另起第二個 |
| `--demo` | 示範資料 |
| `--interval <秒>` | 更新間隔，預設 10 |
| `--hl <0x..>` | Hyperliquid 帳戶地址（預設你的 Phantom EVM） |
| `--sol <address>` | Solana 錢包地址（預設你的 Phantom） |
| `--port <n>` | Web 連線埠（預設 24868，或環境變數 `THUMB_MONITOR_PORT`） |
| `--oc-days <1\|7\|30\|-1>` | OC Stats 天數，預設 7 |
| `--pool-port <n>` | `check-pool` 測試的 TCP 埠，預設 3333 |
| `-h, --help` | 說明 |

### 子指令

- `minmon init`：unMineable 憑證設定精靈。輸入 upk_/usk_ 後存到 `~/.mining-monitor.json`（0600）並立即驗證 DOGE 餘額。
- `minmon check-pool [--pool-port 3333]`：TCP 測試 unMineable 各地區 PearlPow 端點（default/eu/us/asia），印出最快可達者與對應 `--pool` 引數。
- `minmon mcp`：MCP 伺服器（stdio，JSON-RPC 2.0 逐行）。工具：`mining_snapshot`、`trading_snapshot`、`mllab_leaderboard`、`oc_stats`、`oc_report`、`oc_quota`、`web_status`。在 OpenCode 的 `opencode.json` 以 local MCP 註冊（`command: ["node", "<repo>/bin/thumb-monitor.js", "mcp"]`），agent 即可直接取得與 TUI/Web 相同的資料，不需透過 shell。

### TUI 鍵盤

- `←` / `→`、`Tab`：切換分頁（Mining → Trading → OC Stats → Social）
- `1` / `2` / `3` / `4`：直接跳分頁
- `r`：立即重抓
- `q` 或 `Ctrl+C`：離開

每個分頁的資料各自快取：切換時先顯示舊資料再背景更新，不會卡在「載入中」。面板會撐滿整個終端機高度（不再只佔上半螢幕）。

Web 面板預設顯示總覽。按 `←` / `→` 或 `1` 至 `4` 切頁，`D` 切換總覽與明細，`R` 立即更新。交易頁的市場與績效輪播只在明細啟用。切到背景會暫停自動請求。

開啟 [OC Stats](http://127.0.0.1:24868/#oc) 可切換今天、7 天、30 天、90 天或全部。點選折線圖後可用方向鍵逐日查看。KeyRuo 卡片獨立顯示今日用量，不受本機統計期間影響。

埠說明：Web 預設連線埠 24868（舊預設 4868 位於 Windows/Hyper-V 常保留的 4847–4946 範圍內、會回 EACCES 而非「已被占用」，故改用 24868），只綁 `127.0.0.1`。若偏好埠被占用或落在系統保留範圍，啟動時會自動往後找可用埠，並在啟動訊息印出實際網址以該網址為準。

---

## 資料源與隱私

- **Mining**：`nvidia-smi`、SRBMiner（預設 :60130）/XMRig（:60070）本地 API、unMineable API（憑證可從 env / 設定檔讀取，唯讀查詢）、Pearl 公開端點。
- **Trading**：Hyperliquid `api.hyperliquid.xyz/info`（公開）、Solana 主網 RPC（公開）+ Jupiter 價格（公開）。只讀地址的公開鏈上資料，不需要私鑰。
- **OC Stats**：本機 opencode 的 `opencode.db`（唯讀、WAL 模式），由 monitor 內建的 OC Stats 資料層（`src/ocstats`）掃描。它與 Web 面板同行程運行，不再另開子服務或第二個埠，獨立的 opencode-statboard（oc-stats）專案已不需要。
- **KeyRuo**：若 OpenCode 已設定 `keyruo` 或 `keyruo-sol`，後端會使用這些金鑰向 KeyRuo 查詢用量，瀏覽器不會收到金鑰。用量依已連接金鑰加總，共用帳戶餘額只取一次。Web 依今日實付試算各階累計回饋，每日台灣時間 00:00 重算；實際入帳以官網為準。

環境變數：

| 變數 | 用途 |
|---|---|
| `THUMB_MONITOR_PORT` / `OC_PORT` | Web 連線埠 |
| `HL_ADDRESS` / `SOL_ADDRESS` | 交易面板預設地址 |
| `OPENCODE_DATA` | 自訂 opencode.db 路徑（OC Stats） |
| `UNMINEABLE_API_KEY` / `UNMINEABLE_API_SECRET` | unMineable 唯讀憑證 |

## 開發

```bash
npm run check     # 語法檢查
npm run web       # 啟動 Web 面板
npm run demo      # 示範 TUI
```

原始碼結構見 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

## License

[MIT + NO CLAUDE（MITNC-1.0）](LICENSE) © thumb2086
