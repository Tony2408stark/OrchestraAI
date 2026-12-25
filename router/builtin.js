const { normalizeEffort, normalizePlan } = require('./shared');

/**
 * Instant Zero-Local-Model Heuristic Flowchart Planner (0 ms, zero disk space).
 * Classifies prompt domain accurately (including creative/event tasks) and assigns
 * distinct, non-overlapping subtasks across Free API, Local AI, and Manual workers.
 */

const DOMAIN_RULES = [
  {
    id: 'creative',
    re: /\b(wedding|invitation|invite|poster|logo|story|poem|essay|copywriting|blog|social media|brand|theme|flyer|brochure|menu|speech|letter|email|script|creative|event|party|birthday|announcement|tagline|slogan)\b/i
  },
  {
    id: 'coding',
    re: /\b(code|bug|debug|fix|refactor|script|function|api|app|electron|react|node|python|javascript|typescript|css|html|sql|database|error|crash|compile|build|regex|git|docker)\b/i
  },
  {
    id: 'engineering',
    re: /\b(system design|circuit|pcb|cad|hardware|sensor|safety system|vehicle|motorcycle|bike|car|robot|embedded|iot|mechanical|structural|prototype|actuator|firmware|control loop|battery|inverter|thermal|ups|esp32|microcontroller|voltage|watt)\b/i
  },
  {
    id: 'math',
    re: /\b(math|equation|formula|physics|calculate|algorithm|optimize|proof|statistics|probability|simulation|matrix|signal|rf|dynamics|calculus|differential|thermodynamics)\b/i
  },
  {
    id: 'comparison',
    re: /\b(compare|vs\.?|versus|best|choose|decision|trade-?off|pros and cons|alternative|recommend|which one|worth it|benchmark)\b/i
  },
  {
    id: 'strategy',
    re: /\b(plan|roadmap|business|startup|marketing|launch|budget|cost|manufacturing|supply chain|phased|strategy|workflow|guide)\b/i
  }
];

function classifyComplexity(prompt, attachedCount = 0) {
  const text = String(prompt || '').trim();
  const words = text.split(/\s+/).filter(Boolean).length;
  const matchedDomains = DOMAIN_RULES.filter((d) => d.re.test(text)).length;
  const multiClause = (text.match(/[,;:\n]|(\band\b|\bwith\b|\bwhere\b|\bincluding\b)/gi) || []).length;

  if (words >= 45 || matchedDomains >= 2 || attachedCount >= 2 || multiClause >= 5) {
    return 'high';
  }
  if (words >= 16 || matchedDomains >= 1 || attachedCount >= 1 || multiClause >= 2) {
    return 'medium';
  }
  return 'low';
}

function buildSubtaskPrompt(role, scope, deliverables, boundaries, masterPrompt) {
  return [
    `Role: ${role}`,
    `Focus Scope: ${scope}`,
    `Required Output: ${deliverables}`,
    `Boundary: ${boundaries}`,
    '',
    `Master Request:\n${masterPrompt}`
  ].join('\n');
}

