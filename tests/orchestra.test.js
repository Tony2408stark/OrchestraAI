const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { HistoryStore } = require('../router/history');
const { routePromptBuiltin } = require('../router/builtin');
const { decorateTaskPrompt, buildSynthesisPrompt, buildAuditPrompt, MAX_SPECIALIST_CHARS } = require('../router/shared');
const { KeyStore } = require('../router/keystore');
const { FREE_API_PROVIDERS, getProviderMeta } = require('../router/free-api');
const { renderMarkdown } = require('../renderer/modules/markdown');
const { resetRunOutputState, sanitizeResultsArray } = require('../renderer/modules/state');

test('State: resetRunOutputState clears old report and run record ID', () => {
  const st = {
    currentRunRecordId: 'run_old',
    results: [{ ok: true, text: 'old' }],
    finalReportMarkdown: '# Old Report',
    finalSynthLabel: 'Gemini Free API'
  };
  resetRunOutputState(st);
  assert.equal(st.currentRunRecordId, null);
  assert.deepEqual(st.results, []);
  assert.equal(st.finalReportMarkdown, '');
  assert.equal(st.finalSynthLabel, '');
});

test('State: sanitizeResultsArray eliminates sparse holes and null entries', () => {
  const sparse = [];
  sparse[1] = { ai: 'api_groq', name: 'Groq Free API', role: 'Audit', ok: true, text: 'Done', elapsedMs: 1200 };
  const tasks = [
    { ai: 'api_gemini', role: 'Research' },
    { ai: 'api_groq', role: 'Audit' }
  ];
  const clean = sanitizeResultsArray(sparse, tasks, {
    api_gemini: { name: 'Gemini Free API' },
    api_groq: { name: 'Groq Free API' }
  });
  assert.equal(clean.length, 2);
  assert.equal(clean[0].ok, false);
  assert.equal(clean[0].skipped, true);
  assert.equal(clean[1].ok, true);
});

test('Markdown: numbered lists with blank lines stay in one <ol> instead of 1, 1, 1', () => {
  const md = '1. First step\n\n2. Second step\n\n3. Third step';
  const html = renderMarkdown(md);
  const olCount = (html.match(/<ol>/g) || []).length;
  const liCount = (html.match(/<li>/g) || []).length;
  assert.equal(olCount, 1);
  assert.equal(liCount, 3);
});

test('Built-in Planner: routes creative prompts to creative roles across Free API & Local workers', () => {
  const res = routePromptBuiltin({
    masterPrompt: 'design a wedding invitation for an autumn garden ceremony',
    enabledProviders: ['api_openrouter', 'api_gemini', 'api_groq', 'local']
  });
  assert.equal(res.ok, true);
  assert.ok(res.plan.tasks.length >= 2);
  for (const task of res.plan.tasks) {
    assert.doesNotMatch(task.role, /math|physics|engineering/i);
  }
});

