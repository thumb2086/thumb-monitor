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
function clock(ts) {
  const d = new Date(ts);
  const p = (x) => String(x).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** 一個帶標題的方塊。 */
function Panel({ title, flex = 1, children, style }) {
  return h(
    "box",
    {
      style: {
        border: true,
        borderStyle: "single",
        borderColor: C.border,
        title,
        titleContent: title,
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
  return h(
    "box",
    { style: { flexDirection: "row", justifyContent: "space-between" } },
    h("text", { fg: labelFg, wrapMode: "none", truncate: true }, label),
    h("text", { fg: valueFg || C.text, wrapMode: "none", truncate: true }, value)
  );
}

function App({ data, interval, loading, error }) {
  const hyper = data?.hyper || {};
  const sol = data?.solana || {};
  const stats = hyper.stats || {};
  const positions = hyper.positions || [];
  const acct = hyper.account || {};
  const fills = (hyper.fills || []).slice().sort((a, b) => (b.time || 0) - (a.time || 0)).slice(0, 8);

  const unreal = positions.reduce((s, p) => s + (p.uPnl || 0), 0);

  return h(
    "box",
    { style: { flexGrow: 1, flexDirection: "column", backgroundColor: C.bg } },

    // 標題列
    h(
      "box",
      { style: { flexDirection: "row", justifyContent: "space-between", paddingLeft: 1, paddingRight: 1 } },
      h("text", { fg: C.cyan }, "minmon --trading"),
      h(
        "text",
        { fg: C.dim },
        loading ? "抓取中…" : error ? `部分失敗: ${error}` : `更新 ${clock(data?.at)} · 每 ${interval}s · 真實資料`
      )
    ),

    // 帳戶總覽
    h(
      Panel,
      { title: "帳戶總覽" },
      h(
        "box",
        { style: { flexDirection: "row", paddingLeft: 1, paddingRight: 1 } },
        h(
          "box",
          { style: { flexGrow: 1, flexDirection: "column" } },
          h(Row, { label: "Hyperliquid 淨值", value: usd(acct.value) }),
          h(Row, { label: "已用保證金", value: usd(acct.marginUsed) }),
          h(Row, { label: "未實現損益", value: `${money(unreal, 3)} (${pnlColor(unreal) === C.green ? "+" : ""}${usd(unreal)})`, valueFg: pnlColor(unreal) })
        ),
        h(
          "box",
          { style: { flexGrow: 1, flexDirection: "column" } },
          h(Row, { label: "Solana 現貨", value: usd(sol.totalUsd) }),
          h(Row, { label: "SOL 餘額", value: `${(sol.sol || 0).toFixed(4)} @ ${usd(sol.solPrice)}` }),
          h(Row, { label: "SPL 代幣", value: `${(sol.tokens || []).length} 種` })
        )
      )
    ),

    // 持倉
    h(
      Panel,
      { title: `持倉 (${positions.length})` },
      positions.length === 0
        ? h("text", { fg: C.dim }, " 無持倉")
        : h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            ...positions.map((p) =>
              h(
                "box",
                { key: p.coin, style: { flexDirection: "row", justifyContent: "space-between" } },
                h(
                  "text",
                  { fg: p.side === "LONG" ? C.green : C.red, wrapMode: "none", truncate: true },
                  `${p.side === "LONG" ? "▲" : "▼"} ${p.coin} ${p.leverage ? p.leverage + "x" : ""}`
                ),
                h("text", { fg: C.text, wrapMode: "none", truncate: true }, `量 ${p.size} @ ${usd(p.entry)}`),
                h("text", { fg: C.dim, wrapMode: "none", truncate: true }, `現 ${usd(p.mark)}`),
                h("text", { fg: pnlColor(p.uPnl), wrapMode: "none", truncate: true }, `未實現 ${money(p.uPnl, 3)}`),
                h("text", { fg: pnlColor(p.roe), wrapMode: "none", truncate: true }, `ROE ${pct(p.roe)}`),
                h("text", { fg: C.dim, wrapMode: "none", truncate: true }, `清算 ${p.liq ? usd(p.liq, 0) : "—"}`)
              )
            )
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
          h(Row, { label: "爆倉次數", value: String(stats.liquidations ?? 0), valueFg: (stats.liquidations || 0) > 0 ? C.red : C.text })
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
              ...(stats.byCoin || []).map((c) =>
                h(
                  "box",
                  { key: c.coin, style: { flexDirection: "row", justifyContent: "space-between" } },
                  h("text", { fg: C.text, wrapMode: "none", truncate: true }, c.coin),
                  h("text", { fg: C.dim, wrapMode: "none", truncate: true }, `${c.fills} 筆 · 費 ${usd(c.fees)}`),
                  h("text", { fg: pnlColor(c.realized), wrapMode: "none", truncate: true }, usd(c.realized))
                )
              )
            )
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
              return h(
                "box",
                { key: `${f.time}-${f.tid}`, style: { flexDirection: "row", justifyContent: "space-between" } },
                h("text", { fg: C.dim, wrapMode: "none", truncate: true }, `${hh}:${mm}`),
                h("text", { fg: C.text, wrapMode: "none", truncate: true }, String(f.coin || "").replace(/^xyz:/, "")),
                h("text", { fg: f.side === "B" ? C.green : C.red, wrapMode: "none", truncate: true }, f.side === "B" ? "BUY " : "SELL"),
                h("text", { fg: C.dim, wrapMode: "none", truncate: true }, f.dir || ""),
                h("text", { fg: C.text, wrapMode: "none", truncate: true }, usd(parseFloat(f.px), 2)),
                h("text", { fg: C.dim, wrapMode: "none", truncate: true }, String(parseFloat(f.sz))),
                h("text", { fg: pnlColor(cp), wrapMode: "none", truncate: true }, cp ? money(cp, 3) : "—")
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
            ...(sol.tokens || []).map((t) =>
              h(
                "box",
                { key: t.mint, style: { flexDirection: "row", justifyContent: "space-between" } },
                h("text", { fg: C.text, wrapMode: "none", truncate: true }, t.mint ? t.mint.slice(0, 6) + "…" : "?"),
                h("text", { fg: C.dim, wrapMode: "none", truncate: true }, `${t.amount}`),
                h("text", { fg: C.text, wrapMode: "none", truncate: true }, usd(t.valueUsd))
              )
            )
          )
    ),

    // 底部
    h(
      "box",
      { style: { flexDirection: "row", justifyContent: "space-between", paddingLeft: 1, paddingRight: 1 } },
      h("text", { fg: C.dim }, "q 離開 · r 立即重抓"),
      h("text", { fg: C.dim }, "唯讀 · 不持私鑰 · 不下單")
    )
  );
}

module.exports = { App, h, React, useEffect, useState, useCallback, C };