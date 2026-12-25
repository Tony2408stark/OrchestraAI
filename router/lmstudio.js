const {
  PROVIDER_PROFILES,
  stripThinkingBlocks,
  extractJsonSafely,
  normalizePlan,
  buildRoutingSystemPrompt,
  buildSynthesisPrompt
} = require('./shared');

const DEFAULT_LMSTUDIO_BASE_URL = 'http://127.0.0.1:1234/v1';
const activeControllers = new Set();

function abortActiveRequests() {
  let count = 0;
  for (const controller of activeControllers) {
    try {
      controller.abort();
      count += 1;
    } catch {
      // Ignore
    }
  }
  activeControllers.clear();
  return count;
}

function normalizeBaseUrl(rawUrl) {
  let clean = String(rawUrl || DEFAULT_LMSTUDIO_BASE_URL).trim().replace(/\/+$/, '');
  if (!clean) clean = DEFAULT_LMSTUDIO_BASE_URL;
  if (!/\/v1$/i.test(clean)) clean = `${clean}/v1`;
  return clean;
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

async function postChatCompletion({
  cleanBase,
  bodyPayload,
  timeoutMs = 120000,
  trackForCancel = true
}) {
  const attemptBody = bodyPayload.allowReasoning ? { ...bodyPayload } : { ...bodyPayload, reasoning_effort: 'none' };
  delete attemptBody.allowReasoning;

  const sendOnce = async (payload) =>
    fetchWithTimeout(
      `${cleanBase}/chat/completions`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer lm-studio'
        },
        body: JSON.stringify(payload)
      },
      timeoutMs,
      trackForCancel
    );

  let res = await sendOnce(attemptBody);

  for (let i = 0; i < 2 && !res.ok && (res.status === 400 || res.status === 422); i++) {
    const errText = await res.clone().text().catch(() => '');
    const mentionsReasoning = /reasoning/i.test(errText);
    const mentionsFormat = /response_format|json_schema|schema/i.test(errText);

    if (mentionsReasoning && 'reasoning_effort' in attemptBody) {
      delete attemptBody.reasoning_effort;
      res = await sendOnce(attemptBody);
      continue;
    }
    if (mentionsFormat && 'response_format' in attemptBody) {
      delete attemptBody.response_format;
      res = await sendOnce(attemptBody);
      continue;
    }
    if ('response_format' in attemptBody) {
      delete attemptBody.response_format;
      res = await sendOnce(attemptBody);
      continue;
    }
    if ('reasoning_effort' in attemptBody) {
      delete attemptBody.reasoning_effort;
      res = await sendOnce(attemptBody);
      continue;
    }
    break;
  }

  return res;
}

async function listModels(baseUrl = DEFAULT_LMSTUDIO_BASE_URL) {
  const cleanBase = normalizeBaseUrl(baseUrl);
  const startedAt = Date.now();
  try {
    const res = await fetchWithTimeout(
      `${cleanBase}/models`,
      { method: 'GET', headers: { Authorization: 'Bearer lm-studio' } },
      5000,
      false
    );
    const latencyMs = Date.now() - startedAt;

    if (!res.ok) {
      return {
        ok: false,
        models: [],
        defaultModel: null,
        baseUrl: cleanBase,
        latencyMs,
        error: `LM Studio returned HTTP ${res.status}`
      };
    }

    const data = await res.json();
    const rawList = Array.isArray(data.data) ? data.data : [];
    const models = rawList
      .map((m) => (typeof m === 'string' ? m : m && m.id))
      .filter((id) => Boolean(id) && !/embed/i.test(id));

    const qwenMatch = models.find((m) => /qwen/i.test(m));
    const defaultModel = qwenMatch || models[0] || null;

    return { ok: true, models, defaultModel, baseUrl: cleanBase, latencyMs };
  } catch (err) {
    const message =
      err && err.name === 'AbortError'
        ? `Timed out connecting to LM Studio at ${cleanBase}.`
        : `Cannot reach LM Studio at ${cleanBase}. Start the Local Server in LM Studio (Developer tab).`;
    return { ok: false, models: [], defaultModel: null, baseUrl: cleanBase, error: message };
  }
}

