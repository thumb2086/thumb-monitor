"use strict";

/**
 * 交易面板 OpenTUI（React 宣告式，createElement 直接呼叫，免 JSX 轉譯）。
 *
 * 版面（上而下，無間距、資訊密集）：
 *   標題列     minmon --trading · 真實鏈上/交易所資料 · 更新時間
 *   帳戶總覽   Hyperliquid 淨值 / 未實現 / Solana 現貨估值
 *   持倉區     每個永續倉位一列（多空、規模、進場、現價、未實現、ROE、清算、槓桿）
 *   戰績區     勝率、已實現、手續費、builder、淨損益、爆倉次數
 *   各標的分帳 每標的 一列（已實現 / 手續 / 筆數）
 *   Solana      SOL 餘額 + 前幾大 SPL 代幣
 *   底部        q 離開 · r 立即重抓 · 自動 N 秒更新
 */

const React = require("react");
const { createElement: h, useEffect, useState, useCallback } = React;

const C = {
  bg: "#0b0e14",
  panel: "#11151f",
  border: "#1f2633",
  text: "#cdd6e0",
  dim: "#6b7686",
  green: "#4ade80",
  red: "#f87171",
  yellow: "#fbbf24",
  cyan: "#38bdf8",
  magenta: "#c084fc",
  accent: "#34d399",
  faint: "#5f6f88",
  strong: "#e8eef7",
  panelAlt: "#17202f",
};

