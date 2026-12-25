"use strict";

const $ = id => document.getElementById(id);

let currentPage = "overview";
let chatId = makeChatId();
let historyToken = null;
let historyEnabled = false;
let historyBusy = false;
let selectedSavedChat = false;
let historyUI = null;
let chatBusy = false;
let monitorBusy = false;
let toastTimer;

const pageNames = {
    overview: "Overview",
    jarvis: "NEXUS",
    system: "System",
    workspace: "Workspace",
    automation: "Automation",
    devices: "Devices",
    settings: "Settings"
};

// ======================================
// NAVIGATION
// ======================================

function openPage(page) {
    if (!pageNames[page]) return;

    currentPage = page;

    document.querySelectorAll(".page").forEach(section => {
        section.classList.toggle("active", section.id === page);
    });

    document.querySelectorAll(".nav-btn").forEach(button => {
        button.classList.toggle("active", button.dataset.page === page);
    });

    $("pageTitle").textContent = pageNames[page];

    if (page === "settings") loadSettings();
    if (page === "system") updateSystem();

    if (page === "jarvis") {
        $("messageInput").focus();
    }
}

document.querySelectorAll("[data-page]").forEach(button => {
    button.addEventListener("click", () => {
        openPage(button.dataset.page);
    });
});

document.querySelectorAll("[data-open]").forEach(button => {
    button.addEventListener("click", () => {
        openPage(button.dataset.open);
    });
});

$("collapseBtn").addEventListener("click", () => {
    document.body.classList.toggle("sidebar-collapsed");
});

// ======================================
// CLOCK AND GREETING
// ======================================

function updateClock() {
    const now = new Date();

    $("clock").textContent = now.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit"
    });

    const hour = now.getHours();

    $("greeting").textContent =
        hour < 12 ? "Good morning." :
        hour < 17 ? "Good afternoon." :
        "Good evening.";
}

updateClock();
setInterval(updateClock, 1000);

// ======================================
// NOTIFICATIONS
// ======================================

function notify(message) {
    $("toast").textContent = String(message);
    $("toast").classList.add("visible");

    clearTimeout(toastTimer);

    toastTimer = setTimeout(() => {
        $("toast").classList.remove("visible");
    }, 3500);
}

function getAnswer(result) {
    if (typeof result === "string") return result;

    if (result?.success === false) {
        throw new Error(
            result.error || result.answer || "Request failed."
        );
    }

    return result?.answer ||
           result?.reply ||
           result?.message ||
           JSON.stringify(result, null, 2);
}

// ======================================
// NEXUS CHAT
// ======================================

function appendMessage(text, role = "assistant") {
    const element = document.createElement("div");

    element.className = `message ${role}`;
    element.textContent = String(text);

    $("messages").appendChild(element);

    $("messages").scrollTop = $("messages").scrollHeight;

    return element;
}

function resetChat() {
    if (chatBusy) return;

    chatId = makeChatId();
    selectedSavedChat = false;
    if (historyUI) {
        historyUI.select.value = "";
        paintHistoryControls();
    }
    $("messages").replaceChildren();

    appendMessage(
        "NEXUS online. What would you like to accomplish today?"
    );
}

async function sendMessage(message) {
    const text = String(message).trim();

    if (!text || chatBusy || historyBusy) return;
    if (selectedSavedChat && !historyEnabled) {
        notify("Enable chat saving to continue, or start a new chat.");
        return;
    }

    chatBusy = true;

    $("sendBtn").disabled = true;
    $("visionBtn").disabled = true;
    $("aiStatus").textContent = "Processing request...";

    appendMessage(text, "user");

    const pending = appendMessage("Thinking...");

    try {
        const result = await window.jarvis.chat({
            message: text,
            chatId,
            historyToken,
            historyEnabled,
            resumeSaved: selectedSavedChat
        });

        pending.textContent = getAnswer(result);
        await handleHistorySaveResult(result);

    } catch (error) {
        pending.classList.add("error");
        pending.textContent = `Error: ${error.message}`;

    } finally {
        chatBusy = false;

        $("sendBtn").disabled = false;
        $("visionBtn").disabled = false;
        $("aiStatus").textContent = "Intelligence core ready";

        $("messages").scrollTop = $("messages").scrollHeight;
        $("messageInput").focus();
    }
}

$("chatForm").addEventListener("submit", event => {
    event.preventDefault();

    if (chatBusy || historyBusy) return;
    if (selectedSavedChat && !historyEnabled) {
        notify("Enable chat saving to continue, or start a new chat.");
        return;
    }

    const message = $("messageInput").value;

    if (!message.trim()) return;

    $("messageInput").value = "";

    // Explicit task mode or a compound desktop command goes to the review UI.
    const taskText = message.trim();
    if (/^task:\s*/i.test(taskText) || /^(?:please\s+)?(?:check|show|report|read|open|launch|start|validate)\b.*\b(?:and|then)\b/i.test(taskText)) {
        document.dispatchEvent(new CustomEvent("nexus-task-from-chat", {detail: taskText.replace(/^task:\s*/i, "")}));
        return;
    }
    sendMessage(message);
});

$("newChatBtn").addEventListener("click", () => { if (!historyBusy) resetChat(); });

// ======================================
// SCREENSHOT VISION
// ======================================

