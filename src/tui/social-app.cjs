"use strict";

/**
 * Social 面板 OpenTUI（與 Web 的 Social 分頁同源：Threads 指標＋跨平台觀看紀錄）。
 *
 * 版面（上而下，無間距、資訊密集）：
 *   標題列       minmon · social · 更新時間
 *   KPI 列       Threads 追蹤者 / Threads 最新一日瀏覽 / 觀看紀錄總數 / 今日最活躍平台
 *   近 14 天觀看 盲文曲線＋每日長條（Chrome 歷史紀錄，每 10 分鐘同步）
 *   平台統計     平台 / 今日 / 7 日 / 30 日 / 總計
 *   最近看過     時間 / 平台 / 類型 / 標題
 *   Threads 貼文 日期 / 內容 / 瀏覽 讚 回覆 轉發 分享
 *   底部         q 離開 · r 立即重抓 · PgDn/jk 捲動 · Ctrl+C 複製選取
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
  accent: "#f472b6", // Social 粉紅，與 Web --social 同色系
  faint: "#5f6f88",
  strong: "#e8eef7",
  panelAlt: "#17202f",
};

function comma(n) {
  if (n == null || !Number.isFinite(n)) return "—";
  return Math.round(n).toLocaleString("en-US");
}
function big(n) {
  if (n == null || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${(n / 1e3).toFixed(1)}K`;
  return comma(n);
}
function clock(ts) {
  if (!ts) return "—";
  const d = ts instanceof Date ? ts : new Date(ts);
  if (isNaN(d.getTime())) return "—";
  const p = (x) => String(x).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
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
// 盲文折線圖：每格 2x4 點；zero=true 時加零線點列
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
  // /api/social 回 { ok, data:{ updated, threads, watched } }；直接掛元件測試時可傳裸物件
  const payload = data && data.data ? data.data : data || {};
  const t = payload.threads || {};
  const w = payload.watched || {};
  const totals = t.totals || {};
  const account = t.account || {};
  const daily = t.daily || [];
  const latest = daily.length ? daily[daily.length - 1] : null;
  const platforms = w.platforms || [];
  const recent = w.recent || [];
  const posts = t.posts || [];
  // 今日最活躍平台（今日數量最多者；全 0 時退回總量最大者）
  const topPf = platforms.length
    ? platforms.reduce((a, b) => ((b.today || 0) > (a.today || 0) ? b : (b.today || 0) === (a.today || 0) && (b.total || 0) > (a.total || 0) ? b : a))
    : null;

  const innerW = Math.max(24, (Number(width) || 100) - 6);
  const sbH = Math.max(1, (Number(height) || 40) - 3);

  // 捲動 ref 由 Root 傳入（UnifiedFrame 統一處理 PgDn/jk 捲動鍵）；單獨渲染時用本地 ref
  const localSb = React.useRef(null);
  const scrRef = sbRef || localSb;

  // 近 14 天觀看：盲文曲線（依可用寬度）＋每日長條
  const days14 = w.daily14 || [];
  const max14 = Math.max(1, ...days14.map((x) => x[1] || 0));
  const sum14 = days14.reduce((s, x) => s + (x[1] || 0), 0);
  const spark14 = brailleChart(days14.map((x) => x[1] || 0), Math.max(8, innerW - 16), 2);
  const barW14 = Math.max(6, Math.min(30, innerW - 24));

  return h(
    "box",
    { style: { flexGrow: 1, flexDirection: "column", backgroundColor: C.bg } },

    // 標題列
    h(
      "box",
      { style: { flexDirection: "row", justifyContent: "space-between", paddingLeft: 1, paddingRight: 1 } },
      h("text", { fg: C.text, wrapMode: "none", truncate: true }, h("span", { fg: C.accent }, "\u258d "), "minmon · social"),
      h(
        "text",
        { fg: C.dim },
        loading ? "抓取中…" : error ? `部分失敗: ${error}` : `更新 ${clock(payload.updated)} · 每 ${interval}s`
      )
    ),

    // 頁面捲動：全部面板包進 scrollbox，面板自然高度、長列表全量渲染
    h(
      "scrollbox",
      { ref: scrRef, style: { height: sbH, flexShrink: 0 }, verticalScrollbarOptions: { showArrows: false } },
      h("box", { style: { flexDirection: "column", flexGrow: 1, flexShrink: 0 } },

    // KPI 總覽（與 Web Social 的 kpi 卡同欄位）
    h(
      Panel,
      { title: "總覽" },
      h(
        "box",
        { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
        innerW >= 70
          ? h("box", { style: { flexDirection: "row", paddingLeft: 1, paddingRight: 1 } },
              h(KpiCard, { label: "Threads 追蹤者", value: comma(totals.followers_count), sub: account.username ? "@" + account.username : " " }),
              h(KpiCard, { label: "Threads 最新一日瀏覽", value: comma(latest ? latest[1] : null), sub: latest ? String(latest[0]) : " " }),
              h(KpiCard, { label: "觀看紀錄總數", value: big(w.total), sub: `${platforms.length} 個平台` }),
              h(KpiCard, { label: "今日最活躍平台", value: topPf ? topPf.platform : "—", sub: topPf ? `今日 ${comma(topPf.today)} · 總 ${big(topPf.total)}` : " ", fg: C.accent })
            )
          : h(
              "box",
              { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
              h(Row, { label: "Threads 追蹤者", value: `${comma(totals.followers_count)}${account.username ? " @" + account.username : ""}` }),
              h(Row, { label: "最新一日瀏覽", value: latest ? `${comma(latest[1])}（${latest[0]}）` : "—" }),
              h(Row, { label: "觀看紀錄總數", value: `${big(w.total)}（${platforms.length} 個平台）` }),
              topPf ? h(Row, { label: "今日最活躍平台", value: `${topPf.platform} 今日 ${comma(topPf.today)}` }) : null
            ),
        h(Row, { label: "Threads 累計讚", value: comma(totals.likes) }),
        h(Row, { label: "Threads 累計回覆", value: comma(totals.replies) })
      )
    ),

    // 近 14 天觀看（Chrome 歷史紀錄，每 10 分鐘同步）
    h(
      Panel,
      { title: `近 14 天觀看 (${comma(sum14)}/14天)` },
      !days14.length
        ? h("text", { fg: C.dim }, " 尚無觀看紀錄")
        : h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            ...spark14.map((r, i) => h("text", { key: `sp${i}`, wrapMode: "none", truncate: true }, i === 0 ? "曲線    " : "        ", h("span", { fg: C.accent }, r))),
            ...days14.map(([day, n]) => {
              // 單列定寬：日期／長條／數量右對齊，欄位垂直對齊
              return h(
                "text",
                { key: day, fg: C.text, wrapMode: "none", truncate: true },
                `${String(day).slice(5)} `,
                h("span", { fg: C.accent }, hbar(n || 0, max14, barW14)),
                ` ${String(comma(n || 0)).padStart(7)}`
              );
            })
          )
    ),

    // 平台統計
    h(
      Panel,
      { title: `平台統計 (${platforms.length})` },
      !platforms.length
        ? h("text", { fg: C.dim }, " 尚無觀看紀錄")
        : h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            h("text", { key: "__h", fg: C.dim, wrapMode: "none", truncate: true },
              `${padEndDisp("平台", 12)}${["今日", "7 日", "30 日", "總計"].map((x, i) => padEndDisp(x, 10)).join("")}`),
            ...platforms.map((p) =>
              h(
                "text",
                { key: p.platform, fg: C.text, wrapMode: "none", truncate: true },
                `${padEndDisp(truncDisp(p.platform, 12), 12)}`,
                h("span", { fg: C.text }, `${padEndDisp(comma(p.today), 10)}${padEndDisp(comma(p.d7), 10)}${padEndDisp(comma(p.d30), 10)}`),
                h("span", { fg: C.strong }, comma(p.total))
              )
            )
          )
    ),

    // 最近看過（與 Web 同列數前 25 筆；單列定寬：時間/平台/類型/標題）
    h(
      Panel,
      { title: `最近看過 (${recent.length})` },
      !recent.length
        ? h("text", { fg: C.dim }, " 尚無資料")
        : h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            ...recent.slice(0, 25).map((r, i) => {
              const time = String(r.visited_at || "").slice(5, 16); // MM-DD HH:MM
              const pfW = 10, kindW = 6;
              const titleW = Math.max(4, innerW - 16 - pfW - kindW - 2);
              return h(
                "text",
                { key: `${r.visited_at}-${i}`, fg: C.text, wrapMode: "none", truncate: true },
                `${time}  `,
                h("span", { fg: C.dim }, `${padEndDisp(truncDisp(r.platform || "", pfW), pfW)}`),
                h("span", { fg: C.magenta }, `${padEndDisp(truncDisp(r.kind || "", kindW), kindW)} `),
                h("span", { fg: C.text }, truncDisp(r.title || "(無標題)", titleW))
              );
            })
          )
    ),

    // Threads 貼文（與 Web 同列數前 12 筆；單列定寬：日期/內容/互動數）
    h(
      Panel,
      { title: `Threads 貼文 (${posts.length})` },
      !posts.length
        ? h("text", { fg: C.dim }, " 尚無貼文資料")
        : h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            ...posts.slice(0, 12).map((p) => {
              const m = p.metrics || {};
              const oneLine = p.text && String(p.text).indexOf("\n") < 0;
              const firstLine = String(p.text || "(無文字)").split("\n")[0];
              // 日期 10 + 空欄 2 + 指標段最長約 47（千分位）＋空格：標題欄吃剩餘寬度
              const textW = Math.max(6, innerW - 59);
              const metricTxt = `瀏 ${comma(m.views)} 讚 ${comma(m.likes)} 回 ${comma(m.replies)} 轉 ${comma(m.reposts)} 享 ${comma(m.shares)}`;
              return h(
                "text",
                { key: p.id, fg: C.text, wrapMode: "none", truncate: true },
                `${String(p.timestamp || "").slice(0, 10)} `,
                h("span", { fg: C.text }, `${padEndDisp(truncDisp(firstLine, textW), textW)} `),
                h("span", { fg: oneLine ? C.dim : C.magenta }, oneLine ? metricTxt : `(續) ${metricTxt}`)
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
      h("text", { fg: C.dim }, "Threads 指標＋觀看紀錄 · 每 10 分鐘同步")
    )
  );
}

module.exports = { App, h, React, C };
