/**
 * Generates a pre-configured 1-click Windows Connector launcher (.bat)
 * directly in the browser for the logged-in shop owner.
 *
 * When the shop owner double-clicks it:
 *   1. Downloads the latest agent files into %LOCALAPPDATA%\EcopyPrintConnector
 *   2. Auto-writes .env with this shop's exact KIOSK_ID, AGENT_KEY, and cloud API URL
 *   3. Installs the single tiny dependency (dotenv) on first run
 *   4. Starts the auto-print agent + local Windows hardware bridge (http://127.0.0.1:5075)
 */
export function downloadShopConnectorBat({ kioskId, agentKey, apiBaseUrl }) {
  const safeKiosk = String(kioskId || 'EX-01').replace(/[^a-zA-Z0-9_-]/g, '');
  const cleanApi = String(apiBaseUrl || 'https://ecopyprint-server.vercel.app').replace(/\/$/, '');
  const rawBase = 'https://raw.githubusercontent.com/Vivekshrivastava1912/ecopyprint/main/agent';

  const batLines = [
    '@echo off',
    `title Ecopy Print Connector - ${safeKiosk}`,
    'setlocal EnableDelayedExpansion',
    'set "INSTALL_DIR=%LOCALAPPDATA%\\EcopyPrintConnector"',
    'if not exist "%INSTALL_DIR%\\connectors" mkdir "%INSTALL_DIR%\\connectors"',
    '',
    'echo ==========================================================',
    `echo   Ecopy Print Connector Setup (Shop: ${safeKiosk})`,
    'echo ==========================================================',
    '',
    'where node >nul 2>nul',
    'if errorlevel 1 (',
    '  echo [ERROR] Node.js is not installed on this PC.',
    '  echo Opening https://nodejs.org so you can install the LTS version...',
    '  start "" "https://nodejs.org/"',
    '  pause',
    '  exit /b 1',
    ')',
    '',
    'echo [1/4] Downloading latest connector files...',
    `powershell -NoProfile -Command "$ErrorActionPreference='Stop'; Invoke-WebRequest -UseBasicParsing '${rawBase}/package.json' -OutFile '%INSTALL_DIR%\\package.json'; Invoke-WebRequest -UseBasicParsing '${rawBase}/agent.js' -OutFile '%INSTALL_DIR%\\agent.js'; Invoke-WebRequest -UseBasicParsing '${rawBase}/bridge.js' -OutFile '%INSTALL_DIR%\\bridge.js'; Invoke-WebRequest -UseBasicParsing '${rawBase}/connectors/index.js' -OutFile '%INSTALL_DIR%\\connectors\\index.js'; Invoke-WebRequest -UseBasicParsing '${rawBase}/connectors/phoneUsbConnector.js' -OutFile '%INSTALL_DIR%\\connectors\\phoneUsbConnector.js'; Invoke-WebRequest -UseBasicParsing '${rawBase}/connectors/windowsPrinter.js' -OutFile '%INSTALL_DIR%\\connectors\\windowsPrinter.js'; Invoke-WebRequest -UseBasicParsing '${rawBase}/connectors/wifiPrinter.js' -OutFile '%INSTALL_DIR%\\connectors\\wifiPrinter.js'"`,
    'if errorlevel 1 (',
    '  echo [ERROR] Failed to download connector files. Check internet connection.',
    '  pause',
    '  exit /b 1',
    ')',
    '',
    'echo [2/4] Writing shop configuration...',
    '(',
    `  echo API_BASE_URL=${cleanApi}`,
    `  echo KIOSK_ID=${safeKiosk}`,
    `  echo AGENT_KEY=${agentKey}`,
    '  echo AGENT_ID=%COMPUTERNAME%-agent',
    '  echo OUTPUT_MODE=PHONE_USB',
    '  echo PHONE_ADB_DIR=/sdcard/Download/EcopyPrints',
    '  echo PHONE_OUTBOX_DIR=./outbox',
    '  echo PRINTER_NAME=',
    '  echo SUMATRA_PDF_PATH=C:\\Program Files\\SumatraPDF\\SumatraPDF.exe',
    '  echo WIFI_PRINTER_IP=',
    '  echo WIFI_PRINTER_PORT=9100',
    '  echo POLL_INTERVAL_MS=1500',
    '  echo HEARTBEAT_INTERVAL_MS=5000',
    '  echo BRIDGE_PORT=5075',
    ') > "%INSTALL_DIR%\\.env"',
    '',
    'cd /d "%INSTALL_DIR%"',
    'if not exist "%INSTALL_DIR%\\node_modules\\dotenv" (',
    '  echo [3/4] Installing connector runtime - first run only...',
    '  call npm install --omit=dev --silent',
    ') else (',
    '  echo [3/4] Runtime already installed.',
    ')',
    '',
    'echo [4/4] Starting Ecopy Print Connector - keep this window open or minimized...',
    'echo.',
    'node agent.js',
    'pause',
    ''
  ];

  const blob = new Blob([batLines.join('\r\n')], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Ecopy-Connector-${safeKiosk}.bat`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
