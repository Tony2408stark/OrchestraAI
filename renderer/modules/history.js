(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = mod;
  } else {
    root.OrchestraHistory = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  function createHistoryController(deps) {
    const {
      state,
      el,
      api,
      sanitizeResultsArray,
      renderPlanCard,
      renderFinalReport,
      renderIndividualResponses,
      setGlobalAlert,
      hideElapsedTimer,
      setPipelineStatus,
      switchView,
      addActivityLog
    } = deps;

    async function refreshHistoryList() {
      const res = await api.historyList();
      state.historyItems = res && Array.isArray(res.items) ? res.items : [];
      if (res && res.corruptBackup) {
        addActivityLog(`Corrupt history file backed up to ${res.corruptBackup}`, 'warn');
        setGlobalAlert('Previous history file was corrupted and backed up safely before starting a fresh history log.');
      }
      el.historyCountBadge.textContent = String(state.historyItems.length);
      renderHistoryList();
    }

    async function persistCurrentRun(opts = {}) {
      if (!state.currentMasterPrompt) return;
      const elapsedMs = state.runStartedAt ? Date.now() - state.runStartedAt : 0;
      const cleanResults = sanitizeResultsArray(
        state.results,
        state.currentPlan?.tasks || [],
        state.adapterMap
      );
      const res = await api.historySave({
        id: state.currentRunRecordId || undefined,
        mode: state.dispatchStrategy,
        canceled: Boolean(opts.canceled),
        masterPrompt: state.currentMasterPrompt,
        plan: state.currentPlan,
        results: cleanResults,
        finalReportMarkdown: state.finalReportMarkdown || '',
        synthLabel: state.finalSynthLabel || '',
        elapsedMs
      });
      if (res && res.ok) {
        state.currentRunRecordId = res.item?.id || state.currentRunRecordId;
        state.historyItems = Array.isArray(res.items) ? res.items : state.historyItems;
        el.historyCountBadge.textContent = String(state.historyItems.length);
      }
    }

    function loadHistoryRun(item) {
      if (state.isBusy) return;
      state.currentRunRecordId = item.id;
      state.currentMasterPrompt = item.masterPrompt || '';
      state.currentPlan = item.plan || null;
      state.results = Array.isArray(item.results) ? item.results.filter(Boolean) : [];
      state.finalReportMarkdown = item.finalReportMarkdown || '';
      state.finalSynthLabel = item.synthLabel || 'Saved Run';

      el.masterPromptInput.value = state.currentMasterPrompt;
      setGlobalAlert('');
      hideElapsedTimer();

      if (state.currentPlan) renderPlanCard(state.currentPlan, false);
      else el.planCard.classList.add('hidden');

      if (state.finalReportMarkdown) renderFinalReport(state.finalReportMarkdown, state.finalSynthLabel);
      else el.reportCard.classList.add('hidden');

      if (state.results.length > 0) renderIndividualResponses(state.results);
      else el.responsesCard.classList.add('hidden');

      setPipelineStatus('Loaded from History', 'done');
      switchView('orchestrator');
    }

    function renderHistoryList() {
      const query = (el.historySearchInput.value || '').trim().toLowerCase();
      const filtered = state.historyItems.filter((item) => {
        if (!item || typeof item !== 'object') return false;
        if (!query) return true;
        return (
          String(item.masterPrompt || '').toLowerCase().includes(query) ||
          String(item.finalReportMarkdown || '').toLowerCase().includes(query)
        );
      });

      el.historyList.innerHTML = '';
      if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'history-empty';
        empty.textContent = query ? 'No saved runs match your filter.' : 'No saved runs yet. Completed or partial runs appear here automatically.';
        el.historyList.appendChild(empty);
        return;
      }

      for (const item of filtered) {
        const card = document.createElement('div');
        card.className = 'history-item';

        const top = document.createElement('div');
        top.className = 'history-item-top';

        const meta = document.createElement('div');
        meta.className = 'history-meta';
        const modePill = document.createElement('span');
        modePill.className = 'pill pill-info';
        modePill.textContent = item.mode === 'broadcast' ? 'Broadcast' : 'Flowchart';

        const safeResults = Array.isArray(item.results) ? item.results.filter(Boolean) : [];
        const okCount = safeResults.filter((r) => r.ok).length;
        const totalCount = safeResults.length;
        const countPill = document.createElement('span');
        countPill.className = `pill ${okCount > 0 ? 'pill-done' : 'pill-failed'}`;
        countPill.textContent = item.canceled ? `${okCount}/${totalCount} AI (Canceled)` : `${okCount}/${totalCount} AI`;

        const dateSpan = document.createElement('span');
        dateSpan.textContent = new Date(item.createdAt).toLocaleString();
        meta.append(modePill, countPill, dateSpan);

        const actions = document.createElement('div');
        actions.className = 'action-buttons';

        const loadBtn = document.createElement('button');
        loadBtn.className = 'btn btn-secondary btn-sm';
        loadBtn.type = 'button';
        loadBtn.textContent = 'Load Run';
        loadBtn.addEventListener('click', () => loadHistoryRun(item));

        const delBtn = document.createElement('button');
        delBtn.className = 'btn btn-ghost btn-sm';
        delBtn.type = 'button';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', async () => {
          const res = await api.historyDelete(item.id);
          if (res && res.ok) {
            state.historyItems = res.items || [];
            el.historyCountBadge.textContent = String(state.historyItems.length);
            renderHistoryList();
          }
        });

        actions.append(loadBtn, delBtn);
        top.append(meta, actions);

        const preview = document.createElement('div');
        preview.className = 'history-prompt-preview';
        preview.textContent = item.masterPrompt || '(Empty prompt)';

        card.append(top, preview);
        el.historyList.appendChild(card);
      }
    }

    async function clearAllWithConfirm() {
      if (state.historyItems.length === 0) return;
      const confirmed = window.confirm(
        `Delete all ${state.historyItems.length} saved run(s) from local history? This cannot be undone.`
      );
      if (!confirmed) return;
      const res = await api.historyClear();
      if (res && res.ok) {
        state.historyItems = [];
        el.historyCountBadge.textContent = '0';
        renderHistoryList();
        addActivityLog('Cleared all saved run history', 'info');
      }
    }

    return {
      refreshHistoryList,
      persistCurrentRun,
      loadHistoryRun,
      renderHistoryList,
      clearAllWithConfirm
    };
  }

  return { createHistoryController };
});
