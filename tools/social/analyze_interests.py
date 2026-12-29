# -*- coding: utf-8 -*-
r"""觀看興趣分析：讀 .work\social\watched.db，輸出統計摘要（Markdown + JSON）。

只做可從資料直接算出的統計；「喜好」的推論保留給人／模型在報告中標註。
"""
import json
import os
import re
import sqlite3
from collections import Counter, defaultdict
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
DB = os.path.normpath(os.path.join(HERE, "..", "..", ".work", "social", "watched.db"))
OUT_MD = os.path.normpath(os.path.join(HERE, "..", "..", ".work", "social", "interests-latest.md"))
OUT_JSON = os.path.normpath(os.path.join(HERE, "..", "..", ".work", "social", "interests-latest.json"))

# 分類關鍵字（沿用舊版 9 類並擴充）
CATS = {
    "遊戲/電競": ["valorant", "特戰", "fps", "射擊", "vct", "minecraft", "麥塊", "遊戲", "電競", "手遊", "實況", "game", "gaming"],
    "程式/科技/AI": ["程式", "python", "ai", "gpt", "llm", "openai", "claude", "developer", "程式碼", "科技", "工程師", "coding", "code", "api", "模型", "agent", "sqlite", "linux", "windows"],
    "動畫/影劇": ["動畫", "anime", "劇場", "電影", "影集", "番", "manga", "漫畫"],
    "音樂": ["music", "音樂", "mv", "歌曲", "翻唱", "演唱", "lofi", "beat"],
    "新聞/時事": ["新聞", "記者會", "時事", "財經", "股市", "美股", "加密", "crypto", "比特幣", "btc", "eth"],
    "運動": ["足球", "籃球", "nfl", "nba", "f1", "棒球", "運動", "健身"],
    "知識/學習": ["學習", "教育", "知識", "教學", "tutorial", "課程", "解釋", "說明", "科普", "教授"],
    "生活/評論": ["日常", "vlog", "開箱", "評測", "review", "美食", "旅行", "生活"],
    "硬體/自造": ["3d", "列印", "esp32", "arduino", "硬體", "焊接", "機構", "solidworks", "inventor", "cnc", "車床", "機電"],
}

STOP_EN = set("the a an and or of to in on for with my me you your is are was were be this that it at as by from not no yes do does did how what why when where who which i we they he she".split())
STOP_ZH = {"的", "了", "是", "在", "我", "你", "他", "她", "它", "不", "都", "就", "有", "沒", "很", "這", "那", "個", "上", "下", "中", "也", "會", "要", "到", "說", "看", "嗎", "呢", "啊", "喔", "啦", "一個", "可以", "什麼", "怎麼", "為何", "如何", "以及", "還有", "但是", "所以", "因為", "如果"}

SKIP_SEG = {"p", "reel", "reels", "stories", "explore", "tv", "direct", "accounts", "about", "legal", "watch", "videos", "video", "share", "hashtag", "home", "login", "search", "profile", "status", "i", "photo", "php", "groups", "media", "story"}


def tokens(title: str):
    t = (title or "").lower()
    for w in re.findall(r"[a-z0-9][a-z0-9+#.-]{2,}", t):
        if w not in STOP_EN and len(w) >= 3:
            yield w
    for seg in re.findall(r"[\u4e00-\u9fff]{2,6}", t):
        if seg in STOP_ZH:
            continue
        # 由長到短切出 2 字詞（粗略）
        for i in range(len(seg) - 1):
            gram = seg[i:i + 2]
            if gram not in STOP_ZH:
                yield gram


def username_of(url: str):
    m = re.match(r"https?://([^/:]+)(/[^?#]*)?", url or "")
    if not m:
        return None
    host, path = m.group(1).lower(), (m.group(2) or "")
    segs = [s for s in path.split("/") if s]
    if not segs:
        return None
    first = segs[0].lstrip("@")
    if first.lower() in SKIP_SEG or re.match(r"^[A-Za-z0-9_-]{11}$", first) and host.endswith("youtube.com"):
        return None
    return first


