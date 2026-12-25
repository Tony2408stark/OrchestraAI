const path = require('path');
const fs = require('fs');
const {
  app,
  BrowserWindow,
  ipcMain,
  session,
  shell,
  clipboard,
  dialog,
  safeStorage
} = require('electron');

const lmstudio = require('./router/lmstudio');
const ollama = require('./router/ollama');
const sharedRouter = require('./router/shared');
const builtinRouter = require('./router/builtin');
const freeApi = require('./router/free-api');
const { KeyStore } = require('./router/keystore');
const { HistoryStore } = require('./router/history');

const TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.markdown', '.json', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
  '.py', '.html', '.htm', '.css', '.scss', '.xml', '.yaml', '.yml', '.toml', '.ini',
  '.csv', '.tsv', '.sql', '.sh', '.bat', '.cmd', '.ps1', '.c', '.cpp', '.h', '.hpp',
  '.java', '.kt', '.go', '.rs', '.rb', '.php', '.log', '.gitignore'
]);
const MAX_INLINE_TEXT_BYTES = 120 * 1024; // 120 KB cap for inline text context

// Strict allowlist of user-selected/dropped file paths to prevent arbitrary IPC file reads
const allowedAttachmentPaths = new Set();

function normalizeSafeFilePath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return '';
  try {
    const resolved = path.resolve(rawPath);
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return '';
    return resolved;
  } catch {
    return '';
  }
}

function readAttachedFileMeta(filePath, registerAllowed = false) {
  try {
    const resolved = normalizeSafeFilePath(filePath);
    if (!resolved) return null;
    if (registerAllowed) {
      allowedAttachmentPaths.add(resolved);
    } else if (!allowedAttachmentPaths.has(resolved)) {
      return null;
    }
    const stat = fs.statSync(resolved);
    const name = path.basename(resolved);
    const ext = path.extname(name).toLowerCase();
    const isText = TEXT_EXTENSIONS.has(ext);
    let textContent = '';
    const inlineTooLarge = isText && stat.size > MAX_INLINE_TEXT_BYTES;
    if (isText && !inlineTooLarge) {
      textContent = fs.readFileSync(resolved, 'utf8');
    }
    return {
      path: resolved,
      name,
      size: stat.size,
      ext,
      isText,
      inlineTooLarge,
      textContent
    };
  } catch {
    return null;
  }
}

let mainWindow = null;
let historyStore = null;
let keyStore = null;
const configuredSessions = new WeakSet();

function configureSessionPermissions(targetSession) {
  if (!targetSession || configuredSessions.has(targetSession)) return;
  configuredSessions.add(targetSession);

  // Security: Deny camera, microphone, geolocation, notifications, MIDI, USB, etc. by default
  const ALLOWED_SAFE_PERMISSIONS = new Set(['clipboard-sanitized-write']);
  if (typeof targetSession.setPermissionRequestHandler === 'function') {
    targetSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(ALLOWED_SAFE_PERMISSIONS.has(permission));
    });
  }
  if (typeof targetSession.setPermissionCheckHandler === 'function') {
    targetSession.setPermissionCheckHandler((_wc, permission) => {
      return ALLOWED_SAFE_PERMISSIONS.has(permission);
    });
  }
}

function assertTrustedSender(event) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    throw new Error('Unauthorized IPC sender: main window unavailable.');
  }
  const sender = event?.sender;
  const frameUrl = String(event?.senderFrame?.url || '');
  if (!sender || sender.id !== mainWindow.webContents.id || (frameUrl && !frameUrl.startsWith('file://'))) {
    throw new Error('Unauthorized IPC sender.');
  }
}

