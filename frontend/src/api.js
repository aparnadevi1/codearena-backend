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
    if (!response.ok || value.success !== true) {
      if (response.status === 401 && !path.startsWith('/auth/') && !path.startsWith('/admin/') && !controller.signal.aborted) window.dispatchEvent(new Event('codearena:unauthorized'));
      throw new ApiError(value.message || 'The local service is unavailable', response.status, value.data);
    }
    return value.data;
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
}
export const api = {
  register: (input) => request('/auth/register', { method: 'POST', body: input }),
  login: (input) => request('/auth/login', { method: 'POST', body: input }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  history: (signal) => request('/submissions', { signal }),
  session: (signal) => request('/session', { signal }),
  problems: (signal) => request('/problems?limit=100', { signal }),
  create: (input, signal) => request('/submissions', { method: 'POST', body: input, signal }),
  submission: (id, signal) => request(`/submissions/${id}`, { signal }),
  ticket: (id, signal) => request(`/submissions/${id}/socket-ticket`, { method: 'POST', signal }),
  adminLogin: (key) => request('/admin/login', { method: 'POST', body: { key } }),
  adminLogout: () => request('/admin/logout', { method: 'POST' }),
  adminProblems: (signal) => request('/admin/problems', { signal }),
  adminCreateProblem: (input) => request('/admin/problems', { method: 'POST', body: input }),
  adminRenameProblem: (id, title) => request(`/admin/problems/${id}`, { method: 'PATCH', body: { title } }),
  adminDeleteProblem: (id) => request(`/admin/problems/${id}`, { method: 'DELETE' })
};
