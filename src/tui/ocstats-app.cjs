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
  border: "#324355",
  text: "#cdd6e0",
  dim: "#99adbe",
  green: "#4ade80",
  red: "#f87171",
  yellow: "#fbbf24",
  cyan: "#38bdf8",
  magenta: "#c084fc",
  accent: "#5edcca",
  faint: "#91a5ba",
  strong: "#e8eef7",
  panelAlt: "#17202f",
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
  return String(Math.round(n));
}
const peakSize = (n) => n >= 1e9 ? (n / 1e9).toFixed(3) + "B" : big(n);
function dailyTokens(tr, i, includeCache = true) {
  const base = (tr.input?.[i] || 0) + (tr.output?.[i] || 0) + (tr.reasoning?.[i] || 0);
  return includeCache ? base + (tr.cacheRead?.[i] || 0) + (tr.cacheWrite?.[i] || 0) : base;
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

function Row({ label, value, valueFg, labelFg = C.dim }) {
  // 定寬標籤欄：值緊接在標籤後，寬終端時不再被 space-between 推到最右緣（版面更緊湊易讀）。
  return h(
    "text",
    { fg: labelFg, wrapMode: "none", truncate: true },
    padEndDisp(truncDisp(label, 24), 24),
    h("span", { fg: valueFg || C.strong }, value)
  );
}


function KpiCard({ label, value, sub, fg = C.strong }) {
  return h(
    "box",
    { style: { width: "25%", flexShrink: 1, backgroundColor: C.panelAlt, paddingLeft: 1 } },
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

function KeyRuoPanel({ usage, width }) {
  if (!usage) return null;
  const { today, total, rows = [], balance, partial, stale, fetchedAt, averageMs } = usage;
  const line = (text, fg = C.text) => h('text', { fg, wrapMode: 'none', truncate: true }, ' ' + text);
  const title = 'KeyRuo' + (fetchedAt ? ` · ${clock(fetchedAt)}` : '') + (usage.pending ? ' · 更新中' : '');
  const notice = stale ? '更新失敗，顯示上次資料' : partial ? '只合計成功取得的金鑰' : usage.error;
  const period = (label, p) => width >= 64
    ? line(`${label}  ${big(p.tokens).padStart(8)} Token   ${comma(p.requests).padStart(6)} 次   實付 ${usd(p.actual,4)}   標準 ${usd(p.standard,4)}`)
    : h(React.Fragment, null, line(`${label}  ${big(p.tokens)} Token · ${comma(p.requests)} 次`),
        line(`實付 ${usd(p.actual,4)} · 標準 ${usd(p.standard,4)}`, C.dim));
  return h(Panel, { title },
    notice && line(notice, C.yellow),
    ...rows.filter(r => r.error).map(r => h('text', { key:r.label, fg:C.red, wrapMode:'none', truncate:true }, ` ${r.label} · ${r.error}`)),
    usage.ok && h(React.Fragment, null,
      line(`餘額 ${usd(balance)} · ${rows.length} 把金鑰${width >= 70 ? `   ${comma(usage.rpm)} RPM · API ${big(usage.tpm)} TPM · ${averageMs == null ? '—' : (averageMs / 1000).toFixed(2) + ' 秒'}` : ''}`, C.accent),
      period('今日', today), period('累計', total),
      ...rows.filter(r => r.today).map(r => h('text', { key:r.label, fg:C.dim, wrapMode:'none', truncate:true },
        ` ${padEndDisp(r.label, 14)} ${big(r.today.tokens).padStart(8)} ${usd(r.today.actual,4)}${width >= 64 ? `  今日 ${comma(r.today.requests)} 次 · 累計 ${usd(r.total.actual,4)}` : ''}`))));
}

function PeakRows({ trend, width }) {
  if (!trend?.labels?.length) return h("text", { fg: C.dim }, " 等待每日統計…");
  return ["total", "uncached"].map((key) => {
    const cached = key === "total";
    const fg = cached ? C.accent : C.cyan;
    const values = trend.labels.map((_, i) => dailyTokens(trend, i, cached));
    const peak = trend.peaks?.[key];
    const max = Math.max(...values);
    const index = peak?.index ?? values.indexOf(max);
    const label = cached ? "含快取  " : "不含快取";
    const size = peakSize(peak?.tokens ?? max);
    const date = peak?.date || trend.labels[index];
    const share = peak?.cacheShare ?? (1 - dailyTokens(trend, index, false) / (max || 1));
    const tail = cached && width >= 51 ? `  快取 ${(share * 100).toFixed(2)}%` : "";
    const cols = Math.min(values.length, Math.max(0, width - 51));
    // 長週期保留每段最高點，以免壓縮後把尖峰漏掉。
    const spark = cols > 3 && max > 0 ? Array.from({ length: cols }, (_, i) => {
      const v = Math.max(...values.slice(Math.floor(i * values.length / cols), Math.floor((i + 1) * values.length / cols)));
      return " ▁▂▃▄▅▆▇█"[Math.ceil(8 * v / max)];
    }).reverse().join("") : "";
    return h("text", { key, fg: C.dim, wrapMode: "none", truncate: true }, ` ${label}  `,
      h("span", { fg }, max > 0 ? size.padStart(8) : "無用量"),
      max > 0 ? `  ${padEndDisp(date, 10)}${padEndDisp(tail, width >= 51 ? 14 : 0)}` : "",
      h("span", { fg }, spark));
  });
}

function App({ data, days, sortKey = "cost", interval, loading, error, width = 100, height = 40, heatTrend, quota, report, sbRef }) {
  if (data?.days != null && data.days !== days) data = null;
  if ((report?.days != null && report.days !== days) ||
      (data?.trend && report?.generatedAt !== data.trend.generatedAt)) report = null;
  const d = data?.data || {};
  const ov = d.overview || {};
  const cost = { ...d.cost };
  for (const field of ["marketTotal", "savedTotal", "unpricedTokens", "unpricedRows", "proxyShare", "priceAsOf"]) {
    if (report?.stats?.cost?.[field] != null) cost[field] = report.stats.cost[field];
  }
  const models = d.models || (data?.models || []);
  const SORT_LABELS = { cost: "花費", messages: "訊息", input: "Input", output: "Output", cacheRead: "Cache讀", speed: "速度" };
  const modelsSorted = [...models].sort((a, b) => (b[sortKey] ?? -1) - (a[sortKey] ?? -1) || (b.cost || 0) - (a.cost || 0));
  const trend = data?.trend || null;
  const has = !!data?.ok && !!d.overview;
  const totalTok = (cost.input || 0) + (cost.output || 0) + (cost.reasoning || 0) + (cost.cacheRead || 0);
  const totalAll = totalTok + (cost.cacheWrite || 0);
  const totalCost = cost.total || 0;
  const maxModelCost = Math.max(1e-9, ...models.map((m) => m.cost || 0));
  const cacheShare = totalAll > 0 ? (((cost.cacheRead || 0) + (cost.cacheWrite || 0)) / totalAll) * 100 : null;
  if (trend && (days !== -1 || trend.dates?.length >= 90)) heatTrend = trend;
  // 面板可用寬度（扣邊框與 padding 保底）：模型列名稱欄與趨勢長條依此動態縮，整列不換行，
  // 否則單列 text 換行會讓 OpenTUI 差分渲染行號錯位，長時間運行後畫面變亂碼甚至消失。
  const innerW = Math.max(24, (Number(width) || 100) - 6);
  const agentNameW = Math.max(12, Math.min(30, Math.round(innerW * 0.24)));
  const provNameW = Math.max(16, Math.min(48, Math.round(innerW * 0.38)));
  // scrollbox 必須給明確高度（終端高扣掉分頁列/標題列/頁尾列）：只靠 flexGrow 時內容超高會讓 scrollbox
  // 長超過分配高度，整欄被上推、分頁標籤被擠出畫面（1.3.0 實測重現）。
  const sbH = Math.max(1, (Number(height) || 40) - 3);
  // Token 組成堆疊條（依佔比著色）：Input 青 / Output 紫 / Reasoning 黃 / Cache 讀 綠 / Cache 寫 紅
  const tokSegs = [
    { v: cost.input || 0, fg: C.cyan },
    { v: cost.output || 0, fg: C.magenta },
    { v: cost.reasoning || 0, fg: C.yellow },
    { v: cost.cacheRead || 0, fg: C.green },
    { v: cost.cacheWrite || 0, fg: C.red },
  ].filter((s) => s.v > 0);
  const tokBarW = Math.max(8, innerW - vw(` 總 ${big(totalAll)}`) - 1);
  const tokBarSpans = (() => {
    if (!(totalAll > 0)) return [];
    let rem = tokBarW;
    return tokSegs.map((s, i) => {
      const w = i === tokSegs.length - 1 ? rem : Math.min(rem, Math.max(0, Math.round((s.v / totalAll) * tokBarW)));
      rem -= w;
      return h("span", { key: i, fg: s.fg }, "█".repeat(Math.max(0, w)));
    });
  })();

  // 捲動 ref 由 Root 傳入（UnifiedFrame 統一處理 PgDn/j/k 捲動鍵）；單獨渲染時用本地 ref
  const localSb = React.useRef(null);
  const scrRef = sbRef || localSb;
  const BARS = ".:-=+*#@";
  const sparkTo = (arr, w) => { if (!arr.length || w < 1) return ""; const m2 = Math.max(1, ...arr); let out = ""; for (let i = 0; i < w; i++) { const v = arr[Math.round((i * (arr.length - 1)) / Math.max(1, w - 1))] || 0; out += BARS[Math.min(7, Math.floor((v / m2) * 8))]; } return out; };

  return h(
    "box",
    { style: { flexGrow: 1, flexDirection: "column", backgroundColor: C.bg } },

    // 標題列
    h(
      "box",
      { style: { flexDirection: "row", justifyContent: "space-between", paddingLeft: 1, paddingRight: 1 } },
      h("text", { fg: C.text, wrapMode: "none", truncate: true }, h("span", { fg: C.accent }, "▍ "), `OC Stats · ${days === -1 ? "全部" : days + " 天"}${width >= 72 ? "  [d] 週期  [s] 排序" : ""}`),
      h(
        "text",
        { fg: error ? C.red : C.dim, wrapMode: "none", truncate: true },
        loading
          ? "更新中…"
          : error
          ? `部分失敗: ${error}`
          : `資料 ${clock(data?.trend?.generatedAt || data?.generatedAt)}${width >= 72 ? ` · 每 ${interval} 秒更新` : ""}`
      )
    ),

    // 頁面捲動：全部面板包進 scrollbox，面板自然高度、模型全量渲染，超出終端高度時捲動整頁
    h(
      "scrollbox",
      { ref: scrRef, style: { height: sbH, flexShrink: 0 }, verticalScrollbarOptions: { showArrows: false } },
      h("box", { style: { flexDirection: "column", flexGrow: 1, flexShrink: 0 } },

    h(KeyRuoPanel, { usage: quota?.keyruo, width: innerW }),
    has && h(Panel, { title: "單日 Token 峰值" }, h(PeakRows, { trend, width: innerW })),
    // 總覽
    h(
      Panel,
      { title: "總覽" },
      has
        ? h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            ...(innerW >= 70 ? [
          h("box", { style: { flexDirection: "row", paddingLeft: 1, paddingRight: 1 } },
            h(KpiCard, { label: "工作階段", value: comma(ov.sessions), sub: `${comma(ov.days)} 活躍天` }),
            h(KpiCard, { label: "訊息", value: big(ov.messages), sub: "全部訊息" }),
            h(KpiCard, { label: "總花費", value: usd(cost.total, 4), sub: `日均 ${usd(cost.avgDay, 4)}`, fg: C.yellow }),
            h(KpiCard, { label: "總 Token", value: big(totalAll), sub: `輸入 ${big(cost.input)}`, fg: C.accent })),
        ] : [
            h(Row, { label: "工作階段", value: comma(ov.sessions) }),
            h(Row, { label: "訊息", value: big(ov.messages) }),
            h(Row, { label: "總 Token", value: big(totalAll), valueFg: C.accent }),
            h(Row, { label: "活躍天數", value: comma(ov.days) }),
            h(Row, { label: "總花費", value: usd(cost.total, 4), valueFg: C.yellow }),
            h(Row, { label: "日均花費", value: usd(cost.avgDay, 4) }),
        ]),
            h(Row, {
              label: "省下(估算)",
              value: cost.savedTotal != null ? usd(cost.savedTotal, 2) : "—",
              valueFg: C.green,
            }),
            h(Row, {
              label: "省下佔比",
              value: cost.marketTotal > 0 && cost.savedTotal != null ? `${((cost.savedTotal / cost.marketTotal) * 100).toFixed(1)}%` : "—",
              valueFg: C.green,
            }),
            h(Row, { label: "市價總額", value: cost.marketTotal != null ? usd(cost.marketTotal, 0) : "—" }),
            h(Row, { label: "每活躍日 Token", value: ov.days > 0 ? big(Math.round(totalAll / ov.days)) : "—" }),
            ...(cost.priceAsOf ? [h(Row, { label: "價格日期", value: String(cost.priceAsOf).slice(0, 10) })] : [])
          )
        : h("text", { fg: C.dim }, loading || data?.loading ? " 載入統計中…" : " 無資料")
    ),

    // 寬終端並排顯示，窄終端保留每個欄位。
    h(
      Panel,
      { title: "Token 用量" },
      has
        ? h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            ...(tokBarSpans.length ? [h("text", { wrapMode: "none", truncate: true }, ...tokBarSpans, ` 總 ${big(totalAll)}`)] : []),
            ...[
              [["輸入", big(cost.input), C.cyan], ["輸出", big(cost.output), C.magenta], ["推理", big(cost.reasoning), C.yellow]],
              [["快取讀取", big(cost.cacheRead), C.green], ["快取寫入", big(cost.cacheWrite), C.red], ["快取佔比", cacheShare != null ? `${cacheShare.toFixed(2)}%` : "—", C.green]],
              [["不含快取", big(totalAll - (cost.cacheRead || 0) - (cost.cacheWrite || 0)), C.cyan], ["每次平均", big(cost.avgTokensSession)], ["中位數", big(cost.medianTokensSession)]],
            ].flatMap((cells, i) => innerW < 64
              ? cells.map(([label, value, valueFg]) => h(Row, { key: label, label, value, valueFg }))
              : h("box", { key: i, style: { flexDirection: "row" } }, ...cells.map(([label, value, fg]) =>
                  h("text", { key: label, fg: C.dim, style: { width: "33%" }, wrapMode: "none", truncate: true },
                    padEndDisp(label, 10), h("span", { fg: fg || C.strong }, value))))),
            ...(cost.proxyShare != null ? [h(Row, { label: "代理估算佔比", value: `${Number(cost.proxyShare).toFixed(1)}%` })] : []),
            ...(cost.unpricedTokens > 0 ? [h(Row, { label: "未計價 Token", value: `${big(cost.unpricedTokens)}${cost.unpricedRows > 0 ? `（${comma(cost.unpricedRows)} 模型）` : ""}`, valueFg: C.red })] : [])
          )
        : h("text", { fg: C.dim }, " —")
    ),

    // 每日趨勢
    h(
      Panel,
      { title: trend?.labels?.length > 21 ? "每日趨勢 · 最近 21 天" : "每日趨勢" },
      !trend || !(trend.sessions || []).length
        ? h("text", { fg: C.dim }, " 尚無趨勢資料")
        : h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            ...(() => {
              const s = [...(trend.sessions || [])].reverse().slice(-21);
              const c = [...(trend.cost || [])].reverse().slice(-21);
              const cr = [...(trend.cacheRead || [])].reverse().slice(-21);
              const inp = [...(trend.input || [])].reverse().slice(-21);
              const out = [...(trend.output || [])].reverse().slice(-21);
              const rea = [...(trend.reasoning || [])].reverse().slice(-21);
              const lab = [...(trend.labels || [])].reverse().slice(-21);
              const mx = Math.max(1, ...s);
              const spark = (arr) => { const m2 = Math.max(1, ...arr); return arr.map((v) => BARS[Math.min(7, Math.floor((v / m2) * 8))]).join(""); };
              // 寬度夠時加每日 Cache 讀段（移植自舊 Web 趨勢圖的 cache 面板）
              const showCache = innerW >= 92;
              const suffixW = Math.max(...s.map((v, i) => vw(` ${String(comma(v)).padStart(4)} 會話 ${usd(c[i], 4).padStart(9)}`) + (showCache ? vw(` cache ${big(cr[i])}`) : 0)));
              const barW = Math.min(28, Math.max(4, innerW - 6 - suffixW));
              // sparkline 每個資料點 1 字（不插值拉滿整行；寬終端時維持可讀的短列）
              return [
                ...[["sessions", s, C.cyan], ["cost", c, C.yellow], ["input", inp, C.magenta], ["output", out, "#a78bfa"], ["reason", rea, "#f472b6"]].flatMap(([nm, arr, fg], si) => {
                  const rows = brailleChart(arr, Math.max(8, innerW - 11), 2);
                  return rows.map((r, ri) => h("text", { key: `sp${si}-${ri}`, wrapMode: "none", truncate: true }, ri === 0 ? `${padEndDisp(nm, 8)} ` : "         ", h("span", { fg }, r)));
                }),
                ...s.map((v, i) => {
                // 長條依可用寬度縮放（實心 █＋空白補齊），日期／會話數／花費同行單一 text，欄位永遠對齊。
                const bar = hbar(v, mx, barW);
                return h(
                  "text",
                  { key: String(i), fg: C.text, wrapMode: "none", truncate: true },
                  `${lab[i] || "—"} `,
                  h("span", { fg: C.cyan }, bar),
                  ` ${String(comma(v)).padStart(4)} 會話 ${usd(c[i], 4).padStart(9)}`,
                  ...(showCache ? [h("span", { fg: C.dim }, ` cache ${big(cr[i])}`)] : [])
                  );
                }),
              ];
            })()
          )
    ),

    // 活躍熱圖（近 90 天，移植自舊 oc-stats Web 日曆熱圖）：7 列週一~週日 × 週欄，字元濃淡表示當日 sessions
    ...(heatTrend && (heatTrend.dates || []).length
      ? [
          h(
            Panel,
            { title: `活躍熱圖 (近${days === -1 ? 90 : Math.max(1, days || 7)}天)` },
            h(
              "box",
              { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
              ...(() => {
                const byDate = {};
                heatTrend.dates.forEach((dt, i) => { byDate[dt] = dailyTokens(heatTrend, i); });
                const heatDays = days === -1 ? 90 : Math.max(1, days || 7);
                const dates = [...(heatTrend.dates || [])].slice(0, heatDays).reverse();
                const max = Math.max(0, ...dates.map((dt) => byDate[dt] || 0));
                const lvl = (v) => (v <= 0 ? 0 : v / max <= 0.2 ? 1 : v / max <= 0.45 ? 2 : v / max <= 0.7 ? 3 : 4);
                const CH = ["░", "▒", "▓", "█", "█"];
                const FG = [C.dim, "#2563eb", "#38bdf8", "#7dd3fc", "#e0f2fe"];
                const dow = (dt) => (new Date(dt + "T00:00:00").getDay() + 6) % 7;
                const off = dates.length ? dow(dates[0]) : 0;
                const weeks = Math.ceil((off + dates.length) / 7);
                const at = (w, r) => { const i = w * 7 + r - off; return i >= 0 && i < dates.length ? dates[i] : null; };
                const wd = ["一", "二", "三", "四", "五", "六", "日"];
                const monthRow = (() => {
                  const cells = [];
                  let prevM = -1;
                  for (let w = 0; w < weeks; w++) {
                    const d0 = at(w, 0) || at(w, 3) || "";
                    const m = d0 ? parseInt(d0.slice(5, 7), 10) : -1;
                    cells.push(h("span", { fg: C.faint }, m >= 0 && m !== prevM ? String(m).padStart(2, " ") : "  "));
                    if (m >= 0) prevM = m;
                  }
                  return h("text", { key: "hm", fg: C.faint, wrapMode: "none", truncate: true }, "   ", ...cells);
                })();
                const rows = [monthRow];
                for (let r = 0; r < 7; r++) {
                  const cells = [];
                  for (let w = 0; w < weeks; w++) {
                    const i = w * 7 + r - off;
                    if (i < 0 || i >= dates.length) cells.push(h("span", { fg: C.dim }, "  "));
                    else {
                      const v = byDate[dates[i]] || 0;
                      cells.push(h("span", { fg: FG[lvl(v)] }, CH[lvl(v)].repeat(2)));
                    }
                  }
                  rows.push(h("text", { key: `hw${r}`, fg: C.text, wrapMode: "none", truncate: true }, `${wd[r]} `, ...cells));
                }
                const active = dates.filter((dt) => (byDate[dt] || 0) > 0).length;
                rows.push(h("text", { key: "hsum", fg: C.dim, wrapMode: "none", truncate: true }, `有活動 ${active} 天 · 最高 ${big(max)} tokens/日 · ${dates[0] || ""} → ${dates[dates.length - 1] || ""}`));
                return rows;
              })()
            )
          ),
        ]
      : []),    // 工具排行（移植自舊 oc-stats Web 元件：前 20 名，長條＋次數＋佔比）
    ...(quota && (quota.accounts || []).length
      ? [
          h(
            Panel,
            { title: "OpenRouter 額度" },
            h(
              "box",
              { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
              ...quota.accounts.map((a) => {
                const pctU = a.limitUsd ? Math.min(100, ((a.usedUsd || 0) / a.limitUsd) * 100) : 0;
                const barWQ = Math.max(10, Math.min(44, innerW - vw(a.label) - 34));
                const barFill = Math.max(0, Math.round((pctU / 100) * barWQ));
                const bar = "█".repeat(barFill) + "░".repeat(barWQ - barFill);
                const main = a.limitUsd != null ? `${a.label} ${bar} 用 ${usd(a.usedUsd, 2)} / ${usd(a.limitUsd, 2)}` : `${a.label} 免費層`;
                return h(
                  "text",
                  { key: a.label, fg: C.text, wrapMode: "none", truncate: true },
                  main,
                  a.remainingUsd != null ? h("span", { fg: C.dim }, ` \u00b7 剩 ${usd(a.remainingUsd, 2)}`) : null,
                  a.budgetRemaining != null ? h("span", { fg: C.dim }, ` \u00b7 預算剩 ${usd(a.budgetRemaining, 2)}`) : null,
                  a.freeModelDaily ? h("span", { fg: C.dim }, ` \u00b7 免費模型 ${a.freeModelDaily.used}/${a.freeModelDaily.limit}`) : null
                );
              })
            )
          ),
        ]
      : []),
    ...(report && ((report.agents || []).length || (report.providers || []).length)
      ? [
          h(
            Panel,
            { title: "代理排行與定價依據 (report)" },
            h(
              "box",
              { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
              h("text", { key: "__ah", fg: C.dim, wrapMode: "none", truncate: true }, "代理："),
              ...(report.agents || []).slice(0, 8).map((a) =>
                h("text", { key: a.agent, fg: C.text, wrapMode: "none", truncate: true },
                  `${padEndDisp(truncDisp(a.agent, agentNameW), agentNameW)} ${String(comma(a.sessions)).padStart(6)} sessions `,
                  h("span", { fg: C.yellow }, usd(a.cost, 2)),
                  h("span", { fg: C.dim }, ` in ${big(a.tok_in)}/out ${big(a.tok_out)} cache ${big(a.cache_read)}`))
              ),
              h("text", { key: "__ph", fg: C.dim, wrapMode: "none", truncate: true }, "定價依據："),
              ...(report.providers || []).slice(0, 8).map((p) => {
                const nm = `${p.provider}/${p.model}`;
                const kind = p.kind || (p.market == null || p.saved == null ? "unpriced" : typeof p.pricedAs === "string" ? (p.pricedAs.indexOf("proxy:") === 0 ? "proxy" : p.pricedAs === nm ? "exact" : "sibling") : p.pricedAs === true ? "exact" : "unpriced");
                return h("text", { key: nm, fg: C.text, wrapMode: "none", truncate: true },
                  `${padEndDisp(truncDisp(nm, provNameW), provNameW)} `,
                  h("span", { fg: C.cyan }, kind),
                  h("span", { fg: C.dim }, ` \u00b7 市價 ${p.market == null ? "\u2014" : usd(p.market, 2)} \u00b7 省 ${p.saved == null ? "\u2014" : usd(p.saved, 2)}`));
              })
            )
          ),
        ]
      : []),
    h(
      Panel,
      { title: `工具排行 (${(d.tools || []).length} 種)` },
      (d.tools || []).length === 0
        ? h("text", { fg: C.dim }, " 無資料")
        : h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            ...(() => {
              const tools = d.tools || [];
              const mx = Math.max(1, ...tools.map((t) => t.count || 0));
              const nameW = Math.max(8, Math.min(32, Math.round(innerW * 0.28)));
              const barW = Math.max(8, innerW - nameW - 18);
              return tools.slice(0, 20).map((t) => {
                const bar = hbar(t.count || 0, mx, barW);
                return h(
                  "text",
                  { key: t.name, fg: C.text, wrapMode: "none", truncate: true },
                  `${padEndDisp(truncDisp(t.name, nameW), nameW)} `,
                  h("span", { fg: C.cyan }, bar),
                  ` ${String(comma(t.count)).padStart(7)} ${t.pct != null ? `${Number(t.pct).toFixed(1)}%` : "—"}`
                );
              });
            })()
          )
    ),

    // 模型排行
    h(
      Panel,
      { title: `模型 (成本 ${models.length}) · 依${SORT_LABELS[sortKey] || sortKey}↓` },
      models.length === 0
        ? h("text", { fg: C.dim }, " 無資料")
        : h(
            "box",
            { style: { flexDirection: "column", paddingLeft: 1, paddingRight: 1 } },
            ...modelsSorted.flatMap((m) => {
              // 單行固定寬度：名稱截齊、訊息數右對齊、花費收尾，整列用同一 text 節點畫，避免 flex 分欄錯位。
              // 名稱欄依可用寬度動態縮；wrapMode none 保底杜絕換行讓渲染錯位（長時間運行後亂碼的主因）。
              const mid = `${String(comma(m.messages)).padStart(8)} 訊息 `;
              const share = totalCost > 0 ? (m.cost / totalCost) * 100 : 0;
              // 花費佔比與花費長條只在夠寬時加（太窄時它們會擠壓名稱欄）；長條依最大花費比例
              const costStr = innerW >= 70 ? `${usd(m.cost, 4)} (${share > 0 && share < 0.05 ? "<0.1" : Math.min(100, share).toFixed(1)}%)` : usd(m.cost, 4);
              const barWModel = innerW >= 84 ? Math.max(10, Math.min(28, Math.round(innerW * 0.16))) : 0;
              const barStr = barWModel ? hbar(m.cost || 0, maxModelCost, barWModel).trimEnd() : "";
              const nameW = Math.max(10, Math.min(56, innerW - 2 - vw(mid) - vw(costStr) - (barStr ? vw(barStr) + 1 : 0)));
              const name = padEndDisp(truncDisp(m.name, nameW), nameW);
              const subTxt = `  in ${big(m.input)} · out ${big(m.output)}${innerW >= 56 ? ` · 推理 ${big(m.reasoning)}` : ""}${innerW >= 70 ? ` · cache讀 ${big(m.cacheRead)} · cache寫 ${big(m.cacheWrite)} · ${m.speed != null ? m.speed.toFixed(1) : "—"} tok/s` : ""}`;
              return [
                h(
                  "text",
                  { key: m.name, fg: C.text, wrapMode: "none", truncate: true },
                  `${name} ${mid}`,
                  h("span", { fg: C.yellow }, costStr),
                  ...(barStr ? [h("span", { fg: C.yellow }, ` ${barStr}`)] : [])
                ),
                h("text", { key: `${m.name}-d`, fg: C.dim, wrapMode: "none", truncate: true }, subTxt),
              ];
            })
          )
    ),


      )
    ),

    // 底部
    h(
      "box",
      { style: { flexDirection: "row", justifyContent: "space-between", paddingLeft: 1, paddingRight: 1 } },
      h("text", { fg: C.dim, wrapMode: "none", truncate: true }, width < 94 ? "d 週期 · s 排序 · r 更新 · q 離開" : "q 離開 · r 更新 · ←/→ 切頁 · d 週期 · s 排序 · PgDn/jk 捲動 · Ctrl+C 複製選取"),
      width >= 110 && h("text", { fg: C.dim }, "唯讀 · opencode.db")
    )
  );
}

module.exports = { App, h, React, C };