function handleTrusted(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    assertTrustedSender(event);
    return handler(event, ...args);
  });
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#060c0f',
    title: 'OrchestraAI v6.1.0 — Public Edition',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      sandbox: true,
      spellcheck: false
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url && /^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers() {
  handleTrusted('orchestra:decorate-prompt', (_event, payload) => {
    const { prompt, effort, inlineFiles, options } = payload || {};
    return sharedRouter.decorateTaskPrompt(prompt, effort, inlineFiles, options);
  });

  handleTrusted('orchestra:build-synthesis-prompt', (_event, payload) => {
    return sharedRouter.buildSynthesisPrompt(payload || {});
  });

  // File Picker & Drag-and-Drop Attachment Reader
  handleTrusted('orchestra:pick-files', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Attach Text/Code Files to Prompt',
      properties: ['openFile', 'multiSelections']
    });
    if (res.canceled || !Array.isArray(res.filePaths)) {
      return { ok: true, files: [] };
    }
    const files = res.filePaths.map((fp) => readAttachedFileMeta(fp, true)).filter(Boolean);
    return { ok: true, files };
  });

  handleTrusted('orchestra:read-files-meta', (_event, filePaths) => {
    const list = (Array.isArray(filePaths) ? filePaths : []).slice(0, 20);
    const files = list.map((fp) => readAttachedFileMeta(fp, true)).filter(Boolean);
    return { ok: true, files };
  });

  // Local Router & Worker IPC (LM Studio / Ollama / Built-in Planner)
  handleTrusted('orchestra:lmstudio-list-models', async (_event, baseUrl) => lmstudio.listModels(baseUrl));
  handleTrusted('orchestra:lmstudio-test', async (_event, payload) => lmstudio.testConnection(payload || {}));
  handleTrusted('orchestra:lmstudio-route', async (_event, payload) => lmstudio.routePrompt(payload || {}));
  handleTrusted('orchestra:lmstudio-synthesize', async (_event, payload) => lmstudio.synthesizeLocal(payload || {}));
  handleTrusted('orchestra:lmstudio-execute', async (_event, payload) => lmstudio.executeTask(payload || {}));

  handleTrusted('orchestra:ollama-list-models', async (_event, baseUrl) => ollama.listModels(baseUrl));
  handleTrusted('orchestra:ollama-test', async (_event, payload) => ollama.testConnection(payload || {}));
  handleTrusted('orchestra:ollama-route', async (_event, payload) => ollama.routePrompt(payload || {}));
  handleTrusted('orchestra:ollama-synthesize', async (_event, payload) => ollama.synthesizeLocal(payload || {}));
  handleTrusted('orchestra:ollama-execute', async (_event, payload) => ollama.executeTask(payload || {}));
  handleTrusted('orchestra:builtin-route', (_event, payload) => builtinRouter.routePromptBuiltin(payload || {}));

  handleTrusted('orchestra:abort-local', async () => {
    const lmAborted = lmstudio.abortActiveRequests();
    const ollamaAborted = ollama.abortActiveRequests();
    const freeApiAborted = freeApi.abortActiveRequests();
    return { ok: true, aborted: lmAborted + ollamaAborted + freeApiAborted };
  });

  handleTrusted('orchestra:copy-text', (_event, text) => {
    clipboard.writeText(String(text || ''));
    return { ok: true };
  });

  handleTrusted('orchestra:export-report', async (_event, payload) => {
    const { content, defaultFileName } = payload || {};
    const isHtml = String(defaultFileName || '').toLowerCase().endsWith('.html');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: isHtml ? 'Export Presentation Slides (HTML)' : 'Export Synthesized Report',
      defaultPath: defaultFileName || 'orchestra-report.md',
      filters: isHtml
        ? [
            { name: 'HTML Presentation', extensions: ['html'] },
            { name: 'Markdown', extensions: ['md'] }
          ]
        : [
            { name: 'Markdown', extensions: ['md'] },
            { name: 'HTML Presentation', extensions: ['html'] },
            { name: 'Text File', extensions: ['txt'] }
          ]
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    fs.writeFileSync(result.filePath, String(content || ''), 'utf8');
    return { ok: true, filePath: result.filePath };
  });

  // Free API Hub IPC (Encrypted local keys via OS safeStorage / DPAPI)
  handleTrusted('orchestra:freeapi-catalog', () => {
    const providers = freeApi.FREE_API_PROVIDERS.map((p) => {
      const saved = keyStore.getPublicStatus(p.id);
      return {
        ...p,
        configured: saved.configured,
        maskedKey: saved.maskedKey,
        encrypted: saved.encrypted,
        baseUrl: saved.baseUrl || p.defaultBaseUrl,
        model: saved.model || p.defaultModel
      };
    });
    return { ok: true, providers };
  });

  handleTrusted('orchestra:freeapi-save-config', (_event, payload) => {
    const { providerId, apiKey, baseUrl, model, keepExistingKey } = payload || {};
    if (!freeApi.getProviderMeta(providerId)) return { ok: false, error: `Unknown provider: ${providerId}` };
    const status = keyStore.saveProviderConfig(providerId, { apiKey, baseUrl, model, keepExistingKey });
    return { ok: true, status };
  });

  handleTrusted('orchestra:freeapi-clear-key', (_event, providerId) => {
    if (!freeApi.getProviderMeta(providerId)) return { ok: false, error: `Unknown provider: ${providerId}` };
    const status = keyStore.clearProviderKey(providerId);
    return { ok: true, status };
  });

  handleTrusted('orchestra:freeapi-list-models', async (_event, providerId) => {
    const cfg = keyStore.getProviderConfig(providerId);
    return freeApi.listProviderModels({ providerId, apiKey: cfg.apiKey, baseUrl: cfg.baseUrl });
  });

  handleTrusted('orchestra:freeapi-test', async (_event, payload) => {
    const { providerId, model, baseUrl } = payload || {};
    const cfg = keyStore.getProviderConfig(providerId);
    return freeApi.testProvider({
      providerId,
      apiKey: cfg.apiKey,
      baseUrl: baseUrl || cfg.baseUrl,
      model: model || cfg.model
    });
  });

  handleTrusted('orchestra:freeapi-route', async (_event, payload) => {
    const { providerId, masterPrompt, enabledProviders, defaultEffort, timeoutMs } = payload || {};
    const cfg = keyStore.getProviderConfig(providerId);
    return freeApi.routePrompt({
      providerId,
      apiKey: cfg.apiKey,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      masterPrompt,
      enabledProviders,
      defaultEffort,
      timeoutMs
    });
  });

  handleTrusted('orchestra:freeapi-execute', async (_event, payload) => {
    const { providerId, prompt, effort, timeoutMs } = payload || {};
    const cfg = keyStore.getProviderConfig(providerId);
    return freeApi.executeTask({
      providerId,
      apiKey: cfg.apiKey,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      prompt,
      effort,
      timeoutMs
    });
  });

  handleTrusted('orchestra:freeapi-audit', async (_event, payload) => {
    const { providerId, masterPrompt, outputs, timeoutMs } = payload || {};
    const cfg = keyStore.getProviderConfig(providerId);
    return freeApi.runAuditPass({
      providerId,
      apiKey: cfg.apiKey,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      masterPrompt,
      outputs,
      timeoutMs
    });
  });

  handleTrusted('orchestra:freeapi-synthesize', async (_event, payload) => {
    const { providerId, masterPrompt, planSummary, synthesisInstructions, outputs, auditCritique, effort, outputMode, timeoutMs } = payload || {};
    const cfg = keyStore.getProviderConfig(providerId);
    return freeApi.synthesizeFreeApi({
      providerId,
      apiKey: cfg.apiKey,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      masterPrompt,
      planSummary,
      synthesisInstructions,
      outputs,
      auditCritique,
      effort,
      outputMode,
      timeoutMs
    });
  });

  // Run History IPC
  handleTrusted('orchestra:history-list', () => historyStore.list());
  handleTrusted('orchestra:history-save', (_event, entry) => historyStore.save(entry));
  handleTrusted('orchestra:history-delete', (_event, id) => historyStore.remove(id));
  handleTrusted('orchestra:history-clear', () => historyStore.clear());
}

// Single-instance lock so two OrchestraAI windows never race on history or key files
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    const userDataDir = app.getPath('userData');
    historyStore = new HistoryStore(path.join(userDataDir, 'orchestra-history.json'));
    keyStore = new KeyStore(path.join(userDataDir, 'orchestra-api-keys.json'), safeStorage);

    configureSessionPermissions(session.defaultSession);
    registerIpcHandlers();
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
