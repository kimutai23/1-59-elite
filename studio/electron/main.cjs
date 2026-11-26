const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

app.setName('159 Elite');
app.setAppUserModelId('com.elite159.biomechanics');

const rendererPath = path.join(__dirname, '..', 'dist', 'index.html');
const rendererUrl = pathToFileURL(rendererPath).href;
const webPreferences = {
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
};

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 960,
    minHeight: 640,
    title: '159 Elite',
    webPreferences,
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const target = new URL(url);
    if (target.protocol !== 'file:' || target.pathname !== new URL(rendererUrl).pathname) {
      return { action: 'deny' };
    }

    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        width: 1280,
        height: 720,
        title: '159 Elite TV / LED Stage HUD',
        webPreferences,
      },
    };
  });

  mainWindow.loadURL(rendererUrl);
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
