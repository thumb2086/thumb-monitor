# 社會數據同步：Threads 指標 + 觀看紀錄（寫入 .work\social）
$env:PYTHONIOENCODING = "utf-8"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
python "$here\sync.py" | Out-Null
python "$here\watched_sync.py" | Out-Null
