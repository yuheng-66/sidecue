const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  nativeImage,
  globalShortcut,
  desktopCapturer,
  ipcMain,
  screen,
  session,
  systemPreferences,
} = require("electron");
const path = require("path");
const fs = require("fs");
const { createCompanionServer } = require("./lib/companion-server");
const { loadLocalEnvKeys } = require("./lib/env-loader");
const { loadLocalProfile } = require("./lib/profile-loader");

// Honest app identity (non-stealth language-support and interview practice copilot).
const APP_NAME = "Personal Interview Copilot";
app.setName(APP_NAME);

const TRAY_ONLY_MODE = process.argv.includes("--tray") || process.env.COPILOT_TRAY_ONLY === "1";
const AUTO_LISTEN_MODE = process.argv.includes("--autolisten") || process.env.COPILOT_AUTO_LISTEN === "1";
let tray = null;

const companionServer = createCompanionServer({
  onControl: (cmd) => {
    send("companion-control", cmd);
  },
});
const RUNTIME_STATUS_FILE = path.join(__dirname, ".companion-runtime.json");

function writeRuntimeStatus(status) {
  try {
    if (status && status.running) {
      fs.writeFileSync(RUNTIME_STATUS_FILE, JSON.stringify({
        running: true,
        bindMode: status.bindMode,
        host: status.host,
        port: status.port,
        localUrl: status.localUrl,
        tailscaleUrls: status.tailscaleUrls,
        lanUrls: status.lanUrls,
        updatedAt: Date.now()
      }, null, 2), { mode: 0o600 });
    } else if (fs.existsSync(RUNTIME_STATUS_FILE)) {
      fs.unlinkSync(RUNTIME_STATUS_FILE);
    }
  } catch (_) {}
}

let win;
let isVisible = !TRAY_ONLY_MODE;
let defaultBounds = null;
let customPos = null;   // set once the user moves the window with Ctrl+Alt+Arrows
const MOVE_STEP = 60;   // px per key press

// Safe send — never throw if the window/webContents was already destroyed.
function send(channel, ...args) {
  if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
    win.webContents.send(channel, ...args);
  }
}

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;

  defaultBounds = { x: width - 488, y: 0, width: 480, height };

  win = new BrowserWindow({
    width: 480,
    height: height,
    x: width - 488,
    y: 0,
    show: !TRAY_ONLY_MODE,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: TRAY_ONLY_MODE,
    hasShadow: true,
    resizable: true,
    minWidth: 260,
    minHeight: 260,
    focusable: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      // CRITICAL: without this, Chromium pauses rAF/timers when the window is
      // hidden (Ctrl+Shift+H) — which would freeze voice silence-detection in
      // exactly the hidden state the app is meant to run in.
      backgroundThrottling: false,
    },
  });

  win.loadFile("index.html");

  // Standard visible desktop window (no stealth/screen-share hiding per specification)
  win.setAlwaysOnTop(true, "floating", 1);

  win.on("closed", () => { win = null; });
}

function getTrayIcon() {
  if (process.platform === "darwin") {
    return nativeImage.createEmpty();
  }
  try {
    const iconPath = path.join(__dirname, "build", "icon.png");
    if (fs.existsSync(iconPath)) {
      const img = nativeImage.createFromPath(iconPath);
      if (!img.isEmpty()) return img.resize({ width: 18, height: 18 });
    }
  } catch (_) {}
  return nativeImage.createEmpty();
}

function setupMenuBarTray() {
  if (tray) return;
  try {
    tray = new Tray(getTrayIcon());
    if (process.platform === "darwin") {
      tray.setTitle("🎙");
    }
    tray.setToolTip("Personal Interview Copilot");
    const rebuildMenu = () => Menu.buildFromTemplate([
      { label: "Personal Interview Copilot · Running", enabled: false },
      { type: "separator" },
      { label: "Toggle Auto Listen", click: () => send("companion-control", { action: "toggle-listen" }) },
      { label: "Send Sample Question", click: () => send("companion-control", { action: "run-sample" }) },
      { type: "separator" },
      {
        label: isVisible ? "Hide Desktop Window" : "Show Desktop Window (Settings)",
        click: () => { toggleVisibility(); tray.setContextMenu(rebuildMenu()); },
      },
      { label: "Quit", click: () => app.quit() },
    ]);
    tray.setContextMenu(rebuildMenu());
  } catch (e) {
    console.warn("[Copilot] Tray init skipped:", e.message);
  }
}