function buildRoutingResponseFormat(enabledIds) {
  return {
    type: 'json_schema',
    json_schema: {
      name: 'orchestra_routing_plan',
      strict: true,
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['plan_summary', 'tasks', 'synthesizer', 'synthesis_prompt_template'],
        properties: {
          plan_summary: { type: 'string' },
          tasks: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['ai', 'role', 'complexity', 'prompt'],
              properties: {
                ai: { type: 'string', enum: enabledIds },
                role: { type: 'string' },
                complexity: { type: 'string', enum: ['low', 'medium', 'high'] },
                prompt: { type: 'string' }
              }
            }
          },
          synthesizer: { type: 'string', enum: enabledIds },
          synthesis_prompt_template: { type: 'string' }
        }
      }
    }
  };
}

async function routePrompt({
  masterPrompt,
  enabledProviders,
  model,
  baseUrl = DEFAULT_LMSTUDIO_BASE_URL,
  defaultEffort = 'auto',
  timeoutMs = 90000
}) {
  const effectiveTimeoutMs = Math.max(5000, Number(timeoutMs) || 90000);
  const cleanBase = normalizeBaseUrl(baseUrl);
  const enabledIds = Array.from(
    new Set((enabledProviders || []).map((id) => String(id).trim().toLowerCase()).filter(Boolean))
  );

  if (!masterPrompt || !String(masterPrompt).trim()) {
    return { ok: false, error: 'Master prompt is empty.' };
  }
  if (enabledIds.length === 0) {
    return { ok: false, error: 'Enable at least one AI provider before orchestrating.' };
  }
  if (!model) {
    return { ok: false, error: 'No LM Studio model loaded or selected.' };
  }

  const trimmedPrompt = String(masterPrompt).trim();
  const messages = [
    { role: 'system', content: buildRoutingSystemPrompt(enabledIds) },
    { role: 'user', content: `Master Prompt:\n${trimmedPrompt}` }
  ];

  const responseFormat = buildRoutingResponseFormat(enabledIds);
  let lastError = null;
  let lastRaw = '';

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await postChatCompletion({
        cleanBase,
        bodyPayload: {
          model,
          stream: false,
          temperature: attempt === 1 ? 0.2 : 0.05,
          max_tokens: 2048,
          response_format: responseFormat,
          messages
        },
        timeoutMs: effectiveTimeoutMs,
        trackForCancel: true
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return {
          ok: false,
          error: `LM Studio routing failed (HTTP ${res.status}): ${errText || res.statusText}`
        };
      }

      const data = await res.json();
      lastRaw = data?.choices?.[0]?.message?.content || '';
      const parsed = extractJsonSafely(lastRaw, 'LM Studio');
      const plan = normalizePlan(parsed, enabledIds, trimmedPrompt, defaultEffort);

      return { ok: true, plan };
    } catch (err) {
      if (err && err.canceled) {
        return { ok: false, canceled: true, error: err.message };
      }
      if (err && (err.name === 'AbortError' || /timed out/i.test(String(err.message || '')))) {
        return { ok: false, timedOut: true, error: `LM Studio timed out after ${Math.round(effectiveTimeoutMs / 1000)}s.` };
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

  return {
    ok: false,
    error: `LM Studio failed to produce a valid routing plan: ${lastError?.message || 'Unknown error'}`
  };
}

async function synthesizeLocal({
  masterPrompt,
  planSummary,
  synthesisInstructions,
  outputs,
  model,
  effort = 'medium',
  outputMode = 'report',
  baseUrl = DEFAULT_LMSTUDIO_BASE_URL
}) {
  const cleanBase = normalizeBaseUrl(baseUrl);
  if (!model) {
    return { ok: false, error: 'No LM Studio model loaded or selected for local synthesis.' };
  }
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
    const res = await postChatCompletion({
      cleanBase,
      bodyPayload: {
        model,
        stream: false,
        temperature: 0.3,
        messages: [
          {
            role: 'system',
            content:
              'You are a senior systems architect and editor synthesizing multiple specialist AI analyses into one authoritative Markdown report.'
          },
          { role: 'user', content: userPrompt }
        ]
      },
      timeoutMs: 180000,
      trackForCancel: true
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        error: `LM Studio synthesis failed (HTTP ${res.status}): ${errText || res.statusText}`
      };
    }

    const data = await res.json();
    const rawText = stripThinkingBlocks(data?.choices?.[0]?.message?.content || '');

    if (!rawText) {
      return { ok: false, error: 'LM Studio returned an empty synthesis response.' };
    }
    return { ok: true, text: rawText };
  } catch (err) {
    if (err && err.canceled) {
      return { ok: false, canceled: true, error: err.message };
    }
    return {
      ok: false,
      error: `Local LM Studio synthesis failed: ${err?.message || String(err)}`
    };
  }
}

async function testConnection({ baseUrl = DEFAULT_LMSTUDIO_BASE_URL, model }) {
  const cleanBase = normalizeBaseUrl(baseUrl);
  if (!model) return listModels(cleanBase);
  const startedAt = Date.now();
  try {
    const res = await postChatCompletion({
      cleanBase,
      bodyPayload: {
        model,
        stream: false,
        max_tokens: 32,
        temperature: 0,
        messages: [
          { role: 'system', content: 'Reply with ONLY the word OK.' },
          { role: 'user', content: 'Ping' }
        ]
      },
      timeoutMs: 30000,
      trackForCancel: false
    });
    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        baseUrl: cleanBase,
        latencyMs,
        error: `LM Studio returned HTTP ${res.status}: ${errText || res.statusText}`
      };
    }
    const data = await res.json();
    const reply = stripThinkingBlocks(data?.choices?.[0]?.message?.content || '');
    if (!reply) {
      return {
        ok: false,
        model,
        baseUrl: cleanBase,
        latencyMs,
        error: 'Model returned empty content (reasoning tokens consumed max_tokens).'
      };
    }
    return { ok: true, model, baseUrl: cleanBase, latencyMs, reply };
  } catch (err) {
    return {
      ok: false,
      baseUrl: cleanBase,
      latencyMs: Date.now() - startedAt,
      error: err && err.message ? err.message : String(err)
    };
  }
}

