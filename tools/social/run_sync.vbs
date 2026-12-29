' 隱藏執行社會數據同步（排程工作用，不跳終端機視窗）
CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""C:\Users\CPXru\Desktop\thumb\02_Stable\thumb-monitor\tools\social\run_sync.ps1""", 0, False
