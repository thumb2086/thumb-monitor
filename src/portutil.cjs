"use strict";

/**
 * 找可用埠：從指定埠開始依序試綁，跳過已被占用（EADDRINUSE）與
 * 被作業系統保留（EACCES，例如 Windows Hyper-V 保留的 4847–4946 整段，
 * 舊預設 4868 就在其中，本專案預設埠已改為 24868）的埠，直到找到可綁定的為止。
 *
 * 回傳前會關閉探測連接，真正的綁定由呼叫方做，兩者之間有極小競態，
 * 所以呼叫方（如 Web server 的 listen）仍須保留失敗重試。
 */

const net = require("net");

function tryBind(port, host) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(false));
    s.listen(port, host, () => {
      s.close(() => resolve(true));
    });
  });
}

async function findFreePort(preferred, host = "127.0.0.1", maxTries = 500) {
  const start = parseInt(preferred, 10) || 24868;
  for (let i = 0; i < maxTries; i++) {
    const p = start + i;
    if (p > 65535) break;
    if (await tryBind(p, host)) return p;
  }
  throw new Error(`找不到可用埠（自 ${start} 起試了 ${maxTries} 個）`);
}

module.exports = { findFreePort, tryBind };