function buildRoleTemplates(domains) {
  const hasCoding = domains.includes('coding');
  const hasEng = domains.includes('engineering');
  const hasMath = domains.includes('math');
  const hasCreative = domains.includes('creative');
  const hasCompare = domains.includes('comparison');

  if (hasCreative && !hasCoding && !hasEng && !hasMath) {
    return {
      api_openrouter: {
        role: 'Copywriting, Tone & Wording',
        scope: 'Craft the exact wording, tone, hierarchy of details, and emotional resonance.',
        deliverables: '2-3 polished wording drafts (e.g., classic, modern, warm) with clear section hierarchy.',
        boundaries: 'Do not cover printing logistics, vendor budgets, or technical file export specs.'
      },
      api_gemini: {
        role: 'Visual Direction, Layout & Typography',
        scope: 'Define the visual aesthetic, color palette (with hex codes), typography pairings, and layout composition.',
        deliverables: 'A concrete style sheet (palette, font pairings, margins/layout sketch, motif ideas).',
        boundaries: 'Do not rewrite full copy; focus strictly on visual design and layout.'
      },
      api_groq: {
        role: 'Production Checklist & Practical Details',
        scope: 'Cover format sizing, print vs. digital specs, RSVP/info checklist, and timeline.',
        deliverables: 'An actionable production checklist (dimensions, bleed/DPI or digital share format, timeline).',
        boundaries: 'Do not repeat full wording drafts or color theory.'
      },
      api_custom: {
        role: 'Creative Twist & Memorable Ideas',
        scope: 'Propose standout, non-cliche creative touches that make the piece memorable.',
        deliverables: '3-5 distinctive creative twists or interactive ideas with effort/cost notes.',
        boundaries: 'Skip generic advice; focus only on original standout angles.'
      },
      local: {
        role: 'Draft Polish & Quick Variations',
        scope: 'Generate concise variations and refine clarity for the target audience.',
        deliverables: 'Tightened headline/tagline options and quick readability polish.',
        boundaries: 'Keep output focused and concise.'
      },
      manual: {
        role: 'External Creative Perspective (Copy/Paste)',
        scope: 'Gather an independent creative critique or alternative concept manually.',
        deliverables: 'Distinct alternative angle or final editorial review.',
        boundaries: 'Keep focused on high-impact creative improvements.'
      }
    };
  }

  if (hasCoding) {
    return {
      api_openrouter: {
        role: 'Architecture & Root-Cause Audit',
        scope: 'Identify structural flaws, race conditions, security risks, and maintainability bottlenecks.',
        deliverables: 'Prioritized findings list with root causes and the cleanest target architecture.',
        boundaries: 'Focus on architecture and correctness; leave boilerplate setup steps to other nodes.'
      },
      api_groq: {
        role: 'Algorithm, Logic & Edge-Case Verification',
        scope: 'Verify algorithmic correctness, state transitions, data structures, and boundary conditions.',
        deliverables: 'Exact edge cases, complexity/correctness checks, and targeted code-level fixes.',
        boundaries: 'Focus on logic and verification rather than high-level project management.'
      },
      api_gemini: {
        role: 'Ecosystem, APIs & Implementation Plan',
        scope: 'Check library compatibility, current platform/runtime requirements, and concrete build steps.',
        deliverables: 'Compatibility notes, file-by-file steps, key code snippets, and exact test commands.',
        boundaries: 'Avoid repeating broad architectural theory.'
      },
      api_custom: {
        role: 'Contrarian Stress-Test & Simplifications',
        scope: 'Challenge over-engineering and surface real-world failure modes.',
        deliverables: 'Top assumptions that could break in production plus high-leverage simplifications.',
        boundaries: 'Keep it blunt and concrete; skip generic best practices.'
      },
      local: {
        role: 'Private Code Review & Test Cases',
        scope: 'Draft concrete unit test cases and check edge-case inputs offline.',
        deliverables: 'Focused test matrix and input/output assertions.',
        boundaries: 'Focus strictly on testable cases.'
      },
      manual: {
        role: 'External Code Review (Copy/Paste)',
        scope: 'Collect a second-opinion review or patch from an external tool manually.',
        deliverables: 'Targeted code review notes and patch suggestions.',
        boundaries: 'Keep feedback actionable and minimal.'
      }
    };
  }

  if (hasEng || hasMath) {
    return {
      api_openrouter: {
        role: 'System Architecture & Failure Modes',
        scope: 'Define subsystems, interfaces, human factors, safety interlocks, and failure mode analysis (FMEA).',
        deliverables: 'Subsystem block breakdown, key interfaces, and top failure modes with mitigations.',
        boundaries: 'Leave detailed equations and BOM pricing to other nodes.'
      },
      api_groq: {
        role: 'Mathematical Modeling & Quantitative Logic',
        scope: 'Derive governing equations, sizing calculations, control logic, and numerical thresholds.',
        deliverables: 'Worked equations with units, boundary-case math, and quantitative pass/fail criteria.',
        boundaries: 'Focus strictly on math, sizing, and control logic; skip vendor sourcing.'
      },
      api_gemini: {
        role: 'Standards, BOM & Comparative Tech',
        scope: 'Identify applicable safety/industry standards, practical components, and cost/power trade-offs.',
        deliverables: 'Relevant standards list, structured BOM table with alternatives, and phased build steps.',
        boundaries: 'Only cite real standards you are confident in; do not invent standard numbers.'
      },
      api_custom: {
        role: 'Real-World Edge Cases & Critique',
        scope: 'Stress-test against environmental extremes, user misuse, and hidden practical blockers.',
        deliverables: 'Top 5 real-world failure scenarios and unconventional pragmatic workarounds.',
        boundaries: 'Skip textbook theory; focus on field reality.'
      },
      local: {
        role: 'Offline Spec & Verification Checklist',
        scope: 'Compile a bench-test and commissioning checklist for the prototype.',
        deliverables: 'Step-by-step bench test procedure with pass/fail criteria.',
        boundaries: 'Focus strictly on verification tests.'
      },
      manual: {
        role: 'External Engineering Review (Copy/Paste)',
        scope: 'Verify assumptions and calculations using an external tool manually.',
        deliverables: 'Independent engineering sanity check and edge-case notes.',
        boundaries: 'Focus on concrete numerical or safety discrepancies.'
      }
    };
  }

  if (hasCompare) {
    return {
      api_gemini: {
        role: 'Landscape & Factual Comparison',
        scope: 'Map the key contenders, core capabilities, and current ecosystem support.',
        deliverables: 'Structured comparison table across shared, objective criteria.',
        boundaries: 'Stay factual and neutral; leave final trade-off verdicts to other nodes.'
      },
      api_openrouter: {
        role: 'Nuanced Trade-offs & Risk Analysis',
        scope: 'Examine hidden costs, lock-in risks, edge cases, and where each option breaks down.',
        deliverables: 'Decision thresholds showing exact conditions where each option wins or loses.',
        boundaries: 'Do not repeat basic feature lists.'
      },
      api_groq: {
        role: 'Quantitative & Cost-Efficiency Breakdown',
        scope: 'Compare measurable metrics, TCO, and objective scoring weights.',
        deliverables: 'Weighted scoring breakdown, concrete cost/performance math, and clear top pick.',
        boundaries: 'Focus strictly on measurable numbers and logic.'
      },
      api_custom: {
        role: 'Unfiltered Reality Check',
        scope: 'Call out marketing hype, real user pain points, and overlooked alternatives.',
        deliverables: 'Candid pros/cons users actually hit after month 1.',
        boundaries: 'Skip spec-sheet repetition.'
      },
      local: {
        role: 'Constraint Check & Summary',
        scope: 'Verify all user constraints are met by the shortlisted options.',
        deliverables: 'Compact constraint-compliance checklist.',
        boundaries: 'Keep brief and factual.'
      },
      manual: {
        role: 'External Comparison Input (Copy/Paste)',
        scope: 'Gather an additional perspective from an external AI manually.',
        deliverables: 'Short comparative verdict and overlooked trade-offs.',
        boundaries: 'Avoid repeating basic specs.'
      }
    };
  }

  return {
    api_gemini: {
      role: 'Context & Real-World Examples',
      scope: 'Provide essential background, current landscape, and concrete real-world examples.',
      deliverables: 'Key context summary with 2-3 illustrative examples.',
      boundaries: 'Avoid repeating step-by-step execution plans.'
    },
    api_openrouter: {
      role: 'Deep Analysis & Trade-offs',
      scope: 'Break down underlying mechanisms, key tensions, and nuanced trade-offs.',
      deliverables: 'Structured analytical breakdown of what matters most and why.',
      boundaries: 'Focus on depth and nuance rather than broad background.'
    },
    api_groq: {
      role: 'Practical Playbook & Verification',
      scope: 'Turn the topic into a concrete, immediately usable step-by-step plan with measurable checks.',
      deliverables: 'Ordered action steps, templates, or objective verification checklist.',
      boundaries: 'Skip introductory theory.'
    },
    api_custom: {
      role: 'Alternative Angles & Pitfalls',
      scope: 'Challenge standard assumptions and highlight common mistakes people miss.',
      deliverables: '3-5 contrarian insights or overlooked pitfalls.',
      boundaries: 'Do not repeat conventional advice.'
    },
    local: {
      role: 'Offline Draft & Key Takeaways',
      scope: 'Distill practical takeaways and quick checks privately.',
      deliverables: 'Concise bulleted takeaways.',
      boundaries: 'Keep brief.'
    },
    manual: {
      role: 'External Specialist (Copy/Paste)',
      scope: 'Add an independent perspective via manual copy/paste.',
      deliverables: 'Focused insights to merge into the final report.',
      boundaries: 'Keep concise.'
    }
  };
}