// Compact "session" mode: small semi-transparent square. Full mode: tall side panel.
function setWindowMode(mode) {
  if (!win || win.isDestroyed()) return;
  const area = screen.getPrimaryDisplay().workAreaSize;
  let b;
  if (mode === "compact") {
    const size = 380;
    win.setMinimumSize(260, 260);
    b = { x: area.width - size - 16, y: 16, width: size, height: size };
    win.setOpacity(0.88);
  } else {
    win.setMinimumSize(320, 400);
    b = { ...(defaultBounds || { x: area.width - 488, y: 0, width: 480, height: area.height }) };
    win.setOpacity(1);
  }
  // Keep the spot the user moved the window to instead of jumping back to the corner.
  if (customPos) b = clampToWorkArea({ ...b, x: customPos.x, y: customPos.y });
  win.setBounds(b, true);
}

// Keep a rectangle fully inside the work area of the display it lands on
// (works across several monitors: the nearest display to its center wins).
function clampToWorkArea(b) {
  const center = { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
  const wa = screen.getDisplayNearestPoint(center).workArea;
  const width = Math.min(b.width, wa.width);
  const height = Math.min(b.height, wa.height);
  const x = Math.min(Math.max(b.x, wa.x), wa.x + wa.width - width);
  const y = Math.min(Math.max(b.y, wa.y), wa.y + wa.height - height);
  return { x, y, width, height };
}

// Ctrl+Alt+Arrows: nudge the window around the screen without touching the mouse.
function moveWindow(dx, dy) {
  if (!win || win.isDestroyed()) return;
  const cur = win.getBounds();
  const b = clampToWorkArea({ ...cur, x: cur.x + dx, y: cur.y + dy });
  win.setBounds(b);
  customPos = { x: b.x, y: b.y };
}

// Ctrl+Shift+Enter: bring the window up and put the cursor in the chat box.
function focusChatInput() {
  if (!win || win.isDestroyed()) return;
  if (!isVisible || !win.isVisible()) {
    win.show();
    isVisible = true;
  }
  win.focus();
  win.webContents.focus();
  send("focus-input");
}

async function captureScreen() {
  if (!win || win.isDestroyed()) return;
  try {
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: 1920, height: 1080 },
    });
    if (!sources || sources.length === 0) {
      send("error", "No screen sources found");
      return;
    }
    const base64 = sources[0].thumbnail.toDataURL().split(",")[1];
    send("screenshot-ready", base64);
  } catch (err) {
    send("error", err.message);
  }
}

function toggleVisibility() {
  if (!win || win.isDestroyed()) return;
  if (isVisible) {
    win.hide();
    isVisible = false;
  } else {
    win.show();
    win.focus();
    isVisible = true;
  }
}

// Register a global shortcut and warn (instead of failing silently) if the OS refuses it.
function reg(accel, fn) {
  try {
    const ok = globalShortcut.register(accel, fn);
    if (!ok) console.warn(`[DOM Host] Hotkey not registered (already in use?): ${accel}`);
  } catch (e) {
    console.warn(`[DOM Host] Hotkey error for ${accel}: ${e.message}`);
  }
}

