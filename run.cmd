@echo off
rem ---------------------------------------------------------------------------
rem V20 rebuild launcher (ASCII only: cmd.exe parses .cmd with the OEM codepage,
rem so non-ASCII text in this file would be mojibake and break the parser).
rem Usage: run.cmd [regen | regen-b | dev | verify | native | mock | secrets |
rem                  envcheck | envtest | h5mod | h5ed | visreg | matrix | audit |
rem                  release | all]
rem   APP_ENV=offline (default) -> local offline full build (A)
rem   APP_ENV=device-test        -> authorized HTTPS device-test build (B), see env\device-test.json
rem ---------------------------------------------------------------------------
setlocal
cd /d "%~dp0"
set PY=python
set NODE=node
set NPM=npm
if not defined APP_ENV set APP_ENV=offline

if "%~1"=="" goto help
if /i "%~1"=="regen"    goto regen
if /i "%~1"=="regen-b"  goto regenb
if /i "%~1"=="dev"      goto dev
if /i "%~1"=="verify"   goto verify
if /i "%~1"=="native"   goto native
if /i "%~1"=="mock"     goto mock
if /i "%~1"=="secrets"  goto secrets
if /i "%~1"=="envcheck" goto envcheck
if /i "%~1"=="envtest"  goto envtest
if /i "%~1"=="h5mod"    goto h5mod
if /i "%~1"=="h5ed"     goto h5ed
if /i "%~1"=="visreg"   goto visreg
if /i "%~1"=="matrix"   goto matrix
if /i "%~1"=="audit"    goto audit
if /i "%~1"=="release"  goto release
if /i "%~1"=="all"      goto all
goto help

:regen
echo [0/6] secrets scan (gate: abort if real credentials found) ...
%PY% tools\scan_secrets.py || goto err
echo [1/6] env config check (APP_ENV=%APP_ENV%) ...
%PY% tools\build_env.py --env %APP_ENV% --check || goto err
echo [2/6] build H5 editor + extract/order modules ...
%PY% tools\build_h5.py || goto err
echo [3/6] build miniprogram (13 pages / 27 states) ...
%PY% tools\build_mp.py || goto err
echo [4/6] build miniprogram render harness (19 evidence states) ...
%PY% tools\mp_harness.py || goto err
echo [5/6] build offline mock fixtures + local services ...
%PY% tools\build_mock.py || goto err
echo [6/6] static H5 dist (for delivery, pruned by postbuild) ...
pushd h5
call %NPM% run build
if errorlevel 1 (
  popd
  goto err
)
popd
echo done. (APP_ENV=%APP_ENV%)
goto end

:regenb
echo Build device-test variant (B). Requires env\device-test.json filled with authorized HTTPS hosts.
echo If left empty, build succeeds in BLOCKED mode (pages show explicit "not configured" notice, no network calls).
set APP_ENV=device-test
call "%~f0" regen
goto end

:dev
echo H5      : http://127.0.0.1:5180/        (?state=voice-picker jumps to a state)
echo MP shim : http://127.0.0.1:5192/default.html
echo Mock    : http://127.0.0.1:5195/api/health (offline only, production=false)
start "h5-dev" cmd /c "cd /d "%~dp0h5" && %NPM% run dev"
start "mp-harness" cmd /c "cd /d "%~dp0verification" && %NODE% serve.mjs mp_harness 5192"
start "mock-api" cmd /c "cd /d "%~dp0" && %NODE% mock\mock_server.mjs 5195"
echo Three windows opened. Close them to stop the servers.
goto end

:verify
echo Requires `run.cmd dev` running (H5 5180, harness 5192, mock 5195).
echo Also requires verification dependencies: cd verification ^&^& npm install
%PY% tools\mp_harness.py || goto err
pushd verification
%NODE% env_runtime_test.mjs || goto err2
%NODE% webview_v18_test.mjs || goto err2
%NODE% webview_v19_test.mjs || goto err2
%NODE% h5_editor_interactions.mjs || goto err2
%NODE% media_audit.mjs || goto err2
%NODE% h5_dist_smoke.mjs || goto err2
popd
%PY% tools\make_v18_matrix.py || goto err
%PY% tools\make_v19_matrix.py || goto err
echo Reports: verification\report
goto end

:err2
popd
goto err

:all
call "%~f0" regen
if errorlevel 1 goto err
call "%~f0" dev
echo Waiting 10s for servers ...
timeout /t 10 >nul
call "%~f0" verify
goto end

