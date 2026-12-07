"use strict";

/**
 * 挖礦面板 OpenTUI（React 宣告式，createElement 直接呼叫，免 JSX 轉譯）。
 *
 * 版面（上而下，無間距、資訊密集）：
 *   標題列     minmon · 真實 GPU/miner/池 資料 · 更新時間
 *   算力總覽   目前算力 / 接受 / 拒絕 / 難度 / 延遲
 *   GPU 表     每卡一列（名、算力、溫度、功耗、風扇、核心/記憶時脈、使用率）
 *   池 + 網路  unMineable 餘額/門檻/24h、Pearl 高度/難度
 *   資產       各幣餘額 / 出金門檻
 *   底部       q 離開 · r 立即重抓 · 分頁切換
 */

const React = require("react");
const { createElement: h } = React;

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

function num(n, dp = 0) {
  if (n == null || !Number.isFinite(n)) return "—";
  return n.toFixed(dp);
}
function clock(ts) {
  const d = new Date(ts);
  const p = (x) => String(x).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function tempColor(t) {
  if (t == null || !Number.isFinite(t)) return C.dim;
  if (t >= 78) return C.red;
  if (t >= 70) return C.yellow;
  return C.green;
}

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

function Row({ label, value, valueFg, labelFg = C.dim }) {
  return h(
    "box",
    { style: { flexDirection: "row", justifyContent: "space-between" } },
    h("text", { fg: labelFg }, label),
    h("text", { fg: valueFg || C.text }, value)
  );
}

function App({ data, interval, loading, error }) {
  const miner = data?.miner || {};
  const pearl = data?.pearl || {};
  const pool = data?.pool || {};
  const gpuRows = data?.gpuRows || [];
  const assets = data?.assets || [];

  return h(
    "box",
    { style: { flexGrow: 1, flexDirection: "column", backgroundColor: C.bg } },

    // 標題列
    h(
      "box",
      { style: { flexDirection: "row", justifyContent: "space-between", paddingLeft: 1, paddingRight: 1 } },
      h("text", { fg: C.cyan }, "minmon · mining"),
      h(
        "text",
        { fg: C.dim },
        loading
          ? "抓取中…"
          : error
          ? `部分失敗: ${error}`
          : `更新 ${clock(data?.at)} · 每 ${interval}s${data?.hasCreds ? "" : " · 無 unMineable 憑證"}`
      )
    ),

    // 算力總覽
    h(
      Panel,
      { title: "算力總覽" },
      h(
        "box",
        { style: { flexDirection: "row", paddingLeft: 1, paddingRight: 1 } },
        h(
          "box",
          { style: { flexGrow: 1, flexDirection: "column" } },
          h(Row, { label: "算力 (1m)", value: miner.hashrate1m ? `${num(miner.hashrate1m / 1e12, 2)} TH/s` : "—", valueFg: C.green }),
          h(Row, { label: "算力 (15m)", value: miner.hashrate15m ? `${num(miner.hashrate15m / 1e12, 2)} TH/s` : "—" }),
          h(Row, { label: "算力 (1h)", value: miner.hashrate1h ? `${num(miner.hashrate1h / 1e12, 2)} TH/s` : "—" })
        ),
        h(
          "box",
          { style: { flexGrow: 1, flexDirection: "column" } },
          h(Row, { label: "接受 / 拒絕", value: `${miner.accepted ?? "—"} / ${miner.rejected ?? "—"}`, valueFg: (miner.rejected || 0) > 0 ? C.yellow : C.text }),
          h(Row, { label: "難度", value: miner.difficulty != null ? num(miner.difficulty) : "—" }),
          h(Row, { label: "延遲", value: miner.latency != null ? `${num(miner.latency)} ms` : "—", valueFg: C.cyan })
        )
      )
    ),

    // GPU 表
    h(
      Panel,
      { title: `GPU (${gpuRows.length})` },
      gpuRows.length === 0
        ? h("text", { fg: C.dim }, " 無 GPU 資料（nvidia-smi 無回應？）")
        : h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            ...gpuRows.map((g) =>
              h(
                "box",
                { key: g.index, style: { flexDirection: "row", justifyContent: "space-between" } },
                h("text", { fg: C.text, flexGrow: 1 }, `#${g.index} ${g.name}`),
                h("text", { fg: C.green }, g.hashrateTh != null ? `${num(g.hashrateTh, 2)} TH/s` : "—"),
                h("text", { fg: tempColor(g.tempC) }, `${num(g.tempC)}°C`),
                h("text", { fg: C.dim }, `${num(g.powerW)}/${num(g.powerLimitW)}W`),
                h("text", { fg: C.dim }, `fan ${num(g.fanPercent)}%`),
                h("text", { fg: C.cyan }, `core ${num(g.coreClockMhz)}`),
                h("text", { fg: C.magenta }, `mem ${num(g.memClockMhz)}`),
                h("text", { fg: C.dim }, `util ${num(g.utilization)}%`)
              )
            )
          )
    ),

    // 池 + 網路 並排
    h(
      "box",
      { style: { flexDirection: "row" } },
      h(
        Panel,
        { title: `unMineable (${data?.coin || "DOGE"})` },
        h(
          "box",
          { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
          h(Row, {
            label: "餘額",
            value: `${num(pool.balance, 4)}`,
            valueFg: C.green,
          }),
          h(Row, { label: "24h 獎勵", value: num(pool.rewarded24h, 4) }),
          h(Row, { label: "7d 獎勵", value: num(pool.rewarded7d, 4) }),
          pool.workersTotal != null
            ? h(Row, { label: "Workers", value: `${pool.workersOnline}/${pool.workersTotal}` })
            : null
        )
      ),
      h(
        Panel,
        { title: "Pearl 網路" },
        h(
          "box",
          { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
          h(Row, { label: "區塊高度", value: pearl.blockHeight != null ? num(pearl.blockHeight) : "—", valueFg: C.cyan }),
          h(Row, { label: "網路難度", value: pearl.difficulty != null ? Number(pearl.difficulty).toExponential(3) : "—" }),
          h(Row, { label: "同步", value: pearl.inSync == null ? "—" : pearl.inSync ? "是" : "否", valueFg: pearl.inSync ? C.green : C.red })
        )
      )
    ),

    // 資產
    h(
      Panel,
      { title: "資產" },
      assets.length === 0
        ? h("text", { fg: C.dim }, data?.hasCreds ? " 無資產資料" : " 需 unMineable 憑證（minmon init）")
        : h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            ...assets.map((a) => {
              const minAmt = parseFloat(a.threshold ?? a.min_withdrawal_threshold ?? "0");
              const amt = parseFloat(a.amount || "0");
              const net = a.network ? ` · ${a.network}` : "";
              const auto = a.autoWithdraw ? " · 自動" : "";
              return h(
                "box",
                { key: a.coin, style: { flexDirection: "row", justifyContent: "space-between" } },
                h("text", { fg: C.text }, a.main ? `${a.coin} 主幣` : a.coin),
                h("text", { fg: C.dim }, `比例 ${a.reward_ratio != null ? (parseFloat(a.reward_ratio) * 100).toFixed(0) + "%" : "—"}`),
                h("text", { fg: C.dim }, `門檻 ${minAmt > 0 ? minAmt : "—"}${net}${auto}`),
                h("text", { fg: C.green }, `餘額 ${a.amount}${minAmt > 0 ? ` (${((amt / minAmt) * 100).toFixed(0)}%)` : ""}`)
              );
            })
          )
    ),

    // 底部
    h(
      "box",
      { style: { flexDirection: "row", justifyContent: "space-between", paddingLeft: 1, paddingRight: 1 } },
      h("text", { fg: C.dim }, "q 離開 · r 立即重抓 · ←/→ 或 Tab 切分頁"),
      h("text", { fg: C.dim }, "唯讀監控")
    )
  );
}

module.exports = { App, h, React, C };