app.whenReady().then(() => {
  app.setAppUserModelId("com.personal.interview-copilot");

  // Grant microphone permission for audio capture
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (permission === "media" || permission === "microphone" || permission === "audioCapture") {
      callback(true);
    } else {
      callback(false);
    }
  });

  if (TRAY_ONLY_MODE && process.platform === "darwin" && app.dock) {
    app.dock.hide();
  }

  createWindow();
  setupMenuBarTray();

  // macOS: request microphone access without blocking window/companion startup
  if (process.platform === "darwin") {
    try {
      const micStatus = systemPreferences.getMediaAccessStatus("microphone");
      if (micStatus === "not-determined") {
        systemPreferences.askForMediaAccess("microphone").catch(() => {});
      }
    } catch (e) {}
  }

  // Renderer -> main: resize/reshape the window (compact session square / full panel)
  ipcMain.on("set-window-mode", (_e, mode) => setWindowMode(mode));

  // Narrow IPC bridge for local gitignored .env API keys & profile.md (desktop renderer only, never mobile)
  ipcMain.handle("get-local-env-keys", () => loadLocalEnvKeys(__dirname));
  ipcMain.handle("get-local-profile", () => loadLocalProfile(__dirname));
  ipcMain.handle("get-launch-flags", () => ({
    trayOnly: TRAY_ONLY_MODE,
    autoListen: AUTO_LISTEN_MODE,
  }));

  // Narrow IPC bridge for read-only mobile companion server
  ipcMain.handle("companion-get-status", () => companionServer.getStatus());
  ipcMain.handle("companion-start", async (_e, opts) => {
    const safeOpts = {
      lanEnabled: Boolean(opts && opts.lanEnabled),
    };
    if (opts && ["localhost", "tailscale", "lan"].includes(opts.bindMode)) {
      safeOpts.bindMode = opts.bindMode;
    }
    if (opts && Number.isInteger(opts.port) && opts.port > 0 && opts.port <= 65535) {
      safeOpts.port = opts.port;
    }
    const st = await companionServer.start(safeOpts);
    writeRuntimeStatus(st);
    return st;
  });
  ipcMain.handle("companion-stop", async () => {
    const st = await companionServer.stop();
    writeRuntimeStatus(st);
    return st;
  });
  ipcMain.handle("companion-rotate-token", () => {
    const st = companionServer.rotateToken();
    writeRuntimeStatus(st);
    return st;
  });
  ipcMain.on("companion-publish", (_e, payload) => {
    companionServer.publish(payload || {});
  });
  ipcMain.on("companion-clear", (_e, mode) => {
    companionServer.clear(mode);
  });

  // Optional CLI/env auto-start for mobile companion (off by default unless explicitly requested)
  const autoArg = process.argv.find(a => a.startsWith("--companion="));
  const autoMode = autoArg ? autoArg.split("=")[1] : (process.env.COPILOT_START_COMPANION || "");
  if (["localhost", "tailscale", "lan"].includes(autoMode)) {
    companionServer.start({ bindMode: autoMode }).then(st => writeRuntimeStatus(st)).catch(() => {});
  }

  // Ctrl+Shift+Space — screenshot + analyze
  reg("CommandOrControl+Shift+Space", () => {
    if (win && !win.isDestroyed()) {
      send("start-capture");
      captureScreen();
    }
  });

  // Ctrl+Shift+L — toggle listen mode
  reg("CommandOrControl+Shift+L", () => send("toggle-listen"));

  // Ctrl+Shift+H — hide/show
  reg("CommandOrControl+Shift+H", () => toggleVisibility());

  // Ctrl+Shift+C — clear chat
  reg("CommandOrControl+Shift+C", () => send("clear"));

  // Ctrl+Shift+Enter — jump straight into the chat box and start typing
  reg("CommandOrControl+Shift+Enter", () => focusChatInput());

  // Ctrl+Shift+Up/Down — scroll the chat from any app (the window doesn't need focus)
  reg("CommandOrControl+Shift+Up",   () => send("scroll-chat", -1));
  reg("CommandOrControl+Shift+Down", () => send("scroll-chat", 1));

  // Ctrl+Alt+Arrows — move the window around the screen
  reg("CommandOrControl+Alt+Left",  () => moveWindow(-MOVE_STEP, 0));
  reg("CommandOrControl+Alt+Right", () => moveWindow(MOVE_STEP, 0));
  reg("CommandOrControl+Alt+Up",    () => moveWindow(0, -MOVE_STEP));
  reg("CommandOrControl+Alt+Down",  () => moveWindow(0, MOVE_STEP));

  // Ctrl+Shift+Q — panic kill switch: close everything instantly, no confirmation
  reg("CommandOrControl+Shift+Q", () => app.exit(0));

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("before-quit", () => {
  writeRuntimeStatus({ running: false });
  companionServer.stop().catch(() => {});
});
app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  writeRuntimeStatus({ running: false });
  companionServer.stop().catch(() => {});
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