/**
 * Plan subtasks instantly in JS with zero local LLM required.
 */
function routePromptBuiltin({
  masterPrompt,
  enabledProviders = [],
  defaultEffort = 'auto',
  attachedCount = 0
}) {
  const enabledIds = Array.isArray(enabledProviders) && enabledProviders.length > 0
    ? enabledProviders
    : ['api_gemini', 'api_groq', 'api_openrouter', 'local'];

  const prompt = String(masterPrompt || '').trim();
  const matchedDomains = DOMAIN_RULES.filter((d) => d.re.test(prompt)).map((d) => d.id);
  const complexity = classifyComplexity(prompt, attachedCount);
  const resolvedEffort = defaultEffort === 'auto' ? complexity : normalizeEffort(defaultEffort, complexity);

  let targetCount = enabledIds.length;
  if (complexity === 'low') {
    targetCount = Math.min(enabledIds.length, 2);
  } else if (complexity === 'medium') {
    targetCount = Math.min(enabledIds.length, 3);
  } else {
    targetCount = Math.min(enabledIds.length, 4);
  }

  const isPureCreative = matchedDomains.includes('creative') &&
    !matchedDomains.includes('coding') &&
    !matchedDomains.includes('engineering') &&
    !matchedDomains.includes('math');

  const preferredOrder = isPureCreative
    ? ['api_openrouter', 'api_gemini', 'api_groq', 'api_custom', 'local', 'manual']
    : matchedDomains.includes('coding')
      ? ['api_openrouter', 'api_groq', 'api_gemini', 'api_custom', 'local', 'manual']
      : matchedDomains.includes('engineering') || matchedDomains.includes('math')
        ? ['api_groq', 'api_gemini', 'api_openrouter', 'api_custom', 'local', 'manual']
        : ['api_gemini', 'api_openrouter', 'api_groq', 'api_custom', 'local', 'manual'];

  const orderedEnabled = [
    ...preferredOrder.filter((id) => enabledIds.includes(id)),
    ...enabledIds.filter((id) => !preferredOrder.includes(id))
  ].slice(0, Math.max(1, targetCount));

  const templates = buildRoleTemplates(matchedDomains);
  const tasks = orderedEnabled.map((ai) => {
    const tpl = templates[ai] || {
      role: 'Specialist Analysis',
      scope: 'Analyze the request from your core strength.',
      deliverables: 'Focused, structured Markdown findings.',
      boundaries: 'Avoid generic filler.'
    };
    return {
      ai,
      role: tpl.role,
      complexity,
      effort: resolvedEffort,
      prompt: buildSubtaskPrompt(tpl.role, tpl.scope, tpl.deliverables, tpl.boundaries, prompt)
    };
  });

  const synthesizer = enabledIds.includes('api_gemini')
    ? 'api_gemini'
    : enabledIds.includes('api_openrouter')
      ? 'api_openrouter'
      : enabledIds.includes('api_groq')
        ? 'api_groq'
        : enabledIds.includes('local')
          ? 'local'
          : orderedEnabled[0];

  const domainTag = matchedDomains.length > 0 ? matchedDomains.join(', ') : 'general';
  const rawPlan = {
    plan_summary: `Built-in Planner classified this as ${complexity.toUpperCase()} complexity (${domainTag}) and assigned ${tasks.length} distinct specialist node(s). Edit any node or swap AI workers below before running.`,
    tasks,
    synthesizer,
    synthesis_prompt_template: `Combine all specialist outputs below to answer the user's original request thoroughly, resolving any contradictions and producing one cohesive, actionable Markdown deliverable.\n\nOriginal request: ${prompt}`
  };

  const plan = normalizePlan(rawPlan, enabledIds, prompt, defaultEffort);
  return {
    ok: true,
    plan,
    routerUsed: 'builtin'
  };
}

module.exports = {
  DOMAIN_RULES,
  classifyComplexity,
  routePromptBuiltin
};
