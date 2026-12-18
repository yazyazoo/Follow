const LEVEL_RANK = Object.freeze({error: 1, warn: 2, info: 3, debug: 4});
const SENSITIVE_KEY = /password|token|secret|cookie|authorization|credential|api[-_]?key|signature/i;
const SENSITIVE_QUERY = /password|token|secret|cookie|authorization|credential|api[-_]?key|signature/i;
const REDACTED = '[REDACTED]';

function cleanString(value) {
  let cleaned = value.replace(/Bearer\s+\S+/gi, `Bearer ${REDACTED}`);
  if (/^https?:\/\//i.test(cleaned)) {
    try {
      const url = new URL(cleaned);
      if (url.username || url.password) {
        url.username = REDACTED;
        url.password = '';
      }
      for (const name of url.searchParams.keys()) {
        if (SENSITIVE_QUERY.test(name)) url.searchParams.set(name, REDACTED);
      }
      cleaned = url.toString();
    } catch {
      // Keep the original non-URL string after bearer redaction.
    }
  }
  return cleaned.replace(/[\r\n\t]+/g, ' ').slice(0, 2000);
}

function redact(value, key = '') {
  if (SENSITIVE_KEY.test(key)) return REDACTED;
  if (Array.isArray(value)) return value.map(item => redact(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redact(item, name)]));
  }
  return typeof value === 'string' ? cleanString(value) : value;
}

function createLogger({level, output, now = () => new Date().toISOString()}) {
  const normalized = String(level).toLowerCase();
  if (!Object.hasOwn(LEVEL_RANK, normalized)) throw new Error('follow_log_level_invalid');
  if (typeof output !== 'function') throw new Error('follow_log_output_invalid');

  function write(entryLevel, message, context = {}) {
    if (LEVEL_RANK[entryLevel] > LEVEL_RANK[normalized]) return;
    output(JSON.stringify({
      at: now(),
      level: entryLevel,
      message: cleanString(String(message)),
      context: redact(context)
    }));
  }

  return Object.freeze({
    error: (message, context) => write('error', message, context),
    warn: (message, context) => write('warn', message, context),
    info: (message, context) => write('info', message, context),
    debug: (message, context) => write('debug', message, context)
  });
}

module.exports = {createLogger};
