(() => {
  'use strict';

  const {
    loadJsonStorage,
    readStorage,
    writeStorage,
    formatBytes,
    resetRunOutputState,
    sanitizeResultsArray
  } = window.OrchestraState;

  const {
    escapeHtml,
    renderInlineMarkdown,
    renderMarkdown,
    buildHtmlSlideDeck
  } = window.OrchestraMarkdown;

  const { createHistoryController } = window.OrchestraHistory;
  const { createCopyPasteNodeControls } = window.OrchestraCopyPaste;
  const { createFreeApiController } = window.OrchestraFreeApi;

  const BACKEND_CONFIG = {
    lmstudio: {
      name: 'LM Studio',
      localSynthLabel: 'Local LM Studio',
      subtitle: 'LM Studio MoA Pipeline',
      cardLabel: 'LM Studio Router',
      modelLabel: 'Loaded Model',
      defaultUrl: 'http://127.0.0.1:1234/v1',
      storageKey: 'orchestra_lmstudio_url',
      emptyHint: 'LM Studio is reachable, but no chat model is loaded. Load a model in LM Studio first.',
      emptyOption: 'Load a model in LM Studio',
      offlineHint: 'Start the Local Server in LM Studio (Developer tab).'
    },
    ollama: {
      name: 'Ollama',
      localSynthLabel: 'Local Ollama',
      subtitle: 'Ollama MoA Pipeline',
      cardLabel: 'Local Ollama Router',
      modelLabel: 'Router / Local Model',
      defaultUrl: 'http://127.0.0.1:11434',
      storageKey: 'orchestra_ollama_url',
      emptyHint: 'Ollama is running, but no models are installed yet.',
      emptyOption: 'Run: ollama pull qwen2.5:7b',
      offlineHint: 'Start Ollama locally on port 11434.'
    },
    freeapi: {
      name: 'Free API',
      localSynthLabel: 'Local Router Model',
      subtitle: 'Hybrid Free API + Web MoA Pipeline',
      cardLabel: 'Free API Router',
      modelLabel: 'Free API Provider',
      defaultUrl: '',
      storageKey: 'orchestra_freeapi_unused',
      emptyHint: '',
      emptyOption: '',
      offlineHint: ''
    },
    nolocal: {
      name: 'Built-in Planner',
      localSynthLabel: 'Best Web AI (Auto)',
      subtitle: 'Zero-Model MoA Pipeline',
      cardLabel: 'Smart Router (No Local AI)',
      modelLabel: 'Zero-Model Planner',
      defaultUrl: '',
      storageKey: 'orchestra_nolocal_unused',
      emptyHint: '',
      emptyOption: '',
      offlineHint: ''
    }
  };

  const PROMPT_PRESETS = {
    architecture:
      'Design a production-ready architecture for [describe your app/system]. Cover component boundaries, data storage, failure modes, security trade-offs, and a phased implementation plan.',
    audit:
      'Perform a senior-level code audit on the attached/pasted code. Identify real bugs, race conditions, security flaws, and performance bottlenecks, then propose concrete fixes ranked by priority.',
    compare:
      'Compare [Option A] vs [Option B] vs [Option C] for [your specific use case and constraints]. Evaluate cost, developer experience, ecosystem maturity, edge cases, and recommend one clear winner.',
    debug:
      'Diagnose the root cause of this issue, list the top 3 hypotheses ordered by likelihood, and provide step-by-step verification commands and a permanent fix.'
  };

  const OUTPUT_MODES = {
    report: {
      label: 'Standard Report',
      synthDirective: ''
    },
    paper: {
      label: 'Research Paper',
      synthDirective:
        'Format the final synthesis as a formal academic research paper in Markdown with: Title, Abstract, Keywords, 1. Introduction, 2. Background, 3. Methodology & Analysis, 4. Discussion & Limitations, and 5. Conclusion. Only cite sources, standards, or papers explicitly provided in the user prompt or verified in specialist outputs; otherwise write [Citation needed] and NEVER invent references or DOIs.'
    },
    slides: {
      label: 'Slide Deck (HTML)',
      synthDirective:
        'Format the final synthesis as a clean, presentation-ready 10-to-12 slide deck in Markdown. Use a top-level # Deck Title, then make EVERY slide start with a ## Slide N: Title heading, followed by 3–5 concise high-impact bullet points, a key stat or comparison table where useful, and a brief **Speaker Notes:** line at the bottom of each slide.'
    },
    visuals: {
      label: 'Image / Visual Pack',
      synthDirective:
        'Structure the final synthesis as a complete Visual & Diagram Pack: include (1) a concise executive concept overview, (2) 4–6 detailed, copy-paste-ready AI image generation prompts (tuned for Midjourney / Flux / Gemini Imagen / Grok Imagine) specifying composition, lighting, technical callouts, and aspect ratio, plus (3) clean text/Mermaid architecture diagram specs.'
    }
  };

  const STORAGE_KEYS = {
    backend: 'orchestra_router_backend',
    strategy: 'orchestra_dispatch_strategy',
    executionMode: 'orchestra_execution_mode',
    effort: 'orchestra_effort_budget',
    synthesizer: 'orchestra_synthesizer',
    autoFailover: 'orchestra_auto_failover',
    timeoutSec: 'orchestra_timeout_sec',
    enabledProviders: 'orchestra_enabled_providers',
    nolocalMode: 'orchestra_nolocal_mode',
    routerFallback: 'orchestra_router_fallback',
    routerTimeoutSec: 'orchestra_router_timeout_sec_v2',
    outputMode: 'orchestra_output_mode',
    localWorker: 'orchestra_local_worker',
    freeApiRouter: 'orchestra_freeapi_router_v1',
    auditPass: 'orchestra_audit_pass_v1',
    auditorChoice: 'orchestra_auditor_choice_v1',
    theme: 'orchestra_ui_theme_v1'
  };


  function loadStoredUrl(backend) {
    const cfg = BACKEND_CONFIG[backend];
    return readStorage(cfg.storageKey, cfg.defaultUrl);
  }

  function loadStoredEnabledProviders() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.enabledProviders);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  const state = {
    adapters: [],
    adapterMap: {},
    enabled: {},
    status: {},
    connStatus: {},
    loading: {},
    attachedFiles: [], // [{ path, name, size, ext, isText, textContent }]
    activeView: 'orchestrator',
    dispatchStrategy: readStorage(STORAGE_KEYS.strategy, 'moa') === 'broadcast' ? 'broadcast' : 'moa',
    executionMode: readStorage(STORAGE_KEYS.executionMode, 'review') === 'auto' ? 'auto' : 'review',
    effortBudget: ['auto', 'low', 'medium', 'high'].includes(readStorage(STORAGE_KEYS.effort, 'auto'))
      ? readStorage(STORAGE_KEYS.effort, 'auto')
      : 'auto',
    outputMode: ['report', 'paper', 'slides', 'visuals'].includes(readStorage(STORAGE_KEYS.outputMode, 'report'))
      ? readStorage(STORAGE_KEYS.outputMode, 'report')
      : 'report',
    routerBackend: ['lmstudio', 'ollama', 'freeapi', 'nolocal'].includes(readStorage(STORAGE_KEYS.backend, 'lmstudio'))
      ? readStorage(STORAGE_KEYS.backend, 'lmstudio')
      : 'lmstudio',
    nolocalMode: readStorage(STORAGE_KEYS.nolocalMode, 'builtin') || 'builtin',
    routerFallback: readStorage(STORAGE_KEYS.routerFallback, 'true') !== 'false',
    localWorker: readStorage(STORAGE_KEYS.localWorker, 'true') !== 'false',
    routerTimeoutSec: Math.min(300, Math.max(15, Number(readStorage(STORAGE_KEYS.routerTimeoutSec, '120')) || 120)),
    skipLocalRequested: false,
    autoFailover: readStorage(STORAGE_KEYS.autoFailover, 'true') !== 'false',
    timeoutSec: Math.min(600, Math.max(30, Number(readStorage(STORAGE_KEYS.timeoutSec, '120')) || 120)),
    routerHealth: { ok: false, model: '', baseUrl: '', latencyMs: null, error: '' },
    isProbing: false,
    probeInterval: null,
    activityLog: [],
    historyItems: [],
    isBusy: false,
    isAwaitingReview: false,
    runId: 0,
    currentRunRecordId: null,
    elapsedTimer: null,
    runStartedAt: 0,
    currentMasterPrompt: '',
    currentPlan: null,
    results: [],
    finalReportMarkdown: '',
    finalSynthLabel: '',
    showRawReport: false,
    freeApiProviders: [],
    freeApiMap: {},
    freeApiRouter: readStorage(STORAGE_KEYS.freeApiRouter, 'api_groq') || 'api_groq',
    auditPass: readStorage(STORAGE_KEYS.auditPass, 'false') === 'true',
    auditorChoice: readStorage(STORAGE_KEYS.auditorChoice, 'auto') || 'auto',
    lastAuditCritique: '',
    uiTheme: ['obsidian', 'helios', 'daylight'].includes(readStorage(STORAGE_KEYS.theme, 'obsidian')) ? readStorage(STORAGE_KEYS.theme, 'obsidian') : 'obsidian'
  };

  const el = {
    brandSubtitle: document.getElementById('brand-subtitle'),
    routerCardLabel: document.getElementById('router-card-label'),
    routerDot: document.getElementById('router-dot'),
    routerStatusText: document.getElementById('router-status-text'),
    refreshRouterBtn: document.getElementById('refresh-router-btn'),
    backendLmstudioBtn: document.getElementById('backend-lmstudio-btn'),
    backendOllamaBtn: document.getElementById('backend-ollama-btn'),
    backendFreeapiBtn: document.getElementById('backend-freeapi-btn'),
    backendNolocalBtn: document.getElementById('backend-nolocal-btn'),
    freeapiRouterFields: document.getElementById('freeapi-router-fields'),
    freeapiRouterSelect: document.getElementById('freeapi-router-select'),
    openFreeapiHubBtn: document.getElementById('open-freeapi-hub-btn'),
    auditPassCheckbox: document.getElementById('audit-pass-checkbox'),
    auditorSelectWrap: document.getElementById('auditor-select-wrap'),
    auditorSelect: document.getElementById('auditor-select'),
    localRouterFields: document.getElementById('local-router-fields'),
    nolocalRouterFields: document.getElementById('nolocal-router-fields'),
    nolocalModeSelect: document.getElementById('nolocal-mode-select'),
    routerFallbackCheckbox: document.getElementById('router-fallback-checkbox'),
    localWorkerCheckbox: document.getElementById('local-worker-checkbox'),
    routerTimeoutInput: document.getElementById('router-timeout-input'),
    skipLocalBtn: document.getElementById('skip-local-btn'),
    routerUrlInput: document.getElementById('router-url-input'),
    routerModelLabel: document.getElementById('router-model-label'),
    routerModelSelect: document.getElementById('router-model-select'),
    routerErrorHint: document.getElementById('router-error-hint'),
    composerSubtitle: document.getElementById('composer-subtitle'),
    composerDropzone: document.getElementById('composer-dropzone'),
    synthesizerSelect: document.getElementById('synthesizer-select'),
    synthLocalOption: document.getElementById('synth-local-option'),
    timeoutSecInput: document.getElementById('timeout-sec-input'),
    autofailoverCheckbox: document.getElementById('autofailover-checkbox'),
    enabledCountBadge: document.getElementById('enabled-count-badge'),
    sidebarFooterNote: document.getElementById('sidebar-footer-note'),
    providerList: document.getElementById('provider-list'),
    navOrchestratorBtn: document.getElementById('nav-orchestrator-btn'),
    navFreeapiBtn: document.getElementById('nav-freeapi-btn'),
    freeapiCountBadge: document.getElementById('freeapi-count-badge'),
    navHistoryBtn: document.getElementById('nav-history-btn'),
    historyCountBadge: document.getElementById('history-count-badge'),
    viewOrchestrator: document.getElementById('view-orchestrator'),
    viewFreeapi: document.getElementById('view-freeapi'),
    freeapiGrid: document.getElementById('freeapi-grid'),
    viewHistory: document.getElementById('view-history'),
    historySearchInput: document.getElementById('history-search-input'),
    historyClearBtn: document.getElementById('history-clear-btn'),
    historyList: document.getElementById('history-list'),
    pipelineDot: document.getElementById('pipeline-dot'),
    pipelineStatusText: document.getElementById('pipeline-status-text'),
    pipelineElapsed: document.getElementById('pipeline-elapsed'),
    themeObsidianBtn: document.getElementById('theme-obsidian-btn'),
    themeHeliosBtn: document.getElementById('theme-helios-btn'),
    themeDaylightBtn: document.getElementById('theme-daylight-btn'),
    strategyMoaBtn: document.getElementById('strategy-moa-btn'),
    strategyBroadcastBtn: document.getElementById('strategy-broadcast-btn'),
    executionModeGroup: document.getElementById('execution-mode-group'),
    modeAutorunBtn: document.getElementById('mode-autorun-btn'),
    modeReviewBtn: document.getElementById('mode-review-btn'),
    effortAutoBtn: document.getElementById('effort-auto-btn'),
    effortLowBtn: document.getElementById('effort-low-btn'),
    effortMediumBtn: document.getElementById('effort-medium-btn'),
    effortHighBtn: document.getElementById('effort-high-btn'),
    outputReportBtn: document.getElementById('output-report-btn'),
    outputPaperBtn: document.getElementById('output-paper-btn'),
    outputSlidesBtn: document.getElementById('output-slides-btn'),
    outputVisualsBtn: document.getElementById('output-visuals-btn'),
    exportSlidesBtn: document.getElementById('export-slides-btn'),
    masterPromptInput: document.getElementById('master-prompt-input'),
    attachmentsStrip: document.getElementById('attachments-strip'),
    attachFilesBtn: document.getElementById('attach-files-btn'),
    clearBtn: document.getElementById('clear-btn'),
    cancelRunBtn: document.getElementById('cancel-run-btn'),
    orchestrateBtn: document.getElementById('orchestrate-btn'),
    globalAlert: document.getElementById('global-alert'),
    monitorSummaryBadge: document.getElementById('monitor-summary-badge'),
    monitorTestRouterBtn: document.getElementById('monitor-test-router-btn'),
    monitorCheckAllBtn: document.getElementById('monitor-check-all-btn'),
    monitorRouterDot: document.getElementById('monitor-router-dot'),
    monitorRouterName: document.getElementById('monitor-router-name'),
    monitorRouterDetail: document.getElementById('monitor-router-detail'),
    monitorRouterLatency: document.getElementById('monitor-router-latency'),
    monitorAgentsGrid: document.getElementById('monitor-agents-grid'),
    monitorLog: document.getElementById('monitor-log'),
    monitorLogDrawer: document.getElementById('monitor-log-drawer'),
    monitorLiveTicker: document.getElementById('monitor-live-ticker'),
    toggleLogDrawerBtn: document.getElementById('toggle-log-drawer-btn'),
    flowchartCanvas: document.getElementById('flowchart-canvas'),
    flowchartSvg: document.getElementById('flowchart-svg'),
    flowInputNode: document.getElementById('flow-input-node'),
    flowSynthNode: document.getElementById('flow-synth-node'),
    planCard: document.getElementById('plan-card'),
    planSummaryText: document.getElementById('plan-summary-text'),
    planSynthBadge: document.getElementById('plan-synth-badge'),
    flowInputPreview: document.getElementById('flow-input-preview'),
    flowFilesBadge: document.getElementById('flow-files-badge'),
    flowSynthSelect: document.getElementById('flow-synth-select'),
    addNodeBtn: document.getElementById('add-node-btn'),
    editPlanBtn: document.getElementById('edit-plan-btn'),
    cancelPlanBtn: document.getElementById('cancel-plan-btn'),
    dispatchPlanBtn: document.getElementById('dispatch-plan-btn'),
    planTasksContainer: document.getElementById('plan-tasks-container'),
    reportCard: document.getElementById('report-card'),
    reportSynthBadge: document.getElementById('report-synth-badge'),
    toggleRawReportBtn: document.getElementById('toggle-raw-report-btn'),
    exportReportBtn: document.getElementById('export-report-btn'),
    copyReportBtn: document.getElementById('copy-report-btn'),
    reportRendered: document.getElementById('report-rendered'),
    reportRaw: document.getElementById('report-raw'),
    responsesCard: document.getElementById('responses-card'),
    responsesSummaryBadge: document.getElementById('responses-summary-badge'),
    resynthesizeBtn: document.getElementById('resynthesize-btn'),
    responsesAccordionList: document.getElementById('responses-accordion-list')
  };

  /* --------------------------------------------------------------------------
   * Attachments Management
   * ------------------------------------------------------------------------ */
  function renderAttachments() {
    el.attachmentsStrip.innerHTML = '';
    if (state.attachedFiles.length === 0) {
      el.attachmentsStrip.classList.add('hidden');
      return;
    }
    el.attachmentsStrip.classList.remove('hidden');

    state.attachedFiles.forEach((file, idx) => {
      const chip = document.createElement('span');
      chip.className = 'file-chip';
      chip.title = file.path;

      const name = document.createElement('span');
      name.textContent = file.name;
      const size = document.createElement('span');
      size.className = 'file-chip-size';
      size.textContent = formatBytes(file.size);

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'file-chip-remove';
      rm.textContent = '×';
      rm.title = `Remove ${file.name}`;
      rm.addEventListener('click', () => {
        state.attachedFiles.splice(idx, 1);
        renderAttachments();
      });

      chip.append(name, size, rm);
      el.attachmentsStrip.appendChild(chip);
    });
  }

  function addAttachedFiles(files) {
    const existingPaths = new Set(state.attachedFiles.map((f) => f.path));
    for (const f of files || []) {
      if (f && f.path && !existingPaths.has(f.path)) {
        state.attachedFiles.push(f);
        existingPaths.add(f.path);
      }
    }
    renderAttachments();
  }

  /* --------------------------------------------------------------------------
   * UI State & Monitoring Helpers
   * ------------------------------------------------------------------------ */
  function addActivityLog(message, level = 'info') {
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    state.activityLog.unshift({ time, message, level });
    if (state.activityLog.length > 30) state.activityLog.length = 30;
    if (el.monitorLiveTicker) {
      el.monitorLiveTicker.textContent = `${time} — ${message}`;
      el.monitorLiveTicker.className = `monitor-live-ticker log-${level}`;
    }
    if (!el.monitorLog) return;
    el.monitorLog.innerHTML = '';
    for (const entry of state.activityLog) {
      const row = document.createElement('div');
      row.className = 'log-entry';
      const ts = document.createElement('span');
      ts.className = 'log-time';
      ts.textContent = entry.time;
      const msg = document.createElement('span');
      msg.className = `log-${entry.level}`;
      msg.textContent = entry.message;
      row.append(ts, msg);
      el.monitorLog.appendChild(row);
    }
  }

  function connDotClass(connState) {
    switch (connState) {
      case 'ready': return 'status-online';
      case 'rate-limited': return 'status-rate-limited';
      case 'needs-login':
      case 'guest': return 'status-running';
      case 'loading': return 'status-checking';
      default: return 'status-idle';
    }
  }

  function getActiveBackendConfig() {
    return BACKEND_CONFIG[state.routerBackend] || BACKEND_CONFIG.lmstudio;
  }

  function updateRouterMonitor() {
    const cfg = getActiveBackendConfig();
    const h = state.routerHealth;
    el.monitorTestRouterBtn.textContent = `Test ${cfg.name}`;
    el.monitorRouterName.textContent = cfg.name;

    if (h.ok && h.model) {
      el.monitorRouterDot.className = 'status-dot status-online';
      el.monitorRouterDetail.textContent = `${h.model} @ ${h.baseUrl}`;
      el.monitorRouterLatency.className = 'pill pill-done';
      el.monitorRouterLatency.textContent = h.latencyMs != null ? `${h.latencyMs} ms` : 'Online';
    } else if (h.ok && !h.model) {
      el.monitorRouterDot.className = 'status-dot status-running';
      el.monitorRouterDetail.textContent = `Server online, no model loaded @ ${h.baseUrl}`;
      el.monitorRouterLatency.className = 'pill pill-running';
      el.monitorRouterLatency.textContent = 'No model';
    } else {
      el.monitorRouterDot.className = 'status-dot status-offline';
      el.monitorRouterDetail.textContent = h.error || `${cfg.name} offline`;
      el.monitorRouterLatency.className = 'pill pill-failed';
      el.monitorRouterLatency.textContent = 'Offline';
    }
  }

  function syncPublicAdaptersFromCatalog() {
    const manualWorker = {
      id: 'manual',
      name: 'Copy/Paste Assisted',
      shortName: 'Copy/Paste',
      accent: '#94a3b8',
      isManual: true
    };
    const apiList = (state.freeApiProviders || []).map((p) => ({
      id: p.id,
      name: p.name,
      shortName: p.shortName || p.name,
      accent: p.accent || '#6366f1',
      isFreeApi: true,
      configured: Boolean(p.configured),
      model: p.model || p.defaultModel || ''
    }));
    state.adapters = [...apiList, manualWorker];
    state.adapterMap = Object.fromEntries(state.adapters.map((a) => [a.id, a]));
    state.adapterMap.local = getLocalWorkerDescriptor();

    for (const a of state.adapters) {
      if (a.isFreeApi) {
        state.connStatus[a.id] = a.configured
          ? { state: 'ready', label: 'Ready', detail: a.model || 'Configured' }
          : { state: 'offline', label: 'Add Key', detail: 'Click to configure in Free APIs tab' };
      } else if (a.isManual) {
        state.connStatus[a.id] = { state: 'ready', label: 'Manual', detail: 'Copy/Paste Assisted Mode' };
      }
    }
  }

  function renderConnectionIndicators() {
    el.monitorAgentsGrid.innerHTML = '';
    let readyCount = 0;

    for (const adapter of state.adapters) {
      const info = state.connStatus[adapter.id] || { state: 'offline', label: 'Offline', detail: '' };
      if (info.state === 'ready') readyCount += 1;

      const sideBadge = document.getElementById(`conn-status-${adapter.id}`);
      if (sideBadge) {
        sideBadge.innerHTML = '';
        const dot = document.createElement('span');
        dot.className = `status-dot ${connDotClass(info.state)}`;
        const txt = document.createElement('span');
        txt.textContent = info.label;
        sideBadge.append(dot, txt);
        sideBadge.title = info.detail || info.label;
      }

      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `monitor-agent-chip state-${info.state}`;
      chip.title = `${adapter.name}: ${info.detail || info.label}`;
      chip.addEventListener('click', () => {
        if (adapter.isFreeApi) switchView('freeapi');
      });

      const top = document.createElement('div');
      top.className = 'monitor-chip-top';
      const colorDot = document.createElement('span');
      colorDot.className = 'provider-color-dot';
      colorDot.style.backgroundColor = adapter.accent || '#6366f1';
      const name = document.createElement('span');
      name.textContent = adapter.shortName || adapter.name;
      top.append(colorDot, name);

      const statusRow = document.createElement('div');
      statusRow.className = `monitor-chip-status ${info.state}`;
      const statusDot = document.createElement('span');
      statusDot.className = `status-dot ${connDotClass(info.state)}`;
      const statusText = document.createElement('span');
      statusText.textContent = info.label;
      statusRow.append(statusDot, statusText);

      chip.append(top, statusRow);
      el.monitorAgentsGrid.appendChild(chip);
    }

    const routerReady = state.routerHealth.ok && Boolean(state.routerHealth.model);
    const cfg = getActiveBackendConfig();
    const apiReadyCount = (state.freeApiProviders || []).filter((p) => p.configured).length;
    el.monitorSummaryBadge.textContent = `${cfg.name} ${routerReady ? 'OK' : 'Offline'} • ${apiReadyCount}/4 Free APIs Ready`;
  }

  async function probeAllAgents() {
    if (state.isProbing || state.isBusy) return;
    state.isProbing = true;
    try {
      syncPublicAdaptersFromCatalog();
      renderConnectionIndicators();
    } finally {
      state.isProbing = false;
    }
  }

  async function runRouterPingTest() {
    if (state.routerBackend === 'freeapi') {
      const targetId = state.freeApiRouter || 'api_groq';
      const meta = state.freeApiMap[targetId];
      if (!meta || !meta.configured) {
        state.routerHealth = { ok: false, model: '', baseUrl: 'Free API Hub', latencyMs: null, error: 'Add a free API key in the Free APIs tab first.' };
        updateRouterMonitor();
        renderConnectionIndicators();
        addActivityLog('Free API router not configured yet — open the Free APIs tab to add a key.', 'warn');
        return;
      }
      el.monitorTestRouterBtn.disabled = true;
      const res = await window.orchestraAPI.freeApiTest({ providerId: targetId, model: meta.model, baseUrl: meta.baseUrl });
      el.monitorTestRouterBtn.disabled = false;
      if (res && res.ok) {
        state.routerHealth = { ok: true, model: `${meta.shortName} (${res.model || meta.model})`, baseUrl: 'Free API', latencyMs: res.latencyMs, error: '' };
        addActivityLog(`${meta.name} router ping passed in ${res.latencyMs} ms`, 'ok');
      } else {
        state.routerHealth = { ok: false, model: '', baseUrl: 'Free API', latencyMs: res?.latencyMs ?? null, error: res?.error || 'Free API ping failed' };
        addActivityLog(`${meta.name} ping failed: ${state.routerHealth.error}`, 'error');
      }
      updateRouterMonitor();
      renderConnectionIndicators();
      return;
    }
    if (state.routerBackend === 'nolocal') {
      const modeLabel = state.nolocalMode === 'builtin'
        ? 'Instant Built-in Planner (0 ms)'
        : `Web AI Router (${state.nolocalMode.replace('web:', '').toUpperCase()})`;
      state.routerHealth = { ok: true, model: modeLabel, baseUrl: 'Zero-Model Mode', latencyMs: 0, error: '' };
      updateRouterMonitor();
      renderConnectionIndicators();
      addActivityLog(`No Local AI router ready: ${modeLabel}`, 'ok');
      return;
    }
    const cfg = getActiveBackendConfig();
    const baseUrl = (el.routerUrlInput.value || cfg.defaultUrl).trim();
    const model = el.routerModelSelect.value;

    el.monitorTestRouterBtn.disabled = true;
    el.monitorRouterDot.className = 'status-dot status-checking';
    el.monitorRouterDetail.textContent = model ? `Sending test prompt to ${model}...` : `Pinging ${baseUrl}...`;
    el.monitorRouterLatency.className = 'pill pill-running';
    el.monitorRouterLatency.textContent = 'Testing...';

    const payload = { baseUrl, model };
    const res =
      state.routerBackend === 'ollama'
        ? await window.orchestraAPI.testOllama(payload)
        : await window.orchestraAPI.testLMStudio(payload);

    el.monitorTestRouterBtn.disabled = false;

    if (res && res.ok) {
      state.routerHealth = { ok: true, model: res.model || model || '', baseUrl: res.baseUrl || baseUrl, latencyMs: res.latencyMs, error: '' };
      const snippet = res.reply ? ` ("${String(res.reply).slice(0, 24)}")` : '';
      addActivityLog(`${cfg.name} inference test passed in ${res.latencyMs} ms${snippet}`, 'ok');
    } else {
      state.routerHealth = { ok: false, model: '', baseUrl: res?.baseUrl || baseUrl, latencyMs: res?.latencyMs ?? null, error: res?.error || `${cfg.name} test failed` };
      addActivityLog(`${cfg.name} test failed: ${state.routerHealth.error}`, 'error');
    }

    updateRouterMonitor();
    renderConnectionIndicators();
  }

  function startAutoProbeLoop() {
    if (state.probeInterval) clearInterval(state.probeInterval);
    state.probeInterval = setInterval(() => {
      if (!state.isBusy) probeAllAgents(true);
    }, 4500);
  }

  function setGlobalAlert(message) {
    if (!message) {
      el.globalAlert.textContent = '';
      el.globalAlert.classList.add('hidden');
      return;
    }
    el.globalAlert.textContent = message;
    el.globalAlert.classList.remove('hidden');
  }

  function startElapsedTimer() {
    stopElapsedTimer();
    state.runStartedAt = Date.now();
    el.pipelineElapsed.textContent = '0s';
    el.pipelineElapsed.classList.remove('hidden');
    state.elapsedTimer = setInterval(() => {
      el.pipelineElapsed.textContent = `${Math.floor((Date.now() - state.runStartedAt) / 1000)}s`;
    }, 500);
  }

  function stopElapsedTimer() {
    if (state.elapsedTimer) { clearInterval(state.elapsedTimer); state.elapsedTimer = null; }
  }

  function hideElapsedTimer() {
    stopElapsedTimer();
    el.pipelineElapsed.classList.add('hidden');
  }

  function setPipelineStatus(label, dotState = 'idle') {
    el.pipelineStatusText.textContent = label;
    el.pipelineDot.className = `status-dot status-${dotState}`;
  }

  function formatStatusLabel(status) {
    switch (status) {
      case 'queued': return 'Queued';
      case 'running': return 'Running';
      case 'done': return 'Done';
      case 'failed': return 'Failed';
      default: return 'Idle';
    }
  }

  function setProviderStatus(id, status) {
    state.status[id] = status;
    if (state.currentPlan) scheduleDrawFlowchartEdges();
    const pill = document.getElementById(`status-pill-${id}`);
    if (pill) {
      pill.className = `pill pill-${status}`;
      pill.textContent = formatStatusLabel(status);
    }
    const tabDot = document.getElementById(`tab-dot-${id}`);
    if (tabDot) tabDot.className = `status-dot status-${status}`;
  }

  function updateEnabledCount() {
    const enabledCount = state.adapters.filter((a) => state.enabled[a.id]).length;
    el.enabledCountBadge.textContent = `${enabledCount} / ${state.adapters.length}`;
  }

  function switchView(viewName) {
    state.activeView = viewName;
    const isOrch = viewName === 'orchestrator';
    const isFreeApi = viewName === 'freeapi';
    const isHistory = viewName === 'history';

    el.viewOrchestrator.classList.toggle('active', isOrch);
    if (el.viewFreeapi) el.viewFreeapi.classList.toggle('active', isFreeApi);
    el.viewHistory.classList.toggle('active', isHistory);

    el.navOrchestratorBtn.classList.toggle('active', isOrch);
    el.navOrchestratorBtn.setAttribute('aria-selected', String(isOrch));
    if (el.navFreeapiBtn) {
      el.navFreeapiBtn.classList.toggle('active', isFreeApi);
      el.navFreeapiBtn.setAttribute('aria-selected', String(isFreeApi));
    }
    el.navHistoryBtn.classList.toggle('active', isHistory);
    el.navHistoryBtn.setAttribute('aria-selected', String(isHistory));
    if (isFreeApi && freeApiCtrl) freeApiCtrl.refreshCatalog();
    if (isHistory) refreshHistoryList();
  }

  /* --------------------------------------------------------------------------
   * Strategy, Execution Mode & Effort UI
   * ------------------------------------------------------------------------ */
  function applyStrategyUi(strategy) {
    state.dispatchStrategy = strategy === 'broadcast' ? 'broadcast' : 'moa';
    writeStorage(STORAGE_KEYS.strategy, state.dispatchStrategy);
    const isMoa = state.dispatchStrategy === 'moa';
    el.strategyMoaBtn.classList.toggle('active', isMoa);
    el.strategyBroadcastBtn.classList.toggle('active', !isMoa);
    el.executionModeGroup.classList.toggle('hidden', !isMoa);
    el.orchestrateBtn.textContent = isMoa
      ? (state.executionMode === 'review' ? 'Analyze & Build Flowchart' : 'Orchestrate')
      : 'Broadcast to All';
    el.composerSubtitle.textContent = isMoa
      ? 'Analyzes your prompt into an interactive Action Flowchart so you can review or swap AI models and token budgets before running.'
      : 'Broadcast sends your exact prompt (plus attached files) to every enabled AI in parallel — no local router required.';
  }

  function applyExecutionModeUi(mode) {
    state.executionMode = mode === 'auto' ? 'auto' : 'review';
    writeStorage(STORAGE_KEYS.executionMode, state.executionMode);
    el.modeAutorunBtn.classList.toggle('active', state.executionMode === 'auto');
    el.modeReviewBtn.classList.toggle('active', state.executionMode === 'review');
    applyStrategyUi(state.dispatchStrategy);
  }

  function applyOutputModeUi(mode) {
    state.outputMode = ['report', 'paper', 'slides', 'visuals'].includes(mode) ? mode : 'report';
    writeStorage(STORAGE_KEYS.outputMode, state.outputMode);
    if (el.outputReportBtn) el.outputReportBtn.classList.toggle('active', state.outputMode === 'report');
    if (el.outputPaperBtn) el.outputPaperBtn.classList.toggle('active', state.outputMode === 'paper');
    if (el.outputSlidesBtn) el.outputSlidesBtn.classList.toggle('active', state.outputMode === 'slides');
    if (el.outputVisualsBtn) el.outputVisualsBtn.classList.toggle('active', state.outputMode === 'visuals');
  }

  function applyThemeUi(theme) {
    const clean = ['obsidian', 'helios', 'daylight'].includes(theme) ? theme : 'obsidian';
    state.uiTheme = clean;
    writeStorage(STORAGE_KEYS.theme, clean);
    document.body.setAttribute('data-theme', clean);
    if (el.themeObsidianBtn) el.themeObsidianBtn.classList.toggle('active', clean === 'obsidian');
    if (el.themeHeliosBtn) el.themeHeliosBtn.classList.toggle('active', clean === 'helios');
    if (el.themeDaylightBtn) el.themeDaylightBtn.classList.toggle('active', clean === 'daylight');
    if (state.currentPlan) scheduleDrawFlowchartEdges();
  }

  function applyEffortUi(effort) {
    state.effortBudget = ['auto', 'low', 'medium', 'high'].includes(effort) ? effort : 'auto';
    writeStorage(STORAGE_KEYS.effort, state.effortBudget);
    el.effortAutoBtn.classList.toggle('active', state.effortBudget === 'auto');
    el.effortLowBtn.classList.toggle('active', state.effortBudget === 'low');
    el.effortMediumBtn.classList.toggle('active', state.effortBudget === 'medium');
    el.effortHighBtn.classList.toggle('active', state.effortBudget === 'high');
  }

  /* --------------------------------------------------------------------------
   * Local Router Connection & Model Discovery
   * ------------------------------------------------------------------------ */
  function applyBackendUi(backend) {
    state.routerBackend = ['lmstudio', 'ollama', 'freeapi', 'nolocal'].includes(backend) ? backend : 'lmstudio';
    writeStorage(STORAGE_KEYS.backend, state.routerBackend);
    const cfg = getActiveBackendConfig();
    const isNoLocal = state.routerBackend === 'nolocal';
    const isFreeApi = state.routerBackend === 'freeapi';
    const isLocal = !isNoLocal && !isFreeApi;

    el.backendLmstudioBtn.classList.toggle('active', state.routerBackend === 'lmstudio');
    el.backendOllamaBtn.classList.toggle('active', state.routerBackend === 'ollama');
    if (el.backendFreeapiBtn) el.backendFreeapiBtn.classList.toggle('active', isFreeApi);
    el.backendNolocalBtn.classList.toggle('active', isNoLocal);
    el.localRouterFields.classList.toggle('hidden', !isLocal);
    el.nolocalRouterFields.classList.toggle('hidden', !isNoLocal);
    if (el.freeapiRouterFields) el.freeapiRouterFields.classList.toggle('hidden', !isFreeApi);
    if (el.freeapiRouterSelect) el.freeapiRouterSelect.value = state.freeApiRouter;
    el.nolocalModeSelect.value = state.nolocalMode;
    el.routerFallbackCheckbox.checked = state.routerFallback;
    el.routerTimeoutInput.value = String(state.routerTimeoutSec);

    el.brandSubtitle.textContent = cfg.subtitle;
    el.routerCardLabel.textContent = cfg.cardLabel;
    el.routerModelLabel.textContent = cfg.modelLabel;
    el.synthLocalOption.textContent = cfg.localSynthLabel;
    if (isLocal) {
      el.routerUrlInput.placeholder = cfg.defaultUrl;
      el.routerUrlInput.value = loadStoredUrl(state.routerBackend);
    }
    document.title = `OrchestraAI v6.1.0 — Hybrid Multi-AI Orchestrator (${cfg.name})`;

    applyStrategyUi(state.dispatchStrategy);
    updateRouterMonitor();
    if (state.currentPlan) updatePlanSynthesizerBadge(state.currentPlan);
  }

  async function refreshRouterModels() {
    if (state.routerBackend === 'freeapi') {
      const targetId = state.freeApiRouter || 'api_groq';
      const meta = state.freeApiMap[targetId];
      if (meta && meta.configured) {
        el.routerDot.className = 'status-dot status-online';
        el.routerStatusText.textContent = 'Key Ready';
        el.routerErrorHint.classList.add('hidden');
        state.routerHealth = { ok: true, model: `${meta.shortName} (${meta.model})`, baseUrl: 'Free API Hub', latencyMs: null, error: '' };
      } else {
        el.routerDot.className = 'status-dot status-offline';
        el.routerStatusText.textContent = 'No Key';
        state.routerHealth = { ok: false, model: '', baseUrl: 'Free API Hub', latencyMs: null, error: 'Add a free key in the Free APIs tab' };
      }
      updateRouterMonitor();
      renderConnectionIndicators();
      return;
    }
    if (state.routerBackend === 'nolocal') {
      const modeLabel = state.nolocalMode === 'builtin'
        ? 'Instant Built-in Planner'
        : `Web AI (${state.nolocalMode.replace('web:', '')})`;
      el.routerDot.className = 'status-dot status-online';
      el.routerStatusText.textContent = 'Ready (0 ms)';
      el.routerErrorHint.classList.add('hidden');
      state.routerHealth = { ok: true, model: modeLabel, baseUrl: 'No Local AI', latencyMs: 0, error: '' };
      updateRouterMonitor();
      renderConnectionIndicators();
      return;
    }
    const cfg = getActiveBackendConfig();
    const baseUrl = (el.routerUrlInput.value || cfg.defaultUrl).trim();
    writeStorage(cfg.storageKey, baseUrl);

    el.routerDot.className = 'status-dot status-checking';
    el.routerStatusText.textContent = 'Checking...';
    el.routerErrorHint.classList.add('hidden');

    const res =
      state.routerBackend === 'ollama'
        ? await window.orchestraAPI.listOllamaModels(baseUrl)
        : await window.orchestraAPI.listLMStudioModels(baseUrl);

    if (res.baseUrl) {
      el.routerUrlInput.value = res.baseUrl;
      writeStorage(cfg.storageKey, res.baseUrl);
    }

    el.routerModelSelect.innerHTML = '';

    if (!res.ok) {
      el.routerDot.className = 'status-dot status-offline';
      el.routerStatusText.textContent = 'Offline';
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = `${cfg.name} not reachable`;
      el.routerModelSelect.appendChild(opt);
      el.routerErrorHint.textContent = res.error || cfg.offlineHint;
      el.routerErrorHint.classList.remove('hidden');
      state.routerHealth = { ok: false, model: '', baseUrl: res.baseUrl || baseUrl, latencyMs: res.latencyMs ?? null, error: res.error || cfg.offlineHint };
      updateRouterMonitor();
      renderConnectionIndicators();
      addActivityLog(`${cfg.name} offline (${res.baseUrl || baseUrl})`, 'error');
      return;
    }

    if (!res.models || res.models.length === 0) {
      el.routerDot.className = 'status-dot status-offline';
      el.routerStatusText.textContent = 'No models';
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = cfg.emptyOption;
      el.routerModelSelect.appendChild(opt);
      el.routerErrorHint.textContent = cfg.emptyHint;
      el.routerErrorHint.classList.remove('hidden');
      state.routerHealth = { ok: true, model: '', baseUrl: res.baseUrl || baseUrl, latencyMs: res.latencyMs ?? null, error: cfg.emptyHint };
      updateRouterMonitor();
      renderConnectionIndicators();
      addActivityLog(`${cfg.name} reachable, but no model loaded`, 'warn');
      return;
    }

    el.routerDot.className = 'status-dot status-online';
    el.routerStatusText.textContent = 'Connected';

    for (const modelName of res.models) {
      const opt = document.createElement('option');
      opt.value = modelName;
      opt.textContent = modelName;
      if (modelName === res.defaultModel) opt.selected = true;
      el.routerModelSelect.appendChild(opt);
    }

    state.routerHealth = {
      ok: true,
      model: el.routerModelSelect.value || res.defaultModel || '',
      baseUrl: res.baseUrl || baseUrl,
      latencyMs: res.latencyMs ?? null,
      error: ''
    };
    updateRouterMonitor();
    renderConnectionIndicators();
    addActivityLog(`${cfg.name} connected (${state.routerHealth.model}${res.latencyMs != null ? `, ${res.latencyMs} ms` : ''})`, 'ok');

    if (state.currentPlan) updatePlanSynthesizerBadge(state.currentPlan);
  }

  /* --------------------------------------------------------------------------
   * Sidebar & Embedded WebViews
   * ------------------------------------------------------------------------ */
  function saveEnabledProviders() {
    try {
      localStorage.setItem(STORAGE_KEYS.enabledProviders, JSON.stringify(state.enabled));
    } catch {}
  }

  function mountProvidersSidebar() {
    const stored = loadStoredEnabledProviders();
    el.providerList.innerHTML = '';

    for (const adapter of state.adapters) {
      const defaultEnabled = adapter.isFreeApi ? Boolean(adapter.configured) : true;
      const isEnabled = stored && typeof stored[adapter.id] === 'boolean' ? stored[adapter.id] : defaultEnabled;
      state.enabled[adapter.id] = isEnabled;
      state.status[adapter.id] = state.status[adapter.id] || 'idle';

      const row = document.createElement('div');
      row.className = `provider-row${isEnabled ? '' : ' disabled'}`;
      row.id = `provider-row-${adapter.id}`;

      const top = document.createElement('div');
      top.className = 'provider-row-top';

      const toggleLabel = document.createElement('label');
      toggleLabel.className = 'provider-toggle';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = isEnabled;
      checkbox.addEventListener('change', () => {
        state.enabled[adapter.id] = checkbox.checked;
        row.classList.toggle('disabled', !checkbox.checked);
        saveEnabledProviders();
        updateEnabledCount();
      });

      const colorDot = document.createElement('span');
      colorDot.className = 'provider-color-dot';
      colorDot.style.backgroundColor = adapter.accent || '#6366f1';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'provider-name';
      nameSpan.textContent = adapter.shortName || adapter.name;
      toggleLabel.append(checkbox, colorDot, nameSpan);

      const statusPill = document.createElement('span');
      statusPill.id = `status-pill-${adapter.id}`;
      statusPill.className = 'pill pill-idle';
      statusPill.textContent = 'Idle';
      top.append(toggleLabel, statusPill);

      const bottom = document.createElement('div');
      bottom.className = 'provider-row-bottom';

      const connBadge = document.createElement('span');
      connBadge.id = `conn-status-${adapter.id}`;
      connBadge.className = 'sidebar-conn-status';
      const connDot = document.createElement('span');
      connDot.className = 'status-dot status-idle';
      const connLabel = document.createElement('span');
      connLabel.textContent = adapter.isManual ? 'Manual' : adapter.configured ? 'Ready' : 'Add Key';
      connBadge.append(connDot, connLabel);

      if (adapter.isFreeApi) {
        const cfgBtn = document.createElement('button');
        cfgBtn.className = 'open-tab-btn';
        cfgBtn.type = 'button';
        cfgBtn.textContent = adapter.configured ? 'Edit Key' : 'Add Key';
        cfgBtn.addEventListener('click', () => switchView('freeapi'));
        bottom.append(connBadge, cfgBtn);
      } else {
        bottom.append(connBadge);
      }

      row.append(top, bottom);
      el.providerList.appendChild(row);
    }

    updateEnabledCount();
  }

  /* --------------------------------------------------------------------------
   * Run History
   * ------------------------------------------------------------------------ */
  const historyCtrl = createHistoryController({
    state,
    el,
    api: window.orchestraAPI,
    sanitizeResultsArray,
    renderPlanCard: (...args) => renderPlanCard(...args),
    renderFinalReport: (...args) => renderFinalReport(...args),
    renderIndividualResponses: (...args) => renderIndividualResponses(...args),
    setGlobalAlert,
    hideElapsedTimer,
    setPipelineStatus,
    switchView,
    addActivityLog
  });
  const refreshHistoryList = () => historyCtrl.refreshHistoryList();
  const persistCurrentRun = (opts) => historyCtrl.persistCurrentRun(opts);
  const loadHistoryRun = (item) => historyCtrl.loadHistoryRun(item);
  const renderHistoryList = () => historyCtrl.renderHistoryList();

  const freeApiCtrl = createFreeApiController({
    state,
    el,
    api: window.orchestraAPI,
    addActivityLog,
    onCatalogUpdated: () => {
      syncPublicAdaptersFromCatalog();
      mountProvidersSidebar();
      if (state.routerBackend === 'freeapi') refreshRouterModels();
      if (state.currentPlan) renderPlanCard(state.currentPlan, state.isAwaitingReview);
    }
  });

  /* --------------------------------------------------------------------------
   * Interactive Action Flowchart, Dispatch, Quota Failover & Synthesis
   * ------------------------------------------------------------------------ */
  function resolveSynthesizerChoice(plan) {
    const selected = el.synthesizerSelect.value;
    if (selected === 'auto') return plan?.synthesizer || 'local';
    return selected;
  }

  function getSynthesizerDisplayName(synthId) {
    if (synthId === 'none') return 'None (Raw Outputs Only)';
    if (synthId === 'local') {
      const cfg = getActiveBackendConfig();
      const model = el.routerModelSelect.value || 'Local Model';
      return `${cfg.localSynthLabel} (${model})`;
    }
    return state.adapterMap[synthId]?.name || synthId;
  }

  function updatePlanSynthesizerBadge(plan) {
    const synthId = resolveSynthesizerChoice(plan);
    el.planSynthBadge.textContent = getSynthesizerDisplayName(synthId);
    el.flowSynthSelect.value = el.synthesizerSelect.value;
  }

  function setRunningControls(running) {
    state.isBusy = running;
    el.orchestrateBtn.disabled = running;
    el.resynthesizeBtn.disabled = running;
    el.cancelRunBtn.classList.toggle('hidden', !running);
    el.cancelRunBtn.disabled = false;
  }

  async function cancelActiveRun() {
    if (!state.isBusy) return;
    state.runId += 1;
    tabLocks.clear();
    stopElapsedTimer();

    await window.orchestraAPI.abortLocal();

    for (const adapter of state.adapters) {
      if (state.status[adapter.id] === 'queued' || state.status[adapter.id] === 'running') {
        setProviderStatus(adapter.id, 'idle');
      }
    }

    setRunningControls(false);
    el.dispatchPlanBtn.disabled = false;
    el.cancelPlanBtn.disabled = false;
    el.editPlanBtn.disabled = false;
    if (state.currentPlan) renderPlanCard(state.currentPlan, false);

    if (state.currentMasterPrompt && Array.isArray(state.results) && state.results.some((r) => r && r.ok)) {
      await persistCurrentRun({ canceled: true });
    }
    setPipelineStatus('Canceled', 'idle');
    setGlobalAlert('Run canceled and active requests aborted.');
    addActivityLog('Run canceled by user (aborted active requests)', 'warn');
  }

  function getLocalWorkerDescriptor() {
    const cfg = getActiveBackendConfig();
    const label = state.routerBackend === 'ollama' ? 'Local AI (Ollama)' : 'Local AI (LM Studio)';
    return { id: 'local', name: label, accent: '#10b981', isLocal: true, backendName: cfg.name };
  }

  function isLocalWorkerReady() {
    return state.routerBackend !== 'nolocal' && Boolean(el.routerModelSelect && el.routerModelSelect.value);
  }

  function getAllWorkerChoices() {
    const list = [];
    for (const p of state.freeApiProviders || []) {
      list.push({
        id: p.id,
        name: p.configured ? `${p.name} (${p.model})` : `${p.name} (Add Key)`,
        accent: p.accent,
        isFreeApi: true
      });
    }
    list.push(getLocalWorkerDescriptor());
    list.push({ id: 'manual', name: 'Copy/Paste Assisted (Manual)', accent: '#94a3b8', isManual: true });
    return list;
  }

  function renderPlanCard(plan, editable) {
    el.planCard.classList.remove('hidden');
    el.planSummaryText.textContent = plan.plan_summary;
    el.flowInputPreview.textContent = state.currentMasterPrompt || '(Master prompt)';
    if (state.attachedFiles.length > 0) {
      el.flowFilesBadge.textContent = `${state.attachedFiles.length} file${state.attachedFiles.length === 1 ? '' : 's'}`;
      el.flowFilesBadge.classList.remove('hidden');
    } else {
      el.flowFilesBadge.classList.add('hidden');
    }

    updatePlanSynthesizerBadge(plan);

    el.editPlanBtn.classList.toggle('hidden', editable || state.isBusy);
    el.addNodeBtn.classList.toggle('hidden', !editable);
    el.dispatchPlanBtn.classList.toggle('hidden', !editable);
    el.cancelPlanBtn.classList.toggle('hidden', !editable);

    el.planTasksContainer.innerHTML = '';
    el.planTasksContainer.dataset.nodeCount = String((plan.tasks || []).length);

    plan.tasks.forEach((task, idx) => {
      const adapter = state.adapterMap[task.ai];
      const item = document.createElement('div');
      item.className = 'plan-task-item graph-node graph-node-agent';
      item.dataset.nodeAi = task.ai;
      item.dataset.nodeIdx = String(idx);
      item.style.setProperty('--node-accent', adapter?.accent || '#6366f1');

      const portIn = document.createElement('span');
      portIn.className = 'node-port node-port-in';
      const portOut = document.createElement('span');
      portOut.className = 'node-port node-port-out';
      item.append(portIn, portOut);

      const head = document.createElement('div');
      head.className = 'plan-task-head';

      const aiLabel = document.createElement('div');
      aiLabel.className = 'plan-task-ai';
      const dot = document.createElement('span');
      dot.className = 'provider-color-dot';
      dot.style.backgroundColor = adapter?.accent || '#6366f1';
      const nodeTitle = document.createElement('span');
      nodeTitle.textContent = `Node ${idx + 1}`;
      aiLabel.append(dot, nodeTitle);

      if (editable) {
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'plan-remove-btn';
        removeBtn.textContent = 'Remove';
        removeBtn.addEventListener('click', () => {
          if (plan.tasks.length <= 1) {
            setGlobalAlert('Keep at least one action node in the flowchart (or click Cancel).');
            return;
          }
          plan.tasks.splice(idx, 1);
          for (const t of plan.tasks) {
            if (t.redirectTo === idx) t.redirectTo = 'synthesis';
            else if (t.redirectTo > idx) t.redirectTo -= 1;
          }
          renderPlanCard(plan, true);
        });
        head.append(aiLabel, removeBtn);
        item.appendChild(head);

        // Model / AI selector + Token Budget (Low/Med/High) selector per node
        const controlsRow = document.createElement('div');
        controlsRow.className = 'node-controls-row';

        const aiSelect = document.createElement('select');
        aiSelect.className = 'select-input node-select';
        aiSelect.title = 'Choose which AI handles this node';
        for (const a of getAllWorkerChoices()) {
          const opt = document.createElement('option');
          opt.value = a.id;
          opt.textContent = a.name;
          if (a.id === task.ai) opt.selected = true;
          aiSelect.appendChild(opt);
        }
        aiSelect.addEventListener('change', () => {
          task.ai = aiSelect.value;
          const nextAccent = state.adapterMap[task.ai]?.accent || '#6366f1';
          dot.style.backgroundColor = nextAccent;
          item.dataset.nodeAi = task.ai;
          item.style.setProperty('--node-accent', nextAccent);
          scheduleDrawFlowchartEdges();
        });

        const effortSelect = document.createElement('select');
        effortSelect.className = 'select-input node-select';
        effortSelect.title = 'Token usage & depth for this node';
        const effortOpts = [
          { val: 'low', label: 'Tokens: Low (Fast)' },
          { val: 'medium', label: 'Tokens: Medium' },
          { val: 'high', label: 'Tokens: High (Deep)' }
        ];
        for (const eo of effortOpts) {
          const opt = document.createElement('option');
          opt.value = eo.val;
          opt.textContent = eo.label;
          if (eo.val === (task.effort || task.complexity || 'medium')) opt.selected = true;
          effortSelect.appendChild(opt);
        }
        effortSelect.addEventListener('change', () => {
          task.effort = effortSelect.value;
        });

        controlsRow.append(aiSelect, effortSelect);
        item.appendChild(controlsRow);

        const roleInput = document.createElement('input');
        roleInput.type = 'text';
        roleInput.className = 'plan-task-role-input';
        roleInput.value = task.role;
        roleInput.placeholder = 'Action / Role title';
        roleInput.addEventListener('input', () => {
          task.role = roleInput.value;
        });
        item.appendChild(roleInput);

        const textarea = document.createElement('textarea');
        textarea.className = 'plan-task-textarea';
        textarea.value = task.prompt;
        textarea.addEventListener('input', () => {
          task.prompt = textarea.value;
        });
        item.appendChild(textarea);
      } else {
        const statusPill = document.createElement('span');
        const st = state.status[task.ai] || 'idle';
        statusPill.className = `pill pill-${st}`;
        statusPill.textContent = formatStatusLabel(st);
        head.append(aiLabel, statusPill);
        item.appendChild(head);

        // Always-editable inline controls: swap AI model, swap Think/Token effort, or Re-run this single node
        const inlineRow = document.createElement('div');
        inlineRow.className = 'node-inline-controls';

        const aiSelect = document.createElement('select');
        aiSelect.className = 'node-inline-select';
        aiSelect.title = 'Swap AI model for this node (live)';
        aiSelect.disabled = state.isBusy;
        for (const a of getAllWorkerChoices()) {
          const opt = document.createElement('option');
          opt.value = a.id;
          opt.textContent = a.name;
          if (a.id === task.ai) opt.selected = true;
          aiSelect.appendChild(opt);
        }
        aiSelect.addEventListener('change', () => {
          task.ai = aiSelect.value;
          const nextAccent = state.adapterMap[task.ai]?.accent || '#6366f1';
          dot.style.backgroundColor = nextAccent;
          item.dataset.nodeAi = task.ai;
          item.style.setProperty('--node-accent', nextAccent);
          if (state.results[idx]) {
            state.results[idx].ai = task.ai;
            state.results[idx].name = state.adapterMap[task.ai]?.name || task.ai;
          }
          addActivityLog(`Node ${idx + 1} reassigned to ${state.adapterMap[task.ai]?.name || task.ai}`, 'info');
          scheduleDrawFlowchartEdges();
        });

        const effortSelect = document.createElement('select');
        effortSelect.className = 'node-inline-select';
        effortSelect.title = 'Token budget & native Think mode for this node';
        effortSelect.disabled = state.isBusy;
        for (const eo of [
          { val: 'low', label: 'Low' },
          { val: 'medium', label: 'Med' },
          { val: 'high', label: 'High (Think)' }
        ]) {
          const opt = document.createElement('option');
          opt.value = eo.val;
          opt.textContent = eo.label;
          if (eo.val === (task.effort || task.complexity || 'medium')) opt.selected = true;
          effortSelect.appendChild(opt);
        }
        effortSelect.addEventListener('change', () => {
          task.effort = effortSelect.value;
          addActivityLog(`Node ${idx + 1} effort set to ${task.effort.toUpperCase()}`, 'info');
        });

        const rerunBtn = document.createElement('button');
        rerunBtn.type = 'button';
        rerunBtn.className = 'node-rerun-btn';
        rerunBtn.textContent = 'Run Node';
        rerunBtn.title = 'Run or re-run just this node with the selected AI & effort';
        rerunBtn.disabled = state.isBusy;
        rerunBtn.addEventListener('click', () => runSingleFlowchartNode(idx));

        inlineRow.append(aiSelect, effortSelect, rerunBtn);
        item.appendChild(inlineRow);

        // Node Redirect / Pipe selector (chain this node's output into another node or Synthesis)
        const redirectRow = document.createElement('div');
        redirectRow.className = 'node-redirect-row';
        const redirLbl = document.createElement('span');
        redirLbl.className = 'node-redirect-label';
        redirLbl.textContent = 'Route →';
        const redirSelect = document.createElement('select');
        redirSelect.className = 'node-inline-select';
        redirSelect.title = 'Redirect this node output to another node or straight to Synthesis';
        redirSelect.disabled = state.isBusy;
        const synthOpt = document.createElement('option');
        synthOpt.value = 'synthesis';
        synthOpt.textContent = 'Synthesis (Final Merge)';
        redirSelect.appendChild(synthOpt);
        plan.tasks.forEach((otherTask, otherIdx) => {
          if (otherIdx === idx) return;
          const o = document.createElement('option');
          o.value = String(otherIdx);
          o.textContent = `Node ${otherIdx + 1} (${state.adapterMap[otherTask.ai]?.name || otherTask.ai})`;
          if (String(task.redirectTo ?? 'synthesis') === String(otherIdx)) o.selected = true;
          redirSelect.appendChild(o);
        });
        redirSelect.addEventListener('change', () => {
          task.redirectTo = redirSelect.value === 'synthesis' ? 'synthesis' : Number(redirSelect.value);
          addActivityLog(
            task.redirectTo === 'synthesis'
              ? `Node ${idx + 1} routed to Final Synthesis`
              : `Node ${idx + 1} redirected → Node ${task.redirectTo + 1}`,
            'info'
          );
          scheduleDrawFlowchartEdges();
        });

        const muteBtn = document.createElement('button');
        muteBtn.type = 'button';
        muteBtn.className = `node-mute-btn${task.muted ? ' muted' : ''}`;
        muteBtn.textContent = task.muted ? 'Muted' : 'Active';
        muteBtn.title = 'Mute/skip this node without deleting it';
        muteBtn.disabled = state.isBusy;
        muteBtn.addEventListener('click', () => {
          task.muted = !task.muted;
          item.classList.toggle('is-muted', task.muted);
          muteBtn.classList.toggle('muted', task.muted);
          muteBtn.textContent = task.muted ? 'Muted' : 'Active';
          scheduleDrawFlowchartEdges();
        });
        if (task.muted) item.classList.add('is-muted');

        redirectRow.append(redirLbl, redirSelect, muteBtn);
        item.appendChild(redirectRow);

        const roleSpan = document.createElement('div');
        roleSpan.className = 'plan-task-role';
        const resInfo = state.results[idx];
        const metaText = resInfo && resInfo.ok && resInfo.text
          ? ` (${(resInfo.elapsedMs / 1000).toFixed(1)}s • ${resInfo.text.length} chars)`
          : '';
        roleSpan.textContent = task.role + metaText;
        item.appendChild(roleSpan);

        const promptDiv = document.createElement('div');
        promptDiv.className = 'plan-task-readonly';
        promptDiv.textContent = task.prompt;
        item.appendChild(promptDiv);

        // Per-Node Feedback & Refine loop
        const fbRow = document.createElement('div');
        fbRow.className = 'node-feedback-row';
        const fbInput = document.createElement('input');
        fbInput.type = 'text';
        fbInput.className = 'node-feedback-input';
        fbInput.placeholder = 'Feedback / critique to refine this node...';
        fbInput.value = task.feedback || '';
        fbInput.disabled = state.isBusy;
        fbInput.addEventListener('input', () => {
          task.feedback = fbInput.value;
        });
        fbInput.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' && !state.isBusy) {
            ev.preventDefault();
            runSingleFlowchartNode(idx);
          }
        });
        const refineBtn = document.createElement('button');
        refineBtn.type = 'button';
        refineBtn.className = 'node-rerun-btn';
        refineBtn.textContent = 'Refine';
        refineBtn.title = 'Re-run this node applying your feedback to its previous output';
        refineBtn.disabled = state.isBusy;
        refineBtn.addEventListener('click', () => runSingleFlowchartNode(idx));
        fbRow.append(fbInput, refineBtn);
        item.appendChild(fbRow);
      }

      if (task.ai === 'manual') {
        const cpControls = createCopyPasteNodeControls({
          task,
          idx,
          existingResult: state.results[idx],
          api: window.orchestraAPI,
          state,
          onPasteSaved: async (nodeIdx, pastedText) => {
            const targetAi = task.ai;
            state.results = sanitizeResultsArray(state.results, state.currentPlan?.tasks || [], state.adapterMap);
            state.results[nodeIdx] = {
              ai: targetAi,
              name: state.adapterMap[targetAi]?.name || targetAi,
              role: task.role || 'Specialist Node',
              ok: true,
              partial: false,
              text: pastedText,
              error: '',
              elapsedMs: 0
            };
            renderIndividualResponses(state.results);
            await persistCurrentRun();
            addActivityLog(`Saved pasted output for Node ${nodeIdx + 1} (${task.role})`, 'ok');
          }
        });
        item.appendChild(cpControls);
      }
      el.planTasksContainer.appendChild(item);
    });

    scheduleDrawFlowchartEdges();
  }

  let flowEdgeRaf = null;
  function scheduleDrawFlowchartEdges() {
    if (typeof requestAnimationFrame !== 'function') return;
    if (flowEdgeRaf) cancelAnimationFrame(flowEdgeRaf);
    flowEdgeRaf = requestAnimationFrame(() => {
      flowEdgeRaf = null;
      drawFlowchartEdges();
    });
  }

  function drawFlowchartEdges() {
    const canvas = el.flowchartCanvas;
    const svg = el.flowchartSvg;
    if (!canvas || !svg || el.planCard.classList.contains('hidden')) return;

    const canvasRect = canvas.getBoundingClientRect();
    if (canvasRect.width <= 0 || canvasRect.height <= 0) return;

    svg.setAttribute('width', String(canvasRect.width));
    svg.setAttribute('height', String(canvasRect.height));
    svg.setAttribute('viewBox', `0 0 ${canvasRect.width} ${canvasRect.height}`);

    const getPortCenter = (nodeEl, selector) => {
      if (!nodeEl) return null;
      const port = nodeEl.querySelector(selector);
      if (!port) return null;
      const r = port.getBoundingClientRect();
      return {
        x: r.left - canvasRect.left + r.width / 2,
        y: r.top - canvasRect.top + r.height / 2
      };
    };

    const inputOut = getPortCenter(el.flowInputNode, '.node-port-out');
    const synthIn = getPortCenter(el.flowSynthNode, '.node-port-in');
    const agentNodes = Array.from(el.planTasksContainer.querySelectorAll('.graph-node-agent'));

    const paths = [];
    const animated = state.isBusy;

    const makeBezier = (p1, p2, color, isActive) => {
      const dy = Math.max(28, Math.abs(p2.y - p1.y) * 0.55);
      const d = `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} C ${p1.x.toFixed(1)} ${(p1.y + dy).toFixed(1)}, ${p2.x.toFixed(1)} ${(p2.y - dy).toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
      const basePath = `<path d="${d}" fill="none" stroke="${color}" stroke-opacity="0.32" stroke-width="2.2" stroke-linecap="round" />`;
      const glowPath = isActive
        ? `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.6" stroke-dasharray="7 8" stroke-linecap="round" class="flow-edge-animated" />`
        : `<path d="${d}" fill="none" stroke="${color}" stroke-opacity="0.72" stroke-width="1.5" stroke-linecap="round" />`;
      return basePath + glowPath;
    };

    agentNodes.forEach((nodeEl, idx) => {
      const aiId = nodeEl.dataset.nodeAi || '';
      const task = state.currentPlan?.tasks?.[idx];
      const accent = task?.muted ? '#475569' : (state.adapterMap[aiId]?.accent || '#6366f1');
      const nodeIn = getPortCenter(nodeEl, '.node-port-in');
      const nodeOut = getPortCenter(nodeEl, '.node-port-out');
      const isNodeRunning = !task?.muted && (animated || state.status[aiId] === 'running');
      nodeEl.classList.toggle('is-running', state.status[aiId] === 'running');
      nodeEl.classList.toggle('is-done', state.status[aiId] === 'done');
      nodeEl.classList.toggle('is-failed', state.status[aiId] === 'failed');

      if (inputOut && nodeIn) paths.push(makeBezier(inputOut, nodeIn, accent, isNodeRunning));

      // Redirect edge: if task.redirectTo points to another node index, wire Node A -> Node B!
      const redirTargetIdx = task && typeof task.redirectTo === 'number' ? task.redirectTo : null;
      if (redirTargetIdx !== null && redirTargetIdx !== idx && agentNodes[redirTargetIdx]) {
        const targetIn = getPortCenter(agentNodes[redirTargetIdx], '.node-port-in');
        if (nodeOut && targetIn) {
          paths.push(makeBezier(nodeOut, targetIn, '#f59e0b', true));
        }
      } else if (nodeOut && synthIn) {
        paths.push(makeBezier(nodeOut, synthIn, accent, isNodeRunning));
      }
    });

    const defs = '<defs><filter id="flow-glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.6" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>';
    svg.innerHTML = defs + '<g filter="url(#flow-glow)">' + paths.join('') + '</g>';
  }

  /**
   * Execute a prompt on an AI provider, automatically handling:
   * - Token budget directive + attached files (native CDP upload + inline text fallback)
   * - Rate-limit auto-failover (tries other connected Chrome Account Slots first,
   *   then falls back to another ready AI provider if enabled).
   */
  const tabLocks = new Map();

  function withUpstream(prompt, tasks, results, idx) {
    const blocks = tasks.map((t, i) => (t.redirectTo === idx && results[i]?.ok && results[i]?.text
      ? `[Redirected Input from Node ${i + 1} (${results[i].name} — ${t.role})]:\n${results[i].text}` : ''))
      .filter(Boolean);
    return [prompt, ...blocks].join('\n\n');
  }

  function warnDroppedAttachmentsIfNeeded(targetMode) {
    if (!Array.isArray(state.attachedFiles) || state.attachedFiles.length === 0) return;
    const dropped = state.attachedFiles.filter((f) => !f.isText || !f.textContent);
    if (dropped.length > 0) {
      const names = dropped.map((f) => `${f.name}${f.inlineTooLarge ? ' (>120 KB)' : ' (binary/PDF/image)'}`).join(', ');
      const msg = `${targetMode === 'local' ? 'Local AI' : 'API / Copy-Paste'} only inlines text/code files up to 120 KB; skipped: ${names}.`;
      setGlobalAlert(msg);
      addActivityLog(msg, 'warn');
    }
  }

  async function executeTaskWithFailover(aiId, rawPrompt, effort = 'medium', execOpts = {}) {
    const textFiles = state.attachedFiles.filter((f) => f.isText && f.textContent);

    if (aiId === 'manual') {
      return {
        ok: false,
        finalAi: 'manual',
        error: 'Copy/Paste Assisted node: click "Copy Prompt" on this node card, paste the reply back, then click Re-Synthesize.'
      };
    }

    // Free API direct worker execution (Gemini Free API / Groq / OpenRouter :free / Custom)
    if (String(aiId || '').startsWith('api_')) {
      const meta = state.freeApiMap[aiId];
      if (!meta || !meta.configured) {
        return {
          ok: false,
          finalAi: aiId,
          error: `${meta?.name || aiId} has no API key configured. Add your free key in the Free APIs tab.`
        };
      }
      warnDroppedAttachmentsIfNeeded('api');
      const decoratedApiPrompt = await window.orchestraAPI.decoratePrompt({
        prompt: rawPrompt,
        effort,
        inlineFiles: textFiles,
        options: { skipEffortDirective: Boolean(execOpts.skipEffortDirective) }
      });
      const apiRes = await window.orchestraAPI.freeApiExecute({
        providerId: aiId,
        prompt: decoratedApiPrompt,
        effort,
        timeoutMs: Math.max(state.timeoutSec * 1000, 120000)
      });
      if (apiRes && !apiRes.ok && apiRes.rateLimited && state.autoFailover) {
        const altApi = freeApiCtrl.getConfiguredProviders().find((p) => p.id !== aiId);
        if (altApi) {
          addActivityLog(`${meta.name} hit HTTP 429 — failing over to ${altApi.name}...`, 'warn');
          const altRes = await window.orchestraAPI.freeApiExecute({
            providerId: altApi.id,
            prompt: decoratedApiPrompt,
            effort,
            timeoutMs: Math.max(state.timeoutSec * 1000, 120000)
          });
          if (altRes && altRes.ok) {
            return { ...altRes, finalAi: altApi.id, failoverNote: `Auto-failed over from ${meta.shortName} to ${altApi.shortName}` };
          }
        }
      }
      return { ...(apiRes || { ok: false, error: 'Empty Free API response.' }), finalAi: aiId };
    }

    // Local AI (LM Studio / Ollama) direct worker execution — 100% private, zero quota limits
    if (aiId === 'local') {
      const cfg = getActiveBackendConfig();
      const model = el.routerModelSelect.value;
      if (state.routerBackend === 'nolocal' || state.routerBackend === 'freeapi' || !model) {
        return {
          ok: false,
          finalAi: 'local',
          error: `${cfg.name} has no model loaded. Load a model in ${cfg.name} or swap this node to a Free API.`
        };
      }
      warnDroppedAttachmentsIfNeeded('local');
      const decoratedLocalPrompt = await window.orchestraAPI.decoratePrompt({
        prompt: rawPrompt,
        effort,
        inlineFiles: textFiles,
        options: { skipEffortDirective: Boolean(execOpts.skipEffortDirective) }
      });
      const payload = {
        prompt: decoratedLocalPrompt,
        model,
        effort,
        baseUrl: (el.routerUrlInput.value || cfg.defaultUrl).trim(),
        timeoutMs: Math.max(state.timeoutSec * 1000, 240000)
      };
      const localRes =
        state.routerBackend === 'ollama'
          ? await window.orchestraAPI.executeLocalOllama(payload)
          : await window.orchestraAPI.executeLocalLMStudio(payload);
      return { ...(localRes || { ok: false, error: 'Empty local response.' }), finalAi: 'local' };
    }

    return { ok: false, finalAi: aiId, error: `Unknown worker provider: ${aiId}` };
  }

  async function runSingleFlowchartNode(nodeIndex) {
    if (state.isBusy) {
      setGlobalAlert('A run is already in progress. Wait for it to finish or click Cancel Run.');
      return;
    }
    const task = state.currentPlan?.tasks?.[nodeIndex] || (state.results[nodeIndex] ? {
      ai: state.results[nodeIndex].ai,
      role: state.results[nodeIndex].role,
      effort: state.effortBudget === 'auto' ? 'medium' : state.effortBudget,
      prompt: state.currentMasterPrompt
    } : null);
    if (!task) return;

    const targetAi = task.ai;
    const targetName = state.adapterMap[targetAi]?.name || targetAi;
    const effort = task.effort || task.complexity || (state.effortBudget === 'auto' ? 'medium' : state.effortBudget);
    let promptToRun = task.prompt || state.currentMasterPrompt;
    if (!promptToRun) return;

    promptToRun = withUpstream(promptToRun, state.currentPlan?.tasks || [], state.results, nodeIndex);

    // If user typed per-node feedback, include prior output + feedback critique
    const feedbackText = String(task.feedback || '').trim();
    const prevOutput = state.results[nodeIndex]?.ok ? String(state.results[nodeIndex].text || '').trim() : '';
    if (feedbackText) {
      promptToRun = prevOutput
        ? `${promptToRun}

[Previous Output to Refine]:
${prevOutput.slice(0, 6000)}

[User Feedback / Required Changes]:
${feedbackText}`
        : `${promptToRun}

[Additional User Feedback / Instructions]:
${feedbackText}`;
    }

    if (targetAi === 'manual') {
      state.isAwaitingReview = false;
      if (state.currentPlan) renderPlanCard(state.currentPlan, false);
      setPipelineStatus('Copy/Paste Mode — Use Copy Prompt & Paste Reply on each node', 'idle');
      setGlobalAlert('Copy/Paste Mode is active: click "Copy Prompt" on each node card, paste the reply back, then click Re-Synthesize.');
      return;
    }

    const activeRunId = ++state.runId;
    setRunningControls(true);
    setGlobalAlert('');
    startElapsedTimer();
    setProviderStatus(targetAi, 'running');
    if (state.currentPlan) renderPlanCard(state.currentPlan, false);
    setPipelineStatus(`${feedbackText ? 'Refining' : 'Running'} Node ${nodeIndex + 1} via ${targetName} (${effort.toUpperCase()})...`, 'running');
    addActivityLog(`${feedbackText ? 'Refining' : 'Running'} Node ${nodeIndex + 1} via ${targetName} (${effort.toUpperCase()})...`, 'info');

    try {
      const started = performance.now();
      const outcome = await executeTaskWithFailover(targetAi, promptToRun, effort);
      const elapsedMs = performance.now() - started;

      if (activeRunId !== state.runId) return;

      const resolvedAi = outcome.finalAi || targetAi;
      setProviderStatus(targetAi, outcome.ok ? 'done' : 'failed');
      const updatedRes = {
        ai: resolvedAi,
        name: state.adapterMap[resolvedAi]?.name || resolvedAi,
        role: task.role || 'Specialist Node',
        ok: Boolean(outcome.ok),
        partial: Boolean(outcome.partial),
        rateLimited: Boolean(outcome.rateLimited),
        failoverNote: outcome.failoverNote || '',
        text: outcome.text || '',
        error: outcome.error || '',
        elapsedMs
      };
      state.results = sanitizeResultsArray(state.results, state.currentPlan?.tasks || [], state.adapterMap);
      state.results[nodeIndex] = updatedRes;
      renderIndividualResponses(state.results);
      addActivityLog(
        `Node ${nodeIndex + 1} (${updatedRes.name}): ${outcome.ok ? 'Done' : (outcome.rateLimited ? 'Quota Limit' : 'Failed')} (${(elapsedMs / 1000).toFixed(1)}s)`,
        outcome.ok ? 'ok' : 'error'
      );
      setPipelineStatus(
        outcome.ok ? `Node ${nodeIndex + 1} Complete — Click Re-Synthesize to refresh report` : `Node ${nodeIndex + 1} Failed`,
        outcome.ok ? 'done' : 'failed'
      );
    } catch (err) {
      setProviderStatus(targetAi, 'failed');
      setGlobalAlert(`Node ${nodeIndex + 1} error: ${err?.message || String(err)}`);
      addActivityLog(`Node ${nodeIndex + 1} error: ${err?.message || String(err)}`, 'error');
    } finally {
      if (activeRunId === state.runId) {
        stopElapsedTimer();
        setRunningControls(false);
        if (state.currentPlan) renderPlanCard(state.currentPlan, false);
        await persistCurrentRun();
      }
    }
  }

  async function retrySingleAgent(resultIndex) {
    return runSingleFlowchartNode(resultIndex);
  }

  function renderIndividualResponses(results) {
    el.responsesCard.classList.remove('hidden');
    el.responsesAccordionList.innerHTML = '';

    const safeResults = (results || []).filter(Boolean);
    const okCount = safeResults.filter((r) => r.ok).length;
    el.responsesSummaryBadge.textContent = `${okCount} / ${safeResults.length} succeeded`;
    el.resynthesizeBtn.disabled = state.isBusy || okCount === 0;

    safeResults.forEach((res, idx) => {
      const adapter = state.adapterMap[res.ai];
      const details = document.createElement('details');
      details.className = 'response-accordion';
      if (!res.ok) details.open = true;

      const summary = document.createElement('summary');
      const left = document.createElement('div');
      left.className = 'accordion-left';
      const dot = document.createElement('span');
      dot.className = 'provider-color-dot';
      dot.style.backgroundColor = adapter?.accent || '#6366f1';
      const title = document.createElement('strong');
      title.textContent = `${adapter ? adapter.name : res.ai} — ${res.role}${res.failoverNote ? ` (${res.failoverNote})` : ''}`;
      left.append(dot, title);

      const right = document.createElement('div');
      right.className = 'accordion-right';
      const elapsed = document.createElement('span');
      elapsed.className = 'elapsed-text';
      elapsed.textContent = `${(res.elapsedMs / 1000).toFixed(1)}s`;
      const pill = document.createElement('span');
      pill.className = `pill ${res.ok ? 'pill-done' : res.muted ? 'pill-muted' : res.skipped ? 'pill-skipped' : 'pill-failed'}`;
      pill.textContent = res.ok
        ? (res.partial ? 'Done (Partial)' : 'Done')
        : res.muted
          ? 'Muted'
          : res.skipped
            ? 'Skipped'
            : (res.rateLimited ? 'Quota Limit' : 'Failed');
      right.append(elapsed, pill);

      summary.append(left, right);

      const body = document.createElement('div');
      body.className = 'accordion-body';

      const toolbar = document.createElement('div');
      toolbar.className = 'accordion-toolbar';

      if (res.ok && res.text) {
        const copyBtn = document.createElement('button');
        copyBtn.className = 'btn btn-ghost btn-sm';
        copyBtn.type = 'button';
        copyBtn.textContent = 'Copy';
        copyBtn.addEventListener('click', async () => {
          await window.orchestraAPI.copyText(res.text);
          copyBtn.textContent = 'Copied!';
          setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1200);
        });
        toolbar.appendChild(copyBtn);
      }

      const retryBtn = document.createElement('button');
      retryBtn.className = 'btn btn-secondary btn-sm';
      retryBtn.type = 'button';
      retryBtn.textContent = 'Retry Node';
      retryBtn.addEventListener('click', () => retrySingleAgent(idx));
      toolbar.appendChild(retryBtn);

      if (res.ok) {
        const mdWrap = document.createElement('div');
        mdWrap.className = 'markdown-body';
        mdWrap.innerHTML = renderMarkdown(res.text);
        body.append(toolbar, mdWrap);
      } else {
        const errWrap = document.createElement('div');
        errWrap.className = 'accordion-error-wrap';
        const errP = document.createElement('p');
        errP.className = 'accordion-error';
        errP.textContent = res.error || 'Failed to capture response.';

        const errActions = document.createElement('div');
        errActions.className = 'action-buttons';
        if (String(res.ai || '').startsWith('api_')) {
          const cfgBtn = document.createElement('button');
          cfgBtn.className = 'open-tab-btn';
          cfgBtn.type = 'button';
          cfgBtn.textContent = 'Open Free APIs';
          cfgBtn.addEventListener('click', () => switchView('freeapi'));
          errActions.appendChild(cfgBtn);
        }
        errActions.appendChild(retryBtn);
        errWrap.append(errP, errActions);
        body.appendChild(errWrap);
      }

      details.append(summary, body);
      el.responsesAccordionList.appendChild(details);
    });
  }

  function renderFinalReport(markdownText, synthLabel) {
    state.finalReportMarkdown = markdownText;
    state.finalSynthLabel = synthLabel;
    el.reportCard.classList.remove('hidden');
    el.reportSynthBadge.textContent = `Synthesized by ${synthLabel}`;
    el.reportRendered.innerHTML = renderMarkdown(markdownText);
    el.reportRaw.textContent = markdownText;
    el.reportRendered.classList.toggle('hidden', state.showRawReport);
    el.reportRaw.classList.toggle('hidden', !state.showRawReport);
  }

  async function runSynthesisPass(plan, successfulOutputs, activeRunId) {
    let synthChoice = resolveSynthesizerChoice(plan);
    const synthEffort = state.effortBudget === 'auto' ? 'medium' : state.effortBudget;

    if (synthChoice === 'none') {
      const rawBundle = successfulOutputs
        .map((item) => `## ${item.name} — ${item.role}\n\n${item.text}`)
        .join('\n\n');
      renderFinalReport(rawBundle, 'Combined Raw Outputs');
      setPipelineStatus('Complete', 'done');
      addActivityLog('Skipped synthesis — combined raw outputs', 'ok');
      return;
    }

    // Pick fastest healthy web AI when local synthesis is unavailable or No Local AI is active
    const rankedHealthyWebAis = [...successfulOutputs]
      .sort((a, b) => (a.elapsedMs || 999999) - (b.elapsedMs || 999999))
      .map((item) => item.ai)
      .filter((ai, idx, arr) => ai && state.adapterMap[ai] && arr.indexOf(ai) === idx);

    // Optional Adversarial Audit & Refinement Pass before Final Synthesis
    let auditCritique = '';
    state.lastAuditCritique = '';
    if (state.auditPass && successfulOutputs.length > 0) {
      let auditorId = state.auditorChoice || 'auto';
      if (auditorId === 'auto') {
        const bestApi = freeApiCtrl.getBestConfiguredProvider('api_groq');
        auditorId = bestApi ? bestApi.id : (isLocalWorkerReady() ? 'local' : '');
      }
      if (auditorId && auditorId.startsWith('api_') && state.freeApiMap[auditorId]?.configured) {
        const auditMeta = state.freeApiMap[auditorId];
        setPipelineStatus(`Auditing specialist drafts via ${auditMeta.shortName}...`, 'running');
        addActivityLog(`Running Adversarial Audit Pass via ${auditMeta.name}...`, 'info');
        const auditStarted = performance.now();
        const auditRes = await window.orchestraAPI.freeApiAudit({
          providerId: auditorId,
          masterPrompt: state.currentMasterPrompt,
          outputs: successfulOutputs,
          timeoutMs: 90000
        });
        if (activeRunId !== state.runId) return;
        if (auditRes && auditRes.ok && auditRes.text) {
          auditCritique = auditRes.text;
          state.lastAuditCritique = auditCritique;
          addActivityLog(`Audit Pass complete via ${auditMeta.shortName} (${((performance.now() - auditStarted) / 1000).toFixed(1)}s)`, 'ok');
          const withoutPrevAudit = (state.results || []).filter((r) => r && r.role !== 'Adversarial Audit & Critique');
          state.results = [
            ...withoutPrevAudit,
            {
              ai: auditorId,
              name: auditMeta.name,
              role: 'Adversarial Audit & Critique',
              ok: true,
              partial: false,
              text: auditCritique,
              error: '',
              elapsedMs: performance.now() - auditStarted
            }
          ];
          renderIndividualResponses(state.results);
        } else {
          addActivityLog(`Audit Pass skipped (${auditRes?.error || 'no response'}) — proceeding to synthesis`, 'warn');
        }
      } else if (auditorId === 'local' && isLocalWorkerReady()) {
        setPipelineStatus('Auditing specialist drafts via Local AI...', 'running');
        addActivityLog('Running Adversarial Audit Pass via Local AI...', 'info');
        const auditStarted = performance.now();
        const auditPromptText = `Review these specialist AI drafts for the task "${state.currentMasterPrompt}" and list contradictions, calculation/logic errors, missing edge cases, and ungrounded claims in concise bullets:\n\n${successfulOutputs.map((o) => `## ${o.name} (${o.role})\n${o.text.slice(0, 6000)}`).join('\n\n')}`;
        const localAudit = await executeTaskWithFailover('local', auditPromptText, 'medium', { skipEffortDirective: true });
        if (activeRunId !== state.runId) return;
        if (localAudit && localAudit.ok && localAudit.text) {
          auditCritique = localAudit.text;
          state.lastAuditCritique = auditCritique;
          addActivityLog(`Local Audit Pass complete (${((performance.now() - auditStarted) / 1000).toFixed(1)}s)`, 'ok');
        }
      } else {
        addActivityLog('Audit Pass enabled, but no Free API key or Local model is configured — skipping audit.', 'warn');
      }
    }

    if (synthChoice === 'local' && (state.routerBackend === 'nolocal' || state.routerBackend === 'freeapi' || !el.routerModelSelect.value)) {
      const bestApi = freeApiCtrl.getBestConfiguredProvider('api_gemini');
      const bestWeb = rankedHealthyWebAis.find((id) => id !== 'manual') || 'manual';
      const fallbackChoice = bestApi ? bestApi.id : bestWeb;
      if (fallbackChoice) {
        addActivityLog(`Local synthesizer unavailable — auto-routing synthesis to ${state.adapterMap[fallbackChoice]?.name || fallbackChoice}`, 'warn');
        synthChoice = fallbackChoice;
      }
    }

    let synthLabel = getSynthesizerDisplayName(synthChoice);
    setPipelineStatus(`Synthesizing via ${synthLabel}...`, 'running');
    addActivityLog(`Synthesizing via ${synthLabel}...`, 'info');

    const modeCfg = OUTPUT_MODES[state.outputMode] || OUTPUT_MODES.report;
    const combinedSynthInstructions = [plan?.synthesis_prompt_template || '', modeCfg.synthDirective]
      .filter(Boolean)
      .join('\n\n');

    const bundlePrompt = await window.orchestraAPI.buildSynthesisPrompt({
      masterPrompt: state.currentMasterPrompt,
      planSummary: plan?.plan_summary || '',
      synthesisInstructions: combinedSynthInstructions,
      outputs: successfulOutputs,
      auditCritique,
      effort: synthEffort,
      outputMode: state.outputMode
    });

    if (synthChoice === 'manual' || (synthChoice !== 'local' && !String(synthChoice || '').startsWith('api_'))) {
      await window.orchestraAPI.copyText(bundlePrompt);
      const rawBundle = successfulOutputs
        .map((item) => `## ${item.name} — ${item.role}\n\n${item.text}`)
        .join('\n\n');
      renderFinalReport(rawBundle, 'Copy/Paste Bundle (Synthesis Prompt Copied to Clipboard)');
      setPipelineStatus('Synthesis Prompt Copied — Paste into your AI', 'done');
      addActivityLog('Copied full Synthesis Prompt to clipboard (Copy/Paste Assisted Mode)', 'ok');
      return;
    }

    let synthResult;
    if (String(synthChoice || '').startsWith('api_')) {
      synthResult = await window.orchestraAPI.freeApiSynthesize({
        providerId: synthChoice,
        masterPrompt: state.currentMasterPrompt,
        planSummary: plan?.plan_summary || '',
        synthesisInstructions: combinedSynthInstructions,
        outputs: successfulOutputs,
        auditCritique,
        effort: synthEffort,
        outputMode: state.outputMode,
        timeoutMs: Math.max(state.timeoutSec * 1000, 150000)
      });
    } else if (synthChoice === 'local') {
      const cfg = getActiveBackendConfig();
      const synthPayload = {
        masterPrompt: state.currentMasterPrompt,
        planSummary: plan?.plan_summary || '',
        synthesisInstructions: combinedSynthInstructions,
        outputs: successfulOutputs,
        auditCritique,
        effort: synthEffort,
        outputMode: state.outputMode,
        model: el.routerModelSelect.value,
        baseUrl: (el.routerUrlInput.value || cfg.defaultUrl).trim()
      };
      synthResult =
        state.routerBackend === 'ollama'
          ? await window.orchestraAPI.synthesizeLocal(synthPayload)
          : await window.orchestraAPI.synthesizeLocalLMStudio(synthPayload);
    } else {
      setProviderStatus(synthChoice, 'running');
      synthResult = await executeTaskWithFailover(synthChoice, bundlePrompt, synthEffort, { skipEffortDirective: true });
      if (activeRunId === state.runId) {
        setProviderStatus(synthChoice, synthResult.ok ? 'done' : 'failed');
      }
    }

    if (activeRunId !== state.runId) return;

    // Automatic Synthesis Failover: if primary synthesizer failed/timed out, try the fastest healthy AI
    if ((!synthResult.ok || !synthResult.text) && state.autoFailover) {
      const backupSynth = freeApiCtrl.getConfiguredProviders().map((p) => p.id).find((id) => id !== synthChoice && id !== synthResult?.finalAi) || (synthChoice !== 'local' && isLocalWorkerReady() ? 'local' : null);
      if (backupSynth) {
        const backupName = state.adapterMap[backupSynth]?.name || backupSynth;
        addActivityLog(`Synthesis via ${synthLabel} failed (${synthResult.error || 'timeout'}). Auto-failing over synthesis to ${backupName}...`, 'warn');
        setPipelineStatus(`Failover synthesis via ${backupName}...`, 'running');
        setProviderStatus(backupSynth, 'running');
        const backupRes = await executeTaskWithFailover(backupSynth, bundlePrompt, synthEffort, { skipEffortDirective: true });
        if (activeRunId !== state.runId) return;
        setProviderStatus(backupSynth, backupRes.ok ? 'done' : 'failed');
        if (backupRes.ok && backupRes.text) {
          synthResult = {
            ...backupRes,
            failoverNote: `failover from ${synthLabel} -> ${backupName}`
          };
          synthLabel = backupName;
        }
      }
    }

    if (synthResult.ok && synthResult.text) {
      const usedLabel = synthResult.failoverNote ? `${synthLabel} (${synthResult.failoverNote})` : synthLabel;
      renderFinalReport(synthResult.text, usedLabel);
      setPipelineStatus('Complete', 'done');
      addActivityLog(`Synthesis complete via ${usedLabel}`, 'ok');
    } else {
      const fallbackBundle = successfulOutputs
        .map((item) => `## ${item.name} — ${item.role}\n\n${item.text}`)
        .join('\n\n');
      renderFinalReport(fallbackBundle, 'Fallback Bundle (Synthesis Failed)');
      setGlobalAlert(
        `Synthesis via ${synthLabel} failed (${synthResult.error || 'Unknown error'}). Displaying combined specialist outputs instead.`
      );
      setPipelineStatus('Completed with Warning', 'failed');
      addActivityLog(`Synthesis failed via ${synthLabel}: ${synthResult.error || 'Unknown error'}`, 'error');
    }
  }

  async function handleResynthesize() {
    if (state.isBusy) return;
    const successfulOutputs = state.results.filter((r) => r.ok && r.text.trim().length > 0);
    if (successfulOutputs.length === 0) {
      setGlobalAlert('No successful specialist outputs available to synthesize.');
      return;
    }

    const activeRunId = ++state.runId;
    setRunningControls(true);
    setGlobalAlert('');
    startElapsedTimer();

    await runSynthesisPass(state.currentPlan || {}, successfulOutputs, activeRunId);

    if (activeRunId !== state.runId) return;
    stopElapsedTimer();
    setRunningControls(false);
    await persistCurrentRun();
  }

  async function dispatchPlanTasks(plan) {
    const kept = plan.tasks.map((_, i) => i).filter((i) => plan.tasks[i].prompt?.trim());
    const validTasks = kept.map((i) => {
      const to = kept.indexOf(plan.tasks[i].redirectTo);
      return { ...plan.tasks[i], redirectTo: to >= 0 && to !== kept.indexOf(i) ? to : 'synthesis' };
    });
    if (validTasks.length === 0) {
      setGlobalAlert('All action node prompts are empty. Enter at least one prompt before continuing.');
      return;
    }
    const level = validTasks.map(() => 0);
    for (let pass = 0; pass < validTasks.length; pass += 1) {
      validTasks.forEach((t, i) => {
        if (typeof t.redirectTo === 'number') level[t.redirectTo] = Math.max(level[t.redirectTo], level[i] + 1);
      });
    }
    if (level.some((l) => l >= validTasks.length)) {
      setGlobalAlert('Node redirects form a loop. Point one of them back to Synthesis.');
      return;
    }
    plan = { ...plan, tasks: validTasks };
    state.currentPlan = plan;

    const activeRunId = ++state.runId;
    setRunningControls(true);
    state.isAwaitingReview = false;
    el.dispatchPlanBtn.disabled = true;
    el.cancelPlanBtn.disabled = true;
    el.editPlanBtn.disabled = true;
    setGlobalAlert('');
    renderPlanCard({ ...plan, tasks: validTasks }, false);

    for (const adapter of state.adapters) setProviderStatus(adapter.id, 'idle');
    for (const task of validTasks) setProviderStatus(task.ai, 'queued');

    startElapsedTimer();
    setPipelineStatus(`Running ${validTasks.length} flowchart node(s)...`, 'running');
    addActivityLog(`Executing ${validTasks.length} action node(s) in parallel...`, 'info');

    // Wave-based execution supporting Node Redirect chaining (upstream nodes feed downstream nodes) + Muted nodes
    const results = new Array(validTasks.length).fill(null);
    const runWave = async (indices) => {
      await Promise.all(
        indices.map(async (idx) => {
          const task = validTasks[idx];
          if (task.muted) {
            results[idx] = {
              ai: task.ai,
              name: state.adapterMap[task.ai]?.name || task.ai,
              role: task.role,
              ok: false,
              muted: true,
              partial: false,
              text: '',
              error: 'Node was muted by user.',
              elapsedMs: 0
            };
            return;
          }
          const upstreamIndices = validTasks
            .map((t, i) => (t.redirectTo === idx ? i : -1))
            .filter((i) => i >= 0);
          if (upstreamIndices.length > 0) {
            const failedUpstreams = upstreamIndices.filter((i) => !results[i]?.ok && !results[i]?.muted);
            if (failedUpstreams.length > 0) {
              results[idx] = {
                ai: task.ai,
                name: state.adapterMap[task.ai]?.name || task.ai,
                role: task.role,
                ok: false,
                skipped: true,
                partial: false,
                text: '',
                error: `Skipped because upstream node(s) ${failedUpstreams.map((i) => i + 1).join(', ')} failed.`,
                elapsedMs: 0
              };
              return;
            }
          }
          let promptToRun = withUpstream(task.prompt, validTasks, results, idx);
          if (task.feedback && String(task.feedback).trim()) {
            promptToRun = `${promptToRun}

[User Feedback / Guidance]:
${String(task.feedback).trim()}`;
          }

          const started = performance.now();
          setProviderStatus(task.ai, 'running');
          try {
            const outcome = await executeTaskWithFailover(task.ai, promptToRun, task.effort || task.complexity || 'medium');
            const elapsedMs = performance.now() - started;
            if (activeRunId !== state.runId) return;
            const resolvedAi = outcome.finalAi || task.ai;
            setProviderStatus(task.ai, outcome.ok ? 'done' : 'failed');
            addActivityLog(
              `${state.adapterMap[resolvedAi]?.name || resolvedAi}: ${outcome.ok ? 'Done' : (outcome.rateLimited ? 'Quota Limit' : 'Failed')} (${(elapsedMs / 1000).toFixed(1)}s)${outcome.failoverNote ? ' [' + outcome.failoverNote + ']' : ''}`,
              outcome.ok ? 'ok' : 'error'
            );
            results[idx] = {
              ai: resolvedAi,
              name: state.adapterMap[resolvedAi]?.name || resolvedAi,
              role: task.role,
              ok: Boolean(outcome.ok),
              partial: Boolean(outcome.partial),
              rateLimited: Boolean(outcome.rateLimited),
              failoverNote: outcome.failoverNote || '',
              text: outcome.text || '',
              error: outcome.error || '',
              elapsedMs
            };
          } catch (err) {
            setProviderStatus(task.ai, 'failed');
            results[idx] = {
              ai: task.ai,
              name: state.adapterMap[task.ai]?.name || task.ai,
              role: task.role,
              ok: false,
              partial: false,
              text: '',
              error: err?.message || String(err),
              elapsedMs: 0
            };
          }
        })
      );
    };

    for (let l = 0; l <= Math.max(...level); l += 1) {
      await runWave(level.map((v, i) => (v === l ? i : -1)).filter((i) => i >= 0));
      if (activeRunId !== state.runId) return;
    }

    state.results = results;
    renderIndividualResponses(results);

    const successfulOutputs = results.filter((r) => r.ok && r.text.trim().length > 0);
    if (successfulOutputs.length === 0) {
      stopElapsedTimer();
      setGlobalAlert('All action nodes failed. Check your AI tabs for login or quota limits, or switch to Account 2/3.');
      setPipelineStatus('Failed', 'failed');
      setRunningControls(false);
      el.dispatchPlanBtn.disabled = false;
      el.cancelPlanBtn.disabled = false;
      el.editPlanBtn.disabled = false;
      el.editPlanBtn.classList.remove('hidden');
      await persistCurrentRun();
      return;
    }

    await runSynthesisPass(plan, successfulOutputs, activeRunId);
    if (activeRunId !== state.runId) return;

    stopElapsedTimer();
    setRunningControls(false);
    el.dispatchPlanBtn.disabled = false;
    el.cancelPlanBtn.disabled = false;
    el.editPlanBtn.disabled = false;
    el.editPlanBtn.classList.remove('hidden');
    if (state.currentPlan) renderPlanCard(state.currentPlan, false);
    await persistCurrentRun();
  }

  async function handleOrchestrate() {
    if (state.isBusy) return;

    const masterPrompt = el.masterPromptInput.value.trim();
    if (!masterPrompt) {
      setGlobalAlert('Enter a master prompt before running.');
      return;
    }

    const enabledProviders = state.adapters
      .filter((a) => state.enabled[a.id] && (!a.isFreeApi || a.configured))
      .map((a) => a.id);
    if (state.localWorker && isLocalWorkerReady()) {
      state.adapterMap.local = getLocalWorkerDescriptor();
      enabledProviders.push('local');
    }
    if (enabledProviders.length === 0) {
      setGlobalAlert('Enable at least one AI agent in the left sidebar or add a Free API key in the Free APIs tab.');
      return;
    }

    state.currentRunRecordId = null;
    state.currentMasterPrompt = masterPrompt;
    resetRunOutputState(state);
    el.reportCard.classList.add('hidden');
    el.responsesCard.classList.add('hidden');
    state.currentPlan = null;
    setGlobalAlert('');
    el.reportCard.classList.add('hidden');
    el.responsesCard.classList.add('hidden');
    el.editPlanBtn.classList.add('hidden');

    const resolvedEffort = state.effortBudget === 'auto' ? 'medium' : state.effortBudget;

    // Broadcast Mode
    if (state.dispatchStrategy === 'broadcast') {
      const defaultSynth = enabledProviders.includes('api_gemini') ? 'api_gemini' : enabledProviders.includes('api_openrouter') ? 'api_openrouter' : enabledProviders[0];
      const broadcastPlan = {
        plan_summary: `Broadcast mode — sending the exact prompt to ${enabledProviders.length} enabled AI(s) in parallel.`,
        tasks: enabledProviders.map((id, idx) => ({
          id: `node_${idx + 1}`,
          ai: id,
          role: 'Parallel Perspective',
          complexity: resolvedEffort,
          effort: resolvedEffort,
          prompt: masterPrompt
        })),
        synthesizer: defaultSynth,
        synthesis_prompt_template:
          'Compare and merge the parallel AI responses below into one comprehensive, structured Markdown report, highlighting areas of consensus and key differences.'
      };
      state.currentPlan = broadcastPlan;
      await dispatchPlanTasks(broadcastPlan);
      return;
    }

    // Smart Flowchart (MoA) Mode — supports LM Studio, Ollama, No Local AI (Instant Built-in or Web AI), and Auto-Fallback
    const cfg = getActiveBackendConfig();
    const selectedModel = el.routerModelSelect.value;
    const promptWithFiles =
      state.attachedFiles.length > 0
        ? `${masterPrompt}\n\n[User attached ${state.attachedFiles.length} file(s): ${state.attachedFiles.map((f) => f.name).join(', ')}]`
        : masterPrompt;

    const runBuiltinFallback = async (reasonMsg) => {
      if (reasonMsg) {
        addActivityLog(reasonMsg, 'warn');
        setGlobalAlert(reasonMsg);
      }
      return window.orchestraAPI.routePromptBuiltin({
        masterPrompt: promptWithFiles,
        enabledProviders,
        defaultEffort: state.effortBudget,
        attachedCount: state.attachedFiles.length
      });
    };

    if (state.routerBackend !== 'nolocal' && state.routerBackend !== 'freeapi' && !selectedModel && !state.routerFallback) {
      setGlobalAlert(`${cfg.name} is offline or has no model loaded. ${cfg.offlineHint} Enable "Auto-fallback if slow/offline" or switch to "No Local AI".`);
      return;
    }

    const activeRunId = ++state.runId;
    setRunningControls(true);
    state.isAwaitingReview = false;

    for (const adapter of state.adapters) setProviderStatus(adapter.id, 'idle');

    startElapsedTimer();
    let routeResult = null;

    if (state.routerBackend === 'freeapi') {
      const targetId = state.freeApiRouter || 'api_groq';
      const meta = state.freeApiMap[targetId];
      if (!meta || !meta.configured) {
        routeResult = await runBuiltinFallback(
          `Free API Router (${meta?.name || targetId}) has no API key yet — auto-switched to Instant Built-in Planner.`
        );
      } else {
        setPipelineStatus(`Building Action Flowchart via ${meta.shortName}...`, 'routing');
        addActivityLog(`Analyzing prompt via ${meta.name} (${meta.model})...`, 'info');
        routeResult = await window.orchestraAPI.freeApiRoute({
          providerId: targetId,
          masterPrompt: promptWithFiles,
          enabledProviders,
          defaultEffort: state.effortBudget,
          timeoutMs: 45000
        });
        if (activeRunId !== state.runId) return;
        if ((!routeResult || !routeResult.ok || !routeResult.plan) && !routeResult?.canceled && state.routerFallback) {
          routeResult = await runBuiltinFallback(
            `${meta.shortName} router failed (${routeResult?.error || 'invalid JSON'}) — auto-switched to Instant Built-in Planner.`
          );
        }
      }
    } else if (state.routerBackend === 'nolocal') {
      setPipelineStatus('Building Action Flowchart (Instant Built-in Planner)...', 'routing');
      addActivityLog('Analyzing prompt via Instant Built-in Planner (0 ms, Zero Local AI)...', 'info');
      routeResult = await runBuiltinFallback('');
    } else if (!selectedModel && state.routerFallback) {
      setPipelineStatus('Local router offline — using Instant Built-in Planner...', 'routing');
      routeResult = await runBuiltinFallback(
        `${cfg.name} is offline or has no model loaded — auto-switched to Instant Built-in Flowchart Planner.`
      );
    } else {
      const routeTimeoutMs = state.routerFallback ? state.routerTimeoutSec * 1000 : 180000;
      state.skipLocalRequested = false;
      el.skipLocalBtn.classList.remove('hidden');
      setPipelineStatus(`Building Action Flowchart via ${cfg.name}...`, 'routing');
      addActivityLog(
        `Analyzing prompt via ${cfg.name} (${selectedModel})${state.routerFallback ? ` [auto-fallback after ${state.routerTimeoutSec}s]` : ''}...`,
        'info'
      );

      const routePayload = {
        masterPrompt: promptWithFiles,
        enabledProviders,
        model: selectedModel,
        defaultEffort: state.effortBudget,
        timeoutMs: routeTimeoutMs,
        baseUrl: (el.routerUrlInput.value || cfg.defaultUrl).trim()
      };
      routeResult =
        state.routerBackend === 'ollama'
          ? await window.orchestraAPI.routePrompt(routePayload)
          : await window.orchestraAPI.routePromptLMStudio(routePayload);
      el.skipLocalBtn.classList.add('hidden');

      if (activeRunId !== state.runId) return;

      if (state.skipLocalRequested) {
        state.skipLocalRequested = false;
        routeResult = await runBuiltinFallback(
          `Skipped waiting for ${cfg.name} — built flowchart instantly with Built-in Planner.`
        );
      } else if ((!routeResult.ok || !routeResult.plan) && !routeResult.canceled && state.routerFallback) {
        routeResult = await runBuiltinFallback(
          `${cfg.name} ${routeResult.timedOut ? `took longer than ${state.routerTimeoutSec}s` : 'failed/offline'} — auto-switched to Instant Built-in Flowchart Planner.`
        );
      }
    }

    if (activeRunId !== state.runId) return;

    if (!routeResult || !routeResult.ok || !routeResult.plan) {
      stopElapsedTimer();
      setGlobalAlert(routeResult?.error || `${cfg.name} routing failed.`);
      setPipelineStatus('Routing Failed', 'failed');
      addActivityLog(`${cfg.name} routing failed: ${routeResult?.error || 'Unknown error'}`, 'error');
      setRunningControls(false);
      return;
    }

    state.currentPlan = routeResult.plan;
    addActivityLog(`Action Flowchart ready (${routeResult.plan.tasks.length} node(s))`, 'ok');

    if (state.executionMode === 'review') {
      stopElapsedTimer();
      state.isAwaitingReview = true;
      setRunningControls(false);
      renderPlanCard(routeResult.plan, true);
      setPipelineStatus('Review Flowchart — Swap AI models or click Continue', 'idle');
      el.dispatchPlanBtn.disabled = false;
      el.cancelPlanBtn.disabled = false;
      return;
    }

    await dispatchPlanTasks(routeResult.plan);
  }

  /* --------------------------------------------------------------------------
   * Event Listeners & Boot
   * ------------------------------------------------------------------------ */
  function bindEvents() {
    window.addEventListener('unhandledrejection', (ev) => {
      const msg = ev.reason?.message || String(ev.reason);
      addActivityLog(`Unexpected error: ${msg}`, 'error');
      if (!state.isBusy) return;
      state.runId += 1;
      tabLocks.clear();
      stopElapsedTimer();
      setRunningControls(false);
      el.dispatchPlanBtn.disabled = el.cancelPlanBtn.disabled = el.editPlanBtn.disabled = false;
      setPipelineStatus('Failed', 'failed');
      setGlobalAlert(`Run stopped: ${msg}`);
    });
    el.navOrchestratorBtn.addEventListener('click', () => switchView('orchestrator'));
    if (el.navFreeapiBtn) el.navFreeapiBtn.addEventListener('click', () => switchView('freeapi'));
    if (el.openFreeapiHubBtn) el.openFreeapiHubBtn.addEventListener('click', () => switchView('freeapi'));
    el.navHistoryBtn.addEventListener('click', () => switchView('history'));

    // File Attachment Picker & Drag-and-Drop
    el.attachFilesBtn.addEventListener('click', async () => {
      const res = await window.orchestraAPI.pickFiles();
      if (res && res.ok && res.files.length > 0) {
        addAttachedFiles(res.files);
        addActivityLog(`Attached ${res.files.length} file(s)`, 'info');
      }
    });

    el.composerDropzone.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      el.composerDropzone.classList.add('drag-over');
    });
    el.composerDropzone.addEventListener('dragleave', () => {
      el.composerDropzone.classList.remove('drag-over');
    });
    el.composerDropzone.addEventListener('drop', async (ev) => {
      ev.preventDefault();
      el.composerDropzone.classList.remove('drag-over');
      const droppedPaths = Array.from(ev.dataTransfer?.files || [])
        .map((f) => window.orchestraAPI.getPathForFile(f))
        .filter(Boolean);
      if (droppedPaths.length > 0) {
        const res = await window.orchestraAPI.readFilesMeta(droppedPaths);
        if (res && res.ok && res.files.length > 0) {
          addAttachedFiles(res.files);
          addActivityLog(`Dropped ${res.files.length} file(s)`, 'info');
        }
      }
    });

    el.historySearchInput.addEventListener('input', () => renderHistoryList());
    el.historyClearBtn.addEventListener('click', async () => {
      if (state.historyItems.length === 0) return;
      const res = await window.orchestraAPI.historyClear();
      if (res && res.ok) {
        state.historyItems = [];
        el.historyCountBadge.textContent = '0';
        renderHistoryList();
        addActivityLog('Cleared saved run history', 'warn');
      }
    });

    document.querySelectorAll('.preset-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.preset;
        if (PROMPT_PRESETS[key]) {
          el.masterPromptInput.value = PROMPT_PRESETS[key];
          el.masterPromptInput.focus();
        }
      });
    });

    if (el.themeObsidianBtn) el.themeObsidianBtn.addEventListener('click', () => applyThemeUi('obsidian'));
    if (el.themeHeliosBtn) el.themeHeliosBtn.addEventListener('click', () => applyThemeUi('helios'));
    if (el.themeDaylightBtn) el.themeDaylightBtn.addEventListener('click', () => applyThemeUi('daylight'));

    el.effortAutoBtn.addEventListener('click', () => applyEffortUi('auto'));
    el.effortLowBtn.addEventListener('click', () => applyEffortUi('low'));
    el.effortMediumBtn.addEventListener('click', () => applyEffortUi('medium'));
    el.effortHighBtn.addEventListener('click', () => applyEffortUi('high'));

    if (el.outputReportBtn) el.outputReportBtn.addEventListener('click', () => applyOutputModeUi('report'));
    if (el.outputPaperBtn) el.outputPaperBtn.addEventListener('click', () => applyOutputModeUi('paper'));
    if (el.outputSlidesBtn) el.outputSlidesBtn.addEventListener('click', () => applyOutputModeUi('slides'));
    if (el.outputVisualsBtn) el.outputVisualsBtn.addEventListener('click', () => applyOutputModeUi('visuals'));

    el.strategyMoaBtn.addEventListener('click', () => applyStrategyUi('moa'));
    el.strategyBroadcastBtn.addEventListener('click', () => applyStrategyUi('broadcast'));
    el.modeAutorunBtn.addEventListener('click', () => applyExecutionModeUi('auto'));
    el.modeReviewBtn.addEventListener('click', () => applyExecutionModeUi('review'));

    el.autofailoverCheckbox.addEventListener('change', () => {
      state.autoFailover = el.autofailoverCheckbox.checked;
      writeStorage(STORAGE_KEYS.autoFailover, state.autoFailover);
    });

    el.timeoutSecInput.addEventListener('change', () => {
      const val = Math.min(600, Math.max(30, Number(el.timeoutSecInput.value) || 120));
      state.timeoutSec = val;
      el.timeoutSecInput.value = String(val);
      writeStorage(STORAGE_KEYS.timeoutSec, val);
    });

    el.refreshRouterBtn.addEventListener('click', () => refreshRouterModels());
    el.monitorTestRouterBtn.addEventListener('click', () => runRouterPingTest());
    el.monitorCheckAllBtn.addEventListener('click', async () => {
      await refreshRouterModels();
      await probeAllAgents(true);
    });

    window.addEventListener('focus', () => {
      if (!state.isBusy) probeAllAgents();
    });

    el.backendLmstudioBtn.addEventListener('click', () => {
      if (state.routerBackend === 'lmstudio') return;
      applyBackendUi('lmstudio');
      refreshRouterModels();
    });

    el.backendOllamaBtn.addEventListener('click', () => {
      if (state.routerBackend === 'ollama') return;
      applyBackendUi('ollama');
      refreshRouterModels();
    });

    if (el.backendFreeapiBtn) {
      el.backendFreeapiBtn.addEventListener('click', () => {
        if (state.routerBackend === 'freeapi') return;
        applyBackendUi('freeapi');
        refreshRouterModels();
      });
    }

    if (el.freeapiRouterSelect) {
      el.freeapiRouterSelect.addEventListener('change', () => {
        state.freeApiRouter = el.freeapiRouterSelect.value || 'api_groq';
        writeStorage(STORAGE_KEYS.freeApiRouter, state.freeApiRouter);
        refreshRouterModels();
      });
    }

    if (el.auditPassCheckbox) {
      el.auditPassCheckbox.addEventListener('change', () => {
        state.auditPass = Boolean(el.auditPassCheckbox.checked);
        writeStorage(STORAGE_KEYS.auditPass, state.auditPass);
        if (el.auditorSelectWrap) el.auditorSelectWrap.classList.toggle('hidden', !state.auditPass);
      });
    }

    if (el.auditorSelect) {
      el.auditorSelect.addEventListener('change', () => {
        state.auditorChoice = el.auditorSelect.value || 'auto';
        writeStorage(STORAGE_KEYS.auditorChoice, state.auditorChoice);
      });
    }

    el.backendNolocalBtn.addEventListener('click', () => {
      if (state.routerBackend === 'nolocal') return;
      applyBackendUi('nolocal');
      refreshRouterModels();
    });

    el.nolocalModeSelect.addEventListener('change', () => {
      state.nolocalMode = el.nolocalModeSelect.value || 'builtin';
      writeStorage(STORAGE_KEYS.nolocalMode, state.nolocalMode);
      refreshRouterModels();
    });

    el.routerFallbackCheckbox.addEventListener('change', () => {
      state.routerFallback = Boolean(el.routerFallbackCheckbox.checked);
      writeStorage(STORAGE_KEYS.routerFallback, state.routerFallback);
    });

    if (el.localWorkerCheckbox) {
      el.localWorkerCheckbox.addEventListener('change', () => {
        state.localWorker = Boolean(el.localWorkerCheckbox.checked);
        writeStorage(STORAGE_KEYS.localWorker, state.localWorker);
        addActivityLog(
          state.localWorker
            ? 'Local AI enabled as specialist worker node (private & unlimited)'
            : 'Local AI set to routing/synthesis only',
          'info'
        );
      });
    }

    el.routerTimeoutInput.addEventListener('change', () => {
      const clamped = Math.min(300, Math.max(15, Number(el.routerTimeoutInput.value) || 120));
      state.routerTimeoutSec = clamped;
      el.routerTimeoutInput.value = String(clamped);
      writeStorage(STORAGE_KEYS.routerTimeoutSec, clamped);
    });

    el.skipLocalBtn.addEventListener('click', async () => {
      if (!state.isBusy) return;
      state.skipLocalRequested = true;
      el.skipLocalBtn.classList.add('hidden');
      await window.orchestraAPI.abortLocal();
    });

    el.routerUrlInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        refreshRouterModels();
      }
    });

    el.synthesizerSelect.addEventListener('change', () => {
      writeStorage(STORAGE_KEYS.synthesizer, el.synthesizerSelect.value);
      if (state.currentPlan) updatePlanSynthesizerBadge(state.currentPlan);
    });

    el.flowSynthSelect.addEventListener('change', () => {
      el.synthesizerSelect.value = el.flowSynthSelect.value;
      writeStorage(STORAGE_KEYS.synthesizer, el.synthesizerSelect.value);
      if (state.currentPlan) updatePlanSynthesizerBadge(state.currentPlan);
    });

    el.routerModelSelect.addEventListener('change', () => {
      if (state.routerHealth.ok) {
        state.routerHealth.model = el.routerModelSelect.value || '';
        updateRouterMonitor();
      }
      if (state.currentPlan) updatePlanSynthesizerBadge(state.currentPlan);
    });

    el.orchestrateBtn.addEventListener('click', () => handleOrchestrate());
    el.cancelRunBtn.addEventListener('click', () => cancelActiveRun());
    el.resynthesizeBtn.addEventListener('click', () => handleResynthesize());

    el.masterPromptInput.addEventListener('keydown', (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        handleOrchestrate();
      }
    });

    el.addNodeBtn.addEventListener('click', () => {
      if (!state.currentPlan || state.isBusy) return;
      const defaultAi = freeApiCtrl.getConfiguredProviders()[0]?.id || (isLocalWorkerReady() ? 'local' : 'manual');
      state.currentPlan.tasks.push({
        id: `node_${state.currentPlan.tasks.length + 1}`,
        ai: defaultAi,
        role: 'Custom Action Node',
        complexity: 'medium',
        effort: state.effortBudget === 'auto' ? 'medium' : state.effortBudget,
        prompt: state.currentMasterPrompt
      });
      renderPlanCard(state.currentPlan, true);
    });

    el.editPlanBtn.addEventListener('click', () => {
      if (!state.currentPlan || state.isBusy) return;
      state.isAwaitingReview = true;
      renderPlanCard(state.currentPlan, true);
      el.dispatchPlanBtn.disabled = false;
      el.cancelPlanBtn.disabled = false;
      setPipelineStatus('Editing Flowchart', 'idle');
      addActivityLog('Editing Action Flowchart nodes', 'info');
    });

    el.dispatchPlanBtn.addEventListener('click', () => {
      if (state.currentPlan && !state.isBusy) dispatchPlanTasks(state.currentPlan);
    });

    el.cancelPlanBtn.addEventListener('click', () => {
      if (state.isBusy) return;
      if (state.isAwaitingReview && state.results.length > 0) {
        state.isAwaitingReview = false;
        renderPlanCard(state.currentPlan, false);
        setPipelineStatus('Ready', 'idle');
        return;
      }
      state.currentPlan = null;
      state.isAwaitingReview = false;
      el.planCard.classList.add('hidden');
      hideElapsedTimer();
      setPipelineStatus('Ready', 'idle');
      addActivityLog('Action Flowchart discarded', 'warn');
    });

    el.clearBtn.addEventListener('click', () => {
      if (state.isBusy) return;
      el.masterPromptInput.value = '';
      state.attachedFiles = [];
      renderAttachments();
      state.currentRunRecordId = null;
      state.currentMasterPrompt = '';
      state.currentPlan = null;
      state.isAwaitingReview = false;
      state.results = [];
      state.finalReportMarkdown = '';
      state.finalSynthLabel = '';
      el.planCard.classList.add('hidden');
      el.reportCard.classList.add('hidden');
      el.responsesCard.classList.add('hidden');
      setGlobalAlert('');
      hideElapsedTimer();
      setPipelineStatus('Ready', 'idle');
      for (const adapter of state.adapters) setProviderStatus(adapter.id, 'idle');
    });

    el.toggleRawReportBtn.addEventListener('click', () => {
      state.showRawReport = !state.showRawReport;
      el.toggleRawReportBtn.textContent = state.showRawReport ? 'Rendered View' : 'Raw Markdown';
      el.reportRendered.classList.toggle('hidden', state.showRawReport);
      el.reportRaw.classList.toggle('hidden', !state.showRawReport);
    });

    el.exportReportBtn.addEventListener('click', async () => {
      if (!state.finalReportMarkdown) return;
      await window.orchestraAPI.exportReport({
        content: state.finalReportMarkdown,
        defaultFileName: 'orchestra-report.md'
      });
    });

    function buildSlidesHtml(markdown, titleText) {
      const safeTitle = String(titleText || 'OrchestraAI Presentation').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
      const rawSections = String(markdown || '').split(/\n(?=##\s+)/).map((s) => s.trim()).filter(Boolean);
      const slides = rawSections.length > 0 ? rawSections : [String(markdown || '')];
      const slideHtmlBlocks = slides.map((sec, i) => {
        const rendered = renderMarkdown(sec);
        return `<section class="slide${i === 0 ? ' active' : ''}" data-slide="${i + 1}"><div class="slide-inner">${rendered}</div></section>`;
      }).join('\n');
      return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${safeTitle}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; background: radial-gradient(circle at top right, #1e1b4b, #090d16 62%); color: #e2e8f0; height: 100vh; overflow: hidden; display: flex; flex-direction: column; }
  .deck-stage { flex: 1; position: relative; overflow: hidden; display: flex; align-items: center; justify-content: center; padding: 36px 56px; }
  .slide { display: none; width: 100%; max-width: 1060px; max-height: 100%; overflow-y: auto; background: rgba(15, 23, 42, 0.78); border: 1px solid rgba(148, 163, 184, 0.18); border-radius: 20px; padding: 40px 48px; box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55); backdrop-filter: blur(12px); }
  .slide.active { display: block; animation: fadeIn 0.25s ease; }
  @keyframes fadeIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
  h1, h2 { margin-top: 0; color: #f8fafc; letter-spacing: -0.02em; }
  h1 { font-size: 2.2rem; background: linear-gradient(90deg, #a78bfa, #60a5fa); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
  h2 { font-size: 1.7rem; border-bottom: 1px solid rgba(148, 163, 184, 0.18); padding-bottom: 10px; }
  h3 { color: #93c5fd; font-size: 1.2rem; }
  p, li { font-size: 1.06rem; line-height: 1.62; color: #cbd5e1; }
  ul, ol { padding-left: 24px; }
  li { margin-bottom: 8px; }
  strong { color: #f8fafc; }
  code { background: rgba(99, 102, 241, 0.18); padding: 2px 6px; border-radius: 5px; font-size: 0.92em; color: #c4b5fd; }
  pre { background: #020617; border: 1px solid rgba(148, 163, 184, 0.18); border-radius: 10px; padding: 14px; overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 0.95rem; }
  th, td { border: 1px solid rgba(148, 163, 184, 0.2); padding: 8px 12px; text-align: left; }
  th { background: rgba(99, 102, 241, 0.18); color: #f8fafc; }
  .deck-bar { display: flex; align-items: center; justify-content: space-between; padding: 12px 28px; background: rgba(2, 6, 23, 0.85); border-top: 1px solid rgba(148, 163, 184, 0.15); font-size: 13px; }
  .deck-controls { display: flex; gap: 10px; align-items: center; }
  button { background: rgba(99, 102, 241, 0.22); color: #f8fafc; border: 1px solid rgba(129, 140, 248, 0.45); border-radius: 8px; padding: 6px 14px; cursor: pointer; font-weight: 600; }
  button:hover { background: rgba(99, 102, 241, 0.42); }
  .progress { height: 3px; background: rgba(99, 102, 241, 0.2); width: 100%; }
  .progress-fill { height: 100%; background: linear-gradient(90deg, #8b5cf6, #38bdf8); transition: width 0.2s ease; }
  @media print { body { height: auto; overflow: visible; background: #0f172a; } .deck-bar, .progress { display: none; } .deck-stage { display: block; padding: 0; } .slide { display: block !important; page-break-after: always; max-height: none; margin: 0 auto 24px; } }
</style>
</head>
<body>
  <div class="progress"><div id="pfill" class="progress-fill"></div></div>
  <main class="deck-stage">${slideHtmlBlocks}</main>
  <footer class="deck-bar">
    <span>OrchestraAI v6.1.0 Presentation • Arrow keys or Space to navigate • Ctrl+P to save PDF</span>
    <div class="deck-controls">
      <button id="prevBtn" type="button">← Prev</button>
      <span id="counter">1 / ${slides.length}</span>
      <button id="nextBtn" type="button">Next →</button>
    </div>
  </footer>
  <script>
    const slides = Array.from(document.querySelectorAll('.slide'));
    let idx = 0;
    function show(n) {
      idx = Math.max(0, Math.min(slides.length - 1, n));
      slides.forEach((s, i) => s.classList.toggle('active', i === idx));
      document.getElementById('counter').textContent = (idx + 1) + ' / ' + slides.length;
      document.getElementById('pfill').style.width = (((idx + 1) / slides.length) * 100) + '%';
    }
    document.getElementById('prevBtn').onclick = () => show(idx - 1);
    document.getElementById('nextBtn').onclick = () => show(idx + 1);
    window.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); show(idx + 1); }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); show(idx - 1); }
    });
    show(0);
  </script>
</body>
</html>`;
    }

    if (el.exportSlidesBtn) {
      el.exportSlidesBtn.addEventListener('click', async () => {
        if (!state.finalReportMarkdown) return;
        const htmlDoc = buildSlidesHtml(state.finalReportMarkdown, state.currentMasterPrompt.slice(0, 60));
        await window.orchestraAPI.exportReport({
          content: htmlDoc,
          defaultFileName: 'orchestra-slides.html'
        });
      });
    }

    el.copyReportBtn.addEventListener('click', async () => {
      if (!state.finalReportMarkdown) return;
      await window.orchestraAPI.copyText(state.finalReportMarkdown);
      const prev = el.copyReportBtn.textContent;
      el.copyReportBtn.textContent = 'Copied!';
      setTimeout(() => { el.copyReportBtn.textContent = prev; }, 1500);
    });

    if (el.toggleLogDrawerBtn && el.monitorLogDrawer) {
      el.toggleLogDrawerBtn.addEventListener('click', () => {
        const isHidden = el.monitorLogDrawer.classList.toggle('hidden');
        el.toggleLogDrawerBtn.innerHTML = isHidden ? 'Logs &#9662;' : 'Logs &#9652;';
      });
    }

    if (typeof ResizeObserver === 'function' && el.flowchartCanvas) {
      const ro = new ResizeObserver(() => scheduleDrawFlowchartEdges());
      ro.observe(el.flowchartCanvas);
    }
    window.addEventListener('resize', () => scheduleDrawFlowchartEdges());

  }

  async function init() {
    bindEvents();

    el.autofailoverCheckbox.checked = state.autoFailover;
    el.timeoutSecInput.value = String(state.timeoutSec);
    const savedSynth = readStorage(STORAGE_KEYS.synthesizer, 'auto');
    if (Array.from(el.synthesizerSelect.options).some((o) => o.value === savedSynth)) {
      el.synthesizerSelect.value = savedSynth;
    }

    if (el.localWorkerCheckbox) el.localWorkerCheckbox.checked = state.localWorker;
    if (el.auditPassCheckbox) el.auditPassCheckbox.checked = state.auditPass;
    if (el.auditorSelectWrap) el.auditorSelectWrap.classList.toggle('hidden', !state.auditPass);
    if (el.auditorSelect) el.auditorSelect.value = state.auditorChoice;
    if (el.freeapiRouterSelect) el.freeapiRouterSelect.value = state.freeApiRouter;

    await freeApiCtrl.refreshCatalog();
    syncPublicAdaptersFromCatalog();
    mountProvidersSidebar();
    applyThemeUi(state.uiTheme);
    applyEffortUi(state.effortBudget);
    applyOutputModeUi(state.outputMode);
    applyBackendUi(state.routerBackend);
    applyExecutionModeUi(state.executionMode);
    renderConnectionIndicators();
    await Promise.all([refreshRouterModels(), refreshHistoryList()]);
    await probeAllAgents();
    startAutoProbeLoop();
  }

  init().catch((err) => {
    console.error('OrchestraAI init failed:', err);
    setGlobalAlert(`Startup error: ${err?.message || String(err)}`);
  });
})();
