const { contextBridge, ipcRenderer } = require("electron");

// ======================================
// NEXUS — MAIN APPLICATION BRIDGE
// ======================================

contextBridge.exposeInMainWorld("nexus", {
    getAppName: () => "NEXUS",
    getVersion: () => "1.0.0"
});

// ======================================
// JARVIS — BUILT-IN AI BRIDGE
// ======================================

contextBridge.exposeInMainWorld("jarvis", {

    // AI CHAT
    chat: (message) =>
        ipcRenderer.invoke("jarvis-chat", message),

    // SCREENSHOT VISION
    visionChat: (payload) =>
        ipcRenderer.invoke("jarvis-vision-chat", payload),

    // SYSTEM MONITOR
    getSystemStatus: () =>
        ipcRenderer.invoke("jarvis-system-status"),

    // MODES
    launchModeApp: (payload) =>
        ipcRenderer.invoke("jarvis-launch-mode-app", payload),

    cancelMode: () =>
        ipcRenderer.invoke("jarvis-cancel-mode"),

    // AI CONFIGURATION
    getConfig: () =>
        ipcRenderer.invoke("jarvis-get-config"),

    setConfig: (partialConfig) =>
        ipcRenderer.invoke("jarvis-set-config", partialConfig),

    // WORKSPACE
    workspaceList: (subDir) =>
        ipcRenderer.invoke("jarvis-workspace-list", subDir),

    workspaceRead: (relPath) =>
        ipcRenderer.invoke("jarvis-workspace-read", relPath),

    workspaceWrite: (payload) =>
        ipcRenderer.invoke("jarvis-workspace-write", payload),

    workspaceOpenInCode: (relPath) =>
        ipcRenderer.invoke("jarvis-workspace-open-vscode", relPath)

});

console.log("[NEXUS] Preload bridge initialized.");
console.log("[JARVIS] AI bridge initialized.");

contextBridge.exposeInMainWorld("nexusAuth", {
    status: () => ipcRenderer.invoke("nexus-auth-status"),
    login: () => ipcRenderer.invoke("nexus-auth-login"),
    logout: () => ipcRenderer.invoke("nexus-auth-logout")
});

contextBridge.exposeInMainWorld("nexusMemory", {

    status: () =>
        ipcRenderer.invoke("nexus-memory-status"),

    saveSettings: payload =>
        ipcRenderer.invoke("nexus-memory-save-settings", payload),

    list: payload =>
        ipcRenderer.invoke("nexus-memory-list", payload),

    remove: payload =>
        ipcRenderer.invoke("nexus-memory-remove", payload),

    clear: payload =>
        ipcRenderer.invoke("nexus-memory-clear", payload)

});


contextBridge.exposeInMainWorld("nexusChats", {
    status: () => ipcRenderer.invoke("nexus-chats-status"),
    setEnabled: payload => ipcRenderer.invoke("nexus-chats-enable", payload),
    list: payload => ipcRenderer.invoke("nexus-chats-list", payload),
    load: payload => ipcRenderer.invoke("nexus-chats-load", payload),
    rename: payload => ipcRenderer.invoke("nexus-chats-rename", payload),
    remove: payload => ipcRenderer.invoke("nexus-chats-delete", payload)
});


// NEXUS_STAGE9E_TASK_BRIDGE
contextBridge.exposeInMainWorld("nexusTasks", {
    status: () => ipcRenderer.invoke("nexus-task-status"),
    plan: request => ipcRenderer.invoke("nexus-task-plan", request),
    run: id => ipcRenderer.invoke("nexus-task-run", id),
    cancel: id => ipcRenderer.invoke("nexus-task-cancel", id)
});


;contextBridge.exposeInMainWorld("nexusMobile",{
 status:()=>ipcRenderer.invoke('nx-mobile-v1','status'),
 pair:()=>ipcRenderer.invoke('nx-mobile-v1','pair'),
 revoke:()=>ipcRenderer.invoke('nx-mobile-v1','revoke')
});
