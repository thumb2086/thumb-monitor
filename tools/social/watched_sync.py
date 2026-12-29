# -*- coding: utf-8 -*-
r"""觀看紀錄統一同步：Chrome History（所有 profile）-> watched.db

涵蓋平台：YouTube（長片／短片）、Facebook（Reels／影片）、Instagram（Reels／貼文／限動）、
Threads、X。只存有看過的內容網址，最後位置增量讀取，可長期累積
（Chrome 本身只保留約 90 天）。
"""
import json
import os
import re
import shutil
import sqlite3
import tempfile
import time
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
DB = os.path.normpath(os.path.join(HERE, "..", "..", ".work", "social", "watched.db"))
LEGACY_YT = r"C:\Users\CPXru\.thumb-work\youtube-history\history.json"
CHROME_ROOT = os.path.join(os.environ["LOCALAPPDATA"], "Google", "Chrome", "User Data")
CST = timezone(timedelta(hours=8))
EPOCH_DIFF = 11644473600  # 1601-01-01 -> 1970-01-01 秒數

# 平台判斷：(主機正則, 平台名稱)
HOSTS = [
    (re.compile(r"(^|\.)youtube\.com$"), "YouTube"),
    (re.compile(r"(^|\.)facebook\.com$"), "Facebook"),
    (re.compile(r"(^|\.)instagram\.com$"), "Instagram"),
    (re.compile(r"(^|\.)threads\.(com|net)$"), "Threads"),
    (re.compile(r"(^|\.)(x|twitter)\.com$"), "X"),
]

# 內容擷取：(平台, 路徑正則, 類型, 內容 ID 群組)
CONTENT = [
    ("YouTube", re.compile(r"/watch\?.*(?:^|&)v=([A-Za-z0-9_-]{11})"), "長片", 1),
    ("YouTube", re.compile(r"/shorts/([A-Za-z0-9_-]{11})"), "短片", 1),
    ("Instagram", re.compile(r"/(?:reel|reels)/([A-Za-z0-9_-]+)"), "Reels", 1),
    ("Instagram", re.compile(r"/(?:p|tv)/([A-Za-z0-9_-]+)"), "貼文", 1),
    ("Instagram", re.compile(r"/stories/([A-Za-z0-9_./-]+)"), "限動", 1),
    ("Facebook", re.compile(r"/reel/(\d+)"), "Reels", 1),
    ("Facebook", re.compile(r"/watch/?\?.*v=(\d+)"), "影片", 1),
    ("Facebook", re.compile(r"/videos/(\d+)"), "影片", 1),
    ("Threads", re.compile(r"/post/([A-Za-z0-9_-]+)"), "貼文", 1),
    ("X", re.compile(r"/status/(\d+)"), "貼文", 1),
]


def log(msg: str) -> None:
    line = f"[{datetime.now():%Y-%m-%d %H:%M:%S}] {msg}"
    print(line)
    with open(os.path.normpath(os.path.join(HERE, "..", "..", ".work", "social", "watched_sync.log")), "a", encoding="utf-8") as f:
        f.write(line + "\n")


def chrome_ts_to_local(t: int) -> str:
    unix = t / 1_000_000 - EPOCH_DIFF
    return datetime.fromtimestamp(unix, CST).strftime("%Y-%m-%d %H:%M:%S")


def classify(url: str, title: str):
    """回傳 (平台, 類型, 內容ID) 或 None。"""
    m = re.match(r"https?://([^/:]+)", url or "")
    if not m:
        return None
    host = m.group(1).lower()
    platform = None
    for rx, name in HOSTS:
        if rx.search(host):
            platform = name
            break
    if not platform:
        return None
    for plat, rx, kind, grp in CONTENT:
        if plat != platform:
            continue
        mm = rx.search(url)
        if mm:
            return platform, kind, mm.group(grp)
    return platform, "頁面", None


def init_db() -> sqlite3.Connection:
    os.makedirs(os.path.dirname(DB), exist_ok=True)
    con = sqlite3.connect(DB)
    con.executescript(
        """
        CREATE TABLE IF NOT EXISTS watches (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          platform TEXT NOT NULL,
          kind TEXT NOT NULL,
          content_id TEXT,
          url TEXT NOT NULL,
          title TEXT,
          visited_at TEXT NOT NULL,
          profile TEXT,
          source TEXT NOT NULL,
          UNIQUE(platform, content_id, visited_at)
        );
        CREATE INDEX IF NOT EXISTS idx_watches_time ON watches(visited_at);
        CREATE INDEX IF NOT EXISTS idx_watches_platform ON watches(platform, kind);
        CREATE TABLE IF NOT EXISTS sync_state (
          profile TEXT PRIMARY KEY,
          last_visit_time INTEGER NOT NULL
        );
        """
    )
    return con