$("visionBtn").addEventListener("click", async () => {
    if (chatBusy) return;

    chatBusy = true;

    $("visionBtn").disabled = true;
    $("sendBtn").disabled = true;

    $("aiStatus").textContent = "Capturing screen...";

    try {
        const result = await window.jarvis.visionChat({
            chatId
        });

        appendMessage(getAnswer(result));

    } catch (error) {
        appendMessage(
            `Vision error: ${error.message}`,
            "error"
        );

    } finally {
        chatBusy = false;

        $("visionBtn").disabled = false;
        $("sendBtn").disabled = false;
        $("aiStatus").textContent = "Intelligence core ready";
    }
});

// ======================================
// QUICK ACTIONS
// ======================================

document.querySelectorAll("[data-command]").forEach(button => {
    button.addEventListener("click", async () => {
        button.disabled = true;

        try {
            const result = await window.jarvis.chat({
                message: button.dataset.command,
                chatId: "nexus-quick-actions"
            });

            notify(getAnswer(result));

        } catch (error) {
            notify(error.message);

        } finally {
            button.disabled = false;
        }
    });
});

// ======================================
// SYSTEM MONITOR
// ======================================

function updateMetric(name, value) {
    const number = Number(value);

    const valid =
        value !== null &&
        value !== undefined &&
        value !== "" &&
        Number.isFinite(number);

    $(`${name}Value`).textContent = valid
        ? `${number.toFixed(1)}%`
        : "N/A";

    $(`${name}Bar`).style.width = valid
        ? `${Math.max(0, Math.min(100, number))}%`
        : "0%";
}

async function updateSystem() {
    if (monitorBusy) return;

    monitorBusy = true;

    try {
        const status = await window.jarvis.getSystemStatus();

        if (!status?.success) {
            throw new Error("System data unavailable.");
        }

        updateMetric("cpu", status.cpu);
        updateMetric("ram", status.ram);
        updateMetric("gpu", status.gpu);
        updateMetric("disk", status.disk);

        $("systemDetails").textContent =
            JSON.stringify(status, null, 2);

        $("connectionStatus").textContent = "Core connected";
        $("footerStatus").textContent = "CORE ONLINE";

    } catch (error) {
        $("connectionStatus").textContent = "Connection error";
        $("footerStatus").textContent = "MONITOR UNAVAILABLE";

        $("systemDetails").textContent = error.message;

    } finally {
        monitorBusy = false;
    }
}

// ======================================
// WORKSPACE
// ======================================

$("loadWorkspace").addEventListener("click", async () => {
    $("workspaceResult").textContent = "Loading workspace...";

    try {
        const result = await window.jarvis.workspaceList("");

        $("workspaceResult").textContent =
            JSON.stringify(result, null, 2);

    } catch (error) {
        $("workspaceResult").textContent = error.message;
    }
});

// ======================================
// SETTINGS
// ======================================

async function loadSettings() {
    try {
        const result = await window.jarvis.getConfig();

        const config = result.config || result;

        $("providerSelect").value =
            config.provider || "gemini";

        $("backupSelect").value =
            config.backup || "ollama";

        $("geminiModel").value =
            config.geminiModel || "";

        $("ollamaModel").value =
            config.ollamaModel || "";

    } catch (error) {
        $("settingsStatus").textContent = error.message;
    }
}

$("saveSettingsBtn").addEventListener("click", async () => {
    const provider = $("providerSelect").value;
    const backup = $("backupSelect").value;

    if (provider === backup) {
        notify("Primary and backup providers must be different.");
        return;
    }

    const config = {
        provider,
        backup,
        geminiModel: $("geminiModel").value.trim(),
        ollamaModel: $("ollamaModel").value.trim()
    };

    if (!config.geminiModel || !config.ollamaModel) {
        notify("Model names cannot be empty.");
        return;
    }

    try {
        const result = await window.jarvis.setConfig(config);

        if (result?.success === false) {
            throw new Error(result.error || "Settings update failed.");
        }

        $("settingsStatus").textContent =
            "Settings applied to the current session.";

        notify("Settings applied.");

    } catch (error) {
        $("settingsStatus").textContent = error.message;
    }
});

// ======================================
// INITIALIZATION
// ======================================

resetChat();

if (!window.jarvis) {
    $("connectionStatus").textContent = "Disconnected";
    $("footerStatus").textContent = "CORE OFFLINE";

    notify("NEXUS bridge unavailable.");

} else {
    let systemPollBusy = false;

    async function pollSystemMetrics() {

        if (document.hidden || systemPollBusy) {
            return;
        }

        systemPollBusy = true;

        try {
            await updateSystem();
        } finally {
            systemPollBusy = false;
        }
    }

    pollSystemMetrics();

    setInterval(pollSystemMetrics, 10000);

    document.addEventListener(
        "visibilitychange",
        pollSystemMetrics
    );

    console.log("[NEXUS] Interface 2.0 initialized.");
}