test('Prompt Decoration & Synthesis: idempotent effort directive, no 400-700 word cap on Paper mode, untrusted framing & size cap', () => {
  const once = decorateTaskPrompt('Write a guide', 'medium');
  const twice = decorateTaskPrompt(once, 'medium');
  assert.equal((twice.match(/\[Token Budget:/g) || []).length, 1);

  const hugeText = 'A'.repeat(MAX_SPECIALIST_CHARS + 500);
  const synth = buildSynthesisPrompt({
    masterPrompt: 'Write a paper on LiFePO4 sizing',
    outputs: [{ name: 'Groq Free API', role: 'Math', text: hugeText, partial: true }],
    effort: 'medium',
    outputMode: 'paper'
  });
  assert.doesNotMatch(synth, /400-700 words/i);
  assert.match(synth, /\[Citation needed\]/);
  assert.match(synth, /<specialist_output provider="Groq Free API" role="Math" status="partial_truncated">/);
  assert.match(synth, /truncated at 12000 chars/);
});

test('HistoryStore: backs up corrupt JSON file instead of silently overwriting', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orchestra-hist-'));
  const filePath = path.join(tmpDir, 'orchestra-history.json');
  fs.writeFileSync(filePath, '{corrupt json!!!', 'utf8');

  const store = new HistoryStore(filePath);
  const listed = store.list();
  assert.equal(listed.ok, true);
  assert.deepEqual(listed.items, []);
  assert.ok(listed.corruptBackup && fs.existsSync(listed.corruptBackup));

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('IPC Parity: every window.orchestraAPI.* call in renderer exists in preload.js and main.js', () => {
  const preloadSrc = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

  const preloadMethods = new Set([...preloadSrc.matchAll(/^\s+(\w+):\s*\(/gm)].map((m) => m[1]));
  const preloadChannels = new Set([...preloadSrc.matchAll(/ipcRenderer\.invoke\('([^']+)'/g)].map((m) => m[1]));
  const mainChannels = new Set([...mainSrc.matchAll(/handleTrusted\('([^']+)'/g)].map((m) => m[1]));

  for (const ch of preloadChannels) {
    assert.ok(mainChannels.has(ch), `preload.js invokes missing main.js IPC channel: ${ch}`);
  }

  const rendererFiles = [
    path.join(__dirname, '..', 'renderer', 'app.js'),
    ...fs.readdirSync(path.join(__dirname, '..', 'renderer', 'modules')).map((f) => path.join(__dirname, '..', 'renderer', 'modules', f))
  ];
  for (const rf of rendererFiles) {
    const content = fs.readFileSync(rf, 'utf8');
    for (const m of content.matchAll(/window\.orchestraAPI\.(\w+)/g)) {
      const fn = m[1];
      assert.ok(preloadMethods.has(fn), `${path.basename(rf)} calls missing preload method: window.orchestraAPI.${fn}`);
    }
  }
});

test('KeyStore: encrypts/decrypts via safeStorage, masks keys, and clears cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orchestra-keys-'));
  const filePath = path.join(tmpDir, 'orchestra-api-keys.json');
  const mockSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(`ENC::${s}`, 'utf8'),
    decryptString: (buf) => buf.toString('utf8').replace(/^ENC::/, '')
  };

  const ks = new KeyStore(filePath, mockSafeStorage);
  ks.saveProviderConfig('api_groq', {
    apiKey: 'gsk_1234567890abcdef',
    model: 'openai/gpt-oss-120b',
    baseUrl: 'https://api.groq.com/openai/v1'
  });

  const rawOnDisk = fs.readFileSync(filePath, 'utf8');
  assert.doesNotMatch(rawOnDisk, /gsk_1234567890abcdef/);

  const cfg = ks.getProviderConfig('api_groq');
  assert.equal(cfg.apiKey, 'gsk_1234567890abcdef');
  assert.equal(cfg.model, 'openai/gpt-oss-120b');
  assert.equal(cfg.encrypted, true);

  const pub = ks.getPublicStatus('api_groq');
  assert.equal(pub.configured, true);
  assert.ok(pub.maskedKey && pub.maskedKey.startsWith('gsk_') && pub.maskedKey.endsWith('cdef'));
  assert.doesNotMatch(pub.maskedKey, /567890/);

  ks.clearProviderKey('api_groq');
  assert.equal(ks.getPublicStatus('api_groq').configured, false);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Audit Pass & Synthesis: buildAuditPrompt and <audit_critique> injection', () => {
  const outputs = [
    { name: 'Groq Free API', role: 'Math', text: 'Total energy = 1020 Wh' },
    { name: 'Gemini Free API', role: 'Architecture', text: 'Use 24V LiFePO4 pack' }
  ];
  const auditPrompt = buildAuditPrompt({ masterPrompt: 'Design portable power system', outputs });
  assert.match(auditPrompt, /Audit & Refinement Critique/);
  assert.match(auditPrompt, /Groq Free API/);
  assert.match(auditPrompt, /1020 Wh/);

  const synthPrompt = buildSynthesisPrompt({
    masterPrompt: 'Design portable power system',
    outputs,
    auditCritique: '- Verify inverter efficiency assumption (90% vs 85%).',
    effort: 'high',
    outputMode: 'report'
  });
  assert.match(synthPrompt, /<audit_critique>/);
  assert.match(synthPrompt, /Verify inverter efficiency assumption/);
});

test('Free API Catalog: all 4 providers have valid HTTPS endpoints and defaults', () => {
  assert.equal(FREE_API_PROVIDERS.length, 4);
  for (const id of ['api_gemini', 'api_groq', 'api_openrouter', 'api_custom']) {
    const meta = getProviderMeta(id);
    assert.ok(meta, `Missing provider ${id}`);
    assert.match(meta.defaultBaseUrl, /^https:\/\//);
    assert.ok(meta.defaultModel && meta.defaultModel.length > 0);
  }
});

test('UI Polish: 3-theme switcher (Obsidian, Helios, Daylight), glass tokens, and luminous SVG glow filter', () => {
  const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  assert.match(htmlSrc, /id="theme-obsidian-btn"/);
  assert.match(htmlSrc, /id="theme-helios-btn"/);
  assert.match(htmlSrc, /id="theme-daylight-btn"/);
  assert.match(cssSrc, /body\[data-theme="obsidian"\]/);
  assert.match(cssSrc, /body\[data-theme="helios"\]/);
  assert.match(cssSrc, /body\[data-theme="daylight"\]/);
  assert.match(appSrc, /id="flow-glow"/);
});

test('Public Edition Compliance & Electron Security: zero web-tab automation, webviewTag disabled, sandbox enabled, .gitignore & LICENSE present', () => {
  const rootDir = path.join(__dirname, '..');
  assert.equal(fs.existsSync(path.join(rootDir, 'adapters')), false, 'adapters/ directory must not exist in Public Edition');
  assert.equal(fs.existsSync(path.join(rootDir, 'router', 'chrome.js')), false, 'router/chrome.js must not exist in Public Edition');
  assert.equal(fs.existsSync(path.join(rootDir, '.gitignore')), true, '.gitignore must exist');
  assert.equal(fs.existsSync(path.join(rootDir, 'LICENSE')), true, 'LICENSE must exist');

  const mainSrc = fs.readFileSync(path.join(rootDir, 'main.js'), 'utf8');
  assert.match(mainSrc, /contextIsolation:\s*true/);
  assert.match(mainSrc, /nodeIntegration:\s*false/);
  assert.match(mainSrc, /webviewTag:\s*false/);
  assert.match(mainSrc, /sandbox:\s*true/);

  const gitignoreSrc = fs.readFileSync(path.join(rootDir, '.gitignore'), 'utf8');
  assert.match(gitignoreSrc, /orchestra-api-keys\.json/);
  assert.match(gitignoreSrc, /orchestra-history\.json/);
  assert.match(gitignoreSrc, /node_modules\//);
});
