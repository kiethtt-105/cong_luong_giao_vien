@echo off
setlocal
rem Chay tu bat ky dau: tu dong nhay ve goc repo (thu muc cha cua thu muc "restructure")
cd /d "%~dp0.."
if not exist src\ (echo Khong thay thu muc src. Dat thu muc restructure vao goc repo roi chay lai. & exit /b 1)

echo === 1. Tao thu muc moi
for %%D in (src\main\html src\main\js src\main\css src\admin\html src\admin\js src\admin\css src\shared\js src\shared\css tools) do if not exist "%%D" mkdir "%%D"

echo === 2. Di chuyen file
for %%N in (index cal up profile recon login settings) do call :mv "src\%%N.html" "src\main\html\%%N.html"
for %%N in (app login settings) do call :mv "src\js\%%N.js" "src\main\js\%%N.js"
call :mv "src\js\core.js" "src\shared\js\core.js"
call :mv "src\js\ui.js" "src\shared\js\ui.js"
call :mv "src\css\app.css" "src\shared\css\app.css"
call :mv "src\admin\index.html" "src\admin\html\index.html"
call :mv "src\admin\admin-insights.js" "src\admin\js\admin-insights.js"
call :mv "src\inline-ui.mjs" "tools\inline-ui.mjs"

echo === 3. Ghi de cac file da sua duong dan
xcopy "%~dp0patched\src" "src" /E /I /Y /Q >nul
xcopy "%~dp0patched\tools" "tools" /E /I /Y /Q >nul
copy /Y "%~dp0patched\root\vercel.json" "vercel.json" >nul
copy /Y "%~dp0patched\root\dev.js" "dev.js" >nul

echo === 4. Don thu muc rong
rmdir src\js 2>nul
rmdir src\css 2>nul

echo.
echo XONG. Chay tiep: node tools\inline-ui.mjs
echo Thu local: node --watch dev.js
endlocal
exit /b 0

:mv
if exist %1 (move /Y %1 %2 >nul && echo   %~1 -^> %~2) else echo   bo qua %~1
exit /b 0
