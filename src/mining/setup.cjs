"use strict";

/**
 * unMineable 憑證設定精靈（從 legacy mining-monitor index.js 的 runInit 搬來）。
 *
 * 用法：minmon init
 * 會把 API key/secret 存到 ~/.mining-monitor.json（pool.js 的 HOME_CONFIG），
 * 並立即向 API 驗證一次 DOGE 餘額。
 */

const readline = require("readline");
const { saveCredentials, getCoinStats } = require("./pool.js");

/** 緩衝行輸入器：純 rl.question() 在管線輸入時會掉行（多行一次到、下一個問題還沒問）。 */
function makeAsker(rl) {
  const queue = [];
  const waiters = [];
  rl.on("line", (line) => {
    const v = line.trim();
    if (waiters.length) waiters.shift()(v);
    else queue.push(v);
  });
  return (question) => {
    process.stdout.write(question);
    if (queue.length) return Promise.resolve(queue.shift());
    return new Promise((resolve) => waiters.push(resolve));
  };
}

async function runInit() {
  const rl = readline.createInterface({ input: process.stdin });
  const ask = makeAsker(rl);
  console.log("thumb-monitor — unMineable 憑證設定");
  console.log("(在 https://unmineable.com → account → API 建立 API key)\n");
  const apiKey = await ask("Public key (upk_...): ");
  const apiSecret = await ask("Secret (usk_...):     ");
  rl.close();

  if (!apiKey || !apiSecret) {
    console.error("Public key 與 secret 都是必填。");
    process.exit(1);
  }
  if (!apiKey.startsWith("upk_") || !apiSecret.startsWith("usk_")) {
    console.error("格式不太對——key 應該以 upk_ / usk_ 開頭。");
    process.exit(1);
  }

  const file = saveCredentials({ apiKey, apiSecret });
  console.log(`\n已存到 ${file}`);

  const { getCoinStats: verify } = { getCoinStats };
  const stats = await verify({ apiKey, apiSecret }, "DOGE").catch(() => null);
  if (stats) {
    console.log(`驗證成功 ✓  DOGE 餘額：${stats.balance}`);
  } else {
    console.log("現在無法向 API 驗證（離線或 key 尚未啟用）。");
  }
}

module.exports = { runInit };