function money(n, dp = 2) {
  if (n == null || !Number.isFinite(n)) return "—";
  const s = n.toFixed(dp);
  return n >= 0 ? `+${s}` : s;
}
function usd(n, dp = 2) {
  if (n == null || !Number.isFinite(n)) return "—";
  return `$${n.toFixed(dp)}`;
}
function pct(n, dp = 1) {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${n.toFixed(dp)}%`;
}
function pnlColor(n) {
  if (n == null || !Number.isFinite(n)) return C.dim;
  return n > 0 ? C.green : n < 0 ? C.red : C.dim;
}

// 顯示寬度工具：CJK 全形字算 2 格，避免多欄版面在終端上對不齊。
function vw(s) {
  let w = 0;
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    const wide =
      (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0x303e) || (c >= 0x3041 && c <= 0xa4cf) ||
      (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe6f) ||
      (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x20000 && c <= 0x3fffd);
    w += wide ? 2 : 1;
  }
  return w;
}
function padEndDisp(s, w) {
  s = String(s);
  const d = vw(s);
  return d >= w ? s : s + " ".repeat(w - d);
}
function truncDisp(s, w) {
  s = String(s);
  let out = "";
  let d = 0;
  for (const ch of s) {
    const cw = vw(ch);
    if (d + cw > w) break;
    out += ch;
    d += cw;
  }
  return out;
}
function clock(ts) {
  const d = new Date(ts);
  const p = (x) => String(x).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** 一個帶標題的方塊。 */
function Panel({ title, flex = 0, children, style }) {
  return h(
    "box",
    {
      style: {
        border: true,
        borderStyle: "rounded",
        borderColor: C.border,
        titleColor: C.accent,
        title,
        titleContent: `◆ ${title}`,
        flexDirection: "column",
        flexGrow: flex,
        flexShrink: 0,
        backgroundColor: C.panel,
        padding: 0,
        ...style,
      },
    },
    children
  );
}

/** 一行 key/value 文字。 */
function Row({ label, value, valueFg, labelFg = C.dim }) {
  // 定寬標籤欄：值緊接在標籤後，寬終端時不再被 space-between 推到最右緣（版面更緊湊易讀）。
  return h(
    "text",
    { fg: labelFg, wrapMode: "none", truncate: true },
    padEndDisp(truncDisp(label, 20), 20),
    h("span", { fg: valueFg || C.strong }, value)
  );
}


function KpiCard({ label, value, sub, fg = C.strong }) {
  return h(
    "box",
    { style: { flexGrow: 1, flexShrink: 0, backgroundColor: C.panelAlt, paddingLeft: 1, paddingRight: 1, marginRight: 1 } },
    h("text", { fg: C.faint, wrapMode: "none", truncate: true }, label),
    h("text", { fg, wrapMode: "none", truncate: true }, value),
    h("text", { fg: C.dim, wrapMode: "none", truncate: true }, sub || " ")
  );
}
const BRAILLE_DOTS = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]];
// 盲文折線圖：每格 2x4 點，比 ASCII 階層字元細緻；zero=true 時加零線點列
function brailleChart(pts, colsW, rowsH, opts = {}) {
  if (!pts || pts.length < 2 || colsW < 4 || rowsH < 1) return [];
  const dotsW = colsW * 2, dotsH = rowsH * 4;
  const vals = [];
  for (let x = 0; x < dotsW; x++) {
    const f = (x / Math.max(1, dotsW - 1)) * (pts.length - 1);
    const i = Math.floor(f), fr = f - i;
    vals.push(pts[i] * (1 - fr) + pts[Math.min(pts.length - 1, i + 1)] * fr);
  }
  let mn = Math.min(...vals), mx = Math.max(...vals);
  if (opts.zero) { mn = Math.min(mn, 0); mx = Math.max(mx, 0); }
  const rg0 = mx - mn || Math.abs(mx) * 0.1 || 1;
  const base = mn - rg0 * 0.08, span = rg0 * 1.16;
  const yOf = (v) => Math.max(0, Math.min(dotsH - 1, Math.round((1 - (v - base) / span) * (dotsH - 1))));
  const grid = Array.from({ length: dotsH }, () => Array(dotsW).fill(false));
  let prevY = yOf(vals[0]);
  for (let x = 0; x < dotsW; x++) {
    const y = yOf(vals[x]);
    for (let yy = Math.min(prevY, y); yy <= Math.max(prevY, y); yy++) grid[yy][x] = true;
    prevY = y;
  }
  if (opts.zero) { const zy = yOf(0); for (let x = 0; x < dotsW; x++) grid[zy][x] = true; }
  const out = [];
  for (let r = 0; r < rowsH; r++) {
    let s = "";
    for (let c = 0; c < colsW; c++) {
      let bits = 0;
      for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 2; dx++) if (grid[r * 4 + dy][c * 2 + dx]) bits |= BRAILLE_DOTS[dy][dx];
      s += String.fromCharCode(0x2800 + bits);
    }
    out.push(s);
  }
  return out;
}
// 平滑水平長條：用 1/8 格部分方塊補尾，總寬固定 w 格
function hbar(v, mx, w) {
  const PART = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];
  if (w <= 0) return "";
  if (!(mx > 0)) return " ".repeat(w);
  const e = Math.max(0, Math.min(w * 8, Math.round((v / mx) * w * 8)));
  const full = Math.floor(e / 8), rem = e % 8;
  return "█".repeat(full) + (rem ? PART[rem] : "") + " ".repeat(Math.max(0, w - full - (rem ? 1 : 0)));
}

function App({ data, interval, loading, error, width = 100, height = 40, sbRef }) {
  const hyper = data?.hyper || {};
  const sol = data?.solana || {};
  const vest = data?.vest || null;
  const ml = data?.mllab || null;
  const stats = hyper.stats || {};
  const eqPts = (stats.equityCurve || []).map((p) => p.cum).filter((v) => v != null);
  // 淨損益多列折線圖（含零線）：依半寬面板可用寬度燒成 cols×6 格點陣，峰谷與零線一眼可見
  const eqRows = eqPts.length >= 2 ? brailleChart(eqPts, Math.max(12, Math.floor((Number(width) || 100) / 2) - 10), 6, { zero: true }) : [];
  const positions = hyper.positions || [];
  const acct = hyper.account || {};
  const fills = (hyper.fills || []).slice().sort((a, b) => (b.time || 0) - (a.time || 0));
  // 每幣成交價序列（舊→新），給分帳列 sparkline 用
  const pxByCoin = {};
  for (const f of [...fills].reverse()) {
    const px = parseFloat(f.px);
    if (px > 0) (pxByCoin[f.coin] ||= []).push(px);
  }

  // 捲動 ref 由 Root 傳入（UnifiedFrame 統一處理 PgDn/j/k 捲動鍵）；單獨渲染時用本地 ref
  const localSb = React.useRef(null);
  const scrRef = sbRef || localSb;

  const unreal = positions.reduce((s, p) => s + (p.uPnl || 0), 0);
  // 面板可用寬度：多欄列一律改單一 text 定寬排版（不用 flex space-between，否則每列內容寬不同、欄位左右漂移）；
  // 寬度依終端寬度封頂，wrapMode none 保底防換行錯位。halfW 為左右並排面板的可用寬度。
  const innerW = Math.max(24, (Number(width) || 100) - 6);
  // scrollbox 必須給明確高度（終端高扣掉分頁列/標題列/頁尾列）：只靠 flexGrow 時內容超高會讓 scrollbox
  // 長超過分配高度，整欄被上推、分頁標籤被擠出畫面（1.3.0 實測重現）。
  const sbH = Math.max(1, (Number(height) || 40) - 3);
  const halfW = Math.max(24, Math.floor((Number(width) || 100) / 2) - 6);

  return h(
    "box",
    { style: { flexGrow: 1, flexDirection: "column", backgroundColor: C.bg } },

    // 標題列
    h(
      "box",
      { style: { flexDirection: "row", justifyContent: "space-between", paddingLeft: 1, paddingRight: 1 } },
      h("text", { fg: C.text, wrapMode: "none", truncate: true }, h("span", { fg: C.accent }, "\u258d "), "minmon · trading"),
      h(
        "text",
        { fg: C.dim },
        loading ? "抓取中…" : error ? `部分失敗: ${error}` : `更新 ${clock(data?.at)} · 每 ${interval}s · 真實資料`
      )
    ),

    // 頁面捲動：全部面板包進 scrollbox，面板自然高度、長列表全量渲染；
    // 超出終端高度時用 PgDn/PgUp 或 j/k 捲動整頁（不再只顯示前 8 筆、底部被裁）
    h(
      "scrollbox",
      { ref: scrRef, style: { height: sbH, flexShrink: 0 }, verticalScrollbarOptions: { showArrows: false } },
      h("box", { style: { flexDirection: "column", flexGrow: 1, flexShrink: 0 } },

    // 帳戶總覽（單欄 label:值：左右兩欄無間隔時左欄的值會與右欄標籤黏在一起，改單欄避免碰撞）
    h(
      Panel,
      { title: "帳戶總覽" },
      h(
        "box",
        { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
        ...(innerW >= 76 ? [
          h("box", { style: { flexDirection: "row", paddingLeft: 1, paddingRight: 1 } },
            h(KpiCard, { label: "Hyperliquid 淨值", value: usd(acct.value), sub: `已用 ${usd(acct.marginUsed)}` }),
            h(KpiCard, { label: "未實現損益", value: money(unreal, 2), sub: `${positions.length} 持倉`, fg: pnlColor(unreal) }),
            h(KpiCard, { label: "Solana 現貨", value: usd(sol.totalUsd), sub: `SOL ${(sol.sol || 0).toFixed(4)}` }),
            h(KpiCard, { label: "SOL 餘額", value: (sol.sol || 0).toFixed(4), sub: `@ ${usd(sol.solPrice)}` })),
          ...(acct.totalEquity != null ? [h(Row, { label: "總權益(含Earn)", value: usd(acct.totalEquity) })] : []),
          h(Row, { label: "已用保證金", value: usd(acct.marginUsed) }),
          h(Row, { label: "SPL 代幣", value: `${(sol.tokens || []).length} 種` }),
        ] : [
        h(Row, { label: "Hyperliquid 淨值", value: usd(acct.value) }),
            ...(acct.totalEquity != null ? [h(Row, { label: "總權益(含Earn)", value: usd(acct.totalEquity) })] : []),
        h(Row, { label: "已用保證金", value: usd(acct.marginUsed) }),
        h(Row, { label: "未實現損益", value: `${money(unreal, 3)} (${pnlColor(unreal) === C.green ? "+" : ""}${usd(unreal)})`, valueFg: pnlColor(unreal) }),
        h(Row, { label: "Solana 現貨", value: usd(sol.totalUsd) }),
        h(Row, { label: "SOL 餘額", value: `${(sol.sol || 0).toFixed(4)} @ ${usd(sol.solPrice)}` }),
        h(Row, { label: "SPL 代幣", value: `${(sol.tokens || []).length} 種` }),
        ]),
      )
    ),

    // Vest Funded（與 Hyperliquid 並存，回撤額度制）
    h(
      Panel,
      { title: "Vest Funded" },
      h(
        "box",
        { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
        !vest
          ? h("text", { fg: C.dim }, " 尚無 Vest 資料")
          : h(React.Fragment, null,
              h(Row, { label: "狀態", value: vest.mainTokenExpired ? "主token過期·唯讀快取持倉" : vest.state === "error" ? `讀取失敗: ${vest.error || ""}` : "連線正常", valueFg: vest.mainTokenExpired || vest.state === "error" ? C.yellow : C.green }),
              ...(vest.equityEst != null ? [
                h(Row, { label: "權益估約", value: usd(vest.equityEst) }),
                h(Row, { label: "累計盈虧", value: `${money(vest.pnlCum, 2)}（權益-${vest.initialCapital ? usd(vest.initialCapital, 0).slice(1) : "500"}）`, valueFg: pnlColor(vest.pnlCum) }),
                h(Row, { label: "剩餘回撤額度", value: `${usd(vest.ddRemaining)}（地板 ${usd(vest.floor, 0)}）`, valueFg: (vest.ddRemaining ?? 99) < 3 ? C.red : C.text }),
                h(Row, { label: "可用 / 抵押", value: `${usd(vest.balance)} / ${usd(vest.collateral)}` }),
              ] : []),
              h(Row, { label: "持倉 / 掛單", value: `${(vest.positions || []).length} / ${vest.ordersCount ?? 0}` }),
              ...(vest.positions || []).map((p) => {
                const tp = (p.takeProfits || [])[0];
                const sl = (p.stopLosses || [])[0];
                const leftTxt = `${p.side === "short" ? "▼" : "▲"} ${p.symbol} ${p.leverage ? p.leverage + "x" : ""}`;
                const bothAwaiting = tp && sl && tp.status === "awaiting" && sl.status === "awaiting";
                const protTxt = `TP ${tp ? usd(parseFloat(tp.triggerPrice)) : "—"} SL ${sl ? usd(parseFloat(sl.triggerPrice)) : "—"}${bothAwaiting ? " awaiting" : ` (${tp ? tp.status : "無"}/${sl ? sl.status : "無"})`}`;
                return h(React.Fragment, { key: p.positionId || p.symbol },
                  h("text", { wrapMode: "none", truncate: true },
                    h("span", { fg: p.side === "short" ? C.red : C.green }, padEndDisp(truncDisp(leftTxt, 18), 18)),
                    h("span", { fg: C.text }, ` 量 ${p.quantity} @ ${usd(p.openPrice)}`),
                    ...(innerW >= 64 ? [h("span", { fg: C.dim }, ` ${protTxt}`)] : [])),
                  ...(innerW < 64 ? [h("text", { wrapMode: "none", truncate: true, fg: C.dim }, ` ${padEndDisp("", 18)} ${protTxt}`)] : [])
                );
              })
            )
      )
    ),

    // 持倉（Hyperliquid）
    h(
      Panel,
      { title: `持倉 (${positions.length})` },
      positions.length === 0
        ? h("text", { fg: C.dim }, " 無持倉")
        : h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            ...positions.map((p) => {
              // 單列定寬：左段定寬、數字段右對齊；太窄時省略清算段。整列單一 text，欄位不會漂移。
              const showLiq = innerW >= 84;
              const leftTxt = `${p.side === "LONG" ? "▲" : "▼"} ${p.coin} ${p.leverage ? p.leverage + "x" : ""}`;
              const leftW = Math.max(8, Math.min(16, innerW - (showLiq ? 79 : 66)));
              const seg = (s, w) => String(s).padStart(w);
              return h(
                "text",
                { key: p.coin, fg: C.text, wrapMode: "none", truncate: true },
                h("span", { fg: p.side === "LONG" ? C.green : C.red }, padEndDisp(truncDisp(leftTxt, leftW), leftW)),
                h("span", { fg: C.text }, ` ${seg(`量 ${p.size} @ ${usd(p.entry)}`, 22)}`),
                h("span", { fg: C.dim }, ` ${seg(`現 ${usd(p.mark)}`, 13)}`),
                h("span", { fg: pnlColor(p.uPnl) }, ` ${seg(`未實現 ${money(p.uPnl, 3)}`, 13)}`),
                h("span", { fg: pnlColor(p.roe) }, ` ${seg(`ROE ${pct(p.roe)}`, 9)}`),
                ...(showLiq ? [h("span", { fg: C.dim }, ` ${seg(`清算 ${p.liq ? usd(p.liq, 0) : "—"}`, 12)}`)] : [])
              );
            })
          )
    ),

    // 戰績 + 各標的 並排
    h(
      "box",
      { style: { flexDirection: "row" } },
      h(
        Panel,
        { title: "Hyperliquid 戰績" },
        h(
          "box",
          { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
          h(Row, { label: "成交筆數", value: String(stats.trades ?? "—") }),
          h(Row, { label: "勝 / 負", value: `${stats.wins ?? 0} / ${stats.losses ?? 0}` }),
          h(Row, { label: "勝率", value: pct(stats.winRate), valueFg: (stats.winRate || 0) >= 50 ? C.green : C.yellow }),
          h(Row, { label: "已實現", value: usd(stats.realized), valueFg: pnlColor(stats.realized) }),
          h(Row, { label: "手續費", value: usd(-(stats.fees || 0)), valueFg: C.red }),
          h(Row, { label: "Builder", value: usd(-(stats.builder || 0)), valueFg: C.red }),
          h(Row, { label: "淨損益", value: usd(stats.net), valueFg: pnlColor(stats.net) }),
          h(Row, { label: "爆倉次數", value: String(stats.liquidations ?? 0), valueFg: (stats.liquidations || 0) > 0 ? C.red : C.text }),
          h(Row, { label: "成交量", value: `$${(stats.volume || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` }),
          h(Row, { label: "最大回撤", value: `-$${(stats.maxDrawdown || 0).toFixed(2)}`, valueFg: (stats.maxDrawdown || 0) > 0 ? C.red : C.text }),
          h("text", { wrapMode: "none", truncate: true, fg: C.text },
            "淨損益曲線",
            h("span", { fg: pnlColor(stats.net) }, ` 現在 ${money(stats.net, 2)}`)),
          ...(eqRows.length
            ? eqRows.map((r, i) => h("text", { key: `eq${i}`, wrapMode: "none", truncate: true }, h("span", { fg: pnlColor(stats.net) }, r)))
            : [h("text", { wrapMode: "none", truncate: true }, h("span", { fg: C.dim }, ` 累積中 (${eqPts.length} 筆)`))])
        )
      ),
      h(
        Panel,
        { title: "各標的分帳" },
        (stats.byCoin || []).length === 0
          ? h("text", { fg: C.dim }, " 無資料")
          : h(
              "box",
              { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
              ...(stats.byCoin || []).map((c) => {
                // 單列定寬（半寬面板）：幣種／筆數費用定寬、損益右對齊；寬度夠時尾段加該幣成交價 sparkline
                const pxs = pxByCoin[c.coin] || [];
                const showSpark = halfW >= 64 && pxs.length >= 2;
                const spark = showSpark ? (() => {
                  const mn = Math.min(...pxs), mx = Math.max(...pxs);
                  const rg = mx - mn || mx * 0.02 || 1;
                  const stride = Math.max(1, Math.ceil(pxs.length / 12));
                  let sp = "";
                  for (let i = 0; i < pxs.length; i += stride) sp += "▁▂▃▄▅▆▇█"[Math.min(7, Math.max(0, Math.floor(((pxs[i] - mn) / rg) * 8)))];
                  return sp;
                })() : "";
                const coinW = Math.max(6, Math.min(14, halfW - 34 - (showSpark ? 13 : 0)));
                const midW = Math.max(10, halfW - coinW - 14 - (showSpark ? 13 : 0));
                const midTxt = `${c.fills} 筆 · 費 ${usd(c.fees)}`;
                return h(
                  "text",
                  { key: c.coin, fg: C.text, wrapMode: "none", truncate: true },
                  `${padEndDisp(truncDisp(c.coin, coinW), coinW)} `,
                  h("span", { fg: C.dim }, `${padEndDisp(truncDisp(midTxt, midW), midW)} `),
                  h("span", { fg: pnlColor(c.realized) }, String(usd(c.realized)).padStart(12)),
                  ...(showSpark ? [h("span", { fg: pnlColor(pxs[pxs.length - 1] - pxs[0]) }, ` ${spark}`)] : [])
                );
              })
            )
      )
    ),

    // ML 排行榜（ml_lab 紙上帳戶 + CHAMPION 正式帳戶；<30 筆標低樣本不排名）
    h(
      Panel,
      { title: `ML 排行榜${ml && (ml.rows || []).length ? ` (${(ml.rows || []).length})` : ""}` },
      !ml || !(ml.rows || []).length
        ? h("text", { fg: C.dim }, " 無資料")
        : h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            ...(ml.rows || []).map((r) => {
              // 依實際寬度配置欄位（固定硬編寬度會在中等寬度把尾端權益整段切掉）：
              // 先保底 rank + id/來源 + 權益，寬度有餘再放狀態與完整設定。
              const rk = r.rank != null ? `#${r.rank}` : "樣本不足";
              const src = `${r.id} ${r.source}${r.championLive ? "·live" : ""}`;
              const stt = padEndDisp(`${String(r.closes).padStart(3)} 筆 ${r.winRate != null ? r.winRate.toFixed(0) : "–"}% 期 ${r.expectancy != null ? money(r.expectancy, 2) : "–"}`, 24);
              const eq = `${usd(r.equity).padStart(9)} ${r.drawdownPct != null ? "DD " + r.drawdownPct.toFixed(1).padStart(4) + "%" : "DD    –"}`;
              const cfg = `thr ${r.threshold ?? "–"} ${r.mkt ? "mkt+" : "mkt-"} L${r.leaves ?? "?"} SL ${r.sl != null ? (r.sl * 100).toFixed(0) + "%" : "–"} TP ${r.tp != null ? (r.tp * 100).toFixed(0) + "%" : "–"}${r.sides ? " " + r.sides : ""}`;
              const baseW = 9 + 18 + vw(eq) + 1;
              const showStt = innerW >= baseW + 24;
              const cfgW = Math.max(0, innerW - baseW - (showStt ? 24 : 0));
              const parts = [
                h("span", { key: "rk", fg: r.rank != null ? C.cyan : C.dim }, padEndDisp(rk, 8) + " "),
                h("span", { key: "src", fg: C.text }, padEndDisp(truncDisp(src, 18), 18)),
              ];
              if (cfgW >= 14) parts.push(h("span", { key: "cfg", fg: C.dim }, padEndDisp(truncDisp(cfg, cfgW), cfgW)));
              if (showStt) parts.push(h("span", { key: "stt", fg: C.text }, stt));
              parts.push(h("span", { key: "eq", fg: pnlColor((r.equity ?? 0) - 1000) }, eq));
              return h("text", { key: r.id, wrapMode: "none", truncate: true, fg: C.text }, ...parts);
            })
          )
    ),

    // 最近成交
    h(
      Panel,
      { title: `最近成交 (${(hyper.fills || []).length})` },
      fills.length === 0
        ? h("text", { fg: C.dim }, " 無成交")
        : h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            ...fills.map((f) => {
              const cp = parseFloat(f.closedPnl || "0");
              const [hh, mm] = clock(f.time).split(":");
              // 單列定寬：時間／幣種／方向／類型／價格／數量／損益欄寬固定，欄位垂直對齊；太窄時省略類型段。
              const dirW = innerW >= 70 ? 13 : innerW >= 56 ? 10 : 0;
              const coinW = Math.max(4, Math.min(8, innerW - 48 - dirW));
              const coinSeg = padEndDisp(truncDisp(String(f.coin || "").replace(/^xyz:/, ""), coinW), coinW);
              const seg = (s, w) => String(s).padStart(w);
              return h(
                "text",
                { key: `${f.time}-${f.tid}`, fg: C.text, wrapMode: "none", truncate: true },
                `${hh}:${mm} `,
                h("span", { fg: C.text }, `${coinSeg} `),
                h("span", { fg: f.side === "B" ? C.green : C.red }, `${padEndDisp(f.side === "B" ? "BUY" : "SELL", 4)} `),
                ...(dirW > 0 ? [h("span", { fg: C.dim }, `${padEndDisp(truncDisp(f.dir || "", dirW), dirW)} `)] : []),
                h("span", { fg: C.text }, seg(usd(parseFloat(f.px), 2), 12)),
                h("span", { fg: C.dim }, ` ${seg(String(parseFloat(f.sz)), 10)}`),
                h("span", { fg: pnlColor(cp) }, ` ${seg(cp ? money(cp, 3) : "—", 10)}`)
              );
            })
          )
    ),

    // Solana 現貨
    h(
      Panel,
      { title: "Solana 現貨" },
      (sol.tokens || []).length === 0
        ? h("text", { fg: C.dim }, ` 僅 SOL ${(sol.sol || 0).toFixed(4)} (${usd(sol.totalUsd)})`)
        : h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            ...(sol.tokens || []).map((t) => {
              // 單列定寬：代幣定寬、數量與估值右對齊。
              const mintW = Math.max(6, Math.min(12, innerW - 30));
              const mintSeg = padEndDisp(truncDisp(t.mint ? t.mint.slice(0, 6) + "…" : "?", mintW), mintW);
              return h(
                "text",
                { key: t.mint, fg: C.text, wrapMode: "none", truncate: true },
                `${mintSeg} `,
                h("span", { fg: C.dim }, ` ${String(t.amount).padStart(16)}`),
                h("span", { fg: C.text }, ` ${String(usd(t.valueUsd)).padStart(12)}`)
              );
            })
          )
    ),
      )
    ),

    // 底部
    h(
      "box",
      { style: { flexDirection: "row", justifyContent: "space-between", paddingLeft: 1, paddingRight: 1 } },
      h("text", { fg: C.dim }, "q 離開 · r 立即重抓 · PgDn/jk 捲動 · Ctrl+C 複製選取"),
      h("text", { fg: C.dim }, "唯讀 · 不持私鑰 · 不下單")
    )
  );
}

module.exports = { App, h, React, useEffect, useState, useCallback, C };