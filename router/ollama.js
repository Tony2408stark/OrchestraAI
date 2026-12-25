const {
  PROVIDER_PROFILES,
  stripThinkingBlocks,
  extractJsonSafely,
  normalizePlan,
  buildRoutingSystemPrompt,
  buildSynthesisPrompt
} = require('./shared');

const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
const PREFERRED_DEFAULT_MODEL = 'qwen2.5:7b';
const activeControllers = new Set();

function abortActiveRequests() {
  let count = 0;
  for (const controller of activeControllers) {
    try {
      controller.abort();
      count += 1;
    } catch {}
  }
  activeControllers.clear();
  return count;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000, trackForCancel = false) {
  const controller = new AbortController();
  let timedOut = false;
  if (trackForCancel) activeControllers.add(controller);
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err && err.name === 'AbortError' && !timedOut) {
      const cancelErr = new Error('Request canceled by user.');
      cancelErr.canceled = true;
      throw cancelErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (trackForCancel) activeControllers.delete(controller);
  }
}

function normalizeBaseUrl(baseUrl) {
  return String(baseUrl || DEFAULT_OLLAMA_BASE_URL).trim().replace(/\/+$/, '') || DEFAULT_OLLAMA_BASE_URL;
}

async function listModels(baseUrl = DEFAULT_OLLAMA_BASE_URL) {
  const cleanBase = normalizeBaseUrl(baseUrl);
  const startedAt = Date.now();
  try {
    const res = await fetchWithTimeout(`${cleanBase}/api/tags`, { method: 'GET' }, 5000);
    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      return { ok: false, models: [], defaultModel: null, baseUrl: cleanBase, latencyMs, error: `Ollama returned HTTP ${res.status}` };
    }
    const data = await res.json();
    const models = Array.isArray(data.models)
      ? data.models.map((m) => (typeof m === 'string' ? m : m && m.name)).filter(Boolean)
      : [];
    const exactPreferred = models.find((m) => m === PREFERRED_DEFAULT_MODEL);
    const prefixPreferred = models.find((m) => m.startsWith('qwen2.5:') || /qwen/i.test(m));
    const defaultModel = exactPreferred || prefixPreferred || models[0] || null;
    return { ok: true, models, defaultModel, baseUrl: cleanBase, latencyMs };
  } catch (err) {
    const message =
      err && err.name === 'AbortError'
        ? `Timed out connecting to Ollama at ${cleanBase}.`
        : `Cannot reach Ollama at ${cleanBase}. Make sure Ollama is running.`;
    return { ok: false, models: [], defaultModel: null, baseUrl: cleanBase, error: message };
  }
}

async function routePrompt({
  masterPrompt,
  enabledProviders,
  model,
  baseUrl = DEFAULT_OLLAMA_BASE_URL,
  defaultEffort = 'auto',
  timeoutMs = 90000
}) {
  const effectiveTimeoutMs = Math.max(5000, Number(timeoutMs) || 90000);
  const cleanBase = normalizeBaseUrl(baseUrl);
  const enabledIds = Array.from(
    new Set((enabledProviders || []).map((id) => String(id).trim().toLowerCase()).filter(Boolean))
  );

  if (!masterPrompt || !String(masterPrompt).trim()) return { ok: false, error: 'Master prompt is empty.' };
  if (enabledIds.length === 0) return { ok: false, error: 'Enable at least one AI provider before orchestrating.' };
  if (!model) return { ok: false, error: 'No Ollama model selected.' };

  const trimmedPrompt = String(masterPrompt).trim();
  const messages = [
    { role: 'system', content: buildRoutingSystemPrompt(enabledIds) },
    { role: 'user', content: `Master Prompt:\n${trimmedPrompt}` }
  ];

  let lastError = null;
  let lastRaw = '';

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetchWithTimeout(
        `${cleanBase}/api/chat`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            stream: false,
            format: 'json',
            options: { temperature: attempt === 1 ? 0.2 : 0.05, num_ctx: 8192 },
            messages
          })
        },
        effectiveTimeoutMs,
        true
      );

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return { ok: false, error: `Ollama routing failed (HTTP ${res.status}): ${errText || res.statusText}` };
      }

      const data = await res.json();
      lastRaw = data?.message?.content || '';
      const parsed = extractJsonSafely(lastRaw, 'Ollama');
      const plan = normalizePlan(parsed, enabledIds, trimmedPrompt, defaultEffort);
      return { ok: true, plan };
    } catch (err) {
      if (err && err.canceled) return { ok: false, canceled: true, error: err.message };
      if (err && (err.name === 'AbortError' || /timed out/i.test(String(err.message || '')))) {
        return { ok: false, timedOut: true, error: `Ollama timed out after ${Math.round(effectiveTimeoutMs / 1000)}s.` };
      }
      lastError = err;
      if (attempt === 1) {
        messages.push({ role: 'assistant', content: stripThinkingBlocks(lastRaw) || '(invalid output)' });
        messages.push({
          role: 'user',
          content: `Your previous output could not be parsed (${err.message}). Return ONLY raw valid JSON matching the schema with keys plan_summary, tasks, synthesizer, synthesis_prompt_template, using only these AI IDs: ${enabledIds.join(', ')}.`
        });
      }
    }
  }

  return { ok: false, error: `Ollama failed to produce a valid routing plan: ${lastError?.message || 'Unknown error'}` };
}