(function initializeNexusAccount() {

    const settings = document.getElementById("settings");

    if (!settings) return;

    const panel = document.createElement("div");
    panel.id = "nexusAccountPanel";
    panel.className = "panel settings-panel";

    const heading = document.createElement("h2");
    heading.textContent = "NEXUS Account";

    const name = document.createElement("strong");
    name.textContent = "Checking account...";

    const email = document.createElement("p");
    email.className = "description";

    const button = document.createElement("button");
    button.className = "primary-btn";
    button.disabled = true;

    const status = document.createElement("small");
    status.textContent = "Manage cloud synchronization below.";

    panel.append(heading, name, email, button, status);

    const existingPanel = settings.querySelector(".settings-panel");

    settings.insertBefore(panel, existingPanel);

    let signedIn = false;

    async function refreshAccount() {
        try {
            const user = await window.nexusAuth.status();

            signedIn = Boolean(user);

            name.textContent = user
                ? user.displayName
                : "Guest account";

            email.textContent = user
                ? user.email
                : "Sign in with your Google account.";

            button.textContent = user
                ? "Sign out"
                : "Continue with Google";

            button.disabled = false;

        } catch {
            name.textContent = "Account service unavailable";
            button.textContent = "Unavailable";
            button.disabled = true;
        }
    }

    button.addEventListener("click", async () => {

        button.disabled = true;

        button.textContent = signedIn
            ? "Signing out..."
            : "Waiting for Google...";

        try {
            const result = signedIn
                ? await window.nexusAuth.logout()
                : await window.nexusAuth.login();

            if (!result.success) {
                throw new Error(result.error);
            }

            notify(
                signedIn
                    ? "Signed out successfully."
                    : "Welcome to NEXUS."
            );

        } catch (error) {
            notify(error.message);

        } finally {
            await refreshAccount();
        }
    });

    refreshAccount();

})();

(function initializeNexusMemory() {

    const accountPanel = document.getElementById("nexusAccountPanel");

    if (!accountPanel) return;

    const panel = document.createElement("div");
    panel.id = "nexusMemoryPanel";
    panel.className = "panel settings-panel";

    const heading = document.createElement("h2");
    heading.textContent = "Memory & Personalization";

    const description = document.createElement("p");
    description.className = "description";
    description.textContent =
        "Control what NEXUS remembers and how it uses your information.";

    panel.append(heading, description);

    function createToggle(id, title, description) {

        const row = document.createElement("label");
        row.className = "memory-setting";

        const details = document.createElement("div");

        const name = document.createElement("strong");
        name.textContent = title;

        const info = document.createElement("small");
        info.textContent = description;

        details.append(name, info);

        const toggle = document.createElement("input");
        toggle.type = "checkbox";
        toggle.id = id;
        toggle.checked = false;
        toggle.disabled = true;

        row.append(details, toggle);
        panel.append(row);
    }

    createToggle(
        "automaticMemory",
        "Automatic Memory",
        "Identify useful preferences, projects and interests."
    );

    createToggle(
        "cloudSync",
        "Cloud Synchronization",
        "Store saved memories in your Firebase account."
    );

    createToggle(
        "geminiRecall",
        "Gemini Recall",
        "Allow relevant saved memories to be sent to Gemini."
    );

    const manage = document.createElement("button");
    manage.className = "secondary-btn";
    manage.textContent = "Manage Memories";
    manage.disabled = true;

    const clear = document.createElement("button");
    clear.className = "memory-danger-btn";
    clear.textContent = "Clear All Memories";
    clear.disabled = true;

    const status = document.createElement("small");
    status.id = "memorySettingsStatus";
    status.textContent = "Memory integration pending.";

    panel.append(manage, clear, status);

    accountPanel.after(panel);

})();


async function testNexusMemoryConnection() {

    const status = document.getElementById("memorySettingsStatus");

    if (!status) return;

    status.textContent = "Connecting to memory service...";

    try {

        const result = await window.nexusMemory.status();

        if (!result.success) {
            throw new Error(result.error);
        }

        if (!result.signedIn) {
            status.textContent = "Sign in to access cloud memory.";
            return;
        }

        status.textContent =
            "Cloud memory connected. Integration pending.";

        console.log("[NEXUS MEMORY] Connection successful.");

    } catch (error) {

        status.textContent = "Memory connection unavailable.";

        console.warn("[NEXUS MEMORY] Connection failed.");
    }
}





/* NEXUS MEMORY PREFERENCES */

