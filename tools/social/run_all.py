# -*- coding: utf-8 -*-
r"""排程進入點：依序跑 Threads 指標與觀看紀錄同步（以 pythonw 執行，不開視窗）。

單一步驟失敗不影響下一步；例外寫入 .work\social\run_all.log。
"""
import datetime as dt
import importlib.util
import os
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
LOG = os.path.normpath(os.path.join(HERE, "..", "..", ".work", "social", "run_all.log"))


def log(msg: str) -> None:
    line = f"[{dt.datetime.now():%Y-%m-%d %H:%M:%S}] {msg}"
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(line + "\n")


def run(name: str) -> int:
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.main() or 0


def main() -> int:
    rc = 0
    for name in ("sync", "watched_sync"):
        try:
            rc |= run(name)
        except Exception:
            rc = 1
            log(f"{name} 失敗：\n{traceback.format_exc()}")
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
