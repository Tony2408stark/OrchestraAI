const {
  stripThinkingBlocks,
  extractJsonSafely,
  normalizePlan,
  buildRoutingSystemPrompt,
  buildAuditPrompt,
  buildSynthesisPrompt
} = require('./shared');

const FREE_API_PROVIDERS = [
  {
    id: 'api_gemini',
    name: 'Gemini Free API',
    shortName: 'Gemini API',
    accent: '#4285f4',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3.8-flash'],
    signupUrl: 'https://aistudio.google.com/apikey',
    badge: 'No Card • 5-15 RPM',
    notes: 'Free Gemini Flash / Flash-Lite models via Google AI Studio. Great for long-context synthesis & research.'
  },
  {
    id: 'api_groq',
    name: 'Groq Free API',
    shortName: 'Groq API',
    accent: '#f97316',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'openai/gpt-oss-120b',
    suggestedModels: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile'],
    signupUrl: 'https://console.groq.com/keys',
    badge: 'No Card • Ultra-Fast LPU',
    notes: 'Hundreds of tokens/sec free tier. Ideal for instant JSON routing, parallel workers, and adversarial audits.'
  },
  {
    id: 'api_openrouter',
    name: 'OpenRouter (:free)',
    shortName: 'OpenRouter Free',
    accent: '#a855f7',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openrouter/free',
    suggestedModels: ['openrouter/free', 'deepseek/deepseek-r1:free', 'meta-llama/llama-3.3-70b-instruct:free'],
    signupUrl: 'https://openrouter.ai/keys',
    badge: 'No Card • 20 RPM / 50 RPD',
    notes: 'Free :free model router with rotating open-weight frontier models.'
  },
  {
    id: 'api_custom',
    name: 'Custom Free API',
    shortName: 'Custom API',
    accent: '#14b8a6',
    defaultBaseUrl: 'https://api.cerebras.ai/v1',
    defaultModel: 'llama-3.3-70b',
    suggestedModels: ['llama-3.3-70b'],
    signupUrl: 'https://cloud.cerebras.ai/',
    badge: 'OpenAI-Compatible',
    notes: 'Any OpenAI-compatible free endpoint (Cerebras, Mistral, GitHub Models, Together, etc.).'
  }
];

const PROVIDER_MAP = new Map(FREE_API_PROVIDERS.map((p) => [p.id, p]));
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

function getProviderMeta(providerId) {
  return PROVIDER_MAP.get(providerId) || null;
}

