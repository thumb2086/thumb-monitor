# -*- coding: utf-8 -*-
r"""Threads 指標同步：抓取帳號與貼文洞察，寫入本機 SQLite。

用法：python sync.py
權杖從 C:\Users\CPXru\.thumb-secrets\threads.env 讀取；
快到期（<7 天）時自動用 th_refresh_token 續期並寫回。
"""
import datetime as dt
import json
import os
import sqlite3
import sys
import urllib.error
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ENV_FILE = r"C:\Users\CPXru\.thumb-secrets\threads.env"
DB = os.path.normpath(os.path.join(HERE, "..", "..", ".work", "social", "meta.db"))
LOG = os.path.normpath(os.path.join(HERE, "..", "..", ".work", "social", "sync.log"))
API = "https://graph.threads.com/v1.0"

ACCOUNT_METRICS = ["views", "likes", "replies", "reposts", "quotes", "clicks"]
POST_METRICS = ["views", "likes", "replies", "reposts", "quotes", "shares"]


def log(msg: str) -> None:
    stamp = dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    line = f"[{stamp}] {msg}"
    print(line)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(line + "\n")


def load_env() -> dict:
    d = {}
    with open(ENV_FILE, encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\r\n")
            if not line or line.lstrip().startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            d[k.strip()] = v.strip()
    return d


def save_env(updates: dict) -> None:
    lines, seen = [], set()
    with open(ENV_FILE, encoding="utf-8") as f:
        for line in f:
            raw = line.rstrip("\r\n")
            if "=" in raw and not raw.lstrip().startswith("#"):
                k = raw.split("=", 1)[0].strip()
                if k in updates:
                    lines.append(f"{k}={updates[k]}")
                    seen.add(k)
                    continue
            lines.append(raw)
    for k, v in updates.items():
        if k not in seen:
            lines.append(f"{k}={v}")
    with open(ENV_FILE, "w", encoding="utf-8", newline="\r\n") as f:
        f.write("\n".join(lines) + "\n")


def api_get(path: str, params: dict, token: str) -> dict:
    params = dict(params)
    params["access_token"] = token
    url = f"{API}/{path}?{urllib.parse.urlencode(params)}"
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")
        try:
            err = json.loads(body)["error"]
            msg = err.get("message", "")
        except Exception:
            msg = body[:200]
        raise RuntimeError(f"HTTP {e.code}: {msg}") from None


def refresh_if_needed(env: dict) -> str:
    token = env["THREADS_ACCESS_TOKEN"]
    exp_s = env.get("THREADS_TOKEN_EXPIRES_AT", "")
    if exp_s:
        exp = dt.datetime.fromisoformat(exp_s)
        if exp - dt.datetime.now() > dt.timedelta(days=7):
            return token
    # 續期（長期權杖滿 24 小時才可續）
    q = urllib.parse.urlencode(
        {
            "grant_type": "th_refresh_token",
            "access_token": token,
        }
    )
    try:
        with urllib.request.urlopen(f"{API.replace('/v1.0', '')}/access_token?{q}", timeout=30) as r:
            body = json.loads(r.read())
    except Exception as e:
        log(f"權杖續期失敗（繼續用舊權杖）：{type(e).__name__}")
        return token
    new_tok = body["access_token"]
    expires_at = dt.datetime.now() + dt.timedelta(seconds=int(body.get("expires_in", 60 * 86400)))
    save_env({"THREADS_ACCESS_TOKEN": new_tok, "THREADS_TOKEN_EXPIRES_AT": expires_at.strftime("%Y-%m-%dT%H:%M:%S")})
    log(f"權杖已續期 len={len(new_tok)} 到期 {expires_at:%Y-%m-%d}")
    return new_tok


def init_db() -> sqlite3.Connection:
    os.makedirs(os.path.dirname(DB), exist_ok=True)
    con = sqlite3.connect(DB)
    con.executescript(
        """
        CREATE TABLE IF NOT EXISTS account_insights (
          metric TEXT NOT NULL, end_time TEXT NOT NULL, value INTEGER,
          fetched_at TEXT NOT NULL, PRIMARY KEY (metric, end_time)
        );
        CREATE TABLE IF NOT EXISTS account_totals (
          metric TEXT PRIMARY KEY, value INTEGER, fetched_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS posts (
          id TEXT PRIMARY KEY, media_type TEXT, permalink TEXT, timestamp TEXT,
          text TEXT, shortcode TEXT, fetched_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS post_insights (
          post_id TEXT NOT NULL, metric TEXT NOT NULL, value INTEGER,
          fetched_at TEXT NOT NULL, PRIMARY KEY (post_id, metric)
        );
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
        """
    )
    return con


def store_metric_block(con, data_list, now, post_id=None):
    """API 回傳可能是 values(時間序列)、total_value 或 link_total_values。"""
    n = 0
    for item in data_list:
        name = item.get("name")
        if item.get("values"):
            for v in item["values"]:
                end = v.get("end_time") or now
                val = v.get("value")
                if val is None:
                    continue
                if post_id:
                    con.execute(
                        "INSERT INTO post_insights(post_id, metric, value, fetched_at) VALUES(?,?,?,?) "
                        "ON CONFLICT(post_id, metric) DO UPDATE SET value=excluded.value, fetched_at=excluded.fetched_at",
                        (post_id, name, val, now),
                    )
                else:
                    con.execute(
                        "INSERT INTO account_insights(metric, end_time, value, fetched_at) VALUES(?,?,?,?) "
                        "ON CONFLICT(metric, end_time) DO UPDATE SET value=excluded.value, fetched_at=excluded.fetched_at",
                        (name, end, val, now),
                    )
                n += 1
        elif item.get("total_value"):
            val = item["total_value"].get("value")
            if val is None:
                continue
            if post_id:
                con.execute(
                    "INSERT INTO post_insights(post_id, metric, value, fetched_at) VALUES(?,?,?,?) "
                    "ON CONFLICT(post_id, metric) DO UPDATE SET value=excluded.value, fetched_at=excluded.fetched_at",
                    (post_id, name, val, now),
                )
            else:
                con.execute(
                    "INSERT INTO account_totals(metric, value, fetched_at) VALUES(?,?,?) "
                    "ON CONFLICT(metric) DO UPDATE SET value=excluded.value, fetched_at=excluded.fetched_at",
                    (name, val, now),
                )
            n += 1
    return n


def main() -> int:
    now = dt.datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
    env = load_env()
    token = refresh_if_needed(env)
    con = init_db()

    me = api_get("me", {"fields": "id,username"}, token)
    uid = me["id"]
    con.execute(
        "INSERT INTO meta(key, value) VALUES('account', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (json.dumps({"id": uid, "username": me.get("username")}, ensure_ascii=False),),
    )

    # 帳號層級：近 7 天視窗（until 要含明天，今天的資料桶才會出現）
    until = (dt.date.today() + dt.timedelta(days=1)).isoformat()
    since = (dt.date.today() - dt.timedelta(days=7)).isoformat()
    ins = api_get(
        f"{uid}/threads_insights",
        {"metric": ",".join(ACCOUNT_METRICS), "since": since, "until": until},
        token,
    )
    n_acc = store_metric_block(con, ins.get("data", []), now)

    # 追蹤者數與受眾（單獨抓，失敗不中斷）
    try:
        fc = api_get(f"{uid}/threads_insights", {"metric": "followers_count"}, token)
        n_acc += store_metric_block(con, fc.get("data", []), now)
    except RuntimeError as e:
        log(f"followers_count 略過：{e}")
    try:
        dem = api_get(
            f"{uid}/threads_insights",
            {"metric": "follower_demographics", "breakdown": "country"},
            token,
        )
        rows = []
        for item in dem.get("data", []):
            for v in item.get("total_value", {}).get("breakdowns", [{}])[0].get("results", []):
                rows.append(f"{v.get('dimension_values', ['?'])[0]}={v.get('value')}")
        if rows:
            con.execute(
                "INSERT INTO meta(key, value) VALUES('demographics_country', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (json.dumps(rows, ensure_ascii=False),),
            )
    except RuntimeError as e:
        log(f"follower_demographics 略過：{e}")

    # 貼文清單（分頁）
    posts, after = [], None
    for _ in range(10):
        params = {
            "fields": "id,media_type,permalink,timestamp,text,shortcode",
            "limit": 100,
        }
        if after:
            params["after"] = after
        page = api_get(f"{uid}/threads", params, token)
        posts.extend(page.get("data", []))
        after = page.get("paging", {}).get("cursors", {}).get("after")
        if not page.get("paging", {}).get("next") or not after:
            break
    for p in posts:
        con.execute(
            "INSERT INTO posts(id, media_type, permalink, timestamp, text, shortcode, fetched_at) "
            "VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET "
            "media_type=excluded.media_type, permalink=excluded.permalink, timestamp=excluded.timestamp, "
            "text=excluded.text, shortcode=excluded.shortcode, fetched_at=excluded.fetched_at",
            (p.get("id"), p.get("media_type"), p.get("permalink"), p.get("timestamp"),
             p.get("text"), p.get("shortcode"), now),
        )

    # 每篇貼文洞察（只抓最近 50 篇，省 API 額度）
    n_post = 0
    failures = 0
    for p in posts[:50]:
        try:
            pi = api_get(f"{p['id']}/insights", {"metric": ",".join(POST_METRICS)}, token)
            n_post += store_metric_block(con, pi.get("data", []), now, post_id=p["id"])
        except RuntimeError:
            failures += 1  # 舊貼文或已刪除的常見 400，不中斷
    con.commit()
    total_posts = con.execute("SELECT COUNT(*) FROM posts").fetchone()[0]
    con.close()
    log(f"同步完成：帳號指標 {n_acc} 筆、貼文 {total_posts} 篇（本次洞察 {n_post} 筆，失敗 {failures}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
