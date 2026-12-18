import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } from 'electron'
import { checkLatest, downloadVerified, type Package } from './updates'
import squirrel from 'electron-squirrel-startup'
import { watch, type FSWatcher } from 'chokidar'
import { join } from 'node:path'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { Store } from './store'
import type { Command, Settings } from './types'

let win: BrowserWindow | null = null
let watcher: FSWatcher | undefined
let store: Store
let folder: string
let vim = true
let firstRun = true
const preferences = join(app.getPath('userData'), 'preferences.json')

function settings(): Settings {
  const script = app.isPackaged
    ? join(process.resourcesPath, 'server.cjs')
    : join(__dirname, 'server.cjs')
  const mcp = JSON.stringify(
    {
      mcpServers: {
        simpletodo: {
          command: process.execPath,
          args: [script, folder],
          env: { ELECTRON_RUN_AS_NODE: '1' },
        },
      },
    },
    null,
    2,
  )
  return { folder, vim, firstRun, mcp, version: app.getVersion() }
}

function changed() {
  win?.webContents.send('changed')
}
async function useFolder(path: string) {
  await mkdir(path, { recursive: true })
  const next = new Store(path)
  await next.read()
  await watcher?.close()
  folder = path
  store = next
  let timer: NodeJS.Timeout
  watcher = watch(folder, {
    ignoreInitial: true,
    depth: 1,
    followSymlinks: false,
    ignored: (file, stats) =>
      (!!stats?.isFile() && !file.toLowerCase().endsWith('.md')) || file.endsWith('.lock'),
  })
    .on('all', () => {
      clearTimeout(timer)
      timer = setTimeout(changed, 120)
    })
    .on('error', (error) => console.error('Folder watcher:', error))
}
async function configure(action: 'vim' | 'folder' | 'accept') {
  if (action === 'folder') {
    const choice = await dialog.showOpenDialog(win!, {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Choose your SimpleToDo folder',
    })
    if (choice.canceled) return settings()
    await useFolder(choice.filePaths[0])
    firstRun = false
  } else if (action === 'accept') firstRun = false
  else if (action !== 'vim') throw Error('Unknown setting')
  const nextVim = action === 'vim' ? !vim : vim
  await writeFile(preferences + '.tmp', JSON.stringify({ folder, vim: nextVim, firstRun }))
  await rename(preferences + '.tmp', preferences)
  vim = nextVim
  changed()
  return settings()
}
function openWindow() {
  const window = new BrowserWindow({
    title: 'SimpleToDo',
    width: 1100,
    height: 760,
    minWidth: 760,
    minHeight: 530,
    backgroundColor: '#24283b',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  win = window
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.on('closed', () => {
    win = null
  })
  window.once('ready-to-show', () => window.show())
  window.on('focus', changed)
  return window.loadFile(join(__dirname, 'ui', 'index.html'))
}

async function init() {
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  )
  let initial = join(app.getPath('documents'), 'SimpleToDo')
  try {
    const saved = JSON.parse(await readFile(preferences, 'utf8'))
    initial = saved.folder
    vim = saved.vim !== false
    firstRun = !!saved.firstRun
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  try {
    await useFolder(initial)
  } catch (error) {
    const result = await dialog.showOpenDialog({
      title: 'Cannot read task folder. Choose another folder or cancel to quit.',
      properties: ['openDirectory', 'createDirectory'],
      message: String(error),
    })
    if (result.canceled) return app.quit()
    await useFolder(result.filePaths[0])
    await configure('accept')
  }
  let candidate: Package | null = null
  let busy = false
  ipcMain.handle('check-update', async () => {
    if (busy) return 'failed'
    busy = true
    candidate = null
    try {
      const result = await checkLatest(app.getVersion())
      if (result === 'unpublished') return result
      candidate = result
      return result ? { version: result.version } : 'current'
    } catch (error) {
      return error instanceof Error && error.message === 'No package for this platform'
        ? 'unavailable'
        : 'failed'
    } finally {
      busy = false
    }
  })
  ipcMain.handle('download-update', async () => {
    if (!candidate || busy) return false
    busy = true
    try {
      const file = await downloadVerified(candidate, app.getPath('downloads'))
      shell.showItemInFolder(file)
      candidate = null
      return true
    } catch {
      return false
    } finally {
      busy = false
    }
  })
  ipcMain.handle('read', () => store.read())
  ipcMain.handle('run', (_event, command: Command, revision: string) => store.run(command, revision))
  ipcMain.handle('settings', settings)
  ipcMain.handle('configure', (_event, action) => configure(action))
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { role: 'togglefullscreen' },
        ],
      },
      { role: 'windowMenu' },
    ]),
  )
  await openWindow()
  app.on('activate', () => {
    if (!win) void openWindow()
  })
}
if (squirrel || !app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    win?.restore()
    win?.show()
    win?.focus()
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('before-quit', () => {
    void watcher?.close()
  })
  app
    .whenReady()
    .then(init)
    .catch((error) => {
      dialog.showErrorBox('SimpleToDo could not start', String(error))
      app.quit()
    })
}
