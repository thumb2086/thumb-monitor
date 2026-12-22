#!/usr/bin/env node
"use strict";

/**
 * 免費模型價格同步：為免費模型（cost=0）找出「真實對價」的付費模型清單價，
 * 寫入覆蓋層 ~/.thumb-monitor/free-model-pricing.json，供 src/ocstats/pricing.js 優先採用。
 *
 * 為什麼需要：pricing.js 的自動配對會在同名模型中取「最便宜」的一個，這會系統性低估
 * （例如 opencode/mimo-v2.5-free 被對到 llmgateway 的 $0.14，而 OpenRouter 清單價是 $0.40）。
 * 本腳本改以「名稱最吻合 + 供應商可信度（OpenRouter 等清單價優先）」選定對價，
 * 並把結果寫進覆蓋層，讓價格同步變成每日可重複的步驟。
 *
 * 用法：
 *   node tools/pricing/sync-free-model-prices.mjs              # 只報告（預設）
 *   node tools/pricing/sync-free-model-prices.mjs --apply      # 寫入覆蓋層
 *   node tools/pricing/sync-free-model-prices.mjs --json       # 機器可讀輸出
 *   node tools/pricing/sync-free-model-prices.mjs --set opencode/foo-free=openrouter/bar --apply
 *   node tools/pricing/sync-free-model-prices.mjs --unset opencode/foo-free --apply
 *
 * 原則：
 * - 只處理「資料庫實際用過」的免費模型，以及覆蓋層已存在的鍵（避免把上千個沒用過的模型塞進覆蓋層）。
 * - 既有 manual 條目（--set 或 agent 判定）永不被自動結果降級或覆蓋。
 * - 找不到高信心對價時列為「未解析」，由每日任務的 agent 以 models 工具／OpenRouter 核實後 --set。
 * - 唯讀 DB；本腳本只寫覆蓋層一個 JSON 檔。
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..");
const require = createRequire(import.meta.url);

const HOME = process.env.USERPROFILE || process.env.HOME || process.cwd();
const CATALOG = path.join(HOME, ".cache", "opencode", "models.json");
const DB = path.join(HOME, ".local", "share", "opencode", "opencode.db");
const OVERLAY = path.join(HOME, ".thumb-monitor", "free-model-pricing.json");

// 清單價的供應商可信度：數字越大越優先（同一模型在多個供應商上架時取最可信的標價）。
const PROVIDER_TRUST = {
  openrouter: 15,
  vercel: 12,
  opencode: 10,
  "nano-gpt": 6,
  "requesty": 5,
  "zenmux": 4,
  kilo: 3,
  "llmgateway": 2,
};

const stripFree = (m) => String(m).replace(/-contributor-free$/, "").replace(/-free$/, "").replace(/:free$/, "");

function trustOf(provider) {
  if (PROVIDER_TRUST[provider] != null) return PROVIDER_TRUST[provider];
  // 官方廠商 provider（如 xiaomi、nvidia）略高於來路不明的轉售商
  const base = String(provider).split("-")[0].toLowerCase();
  if (["xiaomi", "nvidia", "z-ai", "deepseek", "minimax", "qwen", "moonshotai", "meta", "mistralai", "google", "anthropic"].includes(base)) return 8;
  return 0;
}

function nonzero(cost) {
  if (!cost) return false;
  return (cost.input || 0) > 0 || (cost.output || 0) > 0 || (cost.cache_read || 0) > 0;
}

function loadCatalog() {
  try { return JSON.parse(fs.readFileSync(CATALOG, "utf8")); } catch { return null; }
}

function loadOverlay() {
  try {
    const o = JSON.parse(fs.readFileSync(OVERLAY, "utf8"));
    if (o && typeof o === "object" && o.entries && typeof o.entries === "object") return o;
  } catch { /* 首次執行 */ }
  return { generatedAt: null, entries: {} };
}

function saveOverlay(o) {
  fs.mkdirSync(path.dirname(OVERLAY), { recursive: true });
  fs.writeFileSync(OVERLAY, JSON.stringify(o, null, 1));
}

