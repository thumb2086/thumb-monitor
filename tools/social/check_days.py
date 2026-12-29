# -*- coding: utf-8 -*-
"""檢查 12 月每日紀錄數。"""
import os
import sqlite3

DB = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".work", "social", "watched.db"))
con = sqlite3.connect(DB)
for r in con.execute("SELECT substr(visited_at,1,10) d, COUNT(*) FROM watches WHERE visited_at >= '2026-12-01' GROUP BY d ORDER BY d"):
    print(r)
print("最早:", con.execute("SELECT MIN(visited_at), MAX(visited_at) FROM watches").fetchone())
