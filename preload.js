const { contextBridge, ipcRenderer } = require("electron");
const fs = require("fs");
const path = require("path");

// Camera select menu IPC communication
contextBridge.exposeInMainWorld("electronAPI", {
  // Renderer → Main
  sendCameras: (cameras) => ipcRenderer.send("update-camera-menu", cameras),

  // Main → Renderer
  onRefreshCameras: (callback) =>
    ipcRenderer.on("refresh-cameras", callback),

  onSelectCamera: (callback) =>
    ipcRenderer.on("select-camera", (event, deviceId) => callback(deviceId)),
});

// File system API
contextBridge.exposeInMainWorld("fsApi", {
  writeJson: (filename, data) => {
    const p = path.join(process.cwd(), filename);
    fs.writeFileSync(p, JSON.stringify(data));
    return p;
  },
  readJson: (filename) => {
    const p = path.join(process.cwd(), filename);
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, "utf8"));
  },
});