:native
echo Native verify via official WeChat devtools automation.
echo Requires: devtools logged in with a test AppID you own; H5 dev 5180 + mock 5195 running (run.cmd dev);
echo           miniprogram-automator installed in verification (cd verification ^&^& npm install).
echo           Optional: set WX_DEVTOOLS_CLI to your cli.bat path if not in a default location.
echo Step 1/6: V16 interaction suite ...
pushd verification
call :quitdev
%NODE% native\run_interactions.cjs || goto err2
echo Step 2/6: WebView integration suite (base - higher H5 + extract/order) ...
call :quitdev
%NODE% native\run_integration.cjs || goto err2
echo Step 2b/6: V18 WebView container display suite (extract x3 + order, full-screen shots) ...
call :quitdev
%NODE% native\run_webview_v18.cjs || goto err2
echo Step 2c/6: V19 WebView container suite (extract history detail + order invoices + back stack) ...
call :quitdev
%NODE% native\run_webview_v19.cjs || goto err2
echo Step 3/6: V19 H5 regression (FAB / Toast / duration layers / viewports / safe-area / keyboard) ...
%NODE% webview_v19_test.mjs || goto err2
echo Step 4/6: full native state regression (27 states + 11 interactions) ...
call :quitdev
%NODE% native\run_native.cjs || goto err2
popd
echo Reports: verification\report\native.json / interactions.json / integration.json / webview_v18_native.json / webview_v19_native.json
goto end

:quitdev
for /d %%d in ("%ProgramFiles(x86)%\Tencent\*") do (
  if exist "%%~fd\cli.bat" call "%%~fd\cli.bat" quit >nul 2>&1
)
timeout /t 3 /nobreak >nul
exit /b 0

:mock
echo Start offline Mock API on 5195 (no production requests).
%NODE% mock\mock_server.mjs 5195
goto end

:secrets
echo Run credential scan (read-only; exit 2 if credentials found).
%PY% tools\scan_secrets.py
goto end

:envcheck
echo Check env config (exit 0 usable / 3 blocked-but-valid / 1 invalid).
%PY% tools\build_env.py --env %APP_ENV% --check
goto end

:envtest
echo V20 env runtime tests (offline / blocked / configured + rejection rules + H5 api.js) ...
%NODE% verification\env_runtime_test.mjs
goto end

:h5mod
echo V18 WebView modules regression (requires dev servers: 5180 + 5195).
%NODE% verification\webview_v18_test.mjs
goto end

:h5ed
echo V20 advanced editor real-interaction suite (requires dev servers: 5180 + 5195).
%NODE% verification\h5_editor_interactions.mjs
goto end

:visreg
echo V20 same-device visual regression (baseline vs current, requires Pillow).
%PY% verification\visual_regression.py --baseline verification\report\baseline_v19\shots --current verification\shots --prefix native_ --out verification\report\visual_regression_native.json --markdown verification\report\visual_regression_native.md
goto end

:matrix
%PY% tools\make_v18_matrix.py
%PY% tools\make_v19_matrix.py
goto end

:audit
%NODE% verification\media_audit.mjs
goto end

:release
echo V20 release preflight (read-only): AppID / real devtools package size / env config / loopback literals / artifacts.
%PY% tools\release_preflight.py
goto end

:help
echo Usage: run.cmd [regen^|regen-b^|dev^|verify^|native^|mock^|secrets^|envcheck^|envtest^|h5mod^|h5ed^|visreg^|matrix^|audit^|release^|all]
echo   regen    secrets scan + env check + regenerate H5, 13-page miniprogram, harness, mock, H5 dist (pruned)
echo   regen-b  same as regen with APP_ENV=device-test (blocked mode until env\device-test.json is filled)
echo   dev      start H5 dev (5180), miniprogram shim (5192), offline mock (5195)
echo   verify   env runtime + V18/V19 webview tests + V20 editor interactions + media audit + dist smoke + matrices
echo   native   devtools native: interactions + integration + V18/V19 container suites + 27-state regression
echo   mock     start offline mock API on 5195 (unknown requests fail, no production)
echo   secrets  read-only credential scan (gate)
echo   envcheck validate env\<APP_ENV>.json only
echo   envtest  automated env runtime tests (offline / blocked / configured)
echo   h5mod    V18 WebView modules browser regression (H5 standalone, 99 checks)
echo   h5ed     V20 advanced editor real interactions (browser, 49 checks)
echo   visreg   same-viewport visual regression (baseline_v19 vs current, 34 shots)
echo   matrix   aggregate verification reports into v18/v19 webview matrices
echo   audit    PNG metadata scan + manual-review contact sheets
echo   release  read-only real-device/HTTPS preflight (see reports\V20_DELIVERY.md)
echo   all      regen then dev then verify
goto end

:err
echo FAILED, exit code %errorlevel%
exit /b 1

:end
endlocal
