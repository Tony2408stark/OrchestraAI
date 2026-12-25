(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = mod;
  } else {
    root.OrchestraFreeApi = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  function createFreeApiController(deps) {
    const { state, el, api, addActivityLog, onCatalogUpdated } = deps;

    async function refreshCatalog() {
      const res = await api.freeApiCatalog();
      state.freeApiProviders = res && Array.isArray(res.providers) ? res.providers : [];
      state.freeApiMap = Object.fromEntries(state.freeApiProviders.map((p) => [p.id, p]));
      for (const p of state.freeApiProviders) {
        state.adapterMap[p.id] = {
          id: p.id,
          name: p.name,
          shortName: p.shortName,
          accent: p.accent,
          isFreeApi: true,
          configured: p.configured,
          model: p.model
        };
      }
      renderHub();
      if (typeof onCatalogUpdated === 'function') onCatalogUpdated();
    }

    function getConfiguredProviders() {
      return (state.freeApiProviders || []).filter((p) => p.configured);
    }

    function getBestConfiguredProvider(preferredId = '') {
      const configured = getConfiguredProviders();
      if (preferredId) {
        const hit = configured.find((p) => p.id === preferredId);
        if (hit) return hit;
      }
      return (
        configured.find((p) => p.id === 'api_groq') ||
        configured.find((p) => p.id === 'api_gemini') ||
        configured[0] ||
        null
      );
    }

    function renderHub() {
      if (!el.freeapiGrid) return;
      el.freeapiGrid.innerHTML = '';

      const configuredCount = getConfiguredProviders().length;
      if (el.freeapiCountBadge) el.freeapiCountBadge.textContent = String(configuredCount);

      for (const p of state.freeApiProviders || []) {
        const card = document.createElement('div');
        card.className = 'freeapi-card';

        const header = document.createElement('div');
        header.className = 'freeapi-card-header';

        const titleWrap = document.createElement('div');
        titleWrap.className = 'freeapi-title-wrap';
        const dot = document.createElement('span');
        dot.className = 'provider-color-dot';
        dot.style.backgroundColor = p.accent;
        const h3 = document.createElement('h3');
        h3.textContent = p.name;
        const badge = document.createElement('span');
        badge.className = 'mini-badge';
        badge.textContent = p.badge;
        titleWrap.append(dot, h3, badge);

        const statusPill = document.createElement('span');
        statusPill.className = `pill ${p.configured ? 'pill-done' : 'pill-idle'}`;
        statusPill.textContent = p.configured
          ? (p.encrypted ? `Encrypted (${p.maskedKey})` : `Saved (${p.maskedKey})`)
          : 'Not Configured';

        header.append(titleWrap, statusPill);

        const notes = document.createElement('p');
        notes.className = 'freeapi-notes';
        notes.textContent = p.notes;

        const keyLabel = document.createElement('label');
        keyLabel.className = 'field-label';
        keyLabel.textContent = 'API Key (stored encrypted locally)';

        const keyInput = document.createElement('input');
        keyInput.className = 'text-input';
        keyInput.type = 'password';
        keyInput.placeholder = p.configured ? `Saved: ${p.maskedKey} (leave blank to keep)` : 'Paste free API key...';
        keyInput.autocomplete = 'off';
        keyInput.spellcheck = false;

        const modelRow = document.createElement('div');
        modelRow.className = 'freeapi-model-row';

        const modelWrap = document.createElement('div');
        modelWrap.style.flex = '1';
        const modelLabel = document.createElement('label');
        modelLabel.className = 'field-label';
        modelLabel.textContent = 'Model ID';

        const modelInput = document.createElement('input');
        modelInput.className = 'text-input';
        modelInput.type = 'text';
        modelInput.value = p.model || p.defaultModel || '';
        modelInput.setAttribute('list', `datalist-${p.id}`);

        const datalist = document.createElement('datalist');
        datalist.id = `datalist-${p.id}`;
        for (const m of p.suggestedModels || []) {
          const opt = document.createElement('option');
          opt.value = m;
          datalist.appendChild(opt);
        }
        modelWrap.append(modelLabel, modelInput, datalist);

        const refreshModelsBtn = document.createElement('button');
        refreshModelsBtn.className = 'btn btn-ghost btn-sm';
        refreshModelsBtn.type = 'button';
        refreshModelsBtn.textContent = 'Fetch Models';
        refreshModelsBtn.style.alignSelf = 'flex-end';
        refreshModelsBtn.addEventListener('click', async () => {
          refreshModelsBtn.disabled = true;
          refreshModelsBtn.textContent = '...';
          const res = await api.freeApiListModels(p.id);
          refreshModelsBtn.disabled = false;
          refreshModelsBtn.textContent = 'Fetch Models';
          if (res && Array.isArray(res.models)) {
            datalist.innerHTML = '';
            for (const m of res.models) {
              const opt = document.createElement('option');
              opt.value = m;
              datalist.appendChild(opt);
            }
            addActivityLog(`Loaded ${res.models.length} model(s) for ${p.name}`, 'info');
          }
        });
        modelRow.append(modelWrap, refreshModelsBtn);

        let urlInput = null;
        const urlWrap = document.createElement('div');
        if (p.id === 'api_custom') {
          const urlLabel = document.createElement('label');
          urlLabel.className = 'field-label';
          urlLabel.textContent = 'OpenAI-Compatible Base URL';
          urlInput = document.createElement('input');
          urlInput.className = 'text-input';
          urlInput.type = 'text';
          urlInput.value = p.baseUrl || p.defaultBaseUrl;
          urlInput.placeholder = 'https://api.cerebras.ai/v1';
          urlWrap.append(urlLabel, urlInput);
        }

        const feedback = document.createElement('div');
        feedback.className = 'freeapi-feedback hidden';

        const actions = document.createElement('div');
        actions.className = 'freeapi-actions';

        const saveBtn = document.createElement('button');
        saveBtn.className = 'btn btn-primary btn-sm';
        saveBtn.type = 'button';
        saveBtn.textContent = 'Save';
        saveBtn.addEventListener('click', async () => {
          const enteredKey = keyInput.value.trim();
          const res = await api.freeApiSaveConfig({
            providerId: p.id,
            apiKey: enteredKey,
            keepExistingKey: !enteredKey && p.configured,
            model: modelInput.value.trim() || p.defaultModel,
            baseUrl: urlInput ? urlInput.value.trim() : p.baseUrl
          });
          if (res && res.ok) {
            addActivityLog(`Saved ${p.name} settings (${modelInput.value.trim() || p.defaultModel})`, 'ok');
            await refreshCatalog();
          }
        });

        const testBtn = document.createElement('button');
        testBtn.className = 'btn btn-secondary btn-sm';
        testBtn.type = 'button';
        testBtn.textContent = 'Test Key';
        testBtn.addEventListener('click', async () => {
          testBtn.disabled = true;
          testBtn.textContent = 'Testing...';
          feedback.classList.remove('hidden');
          feedback.textContent = 'Pinging API...';
          // Save any newly typed key/model first
          const enteredKey = keyInput.value.trim();
          if (enteredKey || modelInput.value.trim() !== p.model || (urlInput && urlInput.value.trim() !== p.baseUrl)) {
            await api.freeApiSaveConfig({
              providerId: p.id,
              apiKey: enteredKey,
              keepExistingKey: !enteredKey && p.configured,
              model: modelInput.value.trim() || p.defaultModel,
              baseUrl: urlInput ? urlInput.value.trim() : p.baseUrl
            });
          }
          const res = await api.freeApiTest({
            providerId: p.id,
            model: modelInput.value.trim() || p.defaultModel,
            baseUrl: urlInput ? urlInput.value.trim() : p.baseUrl
          });
          testBtn.disabled = false;
          testBtn.textContent = 'Test Key';
          if (res && res.ok) {
            feedback.className = 'freeapi-feedback freeapi-ok';
            feedback.textContent = `Connected in ${res.latencyMs} ms (${res.model}) — reply: "${res.text.slice(0, 30)}"`;
            addActivityLog(`${p.name} test passed (${res.latencyMs} ms)`, 'ok');
            await refreshCatalog();
          } else {
            feedback.className = 'freeapi-feedback freeapi-err';
            feedback.textContent = res?.error || 'Connection test failed.';
            addActivityLog(`${p.name} test failed: ${res?.error || 'Error'}`, 'error');
          }
        });

        const clearBtn = document.createElement('button');
        clearBtn.className = 'btn btn-ghost btn-sm';
        clearBtn.type = 'button';
        clearBtn.textContent = 'Clear Key';
        clearBtn.disabled = !p.configured;
        clearBtn.addEventListener('click', async () => {
          await api.freeApiClearKey(p.id);
          addActivityLog(`Cleared API key for ${p.name}`, 'info');
          await refreshCatalog();
        });

        const getKeyLink = document.createElement('a');
        getKeyLink.className = 'btn btn-ghost btn-sm';
        getKeyLink.href = p.signupUrl;
        getKeyLink.target = '_blank';
        getKeyLink.rel = 'noopener noreferrer';
        getKeyLink.textContent = 'Get Free Key ↗';

        actions.append(saveBtn, testBtn, clearBtn, getKeyLink);
        card.append(header, notes, keyLabel, keyInput, modelRow);
        if (urlInput) card.append(urlWrap);
        card.append(actions, feedback);
        el.freeapiGrid.appendChild(card);
      }
    }

    return {
      refreshCatalog,
      getConfiguredProviders,
      getBestConfiguredProvider,
      renderHub
    };
  }

  return { createFreeApiController };
});
