# -*- coding: utf-8 -*-
"""近 30 天觀看分布（供興趣報告引用）。"""
import os
import sqlite3

DB = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".work", "social", "watched.db"))
con = sqlite3.connect(DB)
print("近30天平台分布:")
for r in con.execute("SELECT platform, COUNT(*) FROM watches WHERE visited_at >= date('now','-30 days','localtime') GROUP BY platform ORDER BY 2 DESC"):
    print(" ", r)
print("近30天類型:")
for r in con.execute("SELECT platform || '/' || kind, COUNT(*) FROM watches WHERE visited_at >= date('now','-30 days','localtime') GROUP BY 1 ORDER BY 2 DESC LIMIT 12"):
    print(" ", r)
tot = con.execute("SELECT COUNT(*) FROM watches").fetchone()[0]
night = con.execute("SELECT COUNT(*) FROM watches WHERE substr(visited_at,12,2) IN ('00','01','02')").fetchone()[0]
print(f"深夜 0-2 點：{night}/{tot} = {night / tot * 100:.1f}%")
peak = con.execute("SELECT substr(visited_at,12,2) h, COUNT(*) c FROM watches GROUP BY h ORDER BY c DESC LIMIT 3").fetchall()
print("前三高峰時段:", peak)
