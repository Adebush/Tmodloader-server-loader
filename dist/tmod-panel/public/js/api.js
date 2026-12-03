const JSON_HEADERS = { 'content-type': 'application/json' };

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function request(method, path, { body, query, raw = false } = {}) {
  let url = path;
  if (query) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      params.set(key, String(value));
    }
    const qs = params.toString();
    if (qs) url += `${url.includes('?') ? '&' : '?'}${qs}`;
  }

  const init = { method, credentials: 'same-origin', headers: {} };
  if (body instanceof FormData) {
    init.body = body;
  } else if (body !== undefined) {
    init.headers = JSON_HEADERS;
    init.body = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(url, init);
  } catch (err) {
    throw new ApiError('网络请求失败，请检查面板是否在线', 0);
  }

  if (res.status === 401) {
    window.dispatchEvent(new CustomEvent('panel:unauthorized'));
    throw new ApiError('未登录或登录已过期', 401);
  }
  if (raw) return res;
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) throw new ApiError(data.error || data.message || `请求失败 (${res.status})`, res.status, data);
  return data;
}

export const api = {
  get: (path, query) => request('GET', path, { query }),
  post: (path, body, query) => request('POST', path, { body, query }),
  put: (path, body) => request('PUT', path, { body }),
  del: (path, body, query) => request('DELETE', path, { body, query }),
  upload: (path, formData) => request('POST', path, { body: formData }),
  downloadUrl: (path, query) => {
    const params = new URLSearchParams(query || {});
    const qs = params.toString();
    return `${path}${qs ? `?${qs}` : ''}`;
  },
};
