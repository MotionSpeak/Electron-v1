const { app, BrowserWindow, Menu, MenuItem, ipcMain } = require("electron");
const path = require("path");
const electronReload = require("electron-reload");
electronReload(__dirname);

let mainWindow;
let currentCameraId = null; // track selected camera

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1000,
    height: 760,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
  mainWindow.webContents.openDevTools();

  const menu = Menu.buildFromTemplate([
    {
      label: "File",
      submenu: [{ role: "quit" }],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
      ],
    },
    {
      label: "Settings",
      submenu: [
        {
          label: "Camera",
          submenu: [
            {
              label: "Refresh Camera List",
              click: () => {
                mainWindow.webContents.send("refresh-cameras");
              },
            },
            { type: "separator" },
          ],
        },
      ],
    },
    {
      label: "Help",
      submenu: [{ role: "about" }],
    },
  ]);

  Menu.setApplicationMenu(menu);
}

// 🔹 Update the Camera menu dynamically when renderer sends list
ipcMain.on("update-camera-menu", (event, cameras) => {
  const menu = Menu.getApplicationMenu();
  const settingsMenu = menu.items.find((item) => item.label === "Settings");

  if (settingsMenu) {
    const cameraMenu = settingsMenu.submenu.items.find(
      (item) => item.label === "Camera"
    );
    if (cameraMenu) {
      cameraMenu.submenu.clear();

      // Refresh option
      cameraMenu.submenu.append(
        new MenuItem({
          label: "Refresh Camera List",
          click: () => {
            mainWindow.webContents.send("refresh-cameras");
          },
        })
      );
      cameraMenu.submenu.append(new MenuItem({ type: "separator" }));

      // Add cameras
      cameras.forEach((device) => {
        cameraMenu.submenu.append(
          new MenuItem({
            label: device.label || "Unnamed Camera",
            type: "radio",
            checked: device.deviceId === currentCameraId,
            click: () => {
              currentCameraId = device.deviceId;
              mainWindow.webContents.send("select-camera", device.deviceId);
            },
          })
        );
      });

      Menu.setApplicationMenu(menu); // apply changes
    }
  }
});

//app.disableHardwareAcceleration(); //dont enable gpu acceleration (slows down the app asf)
app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
