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

function Panel({ title, flex = 0, children, style }) {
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

function App({ data, interval, loading, error, width = 100, height = 40, sbRef }) {
  const miner = data?.miner || {};
  const pearl = data?.pearl || {};
  const pool = data?.pool || {};
  const gpuRows = data?.gpuRows || [];
  const assets = data?.assets || [];
  // 獎勵事件原始資料（demo: {events:[{type,timestamp(秒),amount,coin}]}；正式: {list:[{event,timestamp(毫秒),data:{coins}}],count}）
  const evRaw = data?.events || {};
  const evList0 = Array.isArray(evRaw) ? evRaw : evRaw.events || evRaw.list || [];
  const evCount = Array.isArray(evRaw) ? evList0.length : evRaw.count || evList0.length;
  // 面板可用寬度：扣掉邊框 2 格與內容區塊左右 padding 後再保底，任何單列都不超出這個寬度，
  // 否則單列 text 換行會讓 OpenTUI 差分渲染行號錯位，長時間運行後畫面變亂碼甚至消失。
  const innerW = Math.max(24, (Number(width) || 100) - 6);
  // scrollbox 必須給明確高度（終端高扣掉分頁列/標題列/頁尾列）：只靠 flexGrow 時內容超高會讓 scrollbox
  // 長超過分配高度，整欄被上推、分頁標籤被擠出畫面（1.3.0 實測重現）。
  const sbH = Math.max(1, (Number(height) || 40) - 3);
  const BARS = ".:-=+*#";
  // 算力曲線（1m 歷史）：依可用寬度燒成 48 格以內的 sparkline，附 min–max 區間
  const histPts = (Array.isArray(data?.hashHistory) ? data.hashHistory : []).map((p) => p && p.h).filter((v) => v > 0);
  const sparkStr = histPts.length >= 2 ? (() => {
    const mnV = Math.min(...histPts), mxV = Math.max(...histPts);
    const rgV = mxV - mnV;
    const stride = Math.max(1, Math.ceil(histPts.length / 48));
    let sp = "";
    for (let i = 0; i < histPts.length; i += stride) sp += rgV > 0 ? BARS[Math.min(7, Math.max(0, Math.round(((histPts[i] - mnV) / rgV) * 7)))] : BARS[3];
    return sp;
  })() : "";
  const sparkRange = histPts.length >= 2 ? ` ${num(Math.min(...histPts) / 1e12, 1)}–${num(Math.max(...histPts) / 1e12, 1)} TH/s` : "";
  const diffPts = (Array.isArray(data?.diffHistory) ? data.diffHistory : []).map((p) => p && p.d).filter((v) => v > 0);
  const diffSpark = diffPts.length >= 2 ? (() => {
    const mnV = Math.min(...diffPts), mxV = Math.max(...diffPts);
    const rgV = mxV - mnV;
    const stride = Math.max(1, Math.ceil(diffPts.length / 48));
    let sp = "";
    for (let i = 0; i < diffPts.length; i += stride) sp += rgV > 0 ? BARS[Math.min(7, Math.max(0, Math.round(((diffPts[i] - mnV) / rgV) * 7)))] : BARS[3];
    return sp;
  })() : "";
  const diffRange = diffPts.length >= 2 ? ` ${num(Math.min(...diffPts) / 1e6, 1)}–${num(Math.max(...diffPts) / 1e6, 1)} M` : "";
  // 多列面積圖：依可用寬度燒成 cols×rowsH 的區塊圖（彙整取樣、底部填充），
  // 比單行 sparkline 大得多又好讀；每列總寬不超過 innerW，wrapMode none 保底。
  const areaRows = (pts, colsW, rowsH) => {
    if (!pts || pts.length < 2 || colsW < 8 || rowsH < 2) return [];
    const sampled = [];
    for (let i = 0; i < colsW; i++) sampled.push(pts[Math.round((i * (pts.length - 1)) / (colsW - 1))]);
    const mnV = Math.min(...sampled), mxV = Math.max(...sampled);
    const rgV = mxV - mnV;
    const base = rgV > 0 ? mnV - rgV * 0.08 : mnV;
    const span = rgV > 0 ? rgV * 1.16 : 1;
    const eighth = sampled.map((v) => Math.max(0, Math.min(rowsH * 8, Math.round(((v - base) / span) * rowsH * 8))));
    const out = [];
    for (let r = rowsH - 1; r >= 0; r--) {
      let rowStr = "";
      for (const e of eighth) {
        const rem = e - r * 8;
        rowStr += rem >= 8 ? "#" : rem > 0 ? BARS[rem - 1] : " ";
      }
      out.push(rowStr);
    }
    return out;
  };
  const chartCols = Math.max(12, innerW - 4);
  const hashArea = areaRows(histPts, chartCols, 6);
  const diffArea = areaRows(diffPts, chartCols, 4);


  // 捲動 ref 由 Root 傳入（UnifiedFrame 統一處理 PgDn/j/k 捲動鍵）；單獨渲染時用本地 ref
  const localSb = React.useRef(null);
  const scrRef = sbRef || localSb;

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

    // 頁面捲動：全部面板包進 scrollbox，面板自然高度，超出終端高度時捲動整頁
    h(
      "scrollbox",
      { ref: scrRef, style: { height: sbH, flexShrink: 0 }, verticalScrollbarOptions: { showArrows: false } },
      h("box", { style: { flexDirection: "column", flexGrow: 1, flexShrink: 0 } },

    // 算力總覽（單欄 label:值，避免左右兩欄無間隔擠壓）
    h(
      Panel,
      { title: "算力總覽", flex: 1 },
      h(
        "box",
        { style: { flexDirection: "column", justifyContent: "space-evenly", flexGrow: 1, paddingLeft: 1, paddingRight: 1 } },
        h(Row, { label: "算力 (1m)", value: miner.hashrate1m ? `${num(miner.hashrate1m / 1e12, 2)} TH/s` : "—", valueFg: C.green }),
        h(Row, { label: "算力 (15m)", value: miner.hashrate15m ? `${num(miner.hashrate15m / 1e12, 2)} TH/s` : "—" }),
        h(Row, { label: "算力 (1h)", value: miner.hashrate1h ? `${num(miner.hashrate1h / 1e12, 2)} TH/s` : "—" }),
        h(Row, { label: "接受 / 拒絕", value: `${miner.accepted ?? "—"} / ${miner.rejected ?? "—"}`, valueFg: (miner.rejected || 0) > 0 ? C.yellow : C.text }),
        h(Row, { label: "難度", value: miner.difficulty != null ? num(miner.difficulty) : "—" }),
        h(Row, { label: "延遲", value: miner.latency != null ? `${num(miner.latency)} ms` : "—", valueFg: C.cyan }),
        h("text", { wrapMode: "none", truncate: true, fg: C.text },
          "算力曲線",
          h("span", { fg: C.dim }, sparkRange)),
        ...(hashArea.length
          ? hashArea.map((r, i) => h("text", { key: `ha${i}`, wrapMode: "none", truncate: true }, h("span", { fg: C.green }, r)))
          : [h("text", { wrapMode: "none", truncate: true }, h("span", { fg: C.dim }, ` 累積中 (${histPts.length} 筆)`))]),
        h("text", { wrapMode: "none", truncate: true, fg: C.text },
          "難度曲線",
          h("span", { fg: C.dim }, diffRange)),
        ...(diffArea.length
          ? diffArea.map((r, i) => h("text", { key: `da${i}`, wrapMode: "none", truncate: true }, h("span", { fg: "#c084fc" }, r)))
          : [h("text", { wrapMode: "none", truncate: true }, h("span", { fg: C.dim }, ` 累積中 (${diffPts.length} 筆)`))])
      )
    ),

    // GPU 表
    h(
      Panel,
      { title: `GPU (${gpuRows.length})`, flex: 1 },
      gpuRows.length === 0
        ? h("text", { fg: C.dim }, " 無 GPU 資料（nvidia-smi 無回應？）")
        : h(
            "box",
            { style: { flexDirection: "column", justifyContent: "space-evenly", flexGrow: 1, paddingLeft: 1, paddingRight: 1 } },
            ...gpuRows.map((g) => {
              // 單行固定寬度：名稱定寬、數字右對齊，同列同色段用 span，整列不用 flex 分欄。
              // 寬度防護：名稱欄依可用寬度動態縮；太窄時省略 core/mem 段、更窄再省略風扇段；
              // wrapMode none 保底杜絕換行錯位。
              const seg = (s, w) => String(s).padStart(w);
              const compact = innerW < 86;
              const tiny = innerW < 64;
              const fixedW = tiny ? 37 : compact ? 46 : 68;
              const nameW = Math.max(10, Math.min(30, innerW - fixedW));
              const nameSeg = padEndDisp(truncDisp(`#${g.index} ${g.name}`, nameW), nameW);
              return h(
                "text",
                { key: g.index, fg: C.text, wrapMode: "none", truncate: true },
                `${nameSeg} `,
                h("span", { fg: C.green }, seg(g.hashrateTh != null ? `${num(g.hashrateTh, 2)} TH/s` : "—", 10)),
                h("span", { fg: tempColor(g.tempC) }, ` ${seg(`${num(g.tempC)}°C`, 6)}`),
                h("span", { fg: C.dim }, tiny ? ` ${seg(`${num(g.powerW)}/${num(g.powerLimitW)}W`, 9)}` : ` ${seg(`${num(g.powerW)}/${num(g.powerLimitW)}W`, 9)} ${seg(`fan ${num(g.fanPercent)}%`, 8)}`),
                ...(compact
                  ? []
                  : [
                      h("span", { fg: C.cyan }, ` ${seg(`core ${num(g.coreClockMhz)}`, 10)}`),
                      h("span", { fg: C.magenta }, ` ${seg(`mem ${num(g.memClockMhz)}`, 10)}`),
                    ]),
                h("span", { fg: C.dim }, ` ${seg(`util ${num(g.utilization)}%`, 8)}`)
              );
            })
          )
    ),

    // 池 + 網路 並排
    h(
      "box",
      { style: { flexDirection: "row", flexGrow: 1 } },
      h(
        Panel,
        { title: `unMineable (${data?.coin || "DOGE"})`, flex: 1 },
        h(
          "box",
          { style: { flexDirection: "column", justifyContent: "space-evenly", flexGrow: 1, paddingLeft: 1, paddingRight: 1 } },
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
        { title: "Pearl 網路", flex: 1 },
        h(
          "box",
          { style: { flexDirection: "column", justifyContent: "space-evenly", flexGrow: 1, paddingLeft: 1, paddingRight: 1 } },
          h(Row, { label: "區塊高度", value: pearl.blockHeight != null ? num(pearl.blockHeight) : "—", valueFg: C.cyan }),
          h(Row, { label: "網路難度", value: pearl.difficulty != null ? Number(pearl.difficulty).toExponential(3) : "—" }),
          h(Row, { label: "同步", value: pearl.inSync == null ? "—" : pearl.inSync ? "是" : "否", valueFg: pearl.inSync ? C.green : C.red })
        )
      )
    ),

    // 資產
    h(
      Panel,
      { title: "資產", flex: 1 },
      assets.length === 0
        ? h("text", { fg: C.dim }, data?.hasCreds ? " 無資產資料" : " 需 unMineable 憑證（minmon init）")
        : h(
            "box",
            { style: { flexDirection: "column", justifyContent: "space-evenly", flexGrow: 1, paddingLeft: 1, paddingRight: 1 } },
            ...assets.map((a) => {
              const minAmt = parseFloat(a.threshold ?? a.min_withdrawal_threshold ?? "0");
              const amt = parseFloat(a.amount || "0");
              const net = a.network ? ` · ${a.network}` : "";
              const auto = a.autoWithdraw ? " · 自動" : "";
              // 單行固定寬度：幣別／比例／門檻三段定寬補齊，餘額收尾，整列同一個 text 節點畫。
              // 門檻欄依可用寬度動態縮（餘額數字串過長時先截成 6 位小數），wrapMode none 保底防換行錯位。
              const amtStr = String(a.amount ?? "").length > 12 ? num(amt, 6) : String(a.amount ?? "—");
              const balSeg = `餘額 ${amtStr}${minAmt > 0 ? ` (${((amt / minAmt) * 100).toFixed(0)}%)` : ""}`;
              const thrW = Math.max(8, innerW - 17 - 13 - vw(balSeg));
              const coinSeg = padEndDisp(a.main ? `${a.coin} 主幣` : a.coin, 16);
              const ratioSeg = padEndDisp(`比例 ${a.reward_ratio != null ? (parseFloat(a.reward_ratio) * 100).toFixed(0) + "%" : "—"}`, 11);
              const thrSeg = padEndDisp(truncDisp(`門檻 ${minAmt > 0 ? minAmt : "—"}${net}${auto}`, thrW), thrW);
              return h(
                "text",
                { key: a.coin, fg: C.text, wrapMode: "none", truncate: true },
                `${coinSeg} `,
                h("span", { fg: C.dim }, `${ratioSeg} ${thrSeg} `),
                h("span", { fg: C.green }, balSeg)
              );
            })
          )
    ),

    // 獎勵事件（最近 12 筆；正式環境 reward 事件不帶金額，只列時間與類型）
    h(
      Panel,
      { title: `獎勵事件 (${evCount} 筆)`, flex: 1 },
      evList0.length === 0
        ? h("text", { fg: C.dim }, data?.hasCreds ? " 尚無事件" : " 需 unMineable 憑證（minmon init）")
        : h(
            "box",
            { style: { flexDirection: "column", justifyContent: "space-evenly", flexGrow: 1, paddingLeft: 1, paddingRight: 1 } },
            ...evList0.slice(0, 12).map((e, i) => {
              const d = e.data || {};
              const amt = e.amount != null ? e.amount : d.amount;
              const coins = typeof d.coins === "string" ? d.coins.trim() : "";
              let ts = Number(e.timestamp || 0);
              if (ts > 0 && ts < 1e11) ts *= 1000;
              const dt = ts ? new Date(ts) : null;
              const p2 = (x) => String(x).padStart(2, "0");
              const when = dt ? `${p2(dt.getMonth() + 1)}/${p2(dt.getDate())} ${p2(dt.getHours())}:${p2(dt.getMinutes())}` : "—";
              return h(
                "text",
                { key: i, fg: C.text, wrapMode: "none", truncate: true },
                `${when} `,
                h("span", { fg: C.cyan }, padEndDisp(e.event || e.type || "event", 8)),
                h("span", { fg: C.dim }, ` ${e.coin || coins}`),
                ...(amt != null && Number(amt) > 0 ? [h("span", { fg: C.green }, ` +${num(Number(amt), 6)}`)] : [])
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
      h("text", { fg: C.dim }, "q 離開 · r 立即重抓 · ←/→ 或 Tab 切分頁 · PgDn/jk 捲動 · Ctrl+C 複製選取"),
      h("text", { fg: C.dim }, "唯讀監控")
    )
  );
}

module.exports = { App, h, React, C };