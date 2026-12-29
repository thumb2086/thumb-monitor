"use strict";

/**
 * Social 資料唯讀層（Threads 指標＋跨平台觀看紀錄）。
 * 資料由 tools/social 的 Python 同步器寫入 .work/social/*.db（每 10 分鐘），
 * 這裡只做唯讀查詢；DB 不存在時回傳空結構讓前端顯示空狀態，不報錯。
 *
 * 邏輯與 src/web/server.js 的 readSocial 完全同源（該檔先寫、此模組抽出共用）：
 * Web 行程與 TUI 的 --no-web loopback（src/ocstats/client.mjs）都走這一份。
 */

const path = require("path");
const fs = require("fs");

const SOCIAL_DIR = path.join(__dirname, "..", "..", ".work", "social");

function socialDb(file) {
  const p = path.join(SOCIAL_DIR, file);
  if (!fs.existsSync(p)) return null;
  const Database = require("better-sqlite3");
  return new Database(p, { readonly: true, fileMustExist: true });
}

function localDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400e3);
  const p = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function readSocial() {
  const out = { updated: new Date().toISOString(), threads: null, watched: null };
  const m = socialDb("meta.db");
  if (m) {
    try {
      const accRow = m.prepare("SELECT value FROM meta WHERE key='account'").get();
      const account = accRow ? JSON.parse(accRow.value) : {};
      const totals = Object.fromEntries(m.prepare("SELECT metric, value FROM account_totals").all().map((r) => [r.metric, r.value]));
      const daily = m.prepare("SELECT end_time, value FROM account_insights WHERE metric='views' ORDER BY end_time DESC LIMIT 30").all()
        .reverse().map((r) => [String(r.end_time).slice(0, 10), r.value]);
      const metrics = {};
      for (const r of m.prepare("SELECT post_id, metric, value FROM post_insights").all()) (metrics[r.post_id] = metrics[r.post_id] || {})[r.metric] = r.value;
      const posts = m.prepare("SELECT id, timestamp, text FROM posts ORDER BY timestamp DESC LIMIT 20").all()
        .map((p) => ({ ...p, metrics: metrics[p.id] || {} }));
      out.threads = { account, totals, daily, posts };
    } finally { m.close(); }
  }
  const w = socialDb("watched.db");
  if (w) {
    try {
      const today = localDate(0), d7 = localDate(-6), d14 = localDate(-13), d30 = localDate(-29);
      const platforms = w.prepare("SELECT platform, SUM(visited_at >= ?) AS today, SUM(visited_at >= ?) AS d7, SUM(visited_at >= ?) AS d30, COUNT(*) AS total FROM watches GROUP BY platform ORDER BY total DESC").all(today, d7, d30);
      const byDay = Object.fromEntries(w.prepare("SELECT substr(visited_at,1,10) AS d, COUNT(*) AS c FROM watches WHERE visited_at >= ? GROUP BY d").all(d14).map((r) => [r.d, r.c]));
      const daily14 = [];
      for (let i = 13; i >= 0; i--) { const day = localDate(-i); daily14.push([day, byDay[day] || 0]); }
      const recent = w.prepare("SELECT visited_at, platform, kind, title, url FROM watches ORDER BY visited_at DESC LIMIT 60").all();
      out.watched = { platforms, daily14, recent, total: w.prepare("SELECT COUNT(*) AS c FROM watches").get().c };
    } finally { w.close(); }
  }
  return out;
}

module.exports = { readSocial, socialDb, localDate };
