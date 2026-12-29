export class ApiError extends Error {
  constructor(message, status, data) { super(message); this.status = status; this.data = data; }
}
async function request(path, { method = 'GET', body, signal } = {}) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, 15000);
  try {
    if (signal?.aborted) controller.abort();
    const response = await fetch('/api/browser' + path, { method, signal: controller.signal, credentials: 'same-origin', cache: 'no-store',
      headers: { 'x-codearena-client': 'react', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    const value = await response.json();
    if (!response.ok || value.success !== true) throw new ApiError(value.message || 'The local service is unavailable', response.status, value.data);
    return value.data;
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
}
export const api = {
  session: (signal) => request('/session', { signal }),
  problems: (signal) => request('/problems?limit=100', { signal }),
  create: (input, signal) => request('/submissions', { method: 'POST', body: input, signal }),
  submission: (id, signal) => request(`/submissions/${id}`, { signal }),
  ticket: (id, signal) => request(`/submissions/${id}/socket-ticket`, { method: 'POST', signal })
};
