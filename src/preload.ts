import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge } from './types'
const api: Bridge = {
  checkUpdate: () => ipcRenderer.invoke('check-update'),
  downloadUpdate: () => ipcRenderer.invoke('download-update'),
  read: () => ipcRenderer.invoke('read'),
  run: (command, revision) => ipcRenderer.invoke('run', command, revision),
  settings: () => ipcRenderer.invoke('settings'),
  configure: (action) => ipcRenderer.invoke('configure', action),
  subscribe(callback) {
    const listener = () => callback()
    ipcRenderer.on('changed', listener)
    return () => {
      ipcRenderer.removeListener('changed', listener)
    }
  },
}
contextBridge.exposeInMainWorld('api', api)
