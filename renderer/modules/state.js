(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = mod;
  } else {
    root.OrchestraState = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const APP_VERSION = '6.1.0';

  const DEFAULT_ROUTER_URLS = {
    lmstudio: 'http://127.0.0.1:1234/v1',
    ollama: 'http://127.0.0.1:11434'
  };

  const BACKEND_CONFIG = {
    lmstudio: {
      name: 'LM Studio',
      cardLabel: 'LM Studio Router',
      brandSubtitle: 'LM Studio MoA Pipeline',
      localSynthLabel: 'Local LM Studio',
      defaultUrl: DEFAULT_ROUTER_URLS.lmstudio
    },
    ollama: {
      name: 'Ollama',
      cardLabel: 'Ollama Router',
      brandSubtitle: 'Ollama MoA Pipeline',
      localSynthLabel: 'Local Ollama',
      defaultUrl: DEFAULT_ROUTER_URLS.ollama
    },
    freeapi: {
      name: 'Free API',
      cardLabel: 'Free API Router',
      brandSubtitle: 'Free API & Local MoA Pipeline',
      localSynthLabel: 'Local Router Model',
      defaultUrl: ''
    },
    nolocal: {
      name: 'Built-in Planner',
      cardLabel: 'Instant Built-in Planner',
      brandSubtitle: 'Zero-Local-AI MoA Pipeline',
      localSynthLabel: 'Auto (Free API)',
      defaultUrl: ''
    }
  };

  const OUTPUT_MODES = {
    report: {
      label: 'Standard Report',
      synthDirective: 'Format the final synthesis as a clean, executive-ready Markdown report with clear headings, tables where helpful, and actionable recommendations.'
    },
    paper: {
      label: 'Research Paper',
      synthDirective: 'Format the final synthesis as a formal academic Research Paper with: Title, Abstract, 1. Introduction, 2. System/Methodology, 3. Quantitative Analysis & Trade-offs, 4. Limitations & Open Questions, and 5. Conclusion. Only cite sources, standards, or papers explicitly provided in the user prompt or verified in the specialist outputs; otherwise write [Citation needed] and NEVER invent references or DOIs.'
    },
    slides: {
      label: 'Slide Deck (HTML)',
      synthDirective: 'Format the final synthesis as a presentation-ready Slide Deck using "## Slide N: <Title>" headings (8-12 slides), concise 3-5 bullet points per slide, a "Visual/Diagram Idea:" note, and brief "**Speaker Notes:**" per slide.'
    },
    visuals: {
      label: 'Image / Visual Pack',
      synthDirective: 'Format the final synthesis as a Visual Design & Diagram Pack: include (1) clean Mermaid diagram code blocks for architecture/flows, (2) structured visual layout specifications, and (3) ready-to-use prompts for image generators.'
    }
  };

  const PRESET_PROMPTS = {
    architecture: 'Design a scalable system architecture for my project, comparing 2-3 technical approaches, identifying failure modes, and giving a phased implementation roadmap.',
    audit: 'Audit the attached code or architecture for security vulnerabilities, race conditions, maintainability bottlenecks, and concrete refactoring steps.',
    compare: 'Compare the top 3 options for my use case across performance, cost, ecosystem lock-in, and long-term trade-offs, then give a clear recommendation.',
    debug: 'Diagnose the root cause of this bug, explain why it happens, provide the minimal safe fix, and list regression tests to prevent it from returning.'
  };

  function loadJsonStorage(key, fallbackObj) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallbackObj;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallbackObj;
    } catch {
      return fallbackObj;
    }
  }

  function readStorage(key, fallback) {
    try {
      const val = localStorage.getItem(key);
      return val !== null ? val : fallback;
    } catch {
      return fallback;
    }
  }

  function writeStorage(key, value) {
    try {
      localStorage.setItem(key, String(value));
    } catch {}
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  /**
   * Reset run-scoped outputs cleanly so an old report or record ID can NEVER leak into a new run.
   */
  function resetRunOutputState(stateObj) {
    stateObj.currentRunRecordId = null;
    stateObj.results = [];
    stateObj.finalReportMarkdown = '';
    stateObj.finalSynthLabel = '';
    return stateObj;
  }

  /**
   * Ensure results array has no sparse holes or null/undefined entries before saving or rendering.
   */
  function sanitizeResultsArray(results, tasks = [], adapterMap = {}) {
    if (!Array.isArray(results)) return [];
    const maxLen = Math.max(results.length, Array.isArray(tasks) ? tasks.length : 0);
    const out = [];
    for (let i = 0; i < maxLen; i += 1) {
      const item = results[i];
      if (item && typeof item === 'object') {
        out.push(item);
      } else if (tasks[i]) {
        const ai = tasks[i].ai;
        out.push({
          ai,
          name: adapterMap[ai]?.name || ai,
          role: tasks[i].role || 'Specialist Node',
          ok: false,
          skipped: true,
          partial: false,
          text: '',
          error: 'Not run yet.',
          elapsedMs: 0
        });
      }
    }
    return out;
  }

  return {
    APP_VERSION,
    DEFAULT_ROUTER_URLS,
    BACKEND_CONFIG,
    OUTPUT_MODES,
    PRESET_PROMPTS,
    loadJsonStorage,
    readStorage,
    writeStorage,
    formatBytes,
    resetRunOutputState,
    sanitizeResultsArray
  };
});
