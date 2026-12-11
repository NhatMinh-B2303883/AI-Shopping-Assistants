@echo off
chcp 65001 >nul
echo ========================================================
echo       EAST and SOUL - AI SHOPPING ASSISTANTS
echo       Khoi chay toan bo he thong: Backend + Frontend
echo ========================================================
echo.

echo [1/3] Kiem tra va khoi dong Database + Backend (Docker)...
docker compose up -d

echo.
echo [2/3] Kiem tra Backend khoi dong hoan tat va san sang...
python scripts/check_backend_ready.py

echo.
echo [3/3] Mo trinh duyet va khoi chay Frontend tai http://localhost:3000 ...
start http://localhost:3000/?t=%random%

for /f "tokens=*" %%i in ('powershell -NoProfile -Command "(Test-Connection -ComputerName (hostname) -Count 1).IPV4Address.IPAddressToString"') do set WIFI_IP=%%i
if "%WIFI_IP%"=="" set WIFI_IP=127.0.0.1

echo.
echo ========================================================
echo  Backend API : http://localhost:8000
echo  Swagger UI  : http://localhost:8000/docs
echo  Frontend PC : http://localhost:3000
echo  WiFi Mobile : http://%WIFI_IP%:3000
echo ========================================================

echo  Nhan Ctrl + C de dung may chu Frontend.
echo.

python scripts/serve_frontend.py
pause