async function synthesizeLocal({
  masterPrompt,
  planSummary,
  synthesisInstructions,
  outputs,
  model,
  effort = 'medium',
  outputMode = 'report',
  baseUrl = DEFAULT_OLLAMA_BASE_URL
}) {
  const cleanBase = normalizeBaseUrl(baseUrl);
  if (!model) return { ok: false, error: 'No Ollama model selected for local synthesis.' };
  if (!Array.isArray(outputs) || outputs.length === 0) {
    return { ok: false, error: 'No successful specialist outputs available to synthesize.' };
  }

  const userPrompt = buildSynthesisPrompt({
    masterPrompt,
    planSummary,
    synthesisInstructions,
    outputs,
    effort,
    outputMode
  });

  try {
    const res = await fetchWithTimeout(
      `${cleanBase}/api/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          options: { temperature: 0.3, num_ctx: 16384, num_predict: 4096 },
          messages: [
            {
              role: 'system',
              content: 'You are a senior systems architect and editor synthesizing multiple specialist AI analyses into one authoritative Markdown report.'
            },
            { role: 'user', content: userPrompt }
          ]
        })
      },
      180000,
      true
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false, error: `Ollama synthesis failed (HTTP ${res.status}): ${errText || res.statusText}` };
    }

    const data = await res.json();
    const rawContent = data?.message?.content || '';
    const text = stripThinkingBlocks(rawContent) || rawContent.replace(/<\/?think>/gi, '').trim();
    if (!text) return { ok: false, error: 'Ollama returned an empty synthesis response.' };
    return { ok: true, text };
  } catch (err) {
    if (err && err.canceled) return { ok: false, canceled: true, error: err.message };
    return { ok: false, error: `Local Ollama synthesis failed: ${err?.message || String(err)}` };
  }
}

async function testConnection({ baseUrl = DEFAULT_OLLAMA_BASE_URL, model }) {
  const cleanBase = normalizeBaseUrl(baseUrl);
  if (!model) return listModels(cleanBase);
  const startedAt = Date.now();
  try {
    const res = await fetchWithTimeout(
      `${cleanBase}/api/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          options: { num_predict: 16, num_ctx: 2048, temperature: 0 },
          messages: [{ role: 'user', content: 'Reply with ONLY the word OK.' }]
        })
      },
      30000
    );
    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false, baseUrl: cleanBase, latencyMs, error: `Ollama returned HTTP ${res.status}: ${errText || res.statusText}` };
    }
    const data = await res.json();
    const reply = stripThinkingBlocks(data?.message?.content || '') || 'OK';
    return { ok: true, model, baseUrl: cleanBase, latencyMs, reply };
  } catch (err) {
    return { ok: false, baseUrl: cleanBase, latencyMs: Date.now() - startedAt, error: err && err.message ? err.message : String(err) };
  }
}

async function executeTask({
  prompt,
  model,
  effort = 'medium',
  baseUrl = DEFAULT_OLLAMA_BASE_URL,
  timeoutMs = 180000
}) {
  const cleanBase = normalizeBaseUrl(baseUrl);
  if (!model) return { ok: false, error: 'No Ollama model selected.' };
  if (!prompt || !String(prompt).trim()) return { ok: false, error: 'Prompt is empty.' };

  const eff = String(effort || 'medium').toLowerCase();
  const numPredict = eff === 'low' ? 900 : eff === 'high' ? 4096 : 2048;
  const numCtx = eff === 'high' ? 16384 : 8192;

  try {
    const res = await fetchWithTimeout(
      `${cleanBase}/api/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          options: { temperature: 0.35, num_predict: numPredict, num_ctx: numCtx },
          messages: [
            {
              role: 'system',
              content: 'You are a helpful, thorough specialist AI assistant contributing an expert section inside a multi-AI pipeline. Reply directly in clean Markdown.'
            },
            { role: 'user', content: String(prompt).trim() }
          ]
        })
      },
      Math.max(15000, Number(timeoutMs) || 180000),
      true
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false, error: `Ollama worker failed (HTTP ${res.status}): ${errText || res.statusText}` };
    }

    const data = await res.json();
    const rawContent = data?.message?.content || '';
    const text = stripThinkingBlocks(rawContent) || rawContent.replace(/<\/?think>/gi, '').trim();
    if (!text) return { ok: false, error: 'Ollama returned an empty response.' };
    return { ok: true, text };
  } catch (err) {
    if (err && err.canceled) return { ok: false, canceled: true, error: err.message };
    return { ok: false, error: `Ollama worker failed: ${err?.message || String(err)}` };
  }
}

module.exports = {
  DEFAULT_OLLAMA_BASE_URL,
  PREFERRED_DEFAULT_MODEL,
  PROVIDER_PROFILES,
  abortActiveRequests,
  listModels,
  testConnection,
  extractJsonSafely,
  normalizePlan,
  buildSynthesisPrompt,
  routePrompt,
  synthesizeLocal,
  executeTask
};