function normalizeBaseUrl(providerId, customUrl) {
  const meta = getProviderMeta(providerId);
  return String(customUrl || meta?.defaultBaseUrl || '').trim().replace(/\/+$/, '');
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 45000, trackForCancel = false) {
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

function buildHeaders(providerId, apiKey) {
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${String(apiKey || '').trim()}`
  };
  if (providerId === 'api_openrouter') {
    headers['HTTP-Referer'] = 'https://orchestra-ai.local';
    headers['X-Title'] = 'OrchestraAI';
  }
  return headers;
}

function parseRetryAfterMs(res) {
  const header = res?.headers?.get?.('retry-after');
  if (!header) return 2500;
  const secs = Number(header);
  if (Number.isFinite(secs) && secs > 0) return Math.min(8000, Math.round(secs * 1000));
  return 2500;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callChatCompletion({
  providerId,
  apiKey,
  baseUrl,
  model,
  messages,
  temperature = 0.3,
  maxTokens = 4096,
  timeoutMs = 90000,
  trackForCancel = true
}) {
  const meta = getProviderMeta(providerId);
  if (!meta) return { ok: false, error: `Unknown Free API provider: ${providerId}` };
  if (!apiKey || !String(apiKey).trim()) {
    return { ok: false, error: `No API key configured for ${meta.name}. Add your free key in the Free APIs tab.` };
  }

  const cleanBase = normalizeBaseUrl(providerId, baseUrl);
  const chosenModel = String(model || meta.defaultModel || '').trim();
  if (!cleanBase || !chosenModel) {
    return { ok: false, error: `Missing Base URL or Model for ${meta.name}.` };
  }

  const endpoint = `${cleanBase}/chat/completions`;
  const headers = buildHeaders(providerId, apiKey);

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: chosenModel,
            temperature,
            max_tokens: maxTokens,
            messages
          })
        },
        timeoutMs,
        trackForCancel
      );

      if (res.status === 429) {
        if (attempt === 1) {
          await sleep(parseRetryAfterMs(res));
          continue;
        }
        const errText = await res.text().catch(() => '');
        return {
          ok: false,
          rateLimited: true,
          error: `${meta.name} rate limit reached (HTTP 429). ${errText.slice(0, 160)}`
        };
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return {
          ok: false,
          error: `${meta.name} failed (HTTP ${res.status}): ${errText.slice(0, 200) || res.statusText}`
        };
      }

      const data = await res.json();
      const rawContent = data?.choices?.[0]?.message?.content || '';
      const text = stripThinkingBlocks(rawContent) || String(rawContent || '').replace(/<\/?think>/gi, '').trim();
      if (!text) {
        return { ok: false, error: `${meta.name} returned an empty response.` };
      }
      return { ok: true, text, model: chosenModel };
    } catch (err) {
      if (err && err.canceled) return { ok: false, canceled: true, error: err.message };
      if (attempt === 2) {
        return { ok: false, error: `${meta.name} request failed: ${err?.message || String(err)}` };
      }
    }
  }
  return { ok: false, error: `${meta.name} failed after retry.` };
}

async function listProviderModels({ providerId, apiKey, baseUrl }) {
  const meta = getProviderMeta(providerId);
  if (!meta) return { ok: false, models: [], error: `Unknown provider: ${providerId}` };
  if (!apiKey) return { ok: true, models: meta.suggestedModels, defaultModel: meta.defaultModel };

  const cleanBase = normalizeBaseUrl(providerId, baseUrl);
  try {
    const res = await fetchWithTimeout(
      `${cleanBase}/models`,
      { method: 'GET', headers: buildHeaders(providerId, apiKey) },
      10000
    );
    if (!res.ok) {
      return { ok: false, models: meta.suggestedModels, error: `HTTP ${res.status} fetching models` };
    }
    const data = await res.json();
    let ids = Array.isArray(data?.data) ? data.data.map((m) => m?.id).filter(Boolean) : [];
    if (providerId === 'api_openrouter') {
      const freeOnly = ids.filter((id) => /:free$/i.test(id) || id === 'openrouter/free');
      if (freeOnly.length > 0) ids = ['openrouter/free', ...freeOnly.filter((id) => id !== 'openrouter/free')];
    } else if (providerId === 'api_gemini') {
      ids = ids.map((id) => id.replace(/^models\//, '')).filter((id) => /gemini/i.test(id));
    }
    const unique = Array.from(new Set([...meta.suggestedModels, ...ids])).slice(0, 60);
    return { ok: true, models: unique, defaultModel: meta.defaultModel };
  } catch (err) {
    return { ok: false, models: meta.suggestedModels, error: err?.message || String(err) };
  }
}

async function testProvider({ providerId, apiKey, baseUrl, model }) {
  const startedAt = Date.now();
  const res = await callChatCompletion({
    providerId,
    apiKey,
    baseUrl,
    model,
    messages: [{ role: 'user', content: 'Reply with ONLY the word OK.' }],
    temperature: 0,
    maxTokens: 16,
    timeoutMs: 25000,
    trackForCancel: false
  });
  return { ...res, latencyMs: Date.now() - startedAt };
}

async function routePrompt({
  providerId,
  apiKey,
  baseUrl,
  model,
  masterPrompt,
  enabledProviders,
  defaultEffort = 'auto',
  timeoutMs = 45000
}) {
  const enabledIds = Array.from(new Set((enabledProviders || []).map((id) => String(id).trim().toLowerCase()).filter(Boolean)));
  if (!masterPrompt || !String(masterPrompt).trim()) return { ok: false, error: 'Master prompt is empty.' };
  if (enabledIds.length === 0) return { ok: false, error: 'Enable at least one AI provider before orchestrating.' };

  const res = await callChatCompletion({
    providerId,
    apiKey,
    baseUrl,
    model,
    messages: [
      { role: 'system', content: buildRoutingSystemPrompt(enabledIds) },
      { role: 'user', content: `Master Prompt:\n${String(masterPrompt).trim()}` }
    ],
    temperature: 0.15,
    maxTokens: 2048,
    timeoutMs,
    trackForCancel: true
  });

  if (!res.ok) return res;
  try {
    const parsed = extractJsonSafely(res.text, getProviderMeta(providerId)?.name || providerId);
    const plan = normalizePlan(parsed, enabledIds, String(masterPrompt).trim(), defaultEffort);
    return { ok: true, plan, routerUsed: providerId };
  } catch (err) {
    return { ok: false, error: `Free API router returned invalid JSON: ${err?.message || String(err)}` };
  }
}

async function executeTask({
  providerId,
  apiKey,
  baseUrl,
  model,
  prompt,
  effort = 'medium',
  timeoutMs = 120000
}) {
  const eff = String(effort || 'medium').toLowerCase();
  const maxTokens = eff === 'low' ? 1024 : eff === 'high' ? 4096 : 2400;
  return callChatCompletion({
    providerId,
    apiKey,
    baseUrl,
    model,
    messages: [
      {
        role: 'system',
        content: 'You are a focused specialist AI contributing an expert section inside a Mixture-of-Agents pipeline. Reply directly in clean, well-structured Markdown.'
      },
      { role: 'user', content: String(prompt || '').trim() }
    ],
    temperature: 0.3,
    maxTokens,
    timeoutMs,
    trackForCancel: true
  });
}

async function runAuditPass({
  providerId,
  apiKey,
  baseUrl,
  model,
  masterPrompt,
  outputs,
  timeoutMs = 90000
}) {
  if (!Array.isArray(outputs) || outputs.length === 0) {
    return { ok: false, error: 'No specialist outputs available to audit.' };
  }
  const auditPrompt = buildAuditPrompt({ masterPrompt, outputs });
  return callChatCompletion({
    providerId,
    apiKey,
    baseUrl,
    model,
    messages: [
      {
        role: 'system',
        content: 'You are a rigorous, adversarial technical auditor reviewing draft specialist AI outputs before final synthesis. Be concrete, brief, and evidence-driven.'
      },
      { role: 'user', content: auditPrompt }
    ],
    temperature: 0.2,
    maxTokens: 2048,
    timeoutMs,
    trackForCancel: true
  });
}

async function synthesizeFreeApi({
  providerId,
  apiKey,
  baseUrl,
  model,
  masterPrompt,
  planSummary,
  synthesisInstructions,
  outputs,
  auditCritique = '',
  effort = 'medium',
  outputMode = 'report',
  timeoutMs = 150000
}) {
  if (!Array.isArray(outputs) || outputs.length === 0) {
    return { ok: false, error: 'No successful specialist outputs available to synthesize.' };
  }
  const userPrompt = buildSynthesisPrompt({
    masterPrompt,
    planSummary,
    synthesisInstructions,
    outputs,
    auditCritique,
    effort,
    outputMode
  });
  return callChatCompletion({
    providerId,
    apiKey,
    baseUrl,
    model,
    messages: [
      {
        role: 'system',
        content: 'You are a senior systems architect and chief editor synthesizing multiple specialist AI drafts (and any audit critique) into one authoritative, polished Markdown deliverable.'
      },
      { role: 'user', content: userPrompt }
    ],
    temperature: 0.3,
    maxTokens: 4096,
    timeoutMs,
    trackForCancel: true
  });
}

module.exports = {
  FREE_API_PROVIDERS,
  getProviderMeta,
  normalizeBaseUrl,
  abortActiveRequests,
  listProviderModels,
  testProvider,
  routePrompt,
  executeTask,
  runAuditPass,
  synthesizeFreeApi
};
