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
    h("text", { fg: labelFg, wrapMode: "none", truncate: true }, label),
    h("text", { fg: valueFg || C.text, wrapMode: "none", truncate: true }, value)
  );
}

function App({ data, days, interval, loading, error, width = 100 }) {
  const d = data?.data || {};
  const ov = d.overview || {};
  const cost = d.cost || {};
  const models = d.models || (data?.models || []);
  const trend = data?.trend || null;
  const has = !!data?.ok && !!d.overview;
  const totalTok = (cost.input || 0) + (cost.output || 0) + (cost.reasoning || 0) + (cost.cacheRead || 0);
  const cacheShare = totalTok > 0 ? (cost.cacheRead / totalTok) * 100 : null;
  // 面板可用寬度（扣邊框與 padding 保底）：模型列名稱欄與趨勢長條依此動態縮，整列不換行，
  // 否則單列 text 換行會讓 OpenTUI 差分渲染行號錯位，長時間運行後畫面變亂碼甚至消失。
  const innerW = Math.max(24, (Number(width) || 100) - 6);
  const BARS = "▁▂▃▄▅▆▇█";

  return h(
    "box",
    { style: { flexGrow: 1, flexDirection: "column", backgroundColor: C.bg } },

    // 標題列
    h(
      "box",
      { style: { flexDirection: "row", justifyContent: "space-between", paddingLeft: 1, paddingRight: 1 } },
      h("text", { fg: C.cyan }, `minmon · oc stats (${days === -1 ? "all" : days + "d"}) [d]換週期`),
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

    // 總覽（單欄 label:值：避免多欄擠壓時 CJK 寬度誤算造成互相壓住）
    h(
      Panel,
      { title: "總覽" },
      has
        ? h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            h(Row, { label: "Sessions", value: comma(ov.sessions) }),
            h(Row, { label: "Messages", value: comma(ov.messages) }),
            h(Row, { label: "活躍天數", value: comma(ov.days) }),
            h(Row, { label: "總花費", value: usd(cost.total, 4), valueFg: C.yellow }),
            h(Row, { label: "日均花費", value: usd(cost.avgDay, 4) }),
            h(Row, {
              label: "省下(估算)",
              value: cost.savedTotal != null ? usd(cost.savedTotal, 2) : "—",
              valueFg: C.green,
            })
          )
        : h("text", { fg: C.dim }, data?.loading ? " 首次載入，掃描資料庫中…" : " 無資料")
    ),

    // 用量（單欄 label:值，Token 組成數字照舊集中在同一面板方便對照）
    h(
      Panel,
      { title: "Token 用量" },
      has
        ? h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            h(Row, { label: "Input", value: big(cost.input), valueFg: C.cyan }),
            h(Row, { label: "Output", value: big(cost.output), valueFg: C.magenta }),
            h(Row, { label: "Reasoning", value: big(cost.reasoning) }),
            h(Row, { label: "Cache 讀", value: big(cost.cacheRead), valueFg: C.green }),
            h(Row, { label: "Cache 佔比", value: cacheShare != null ? `${cacheShare.toFixed(1)}%` : "—", valueFg: C.green }),
            h(Row, { label: "均 Token/session", value: big(cost.avgTokensSession) })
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
            ...models.slice(0, 8).map((m) => {
              // 單行固定寬度：名稱截齊、訊息數右對齊、花費收尾，整列用同一 text 節點畫，避免 flex 分欄錯位。
              // 名稱欄依可用寬度動態縮；wrapMode none 保底杜絕換行讓渲染錯位（長時間運行後亂碼的主因）。
              const mid = `${String(comma(m.messages)).padStart(8)} 訊息 `;
              const costStr = usd(m.cost, 4);
              const nameW = Math.max(10, Math.min(56, innerW - 2 - vw(mid) - vw(costStr)));
              const name = padEndDisp(truncDisp(m.name, nameW), nameW);
              return h(
                "text",
                { key: m.name, fg: C.text, wrapMode: "none", truncate: true },
                `${name} ${mid}`,
                h("span", { fg: C.yellow }, costStr)
              );
            })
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
              const barW = Math.max(4, Math.min(20, innerW - 27));
              return s.map((v, i) => {
                // 長條依可用寬度縮放（實心 █＋空白補齊），日期／會話數／花費同行單一 text，欄位永遠對齊。
                const filled = Math.max(0, Math.round((v / mx) * barW));
                const bar = "█".repeat(filled) + " ".repeat(barW - filled);
                return h(
                  "text",
                  { key: String(i), fg: C.text, wrapMode: "none", truncate: true },
                  `${lab[i] || "—"} `,
                  h("span", { fg: C.cyan }, bar),
                  ` ${String(comma(v)).padStart(4)} 會話 ${usd(c[i], 4).padStart(9)}`
                );
              });
            })()
          )
    ),

    // 底部
    h(
      "box",
      { style: { flexDirection: "row", justifyContent: "space-between", paddingLeft: 1, paddingRight: 1 } },
      h("text", { fg: C.dim }, "q 離開 · r 立即重抓 · ←/→ 或 Tab 切分頁 · [d] OC 換週期"),
      h("text", { fg: C.dim }, "唯讀 · 資料源 opencode.db")
    )
  );
}

module.exports = { App, h, React, C };