/** DB 實際用過的模型（依訊息數）：表不存在或 sqlite 不可用時回空 Map。 */
function usedModels() {
  const out = new Map();
  try {
    const Database = require(path.join(REPO, "node_modules", "better-sqlite3"));
    const db = new Database(DB, { readonly: true, fileMustExist: true });
    const rows = db.prepare(`select json_extract(data, '$.model.providerID') as prov,
        json_extract(data, '$.model.modelID') as mid, count(*) as n
      from message where json_extract(data, '$.model') is not null group by prov, mid`).all();
    db.close();
    for (const r of rows) if (r.prov && r.mid && r.prov !== "unknown") out.set(`${r.prov}/${r.mid}`, r.n);
  } catch (e) {
    process.stderr.write(`（略過 DB 使用量：${String(e && e.message || e).slice(0, 120)}）\n`);
  }
  return out;
}

/** 由目錄建立付費模型索引：只留 cost 非零的。 */
function paidIndex(catalog) {
  const arr = [];
  for (const [pid, pv] of Object.entries(catalog || {})) {
    for (const [mid, mv] of Object.entries((pv && pv.models) || {})) {
      const c = mv && mv.cost;
      if (nonzero(c)) arr.push({ provider: pid, model: mid, cost: { input: c.input || 0, output: c.output || 0, cacheRead: c.cache_read || 0 } });
    }
  }
  return arr;
}

const segs = (s) => String(s).split("/").filter(Boolean);
const tokens = (s) => String(s).toLowerCase().split(/[-_.\s]+/).filter(Boolean);

/** 名稱重合度：免費模型最後一段的 token 有多少比例出現在候選最後一段（0..1）。 */
function nameOverlap(freeModel, candModel) {
  const ft = tokens(segs(stripFree(freeModel)).pop() || freeModel);
  const ct = new Set(tokens(segs(candModel).pop() || candModel));
  if (!ft.length) return 0;
  let hit = 0;
  for (const t of ft) if (ct.has(t)) hit++;
  return hit / ft.length;
}

