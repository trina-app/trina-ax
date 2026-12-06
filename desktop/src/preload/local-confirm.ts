// Preload of the app's own "Connect this program?" window with value fields (main/local-confirm-window.ts), served
// from the mycel-ui:// scheme. It reads the finished words and gives back the person's answer with the typed values;
// the main process answers these channels only for that one window, so the team page can neither read nor answer them.
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('trinaLocalConfirm', {
  view: () => ipcRenderer.sendSync('local-confirm:view'),
  answer: (yes: boolean, values: Record<string, string>) => ipcRenderer.send('local-confirm:answer', { yes: yes === true, values: yes === true && values && typeof values === 'object' ? { ...values } : {} }),
})
