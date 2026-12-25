(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = mod;
  } else {
    root.OrchestraMarkdown = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderInlineMarkdown(escapedLine) {
    const inlineCode = [];
    let out = escapedLine.replace(/`([^`]+)`/g, (_m, code) => {
      const idx = inlineCode.length;
      inlineCode.push(`<code>${code}</code>`);
      return `@@INLINECODE_${idx}@@`;
    });
    out = out.replace(
      /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
    );
    out = out.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    out = out.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
    out = out.replace(/@@INLINECODE_(\d+)@@/g, (_m, idx) => inlineCode[Number(idx)] || '');
    return out;
  }

  function nextNonEmptyLine(lines, startIdx) {
    for (let j = startIdx; j < lines.length; j += 1) {
      if (lines[j].trim()) return lines[j];
    }
    return '';
  }

  function renderMarkdown(markdownText) {
    const raw = String(markdownText || '').replace(/\r\n/g, '\n');
    const codeBlocks = [];
    const withPlaceholders = raw.replace(
      /(?:```|~~~)([a-zA-Z0-9_+-]*)\n?([\s\S]*?)(?:```|~~~)/g,
      (_m, lang, code) => {
        const idx = codeBlocks.length;
        const cleanLang = String(lang || '').trim();
        const header = cleanLang ? `<div class="code-block-lang">${escapeHtml(cleanLang)}</div>` : '';
        codeBlocks.push(
          `<div class="code-block-wrap">${header}<pre><code>${escapeHtml(code.replace(/\n$/, ''))}</code></pre></div>`
        );
        return `\n@@CODEBLOCK_${idx}@@\n`;
      }
    );

    const lines = withPlaceholders.split('\n');
    const htmlParts = [];
    let inUl = false;
    let inOl = false;
    let inTable = false;
    let tableHeaderDone = false;

    const closeLists = () => {
      if (inUl) { htmlParts.push('</ul>'); inUl = false; }
      if (inOl) { htmlParts.push('</ol>'); inOl = false; }
    };
    const closeTable = () => {
      if (inTable) { htmlParts.push('</tbody></table>'); inTable = false; tableHeaderDone = false; }
    };

    for (let i = 0; i < lines.length; i += 1) {
      const rawLine = lines[i];
      const trimmed = rawLine.trim();

      if (!trimmed) {
        closeTable();
        // Keep loose lists open across blank lines when the next non-empty line continues the same list
        const peek = nextNonEmptyLine(lines, i + 1);
        const peekTrimmed = peek.trim();
        if (inOl && /^\d+\.\s+/.test(peekTrimmed)) continue;
        if (inUl && /^[-*+]\s+/.test(peekTrimmed)) continue;
        closeLists();
        continue;
      }

      const codePlaceholder = trimmed.match(/^@@CODEBLOCK_(\d+)@@$/);
      if (codePlaceholder) {
        closeLists();
        closeTable();
        htmlParts.push(codeBlocks[Number(codePlaceholder[1])] || '');
        continue;
      }

      if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
        closeLists();
        closeTable();
        htmlParts.push('<hr />');
        continue;
      }

      const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        closeLists();
        closeTable();
        const level = headingMatch[1].length;
        htmlParts.push(`<h${level}>${renderInlineMarkdown(escapeHtml(headingMatch[2]))}</h${level}>`);
        continue;
      }

      if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
        closeLists();
        const cells = trimmed.slice(1, -1).split('|').map((c) => c.trim());
        if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
        if (!inTable) {
          inTable = true;
          tableHeaderDone = true;
          htmlParts.push('<table><thead><tr>');
          for (const cell of cells) htmlParts.push(`<th>${renderInlineMarkdown(escapeHtml(cell))}</th>`);
          htmlParts.push('</tr></thead><tbody>');
        } else if (tableHeaderDone) {
          htmlParts.push('<tr>');
          for (const cell of cells) htmlParts.push(`<td>${renderInlineMarkdown(escapeHtml(cell))}</td>`);
          htmlParts.push('</tr>');
        }
        continue;
      } else {
        closeTable();
      }

      if (trimmed.startsWith('>')) {
        closeLists();
        htmlParts.push(`<blockquote>${renderInlineMarkdown(escapeHtml(trimmed.replace(/^>\s?/, '')))}</blockquote>`);
        continue;
      }

      const indentSpaces = (rawLine.match(/^(\s*)/)?.[1] || '').replace(/\t/g, '  ').length;
      const nestLevel = Math.min(3, Math.floor(indentSpaces / 2));

      const ulMatch = trimmed.match(/^[-*+]\s+(.+)$/);
      if (ulMatch) {
        if (inOl && nestLevel === 0) { htmlParts.push('</ol>'); inOl = false; }
        if (!inUl && !inOl) { htmlParts.push('<ul>'); inUl = true; }
        const nestClass = nestLevel > 0 ? ` class="md-nest-${nestLevel}"` : '';
        htmlParts.push(`<li${nestClass}>${renderInlineMarkdown(escapeHtml(ulMatch[1]))}</li>`);
        continue;
      }

      const olMatch = trimmed.match(/^(\d+)\.\s+(.+)$/);
      if (olMatch) {
        const startNum = Number(olMatch[1]);
        if (inUl && nestLevel === 0) { htmlParts.push('</ul>'); inUl = false; }
        if (!inOl) {
          const startAttr = startNum > 1 ? ` start="${startNum}"` : '';
          htmlParts.push(`<ol${startAttr}>`);
          inOl = true;
        }
        const nestClass = nestLevel > 0 ? ` class="md-nest-${nestLevel}"` : '';
        htmlParts.push(`<li${nestClass}>${renderInlineMarkdown(escapeHtml(olMatch[2]))}</li>`);
        continue;
      }

      closeLists();
      htmlParts.push(`<p>${renderInlineMarkdown(escapeHtml(trimmed))}</p>`);
    }

    closeLists();
    closeTable();
    return htmlParts.join('\n');
  }

  function buildHtmlSlideDeck(markdownText, title = 'OrchestraAI Presentation') {
    const raw = String(markdownText || '').trim();
    const sections = raw
      .split(/\n(?=##\s+)/)
      .map((s) => s.trim())
      .filter(Boolean);
    const slides = sections.length > 0 ? sections : [raw];
    const slidesHtml = slides
      .map((md, idx) => `<section class="slide${idx === 0 ? ' active' : ''}" data-index="${idx}"><div class="slide-inner">${renderMarkdown(md)}</div><div class="slide-num">${idx + 1} / ${slides.length}</div></section>`)
      .join('\n');

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: #0b0f17; color: #e2e8f0; overflow: hidden; }
  .slide { display: none; width: 100vw; height: 100vh; padding: 56px 72px; position: relative; overflow-y: auto; }
  .slide.active { display: flex; flex-direction: column; justify-content: center; }
  .slide-inner { max-width: 1080px; margin: 0 auto; width: 100%; font-size: 20px; line-height: 1.6; }
  .slide-inner h1, .slide-inner h2 { color: #818cf8; margin-top: 0; font-size: 36px; }
  .slide-inner h3 { color: #a5b4fc; font-size: 24px; }
  .slide-inner ul, .slide-inner ol { padding-left: 28px; }
  .slide-inner li { margin-bottom: 10px; }
  .slide-inner pre { background: #111827; padding: 16px; border-radius: 10px; overflow-x: auto; font-size: 15px; }
  .slide-inner table { width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 16px; }
  .slide-inner th, .slide-inner td { border: 1px solid #334155; padding: 10px 12px; text-align: left; }
  .slide-inner th { background: #1e293b; }
  .slide-num { position: fixed; right: 28px; bottom: 20px; font-size: 14px; color: #94a3b8; }
  .nav-hint { position: fixed; left: 28px; bottom: 20px; font-size: 13px; color: #64748b; }
</style>
</head>
<body>
${slidesHtml}
<div class="nav-hint">Use Arrow Left / Right or Space to navigate slides</div>
<script>
  const slides = Array.from(document.querySelectorAll('.slide'));
  let cur = 0;
  function show(i) {
    cur = Math.max(0, Math.min(slides.length - 1, i));
    slides.forEach((s, idx) => s.classList.toggle('active', idx === cur));
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') show(cur + 1);
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') show(cur - 1);
  });
</script>
</body>
</html>`;
  }

  return {
    escapeHtml,
    renderInlineMarkdown,
    renderMarkdown,
    buildHtmlSlideDeck
  };
});
