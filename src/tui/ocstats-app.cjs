"use strict";

/**
 * OC Stats 面板 OpenTUI（React 宣告式，createElement 直接呼叫）。
 *
 * 資料由 unified web/oc-stats 服務的 GET /api/stats?days=N 取得，
 * 形狀：{ ok, loading, error, generatedAt, data:{ overview, cost, tools, models }, trend }.
 *
 * 版面：總覽（sessions/messages/days/花費/省下）· 用量（input/output/cache）·
 *       前幾大模型（成本排行）· 底部。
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

function usd(n, dp = 2) {
  if (n == null || !Number.isFinite(n)) return "—";
  return `$${n.toFixed(dp)}`;
}
function comma(n) {
  if (n == null || !Number.isFinite(n)) return "—";
  return n.toLocaleString("en-US");
}
function big(n) {
  if (n == null || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return (n / 1e6).toFixed(2) + "M";
  if (a >= 1e3) return (n / 1e3).toFixed(1) + "K";
  return String(n);
}
function clock(ts) {
  if (!ts) return "—";
  const d = new Date(ts);
  const p = (x) => String(x).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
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

function App({ data, days, interval, loading, error }) {
  const d = data?.data || {};
  const ov = d.overview || {};
  const cost = d.cost || {};
  const models = d.models || (data?.models || []);
  const trend = data?.trend || null;
  const has = !!data?.ok && !!d.overview;
  const totalTok = (cost.input || 0) + (cost.output || 0) + (cost.reasoning || 0) + (cost.cacheRead || 0);
  const cacheShare = totalTok > 0 ? (cost.cacheRead / totalTok) * 100 : null;
  const BARS = "▁▂▃▄▅▆▇█";

  return h(
    "box",
    { style: { flexGrow: 1, flexDirection: "column", backgroundColor: C.bg } },

    // 標題列
    h(
      "box",
      { style: { flexDirection: "row", justifyContent: "space-between", paddingLeft: 1, paddingRight: 1 } },
      h("text", { fg: C.cyan }, `minmon · oc stats (${days === -1 ? "all" : days + "d"})`),
      h(
        "text",
        { fg: C.dim },
        loading
          ? "抓取中…（首次掃描 30–60s）"
          : error
          ? `部分失敗: ${error}`
          : `更新 ${clock(data?.generatedAt)} · 每 ${interval}s`
      )
    ),

    // 總覽
    h(
      Panel,
      { title: "總覽" },
      has
        ? h(
            "box",
            { style: { flexDirection: "row", paddingLeft: 1, paddingRight: 1 } },
            h(
              "box",
              { style: { flexGrow: 1, flexDirection: "column" } },
              h(Row, { label: "Sessions", value: comma(ov.sessions) }),
              h(Row, { label: "Messages", value: comma(ov.messages) }),
              h(Row, { label: "活躍天數", value: comma(ov.days) })
            ),
            h(
              "box",
              { style: { flexGrow: 1, flexDirection: "column" } },
              h(Row, { label: "總花費", value: usd(cost.total, 4), valueFg: C.yellow }),
              h(Row, { label: "日均", value: usd(cost.avgDay, 4) }),
              h(Row, {
                label: "省下(估算)",
                value: cost.savedTotal != null ? usd(cost.savedTotal, 2) : "—",
                valueFg: C.green,
              })
            )
          )
        : h("text", { fg: C.dim }, data?.loading ? " 首次載入，掃描資料庫中…" : " 無資料")
    ),

    // 用量
    h(
      Panel,
      { title: "Token 用量" },
      has
        ? h(
            "box",
            { style: { flexDirection: "row", paddingLeft: 1, paddingRight: 1 } },
            h(
              "box",
              { style: { flexGrow: 1, flexDirection: "column" } },
              h(Row, { label: "Input", value: big(cost.input), valueFg: C.cyan }),
              h(Row, { label: "Output", value: big(cost.output), valueFg: C.magenta }),
              h(Row, { label: "Reasoning", value: big(cost.reasoning) })
            ),
            h(
              "box",
              { style: { flexGrow: 1, flexDirection: "column" } },
              h(Row, { label: "Cache 讀", value: big(cost.cacheRead), valueFg: C.green }),
              h(Row, { label: "Cache 佔比", value: cacheShare != null ? `${cacheShare.toFixed(1)}%` : "—", valueFg: C.green }),
              h(Row, { label: "均 Token/session", value: big(cost.avgTokensSession) })
            )
          )
        : h("text", { fg: C.dim }, " —")
    ),

    // 模型排行
    h(
      Panel,
      { title: `模型 (成本 ${models.length})` },
      models.length === 0
        ? h("text", { fg: C.dim }, " 無資料")
        : h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            ...models.slice(0, 8).map((m) =>
              h(
                "box",
                { key: m.name, style: { flexDirection: "row", justifyContent: "space-between" } },
                h("text", { fg: C.text, flexGrow: 1 }, m.name),
                h("text", { fg: C.dim }, `${comma(m.messages)} 訊息`),
                h("text", { fg: C.yellow }, usd(m.cost, 4))
              )
            )
          )
    ),

    // 每日趨勢
    h(
      Panel,
      { title: "每日趨勢" },
      !trend || !(trend.sessions || []).length
        ? h("text", { fg: C.dim }, " 尚無趨勢資料")
        : h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            ...(() => {
              const s = [...(trend.sessions || [])].reverse().slice(-14);
              const c = [...(trend.cost || [])].reverse().slice(-14);
              const lab = [...(trend.labels || [])].reverse().slice(-14);
              const mx = Math.max(1, ...s);
              return s.map((v, i) =>
                h(
                  "box",
                  { key: String(i), style: { flexDirection: "row", justifyContent: "space-between" } },
                  h("text", { fg: C.dim }, lab[i] || "—"),
                  h("text", { fg: C.cyan }, "█".repeat(Math.max(0, Math.round((v / mx) * 16)))),
                  h("text", { fg: C.text }, `${comma(v)} 會話`),
                  h("text", { fg: C.yellow }, usd(c[i], 4))
                )
              );
            })()
          )
    ),

    // 底部
    h(
      "box",
      { style: { flexDirection: "row", justifyContent: "space-between", paddingLeft: 1, paddingRight: 1 } },
      h("text", { fg: C.dim }, "q 離開 · r 立即重抓 · ←/→ 或 Tab 切分頁"),
      h("text", { fg: C.dim }, "唯讀 · 資料源 opencode.db")
    )
  );
}

module.exports = { App, h, React, C };