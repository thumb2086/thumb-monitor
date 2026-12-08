const { parentPort, workerData } = require('worker_threads');
if (workerData && workerData.dbPath && !process.env.OPENCODE_DATA) {
  process.env.OPENCODE_DATA = workerData.dbPath;
}
const srv = require('./server.js');

(async () => {
  const now = workerData.now || Date.now();
  const bundle = await srv.buildAttrBundle(now);
  bundle.builtAt = now;
  const counts = srv.scanToolCounts(0);
  // 視窗工具計數一併在 worker 算好（1/7/30/90 天），主執行緒之後只讀暫存、不再 inline 掃 DB
  const windows = {};
  for (const s of srv.toolWindowStarts(now)) windows[s] = srv.scanToolCounts(s);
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
