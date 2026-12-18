const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electron", {
  onScreenshotReady:    (cb) => ipcRenderer.on("screenshot-ready", (_, b64) => cb(b64)),
  onStartCapture:       (cb) => ipcRenderer.on("start-capture",    ()       => cb()),
  onToggleListen:       (cb) => ipcRenderer.on("toggle-listen",    ()       => cb()),
  onError:              (cb) => ipcRenderer.on("error",            (_, msg) => cb(msg)),
  onClear:              (cb) => ipcRenderer.on("clear",            ()       => cb()),
  onFocusInput:         (cb) => ipcRenderer.on("focus-input",      ()       => cb()),
  onScrollChat:         (cb) => ipcRenderer.on("scroll-chat",      (_, dir) => cb(dir)),
  setWindowMode:        (mode) => ipcRenderer.send("set-window-mode", mode),
  getLocalEnvKeys:      () => ipcRenderer.invoke("get-local-env-keys"),
  getLocalProfile:      () => ipcRenderer.invoke("get-local-profile"),
  getLaunchFlags:       () => ipcRenderer.invoke("get-launch-flags"),
  companionGetStatus:   () => ipcRenderer.invoke("companion-get-status"),
  companionStart:       (opts) => ipcRenderer.invoke("companion-start", opts),
  companionStop:        () => ipcRenderer.invoke("companion-stop"),
  companionRotateToken: () => ipcRenderer.invoke("companion-rotate-token"),
  companionPublish:     (payload) => ipcRenderer.send("companion-publish", payload),
  companionClear:       (mode) => ipcRenderer.send("companion-clear", mode),
  onCompanionControl:   (cb) => ipcRenderer.on("companion-control", (_, cmd) => cb(cmd)),
});