(function initializeMemoryPreferences() {

    const fields = [
        "automaticMemory",
        "cloudSync",
        "geminiRecall"
    ];

    const controls = fields.map(
        id => document.getElementById(id)
    );

    const status = document.getElementById(
        "memorySettingsStatus"
    );

    if (!status || controls.some(control => !control)) {
        return;
    }

    let token = null;
    let busy = false;
    let savedPreferences = {};

    function setDisabled(disabled) {
        controls.forEach(control => {
            control.disabled = disabled ||
                control.id === "geminiRecall";
        });
    }

    function applyPreferences(preferences) {

        fields.forEach((field, index) => {
            controls[index].checked =
                preferences[field] === true;
        });
    }

    async function refresh() {
        token = null;
        document.dispatchEvent(new Event('nexus-memory-unavailable'));

        setDisabled(true);
        applyPreferences({});

        status.textContent =
            "Loading memory preferences...";

        try {

            const result =
                await window.nexusMemory.status();

            if (!result.success) {
                throw new Error(result.error);
            }

            if (!result.signedIn) {

                savedPreferences = {};

                status.textContent =
                    "Sign in to manage memory preferences.";

                return;
            }

            token = result.token;
            document.dispatchEvent(new CustomEvent('nexus-memory-ready', { detail: token }));
            savedPreferences = result;

            applyPreferences(result);
            setDisabled(false);

            status.textContent =
                result.cloudSync
            ? "Cloud memory connected. Automatic memory " +
                (result.automaticMemory ? "enabled." : "disabled.")
            : "Local memory. Automatic memory " +
                (result.automaticMemory ? "enabled." : "disabled.");

        } catch {

            status.textContent =
                "Unable to load memory preferences.";
        }
    }

    async function save() {

        if (busy || !token) return;

        busy = true;

        setDisabled(true);

        const payload = { token };

        fields.forEach((field, index) => {

            payload[field] =
                controls[index].checked;
        });

        status.textContent =
            "Saving preferences...";

        try {

            if (
                payload.cloudSync === true &&
                !savedPreferences?.cloudSync
            ) {
                const confirmed = window.confirm(
                    "Enable account cloud memory? Existing local " +
                    "memories will be moved to Firebase. Matching " +
                    "cloud memories take priority. Cloud data is " +
                    "accessible to authorized project administrators " +
                    "and is not end-to-end encrypted. Cloud memory " +
                    "requires internet access. Turning this off " +
                    "keeps cloud records and returns to local storage."
                );

                if (!confirmed) {
                    applyPreferences(savedPreferences);
                    return;
                }

                payload.cloudConsentConfirmed = true;
            }

            if (
                payload.automaticMemory === true &&
                !savedPreferences?.automaticMemory
            ) {
                const confirmed = window.confirm(
                    "Allow NEXUS to identify and save useful " +
                    "non-sensitive information from your future " +
                    "messages using local Ollama? Memories stay " +
                    "in encrypted storage on this PC. You can " +
                    "disable memory or delete saved memories " +
                    "in Settings."
                );

                if (!confirmed) {
                    applyPreferences(savedPreferences);
                    return;
                }

                payload.localConsentConfirmed = true;
            }

            const result =
                await window.nexusMemory.saveSettings(payload);

            if (!result.success) {
                throw new Error(result.error);
            }

            savedPreferences = result;

            applyPreferences(result);

            status.textContent =
                result.cloudSync
            ? "Cloud memory connected. Automatic memory " +
                (result.automaticMemory ? "enabled." : "disabled.")
            : "Local memory. Automatic memory " +
                (result.automaticMemory ? "enabled." : "disabled.");

        } catch {

            applyPreferences(savedPreferences);

            await refresh();

            status.textContent =
                "Save could not be confirmed. Check your preferences.";

        } finally {

            busy = false;

            setDisabled(!token);
        }
    }

    controls.forEach(control => {

        control.addEventListener("change", save);
    });

    refresh();

})();


/* NEXUS INTERACTIVE MEMORY MANAGER */

(function initializeMemoryManager() {

    const panel = document.getElementById("nexusMemoryPanel");

    if (!panel) return;

    const manage = Array.from(panel.querySelectorAll("button"))
        .find(button => button.textContent.trim() === "Manage Memories");

    const clear = Array.from(panel.querySelectorAll("button"))
        .find(button => button.textContent.trim() === "Clear All Memories");

    if (!manage || !clear) return;

    let token = null;
    let busy = false;
    let memories = [];

    const dialog = document.createElement("dialog");
    dialog.className = "nexus-memory-dialog";

    const header = document.createElement("div");
    header.className = "nexus-memory-header";

    const heading = document.createElement("h2");
    heading.textContent = "Saved Memories";

    const close = document.createElement("button");
    close.className = "secondary-btn";
    close.textContent = "Close";

    header.append(heading, close);

    const description = document.createElement("p");
    description.className = "description";
    description.textContent =
        "View and manage saved memories for your account.";

    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "Search memories...";
    search.setAttribute("aria-label", "Search saved memories");
    search.className = "nexus-memory-search";

    const count = document.createElement("small");
    count.className = "nexus-memory-count";

    const list = document.createElement("div");
    list.className = "nexus-memory-list";

    dialog.append(header, description, search, count, list);
    document.body.append(dialog);

    function updateButtons() {

        manage.disabled = !token || busy;
        clear.disabled = !token || busy;

        list.querySelectorAll("button").forEach(button => {
            button.disabled = !token || busy;
        });
    }

    function showMessage(message) {

        list.replaceChildren();

        const text = document.createElement("p");
        text.className = "nexus-memory-empty";
        text.textContent = message;

        list.append(text);
    }

    function render() {

        list.replaceChildren();

        const query = search.value.trim().toLowerCase();

        const filtered = memories.filter(memory =>
            memory.content.toLowerCase().includes(query) ||
            memory.category.toLowerCase().includes(query)
        );

        count.textContent =
            filtered.length + " of " + memories.length + " memories";

        if (!filtered.length) {

            showMessage(
                query
                    ? "No matching memories."
                    : "No saved memories yet."
            );

            return;
        }

        filtered.forEach(memory => {

            const row = document.createElement("div");
            row.className = "nexus-memory-card";

            const details = document.createElement("div");

            const category = document.createElement("small");
            category.className = "nexus-memory-category";
            category.textContent = memory.category;

            const content = document.createElement("p");
            content.textContent = memory.content;

            details.append(category, content);

            const remove = document.createElement("button");
            remove.className = "memory-danger-btn";
            remove.textContent = "Delete";
            remove.disabled = busy || !token;

            remove.addEventListener("click", async () => {

                if (!token || busy) return;

                if (!window.confirm("Delete this local saved memory?")) {
                    return;
                }

                const requestToken = token;

                busy = true;
                updateButtons();

                try {

                    const result = await window.nexusMemory.remove({
                        token: requestToken,
                        key: memory.key,
                        confirmed: true
                    });

                    if (requestToken !== token) return;

                    if (!result.success) {
                        throw new Error(result.error);
                    }

                    await loadMemories(requestToken);

                } catch {

                    if (requestToken === token) {
                        showMessage("Unable to delete memory.");
                    }

                } finally {

                    busy = false;
                    updateButtons();
                }
            });

            row.append(details, remove);
            list.append(row);
        });
    }

    async function loadMemories(requestToken = token) {

        if (!requestToken) return;

        showMessage("Loading memories...");

        const result = await window.nexusMemory.list({
            token: requestToken
        });

        if (requestToken !== token) return;

        if (!result.success) {
            throw new Error(result.error);
        }

        memories = Array.isArray(result.memories)
            ? result.memories
            : [];

        render();
    }

    manage.addEventListener("click", async () => {

        if (!token || busy) return;

        const requestToken = token;

        busy = true;
        updateButtons();

        search.value = "";
        count.textContent = "";
        memories = [];

        if (!dialog.open) {
            dialog.showModal();
        }

        try {

            await loadMemories(requestToken);

        } catch {

            if (requestToken === token) {
                showMessage("Unable to load memories.");
            }

        } finally {

            busy = false;
            updateButtons();
        }
    });

    clear.addEventListener("click", async () => {

        if (!token || busy) return;

        if (!window.confirm(
            "Delete all local saved memories for this account? This cannot be undone through NEXUS."
        )) {
            return;
        }

        const requestToken = token;

        busy = true;
        updateButtons();

        try {

            const result = await window.nexusMemory.clear({
                token: requestToken,
                confirmed: true
            });

            if (requestToken !== token) return;

            if (!result.success) {
                throw new Error(result.error);
            }

            memories = [];
            render();

            window.alert("All local saved memories cleared.");

        } catch {

            if (requestToken === token) {
                window.alert("Unable to clear local memories.");
            }

        } finally {

            busy = false;
            updateButtons();
        }
    });

    close.addEventListener("click", () => dialog.close());

    dialog.addEventListener("close", () => {

        memories = [];
        list.replaceChildren();
        search.value = "";
        count.textContent = "";
    });

    search.addEventListener("input", render);

    document.addEventListener("nexus-memory-ready", event => {

        token = event.detail;
        updateButtons();
    });

    document.addEventListener("nexus-memory-unavailable", () => {

        token = null;
        memories = [];

        if (dialog.open) dialog.close();

        list.replaceChildren();
        count.textContent = "";

        updateButtons();
    });

    updateButtons();

})();

