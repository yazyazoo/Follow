function configured(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function configurationError() {
  return Object.assign(new Error('TaskFlow client is not configured'), {code: 'taskflow_not_configured'});
}

function normalizeBaseUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw configurationError();
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password
    || url.pathname !== '/' || url.search || url.hash) {
    throw configurationError();
  }
  return url.origin;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function workflowId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(value)
    || value === '.' || value === '..') throw new Error('TaskFlow identifier is invalid');
  return value;
}

function workflow(body, id) {
  if (!isObject(body) || body.id !== id) throw new Error('TaskFlow response is invalid');
  return body;
}

function startedAt(record) {
  const value = record?.started_at;
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new Error('TaskFlow response is invalid');
  }
  return value;
}

async function boundedResponseText(response, limit = 64 * 1024) {
  if (!response.body?.getReader) return (await response.text()).slice(0, limit);
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  while (length < limit) {
    const {done, value} = await reader.read();
    if (done) break;
    const remaining = limit - length;
    chunks.push(value.subarray(0, remaining));
    length += Math.min(value.length, remaining);
    if (value.length > remaining) break;
  }
  if (length === limit) await reader.cancel().catch(() => {});
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(bytes);
}

function safeDetail(value) {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 512)
    : '';
}

async function responseError(response) {
  let body;
  const text = await boundedResponseText(response).catch(() => '');
  try { body = JSON.parse(text); } catch { body = null; }
  const envelope = isObject(body?.error) ? body.error : body;
  const code = safeDetail(envelope?.code || (typeof body?.error === 'string' ? body.error : ''));
  const detail = safeDetail(envelope?.message || envelope?.detail || (!body ? text : ''));
  const suffix = [code, detail].filter(Boolean).join(code && detail ? ' — ' : '');
  return new Error(`TaskFlow HTTP ${response.status}${suffix ? `: ${suffix}` : ''}`);
}

const missing = Symbol('workflow missing');

class TaskflowClient {
  #token;

  constructor({
    baseUrl,
    token,
    fetcher = fetch,
    timeoutMs,
    now = () => new Date()
  } = {}) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    if (!configured(token)) throw configurationError();
    this.#token = token.trim();
    this.fetcher = fetcher;
    this.timeoutMs = timeoutMs;
    this.now = now;
  }

  async #request(path, {method = 'GET', body, allowMissing = false} = {}) {
    let response;
    const headers = {accept: 'application/json', authorization: `Bearer ${this.#token}`};
    if (body !== undefined) headers['content-type'] = 'application/json';
    try {
      response = await this.fetcher(`${this.baseUrl}/api/v1/${path}`, {
        method, headers, body: JSON.stringify(body), redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs)
      });
    } catch {
      throw new Error('TaskFlow unavailable');
    }
    if (allowMissing && response.status === 404) return missing;
    if (response.status === 401 || response.status === 403) throw configurationError();
    if (!response.ok) throw await responseError(response);
    try {
      return await response.json();
    } catch {
      throw new Error('TaskFlow response is invalid');
    }
  }

  async getWorkflow(id) {
    const body = await this.#request(`workflows/${encodeURIComponent(workflowId(id))}`, {allowMissing: true});
    return body === missing ? null : workflow(body, id);
  }

  async discoverJDownloaderIntegration() {
    const items = await this.#request('integrations');
    if (!Array.isArray(items)) throw new Error('TaskFlow response is invalid');
    const integration = items.find(item => item?.type === 'jdownloader' && item.enabled !== false
      && configured(item.id));
    if (!integration) throw Object.assign(new Error('TaskFlow JDownloader integration unavailable'),
      {code: 'taskflow_downloader_unavailable'});
    return integration.id;
  }

  async submitPackages(integrationId, packages) {
    if (integrationId === '.' || integrationId === '..') throw new Error('TaskFlow integration ID is invalid');
    const items = await this.#request(`integrations/${encodeURIComponent(integrationId)}/submission`, {
      method: 'POST', body: {autodownload: true, packages}
    });
    if (!Array.isArray(items) || items.length !== packages.length) throw new Error('TaskFlow submission is invalid');
    const packageIds = items.map(item => {
      if (!isObject(item) || item.error || !configured(item.jd_id)) throw new Error('TaskFlow submission failed');
      const id = item.taskflow_id;
      if (!configured(id) || id !== id.trim() || /[\u0000-\u001f\u007f]/.test(id)) {
        throw new Error('TaskFlow package ID is invalid');
      }
      return id;
    });
    if (new Set(packageIds).size !== packageIds.length) throw new Error('TaskFlow returned duplicate package IDs');
    return packageIds;
  }

  async submitToJDownloader(packages) {
    const integrationId = await this.discoverJDownloaderIntegration();
    return this.submitPackages(integrationId, packages);
  }

  async createWorkflow(payload) {
    const body = await this.#request('workflows', {method: 'POST', body: payload});
    return workflowId(body?.id);
  }

  async startWorkflow(id) {
    const body = await this.#request(`workflows/${encodeURIComponent(workflowId(id))}/start`, {method: 'POST'});
    const record = workflow(body, id);
    const timestamp = startedAt(record);
    if (timestamp !== null || record.status !== 'waiting_packages') return timestamp;
    const receivedAt = this.now();
    if (!(receivedAt instanceof Date) || Number.isNaN(receivedAt.getTime())) {
      throw new Error('TaskFlow response is invalid');
    }
    return receivedAt.toISOString();
  }
}

module.exports = {TaskflowClient};
