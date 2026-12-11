const { parentPort, workerData } = require('worker_threads');
if (workerData && workerData.dbPath && !process.env.OPENCODE_DATA) {
  process.env.OPENCODE_DATA = workerData.dbPath;
}
const srv = require('./server.js');

(async () => {
  const now = workerData.now || Date.now();
  const bundle = await srv.buildAttrBundle(now);
  bundle.builtAt = now;
  // 單次掃描同時算全期與各視窗工具計數（舊寫法逐窗各掃一遍 DB，worker 重建時多讀數 GB）
  const winMap = srv.scanToolCountsWindows(srv.toolWindowStarts(now));
  const counts = winMap.get(0) || {};
  const windows = {};
  for (const [s, c] of winMap) if (s > 0) windows[s] = c;
  parentPort.postMessage({
    ok: true,
    builtAt: bundle.builtAt,
    dbRevision: srv.dbRevision(),
    json: srv.serializeBundle(bundle, { embedded: srv.getEmbeddedToolsFlag(), startMs: 0, counts, windows }),
    tools: { embedded: srv.getEmbeddedToolsFlag(), startMs: 0, counts },
    toolsWindows: windows,
  });
})().catch((e) => {
  parentPort.postMessage({ ok: false, error: (e && e.message) || String(e), stack: String(e && e.stack || '').split(/\r?\n/).slice(0, 6).join(' ~ ') });
});