def clean_title(t: str) -> str:
    t = re.sub(r"\s*[-–|]\s*(YouTube|Facebook|Instagram|Threads|X)\s*$", "", (t or "").strip(), flags=re.I)
    return t.strip()


def sync_profile(con: sqlite3.Connection, profile: str, history_path: str) -> int:
    row = con.execute("SELECT last_visit_time FROM sync_state WHERE profile=?", (profile,)).fetchone()
    since = row[0] if row else 0
    tmp = tempfile.mktemp(suffix=".db")
    try:
        shutil.copy2(history_path, tmp)
        hcon = sqlite3.connect(tmp)
        try:
            rows = hcon.execute(
                "SELECT u.url, u.title, v.visit_time FROM visits v JOIN urls u ON v.url = v.id "
                "WHERE v.visit_time > ? ORDER BY v.visit_time",
                (since,),
            ).fetchall()
        finally:
            hcon.close()  # Windows 上握把未釋放前 unlink 會 WinError 32（2026-12-29 實測兩次）
    finally:
        # 刪暫存檔不得反過來毀掉本輪同步：重試後仍失敗就留給系統暫存清理
        for _ in range(3):
            try:
                if os.path.exists(tmp):
                    os.unlink(tmp)
                break
            except PermissionError:
                time.sleep(0.2)
    added = 0
    max_t = since
    for url, title, vt in rows:
        max_t = max(max_t, vt)
        c = classify(url, title)
        if not c:
            continue
        platform, kind, cid = c
        ts = chrome_ts_to_local(vt)
        cur = con.execute(
            "INSERT OR IGNORE INTO watches(platform, kind, content_id, url, title, visited_at, profile, source) "
            "VALUES(?,?,?,?,?,?,?, 'chrome_history')",
            (platform, kind, cid, url, clean_title(title), ts, profile),
        )
        added += cur.rowcount
    con.execute(
        "INSERT INTO sync_state(profile, last_visit_time) VALUES(?,?) "
        "ON CONFLICT(profile) DO UPDATE SET last_visit_time=excluded.last_visit_time",
        (profile, max_t),
    )
    con.commit()
    return added


def import_legacy_youtube(con: sqlite3.Connection) -> int:
    if not os.path.exists(LEGACY_YT):
        return 0
    try:
        with open(LEGACY_YT, encoding="utf-8-sig") as f:
            items = json.load(f)
    except Exception:
        return 0
    added = 0
    for it in items:
        if not it.get("id"):
            continue
        kind = "短片" if it.get("type") == "short" else "長片"
        cur = con.execute(
            "INSERT OR IGNORE INTO watches(platform, kind, content_id, url, title, visited_at, profile, source) "
            "VALUES('YouTube',?,?,?,?,?,?, 'legacy_youtube_history')",
            (kind, it["id"], it.get("url", ""), clean_title(it.get("title", "")),
             it.get("visited_at", ""), "legacy"),
        )
        added += cur.rowcount
    con.commit()
    return added


def main() -> int:
    con = init_db()
    total = 0
    profiles = []
    if os.path.isdir(CHROME_ROOT):
        for prof in sorted(os.listdir(CHROME_ROOT)):
            h = os.path.join(CHROME_ROOT, prof, "History")
            if os.path.isfile(h):
                # 單一 profile 失敗（Chrome 寫入中、暫存檔被鎖）不得中斷其他 profile
                try:
                    n = sync_profile(con, prof, h)
                except Exception as e:
                    log(f"{prof} 略過：{type(e).__name__}: {e}")
                    profiles.append(f"{prof}(ERR)")
                    continue
                profiles.append(f"{prof}(+{n})")
                total += n
    legacy = import_legacy_youtube(con)
    counts = con.execute(
        "SELECT platform, COUNT(*) FROM watches GROUP BY platform ORDER BY 2 DESC"
    ).fetchall()
    con.close()
    log(f"Chrome 新增 {total} 筆：{', '.join(profiles)}；舊 YouTube 資料匯入 {legacy} 筆")
    log(f"資料庫累計：{dict(counts)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