async function executeTask({
  prompt,
  model,
  effort = 'medium',
  outputMode = 'report',
  baseUrl = DEFAULT_LMSTUDIO_BASE_URL,
  timeoutMs = 180000
}) {
  const cleanBase = normalizeBaseUrl(baseUrl);
  if (!model) return { ok: false, error: 'No LM Studio model loaded or selected.' };
  if (!prompt || !String(prompt).trim()) return { ok: false, error: 'Prompt is empty.' };

  const eff = String(effort || 'medium').toLowerCase();
  const maxTokens = eff === 'low' ? 900 : eff === 'high' ? 4096 : 2048;

  try {
    const res = await postChatCompletion({
      cleanBase,
      bodyPayload: {
        model,
        stream: false,
        temperature: 0.35,
        max_tokens: maxTokens,
        allowReasoning: false,
        messages: [
          {
            role: 'system',
            content: 'You are a helpful, thorough specialist AI assistant contributing an expert section inside a multi-AI pipeline. Reply directly in clean Markdown.'
          },
          { role: 'user', content: String(prompt).trim() }
        ]
      },
      timeoutMs: Math.max(15000, Number(timeoutMs) || 180000),
      trackForCancel: true
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false, error: `LM Studio worker failed (HTTP ${res.status}): ${errText || res.statusText}` };
    }

    const data = await res.json();
    const rawContent = String(data?.choices?.[0]?.message?.content || '').trim();
    let text = stripThinkingBlocks(rawContent);
    if (!text && rawContent) {
      text = rawContent.replace(/<\/?think>/gi, '').trim();
    }
    if (!text) return { ok: false, error: 'LM Studio returned an empty response.' };
    return { ok: true, text };
  } catch (err) {
    if (err && err.canceled) return { ok: false, canceled: true, error: err.message };
    return { ok: false, error: `LM Studio worker failed: ${err?.message || String(err)}` };
  }
}

module.exports = {
  DEFAULT_LMSTUDIO_BASE_URL,
  PROVIDER_PROFILES,
  normalizeBaseUrl,
  abortActiveRequests,
  stripThinkingBlocks,
  listModels,
  testConnection,
  extractJsonSafely,
  normalizePlan,
  buildRoutingResponseFormat,
  buildSynthesisPrompt,
  routePrompt,
  synthesizeLocal,
  executeTask
};