def main() -> int:
    con = sqlite3.connect(DB)
    rows = con.execute("SELECT platform, kind, content_id, url, title, visited_at FROM watches").fetchall()
    con.close()

    n = len(rows)
    by_platform = Counter(r[0] for r in rows)
    by_kind = Counter((r[0], r[1]) for r in rows)
    by_hour = Counter()
    by_weekday = Counter()
    by_month = Counter()
    per_day = Counter()
    users = defaultdict(Counter)
    yt_titles = []
    yt_repeat = Counter()
    yt_title_by_id = {}
    for platform, kind, cid, url, title, ts in rows:
        try:
            d = datetime.strptime(ts, "%Y-%m-%d %H:%M:%S")
        except Exception:
            continue
        by_hour[d.hour] += 1
        by_weekday[d.weekday()] += 1
        by_month[d.strftime("%Y-%m")] += 1
        per_day[d.strftime("%Y-%m-%d")] += 1
        u = username_of(url)
        if u:
            users[platform][u.lower()] += 1
        if platform == "YouTube" and cid:
            yt_repeat[cid] += 1
            if title:
                yt_title_by_id[cid] = title
            yt_titles.append(title or "")

    cat_hits = Counter()
    all_tokens = Counter()
    for t in yt_titles:
        low = (t or "").lower()
        for cat, kws in CATS.items():
            if any(k in low for k in kws):
                cat_hits[cat] += 1
                break
        for tok in tokens(t):
            all_tokens[tok] += 1

    top_days = per_day.most_common(10)
    active_days = len(per_day)
    first, last = (min(per_day), max(per_day)) if per_day else ("", "")
    repeat_top = [(yt_title_by_id.get(cid, cid), c) for cid, c in yt_repeat.most_common(15) if c > 1]

    summary = {
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "total_rows": n,
        "date_range": [first, last],
        "active_days": active_days,
        "by_platform": dict(by_platform),
        "by_kind": {f"{k[0]}/{k[1]}": v for k, v in by_kind.most_common()},
        "by_month": dict(sorted(by_month.items())),
        "by_hour": {f"{h:02d}:00": c for h, c in sorted(by_hour.items())},
        "by_weekday": {["週一", "週二", "週三", "週四", "週五", "週六", "週日"][i]: c for i, c in by_weekday.most_common()},
        "top_days": top_days,
        "yt_categories": dict(cat_hits.most_common()),
        "yt_top_tokens": all_tokens.most_common(40),
        "yt_rewatched": repeat_top,
        "top_users": {p: c.most_common(15) for p, c in users.items()},
    }
    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=1)

    md = [f"# 觀看紀錄統計（{summary['generated_at']}）", "",
          f"- 總紀錄：**{n:,}** 筆，涵蓋 **{active_days}** 個有紀錄的日子（{first} ~ {last}）",
          "- 平台分布：" + "、".join(f"{k} {v:,}" for k, v in by_platform.most_common())]
    md += ["", "## 各平台類型", ""] + [f"- {k}：{v:,}" for k, v in list(by_kind.items())[:20]]
    md += ["", "## 每月紀錄量", ""] + [f"- {k}：{v:,}" for k, v in sorted(by_month.items())]
    md += ["", "## 時段分布（24h）", ""] + [f"- {k}：{v:,}" for k, v in sorted(by_hour.items())]
    md += ["", "## 星期分布", ""] + [f"- {k}：{v:,}" for k, v in by_weekday.most_common()]
    md += ["", "## YouTube 標題分類（粗略）", ""] + [f"- {k}：{v:,}" for k, v in cat_hits.most_common()]
    md += ["", "## YouTube 常見關鍵詞", ""] + ["、".join(f"{w}({c})" for w, c in all_tokens.most_common(30))]
    md += ["", "## 重複觀看的影片（前 15）", ""] + [f"- {c} 次：{t}" for t, c in repeat_top]
    for p, c in users.items():
        md += ["", f"## {p} 最常出現的帳號／頁面", ""] + [f"- @{u}：{v:,}" for u, v in c.most_common(12)]
    with open(OUT_MD, "w", encoding="utf-8") as f:
        f.write("\n".join(md) + "\n")
    print("已輸出:", OUT_MD)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