/** 尾段吻合：候選與免費模型由尾端往前，有多少段完全相同。 */
function trailingMatch(freeModel, candModel) {
  const a = segs(stripFree(freeModel));
  const b = segs(candModel);
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

/**
 * 選對價模型：
 * - 同供應商、去 free 後同名的付費條目（sibling）優先（score 100）。
 * - 其餘依 (名稱重合度, 尾段吻合, 供應商可信度) 加權排序；同 model 路徑的多個供應商合併取最可信者。
 * - 回 { best, alternatives, confidence }；沒有最佳或分數太接近時 confidence 較低。
 */
function resolveTwin(freeKey, freeProvider, freeModel, paid) {
  const base = stripFree(freeModel);
  const scored = [];
  for (const c of paid) {
    const sibling = c.provider === freeProvider && c.model === base;
    const ov = nameOverlap(freeModel, c.model);
    if (!sibling && ov < 0.6) continue;
    const tm = trailingMatch(freeModel, c.model);
    const score = sibling ? 100 : ov * 50 + tm * 20 + trustOf(c.provider);
    scored.push({ ...c, score, sibling, ov, tm });
  }
  // 同一個 model 路徑只留最可信供應商（例：xiaomi/mimo-v2.5 在 openrouter/zenmux/... 都有）
  const byModel = new Map();
  for (const c of scored) {
    const cur = byModel.get(c.model);
    if (!cur || c.score > cur.score) byModel.set(c.model, c);
  }
  const ranked = [...byModel.values()].sort((a, b) => b.score - a.score);
  const best = ranked[0] || null;
  const second = ranked[1] || null;
  let confidence = "unresolved";
  if (best) {
    if (best.sibling) confidence = "high";
    else if (!second || best.score - second.score >= 8) confidence = "high";
    else if (best.score - second.score >= 3) confidence = "medium";
    else confidence = "low";
  }
  void freeKey;
  return {
    best,
    alternatives: ranked.slice(1, 4).map((c) => `${c.provider}/${c.model} (${c.score.toFixed(0)})`),
    confidence,
  };
}

function fmtRate(c) {
  if (!c) return "–";
  const f = (x) => (x >= 1 ? x.toFixed(2) : x.toFixed(4));
  return `$${f(c.input)}/$${f(c.output)}`;
}

function main() {
  const argv = process.argv.slice(2);
  const apply = argv.includes("--apply");
  const asJson = argv.includes("--json");
  const setArg = argv.includes("--set") ? argv[argv.indexOf("--set") + 1] : null;
  const unsetArg = argv.includes("--unset") ? argv[argv.indexOf("--unset") + 1] : null;

  const catalog = loadCatalog();
  if (!catalog) {
    console.error(`找不到模型目錄：${CATALOG}（先開啟一次 opencode 讓它下載）`);
    process.exit(1);
  }
  const overlay = loadOverlay();
  const now = new Date().toISOString();

  if (setArg) {
    const [free, paid] = String(setArg).split("=");
    if (!free || !paid) { console.error("--set 格式：<freeKey>=<provider/model>"); process.exit(2); }
    overlay.entries[free] = { paid, source: "manual", confidence: "manual", at: now };
    console.log(`${apply ? "已寫入" : "（未 --apply）"} manual：${free} → ${paid}`);
  }
  if (unsetArg) {
    if (overlay.entries[unsetArg] && overlay.entries[unsetArg].source === "manual") delete overlay.entries[unsetArg];
    else console.log(`略過：${unsetArg} 不是 manual 條目`);
  }
  if (setArg || unsetArg) {
    if (apply) saveOverlay({ ...overlay, generatedAt: now });
    return;
  }

  const paid = paidIndex(catalog);
  const used = usedModels();
  const catalogFree = [];
  for (const [pid, pv] of Object.entries(catalog)) {
    for (const [mid, mv] of Object.entries((pv && pv.models) || {})) {
      if (!nonzero(mv && mv.cost)) catalogFree.push(`${pid}/${mid}`);
    }
  }
  // 已有確切付費價格的模型不需要對價（exact 會先命中）
  const exactPaid = new Set(paid.map((c) => `${c.provider}/${c.model}`));
  // 處理範圍：DB 用過且需要對價的（免費或目錄中沒有）＋ 覆蓋層既有的
  const targets = [...new Set([...used.keys(), ...Object.keys(overlay.entries)])]
    .filter((k) => !exactPaid.has(k) || overlay.entries[k])
    .sort((a, b) => (used.get(b) || 0) - (used.get(a) || 0));
  const rows = [];
  let changed = 0, unresolved = 0;
  for (const key of targets) {
    const [prov, ...rest] = key.split("/");
    const model = rest.join("/");
    const cur = overlay.entries[key] || null;
    const { best, alternatives, confidence } = resolveTwin(key, prov, model, paid);
    let status = "keep";
    if (cur && cur.source === "manual") status = "manual";
    else if (best && (confidence === "high" || confidence === "medium")) {
      const paidKey = `${best.provider}/${best.model}`;
      if (!cur || cur.paid !== paidKey) { status = "update"; changed++; }
      overlay.entries[key] = { paid: paidKey, source: "auto", confidence, at: now };
    } else { status = "unresolved"; unresolved++; }
    rows.push({ key, msgs: used.get(key) || 0, current: cur && cur.paid, proposed: best && `${best.provider}/${best.model}`, cost: best && best.cost, confidence, status, alternatives });
  }

  if (apply) saveOverlay({ ...overlay, generatedAt: now });

  if (asJson) {
    console.log(JSON.stringify({ applied: apply, changed, unresolved, rows }, null, 1));
    return;
  }
  console.log(`免費模型價格同步${apply ? "（已套用）" : "（僅報告，加 --apply 才寫入）"}：${rows.length} 個目標，變更 ${changed}，未解析 ${unresolved}`);
  console.log("");
  for (const r of rows) {
    const tag = r.status === "manual" ? "manual" : r.status === "update" ? "更新" : r.status === "unresolved" ? "未解析" : "不變";
    const cur = r.current ? `（現：${r.current}）` : "";
    const prop = r.proposed ? `→ ${r.proposed} ${fmtRate(r.cost)}` : "→ 找不到對價";
    console.log(`${String(r.msgs).padStart(5)} 則  ${r.key.padEnd(48)} ${prop} [${r.confidence}] ${tag}${cur}`);
    if ((r.status === "unresolved" || r.confidence === "medium") && r.alternatives.length) console.log(`${"".padStart(7)}候選：${r.alternatives.join(" | ")}`);
  }
  console.log("");
  console.log(`覆蓋層：${OVERLAY}`);
}

main();
