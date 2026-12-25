const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("jarvis", {
    chat: (message) => ipcRenderer.invoke("jarvis-chat", message),
    visionChat: (payload) => ipcRenderer.invoke("jarvis-vision-chat", payload),
    startVoice: () => ipcRenderer.invoke("jarvis-voice"),
    getSystemStatus: () => ipcRenderer.invoke("jarvis-system-status"),
    launchModeApp: (payload) => ipcRenderer.invoke("jarvis-launch-mode-app", payload),
    cancelMode: () => ipcRenderer.invoke("jarvis-cancel-mode"),
    getConfig: () => ipcRenderer.invoke("jarvis-get-config"),
    setConfig: (partialConfig) => ipcRenderer.invoke("jarvis-set-config", partialConfig),
    workspaceList: (subDir) => ipcRenderer.invoke("jarvis-workspace-list", subDir),
    workspaceRead: (relPath) => ipcRenderer.invoke("jarvis-workspace-read", relPath),
    workspaceWrite: (payload) => ipcRenderer.invoke("jarvis-workspace-write", payload),
    workspaceOpenInCode: (relPath) => ipcRenderer.invoke("jarvis-workspace-open-vscode", relPath)
});