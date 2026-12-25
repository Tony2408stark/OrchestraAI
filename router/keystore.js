const fs = require('fs');
const path = require('path');

/**
 * Encrypted local API key store using Electron safeStorage (Windows DPAPI)
 * when available, with graceful JSON fallback in headless/test environments.
 */
class KeyStore {
  constructor(filePath, safeStorageImpl = null) {
    this.filePath = filePath;
    this.safeStorage = safeStorageImpl;
  }

  _canEncrypt() {
    try {
      return Boolean(
        this.safeStorage &&
          typeof this.safeStorage.isEncryptionAvailable === 'function' &&
          this.safeStorage.isEncryptionAvailable()
      );
    } catch {
      return false;
    }
  }

  _encrypt(plain) {
    const clean = String(plain || '').trim();
    if (!clean) return { encrypted: false, value: '' };
    if (this._canEncrypt()) {
      const buf = this.safeStorage.encryptString(clean);
      return { encrypted: true, value: buf.toString('base64') };
    }
    return { encrypted: false, value: clean };
  }

  _decrypt(record) {
    if (!record || !record.value) return '';
    if (record.encrypted) {
      if (!this._canEncrypt()) return '';
      try {
        return this.safeStorage.decryptString(Buffer.from(record.value, 'base64'));
      } catch {
        return '';
      }
    }
    return String(record.value || '');
  }

  _readRaw() {
    try {
      if (!fs.existsSync(this.filePath)) return {};
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  _writeRaw(data) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  maskKey(rawKey) {
    const k = String(rawKey || '').trim();
    if (!k) return '';
    if (k.length <= 8) return '••••' + k.slice(-2);
    return `${k.slice(0, 4)}••••${k.slice(-4)}`;
  }

  getProviderConfig(providerId) {
    const all = this._readRaw();
    const entry = all[providerId] || {};
    const apiKey = this._decrypt(entry.keyRecord);
    return {
      apiKey,
      baseUrl: String(entry.baseUrl || ''),
      model: String(entry.model || ''),
      encrypted: Boolean(entry.keyRecord?.encrypted),
      configured: Boolean(apiKey),
      maskedKey: this.maskKey(apiKey)
    };
  }

  getPublicStatus(providerId) {
    const cfg = this.getProviderConfig(providerId);
    return {
      configured: cfg.configured,
      maskedKey: cfg.maskedKey,
      encrypted: cfg.encrypted,
      baseUrl: cfg.baseUrl,
      model: cfg.model
    };
  }

  saveProviderConfig(providerId, { apiKey, baseUrl, model, keepExistingKey = false } = {}) {
    const all = this._readRaw();
    const prev = all[providerId] || {};
    const next = {
      baseUrl: baseUrl !== undefined ? String(baseUrl || '').trim() : String(prev.baseUrl || ''),
      model: model !== undefined ? String(model || '').trim() : String(prev.model || ''),
      keyRecord: prev.keyRecord || { encrypted: false, value: '' }
    };

    if (!keepExistingKey && apiKey !== undefined) {
      next.keyRecord = this._encrypt(apiKey);
    }

    all[providerId] = next;
    this._writeRaw(all);
    return this.getPublicStatus(providerId);
  }

  clearProviderKey(providerId) {
    const all = this._readRaw();
    if (all[providerId]) {
      all[providerId].keyRecord = { encrypted: false, value: '' };
      this._writeRaw(all);
    }
    return this.getPublicStatus(providerId);
  }
}

module.exports = { KeyStore };
