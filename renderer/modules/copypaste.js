(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = mod;
  } else {
    root.OrchestraCopyPaste = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  /**
   * Renders an inline Copy/Paste Assisted Mode panel inside a flowchart node card
   * so the user can copy the prepared subtask prompt to any AI manually and paste
   * back the answer with zero browser automation.
   */
  function createCopyPasteNodeControls({
    task,
    idx,
    existingResult,
    api,
    state,
    onPasteSaved
  }) {
    const box = document.createElement('div');
    box.className = 'copypaste-node-box';

    const btnRow = document.createElement('div');
    btnRow.className = 'copypaste-btn-row';

    const copyBtn = document.createElement('button');
    copyBtn.className = 'btn btn-secondary btn-sm';
    copyBtn.type = 'button';
    copyBtn.textContent = 'Copy Prompt';
    copyBtn.addEventListener('click', async () => {
      const textFiles = (state.attachedFiles || []).filter((f) => f.isText && f.textContent);
      const decorated = await api.decoratePrompt({
        prompt: task.prompt || '',
        effort: task.effort || task.complexity || 'medium',
        inlineFiles: textFiles
      });
      await api.copyText(decorated);
      copyBtn.textContent = 'Copied!';
      setTimeout(() => { copyBtn.textContent = 'Copy Prompt'; }, 1400);
    });

    const togglePasteBtn = document.createElement('button');
    togglePasteBtn.className = 'btn btn-ghost btn-sm';
    togglePasteBtn.type = 'button';
    togglePasteBtn.textContent = existingResult?.ok ? 'Edit Pasted Reply' : 'Paste Reply';

    btnRow.append(copyBtn, togglePasteBtn);

    const pasteAreaWrap = document.createElement('div');
    pasteAreaWrap.className = 'copypaste-input-wrap hidden';

    const textarea = document.createElement('textarea');
    textarea.className = 'copypaste-textarea';
    textarea.rows = 4;
    textarea.placeholder = `Paste ${task.ai} reply here...`;
    textarea.value = existingResult?.ok ? existingResult.text : '';

    const saveBtn = document.createElement('button');
    saveBtn.className = 'btn btn-primary btn-sm';
    saveBtn.type = 'button';
    saveBtn.textContent = 'Save Pasted Output';
    saveBtn.addEventListener('click', () => {
      const pasted = textarea.value.trim();
      if (!pasted) return;
      pasteAreaWrap.classList.add('hidden');
      togglePasteBtn.textContent = 'Edit Pasted Reply';
      onPasteSaved(idx, pasted);
    });

    togglePasteBtn.addEventListener('click', () => {
      pasteAreaWrap.classList.toggle('hidden');
      if (!pasteAreaWrap.classList.contains('hidden')) textarea.focus();
    });

    pasteAreaWrap.append(textarea, saveBtn);
    box.append(btnRow, pasteAreaWrap);
    return box;
  }

  return { createCopyPasteNodeControls };
});