// NEXUS ACCOUNT CHAT HISTORY UI
function makeChatId() {
    if (typeof crypto.randomUUID === "function") return "nexus-" + crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
    return "nexus-" + [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

function paintHistoryControls() {
    if (!historyUI) return;
    const active = Boolean(historyToken) && !historyBusy;
    const selected = historyUI.select.value !== "";
    const deleted = historyUI.select.selectedOptions[0]?.dataset.deleted === "true";
    historyUI.toggle.disabled = !active;
    historyUI.select.disabled = !active;
    historyUI.open.disabled = !active || !selected || deleted;
    historyUI.rename.disabled = !active || !selected || deleted;
    historyUI.remove.disabled = !active || !selected;
    historyUI.refresh.disabled = historyBusy;
    historyUI.toggle.textContent = historyEnabled ? "Stop saving" : "Save chats to account";
    historyUI.toggle.setAttribute("aria-pressed", String(historyEnabled));
}

function renderHistoryStatus() {
    if (!historyUI) return;
    historyUI.status.textContent = historyToken
        ? (historyEnabled ? "Cloud chat saving on · Ollama text chats" : "Cloud chat saving off · Existing chats available")
        : "Sign in to save chats to your account.";
    paintHistoryControls();
}

async function refreshHistoryList() {
    if (!historyToken || !historyUI) return;
    const result = await window.nexusChats.list({ token: historyToken });
    if (!result?.success) throw new Error(result?.error || "Unable to load saved chats.");
    const fragment = document.createDocumentFragment();
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Previous chats";
    fragment.appendChild(placeholder);

    for (const chat of result.chats) {
        const option = document.createElement("option");
        option.value = chat.id;
        option.textContent = chat.title;
        option.dataset.deleted = String(chat.deleted);
        fragment.appendChild(option);
    }
    const previous = selectedSavedChat ? chatId : historyUI.select.value;
    historyUI.select.replaceChildren(fragment);
    historyUI.select.value = previous;
    if (historyUI.select.selectedIndex < 0) historyUI.select.value = "";
    paintHistoryControls();
}

async function refreshHistoryStatus() {
    historyToken = null;
    historyEnabled = false;
    historyUI.select.replaceChildren(new Option("Previous chats", ""));
    historyUI.status.textContent = "Loading chat history...";
    const result = await window.nexusChats.status();
    if (!result?.success) {
        throw new Error(result?.error || "Account chat history unavailable.");
    }
    if (result.signedIn) {
        historyToken = result.token;
        historyEnabled = result.enabled === true;
        await refreshHistoryList();
    }
    renderHistoryStatus();
}

async function historyAction(operation) {
    if (historyBusy || chatBusy) {
        notify("Wait for the current request to finish.");
        return;
    }
    historyBusy = true;
    paintHistoryControls();
    try {
        await operation();
    } catch (error) {
        notify(error.message);
        historyUI.status.textContent = error.message;
    } finally {
        historyBusy = false;
        paintHistoryControls();
    }
}

function renderSavedConversation(messages) {
    const fragment = document.createDocumentFragment();
    for (const item of messages) {
        if (!["user", "assistant"].includes(item.role)) continue;
        const element = document.createElement("div");
        element.className = "message " + item.role;
        element.textContent = String(item.content);
        fragment.appendChild(element);
    }
    $("messages").replaceChildren(fragment);
    $("messages").scrollTop = $("messages").scrollHeight;
}

function askChatTitle(initialTitle) {
    return new Promise(resolve => {
        const dialog = document.createElement("dialog");
        dialog.className = "nexus-chat-rename-dialog";
        const form = document.createElement("form");
        const label = document.createElement("label");
        label.textContent = "Conversation title";
        const input = document.createElement("input");
        input.type = "text";
        input.maxLength = 80;
        input.value = initialTitle;
        input.required = true;
        label.appendChild(input);
        const buttons = document.createElement("div");
        const cancel = document.createElement("button");
        cancel.type = "button";
        cancel.textContent = "Cancel";
        const save = document.createElement("button");
        save.type = "submit";
        save.textContent = "Save";
        buttons.append(cancel, save);
        form.append(label, buttons);
        dialog.appendChild(form);
        document.body.appendChild(dialog);
        cancel.addEventListener("click", () => dialog.close("cancel"));
        form.addEventListener("submit", event => {
            event.preventDefault();
            if (input.value.trim()) dialog.close("save");
        });
        dialog.addEventListener("close", () => {
            const value = dialog.returnValue === "save" ? input.value : null;
            dialog.remove();
            resolve(value);
        }, { once: true });
        dialog.showModal();
        input.focus();
        input.select();
    });
}

function initializeChatHistoryUI() {
    if (!window.nexusChats || !$("messages")) return;
    const root = document.createElement("div");
    root.className = "nexus-chat-history";
    const controls = document.createElement("div");
    controls.className = "nexus-chat-history-controls";
    const status = document.createElement("p");
    status.className = "nexus-chat-history-status";
    status.setAttribute("aria-live", "polite");
    const select = document.createElement("select");
    select.setAttribute("aria-label", "Saved conversations");
    select.appendChild(new Option("Previous chats", ""));
    function button(text) {
        const element = document.createElement("button");
        element.type = "button";
        element.textContent = text;
        return element;
    }
    const open = button("Open");
    const rename = button("Rename");
    const remove = button("Delete");
    const refresh = button("Refresh");
    const toggle = button("Save chats to account");
    controls.append(select, open, rename, remove, refresh, toggle);
    root.append(controls, status);
    $("messages").parentNode.insertBefore(root, $("messages"));
    historyUI = { root, status, select, open, rename, remove, refresh, toggle };

    select.addEventListener("change", paintHistoryControls);

    refresh.addEventListener("click", () => historyAction(refreshHistoryStatus));

    toggle.addEventListener("click", () => historyAction(async () => {
        const next = !historyEnabled;
        const confirmation = next
            ? "Save future completed text conversations to your signed-in Firebase account? " +
              "Chats may include private information and references to your memories. " +
              "Authorized project administrators can access the cloud text. " +
              "It is not end-to-end encrypted. Screenshots and image data are excluded. " +
              "Avoid entering passwords or API credentials. A new chat will start."
            : "Stop saving new conversations to your account? Existing cloud chats remain available. " +
              "A new temporary chat will start.";
        if (!window.confirm(confirmation)) return;

        const result = await window.nexusChats.setEnabled({
            token: historyToken, enabled: next, confirmed: true
        });
        if (!result?.success) throw new Error(result?.error || "Unable to change chat saving.");
        historyEnabled = result.enabled === true;
        resetChat();
        await refreshHistoryList();
        renderHistoryStatus();
    }));

    open.addEventListener("click", () => historyAction(async () => {
        const id = select.value;
        if (!id) return;
        const isTemporaryChat = !selectedSavedChat && $("messages").children.length > 1;
        if (isTemporaryChat && !window.confirm("Open the saved conversation? The current temporary chat will be replaced.")) {
            return;
        }
        const result = await window.nexusChats.load({ token: historyToken, id });
        if (!result?.success) throw new Error(result?.error || "Unable to open chat.");
        chatId = id;
        selectedSavedChat = true;
        renderSavedConversation(result.messages);
        paintHistoryControls();
        $("messageInput").focus();
    }));

    rename.addEventListener("click", () => historyAction(async () => {
        const id = select.value;
        if (!id) return;
        const title = await askChatTitle(select.selectedOptions[0]?.textContent || "");
        if (title === null) return;
        const trimmed = title.trim();
        if (!trimmed || trimmed.length > 80) throw new Error("Use a title of 1 to 80 characters.");
        const result = await window.nexusChats.rename({ token: historyToken, id, title: trimmed });
        if (!result?.success) throw new Error(result?.error || "Rename failed.");
        await refreshHistoryList();
    }));

    remove.addEventListener("click", () => historyAction(async () => {
        const id = select.value;
        if (!id || !window.confirm("Permanently delete this conversation from your cloud account?")) return;
        const result = await window.nexusChats.remove({ token: historyToken, id, confirmed: true });
        if (!result?.success) {
            // A partial deletion can be retried from the list.
            await refreshHistoryList().catch(() => {});
            throw new Error(result?.error || "Deletion not confirmed. Try again.");
        }
        if (chatId === id) resetChat();
        await refreshHistoryList();
        notify("Conversation deleted.");
    }));

    historyAction(refreshHistoryStatus);
}

async function handleHistorySaveResult(result) {
    if (result?.historySaved === true) {
        selectedSavedChat = true;
        try {
            await refreshHistoryList();
        } catch {
            notify("Chat saved. Refresh history to update the list.");
        }
    } else if (result?.historySaved === false) {
        notify(result.historyNotice || "This reply was not saved.");
    }
}

initializeChatHistoryUI();


// NEXUS_STAGE9E_TASK_PANEL
(function initializeNexusTaskPanel() {
    if (!window.nexusTasks || document.getElementById("nexusTaskDialog")) return;
    const messages = document.getElementById("messages");
    if (!messages?.parentNode) return;

    const make = (tag, text, className) => {
        const node = document.createElement(tag);
        if (text) node.textContent = text;
        if (className) node.className = className;
        return node;
    };
    const button = (text, className) => {
        const el = make("button", text, className);
        el.type = "button";
        return el;
    };

    const toolbar = make("div", "", "nexus-task-toolbar");
    const opener = button("Tasks", "nexus-task-open");
    toolbar.append(opener);
    messages.parentNode.insertBefore(toolbar, messages);

    const modal = make("dialog", "", "nexus-task-dialog");
    modal.id = "nexusTaskDialog";
    const header = make("div", "", "nexus-task-heading");
    const intro = make("div");
    intro.append(make("h2", "Task Center"), make("p", "Plan and execute tasks on this PC."));
    const close = button("Close", "nexus-task-secondary");
    header.append(intro, close);
    const body = make("div", "", "nexus-task-body");
    const label = make("label", "What should NEXUS do?");
    label.htmlFor = "nexusTaskRequest";
    const input = make("textarea", "", "nexus-task-input");
    input.id = "nexusTaskRequest";
    input.maxLength = 600;
    input.rows = 3;
    input.placeholder = "Check my PC memory and open calculator";
    const controls = make("div", "", "nexus-task-controls");
    const planButton = button("Plan task", "nexus-task-primary");
    const runButton = button("Run plan", "nexus-task-primary");
    const cancelButton = button("Cancel task", "nexus-task-danger");
    controls.append(planButton, runButton, cancelButton);
    const status = make("p", "", "nexus-task-status");
    status.setAttribute("role", "status");
    const progress = make("progress", "", "nexus-task-progress");
    progress.max = 100;
    progress.value = 0;
    progress.hidden = true;
    const list = make("ol", "", "nexus-task-steps");
    const output = make("div", "", "nexus-task-results");
    body.append(label, input, controls, status, progress, list, output);
    modal.append(header, body);
    document.body.append(modal);

    const names = {
        "system.summary": "Read PC system information",
        "application.launch": "Launch application",
        "project.syntax-check": "Validate code syntax",
        "research.topic": "Research topic"
    };
    const states = {
        idle: "Ready", planning: "Creating task plan…",
        awaiting_approval: "Plan ready for review", confirming: "Waiting for your approval…",
        running: "Task running", cancelling: "Cancelling…", completed: "Task completed",
        partial: "Task completed with incomplete research", failed: "Task failed",
        timed_out: "Task timed out", cancelled: "Task cancelled", unsupported: "Task not supported yet",
        needs_attention: "Action completed; code requires attention"
    };
    let state = { state: "idle", steps: [] };
    let revision = -1;
    let pending = false;
    let pollTimer = null;
    let epoch = 0;
    let serviceReady = false;

    function showResult(job) {
        const block = make("section", "", "nexus-task-result");
        block.append(make("h3", names[job.action] || "Task result"));
        if (job.status !== "succeeded") {
            block.append(make("p", "Status: " + job.status));
        } else if (job.action === "system.summary") {
            const d = job.result;
            block.append(make("p", "Available memory: " + d.memoryAvailableMB + " MB / " +
                d.memoryTotalMB + " MB"), make("p", "Logical processors: " + d.logicalProcessors));
        } else if (job.action === "application.launch") {
            block.append(make("p", "Windows accepted the launch request for " + job.result.app + "."));
        } else if (job.action === "project.syntax-check") {
            block.append(make("p", job.result.file + " — " +
                (job.result.syntaxValid ? "Syntax valid" : "Syntax check failed")));
        } else if (job.action === "research.topic") {
            const d = job.result;
            block.append(make("p", "Collected " + d.evidence.length +
                " source entries for " + d.topic + ". This is not a complete report."));
            for (const item of d.evidence) {
                const card = make("article", "", "nexus-task-source");
                card.append(make("strong", item.title), make("p", item.excerpt || item.note),
                    make("code", item.url));
                block.append(card);
            }
            if (d.suggestedOfficialReferences?.length) {
                block.append(make("h4", "Suggested official references (links only)"));
                for (const item of d.suggestedOfficialReferences) {
                    block.append(make("p", item.title + " — " + item.url));
                }
            }
            if (d.warnings?.length) {
                block.append(make("h4", "Source warnings"));
                for (const item of d.warnings) block.append(make("p", item));
            }
        }
        return block;
    }

    function paintControls() {
        const active = ["planning", "confirming", "running", "cancelling"].includes(state.state);
        const ready = state.state === "awaiting_approval";
        input.disabled = pending || active || ready;
        planButton.disabled = !serviceReady || pending || active || ready || input.value.trim().length < 3;
        runButton.disabled = !serviceReady || pending || !ready;
        cancelButton.disabled = !serviceReady || pending || !(active || ready) || state.state === "cancelling";
    }

    function paint(result, force = false) {
        if (!result?.success) {
            serviceReady = false;
            state = { state: "idle", steps: [] };
            revision = -1;
            status.textContent = result?.error || "Task service unavailable.";
            progress.hidden = true;
            list.replaceChildren();
            output.replaceChildren();
            paintControls();
            return;
        }
        serviceReady = true;
        state = result;
        if (!force && revision === result.revision) { paintControls(); return; }
        revision = result.revision;
        status.textContent = (states[result.state] || result.state) +
            (result.notice ? " · " + result.notice : "");
        const active = result.state === "running" || result.state === "cancelling";
        progress.hidden = !active || !result.progress;
        if (result.progress) {
            progress.value = result.progress.percent;
            if (active) status.textContent += " · " +
                (names[result.progress.action] || result.progress.action) +
                " · " + result.progress.percent + "%";
        }
        list.replaceChildren();
        for (const step of result.steps || []) {
            list.append(make("li", (names[step.action] || step.action) + (step.value ? " — " + step.value : "")));
        }
        output.replaceChildren();
        for (const job of result.result?.results || []) output.append(showResult(job));
        paintControls();
    }

    function schedulePoll() {
        clearTimeout(pollTimer);
        const active = ["planning", "confirming", "running", "cancelling"].includes(state.state);
        if (modal.open && (active || !serviceReady)) pollTimer = setTimeout(refresh, active ? 800 : 2500);
    }

    async function refresh() {
        if (pending || !modal.open) { schedulePoll(); return; }
        const marker = epoch;
        pending = true;
        paintControls();
        try {
            const result = await window.nexusTasks.status();
            if (marker === epoch && modal.open) paint(result);
        } catch {
            if (marker === epoch && modal.open) paint({ success: false });
        } finally {
            pending = false;
            paintControls();
            schedulePoll();
        }
    }

    async function action(fn) {
        if (pending) return;
        const marker = epoch;
        pending = true;
        paintControls();
        try {
            const result = await fn();
            if (marker === epoch && modal.open) paint(result, true);
        } catch {
            if (marker === epoch && modal.open) paint({ success: false });
        } finally {
            pending = false;
            paintControls();
            schedulePoll();
        }
    }

    opener.addEventListener("click", () => {
        if (modal.open) return;
        epoch++;
        revision = -1;
        serviceReady = false;
        state = { state: "idle", steps: [] };
        status.textContent = "Connecting to task service…";
        output.replaceChildren();
        list.replaceChildren();
        modal.showModal();
        paintControls();
        void refresh();
    });
    document.addEventListener("nexus-task-from-chat", event => {
        if (typeof event.detail !== "string" || event.detail.length > 600) {
            notify("Use a task request of up to 600 characters."); return;
        }
        opener.click();
        if (!input.disabled) { input.value = event.detail; paintControls(); }
        else if (state.state === "idle") { input.value = event.detail; paintControls(); }
        else notify("Finish or cancel the existing task first.");
    });
    close.addEventListener("click", () => modal.close());
    modal.addEventListener("close", () => {
        epoch++;
        clearTimeout(pollTimer);
    });
    input.addEventListener("input", paintControls);
    planButton.addEventListener("click", () => action(() => window.nexusTasks.plan(input.value.trim())));
    runButton.addEventListener("click", () => action(() => window.nexusTasks.run(state.id)));
    cancelButton.addEventListener("click", () => action(() => window.nexusTasks.cancel(state.id)));
})();


// NEXUS Mobile Connect 1.0
;(()=>{
 const bar=document.querySelector('.nexus-task-toolbar')||document.getElementById('messages')?.parentElement
 if(!bar||!window.nexusMobile)return
 const make=(tag,t)=>{const el=document.createElement(tag);if(t)el.textContent=t;return el}
 const button=t=>{const b=make('button',t);b.type='button';b.className='nexus-task-open';return b}
 const open=button('Mobile Connect'),dlg=make('dialog'),close=button('Close'),pair=button('Show QR'),drop=button('Revoke phone')
 dlg.className='nexus-task-dialog nxmobile';const header=make('div'),body=make('div'),status=make('p'),qr=make('img')
 header.className='nexus-task-heading';body.className='nexus-task-body';qr.alt='Pair this PC with a phone'
 header.append(make('h2','Mobile Connect'),close);body.append(status,qr,pair,drop)
 dlg.append(header,body);bar.prepend(open);document.body.append(dlg)
 let timer,busy=false
 async function refresh(action){
 if(busy)return;busy=true;pair.disabled=drop.disabled=true;clearTimeout(timer)
 try{
 const r=await window.nexusMobile[action]()
 qr.hidden=!r.qr;if(r.qr)qr.src=r.qr;else qr.removeAttribute('src')
 pair.hidden=!['idle','error'].includes(r.phase);drop.hidden=!pair.hidden
 drop.textContent=r.phase==='connected'?'Revoke phone':'Cancel pairing'
 status.textContent=r.phase==='waiting'?'Scan with your phone camera and sign in with the same Google account. QR expires in '+Math.max(0,Math.ceil((r.until-Date.now())/1000))+' seconds.':
 r.phase==='checking'?'Compare the verification numbers.':r.phase==='connected'?'One phone connected until '+new Date(r.until).toLocaleTimeString()+'. '+(r.trustedRoutine?'Routine actions allowed. ':'Task review enabled. ')+'Keep NEXUS open.':r.notice
 }catch{status.textContent='Mobile service unavailable.'}
 finally{busy=false;pair.disabled=drop.disabled=false;if(dlg.open)timer=setTimeout(()=>refresh('status'),1500)}
 }
 open.onclick=()=>{qr.hidden=drop.hidden=pair.hidden=true;dlg.showModal();refresh('status')}
 close.onclick=()=>dlg.close();dlg.onclose=()=>{clearTimeout(timer);qr.removeAttribute('src')}
 pair.onclick=()=>refresh('pair');drop.onclick=()=>refresh('revoke')
})();
