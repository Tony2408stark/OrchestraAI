const fs = require('fs');
const path = require('path');

const MAX_HISTORY_ENTRIES = 50;

class HistoryStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.lastCorruptBackup = null;
  }

  readAll() {
    try {
      if (!fs.existsSync(this.filePath)) {
        return [];
      }
      const raw = fs.readFileSync(this.filePath, 'utf8');
      if (!raw.trim()) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        throw new Error('History file root is not an array');
      }
      return parsed.map((item) => ({
        ...item,
        results: Array.isArray(item?.results) ? item.results.filter(Boolean) : []
      }));
    } catch (_err) {
      // Back up corrupt history file instead of silently overwriting it on next save
      try {
        if (fs.existsSync(this.filePath)) {
          const backupPath = `${this.filePath}.corrupt.${Date.now()}`;
          fs.copyFileSync(this.filePath, backupPath);
          fs.unlinkSync(this.filePath);
          this.lastCorruptBackup = backupPath;
        }
      } catch (_backupErr) {
        // Ignore backup failure
      }
      return [];
    }
  }

  writeAll(entries) {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(entries, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  list() {
    const items = this.readAll();
    const corruptBackup = this.lastCorruptBackup;
    this.lastCorruptBackup = null;
    return { ok: true, items, corruptBackup };
  }

  save(entry) {
    if (!entry || typeof entry !== 'object') {
      return { ok: false, error: 'Invalid history entry.' };
    }
    const items = this.readAll();
    const record = {
      id: entry.id || `run_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: entry.createdAt || new Date().toISOString(),
      mode: entry.mode || 'moa',
      canceled: Boolean(entry.canceled),
      masterPrompt: String(entry.masterPrompt || ''),
      plan: entry.plan || null,
      results: Array.isArray(entry.results) ? entry.results.filter(Boolean) : [],
      finalReportMarkdown: String(entry.finalReportMarkdown || ''),
      synthLabel: String(entry.synthLabel || ''),
      elapsedMs: Number(entry.elapsedMs) || 0
    };

    const existingIdx = items.findIndex((item) => item.id === record.id);
    if (existingIdx !== -1) {
      items.splice(existingIdx, 1);
    }
    items.unshift(record);
    if (items.length > MAX_HISTORY_ENTRIES) {
      items.length = MAX_HISTORY_ENTRIES;
    }

    try {
      this.writeAll(items);
      return { ok: true, item: record, items };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  }

  remove(id) {
    const items = this.readAll().filter((item) => item.id !== id);
    try {
      this.writeAll(items);
      return { ok: true, items };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  }

  clear() {
    try {
      this.writeAll([]);
      return { ok: true, items: [] };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  }
}

module.exports = {
  HistoryStore,
  MAX_HISTORY_ENTRIES
};
