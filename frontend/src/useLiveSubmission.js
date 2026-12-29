import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { api } from './api.js';
export const terminalStatuses = new Set(['ACCEPTED', 'WRONG_ANSWER', 'COMPILATION_ERROR', 'RUNTIME_ERROR', 'TIME_LIMIT_EXCEEDED', 'MEMORY_LIMIT_EXCEEDED', 'OUTPUT_LIMIT_EXCEEDED', 'SYSTEM_ERROR']);
export function shouldApply(previous, next, id) {
  if (!next || next.id !== id || !Number.isFinite(Date.parse(next.updatedAt))) return false;
  if (!['PENDING', 'QUEUED', ...terminalStatuses].includes(next.status)) return false;
  if (!previous) return true;
  if (terminalStatuses.has(previous.status) && !terminalStatuses.has(next.status)) return false;
  return Date.parse(next.updatedAt) >= Date.parse(previous.updatedAt);
}

export function useLiveSubmission(active, socketUrl, { client = api, connectSocket = io, pollMs = 3000, retryMs = 1000 } = {}) {
  const id = active?.id;
  const [snapshot, setSnapshot] = useState(null);
  const [connection, setConnection] = useState('idle');
  const [error, setError] = useState('');
  useEffect(() => {
    setSnapshot(active?.snapshot || null); setError('');
    if (!id || !socketUrl) { setConnection('idle'); return; }
    const controller = new AbortController();
    let stopped = false, socket, retryTimer, pollTimer, polling = false, attempts = 0;
    let current = active.snapshot || null;
    const live = () => !stopped && !terminalStatuses.has(current?.status);
    const dropSocket = () => { if (socket) { socket.removeAllListeners(); socket.disconnect(); socket = undefined; } };
    function finish() { clearTimeout(retryTimer); clearInterval(pollTimer); dropSocket(); controller.abort(); setConnection('complete'); }
    function apply(value) {
      if (!stopped && shouldApply(current, value, id)) {
        current = value; setSnapshot(value); setError('');
        if (terminalStatuses.has(value.status)) finish();
      }
    }
    function unavailable(value) {
      if (!live()) return;
      if (value?.status === 404 || value?.status === 401) {
        stopped = true; clearTimeout(retryTimer); clearInterval(pollTimer); dropSocket(); controller.abort();
        setConnection('unavailable'); setError('This local browser session can no longer access the submission. Your code draft is preserved.');
      } else setConnection('refresh');
    }
    async function poll() {
      if (!live() || polling) return;
      polling = true;
      try { apply(await client.submission(id, controller.signal)); }
      catch (value) { unavailable(value); }
      finally { polling = false; }
    }
    function reconnect() {
      if (!live() || retryTimer) return;
      dropSocket(); setConnection('reconnecting');
      retryTimer = setTimeout(() => { retryTimer = undefined; void connect(); }, Math.min(retryMs * 2 ** Math.min(attempts++, 4), 10000));
    }
    async function connect() {
      if (!live()) return;
      try {
        // A ticket is consumed by each handshake, so every reconnect requests a new one.
        const { ticket } = await client.ticket(id, controller.signal);
        if (!live()) return;
        socket = connectSocket(socketUrl, { transports: ['websocket'], auth: { ticket }, reconnection: false, autoConnect: false, timeout: 3000 });
        socket.on('connect', () => { if (live()) { attempts = 0; setConnection('live'); } });
        socket.on('submission:status', apply);
        socket.on('submission:error', () => { if (live()) setConnection('refresh'); });
        socket.on('disconnect', reconnect); socket.on('connect_error', reconnect);
        socket.connect();
      } catch (value) { unavailable(value); if (live()) reconnect(); }
    }
    if (terminalStatuses.has(current?.status)) finish();
    else { setConnection('connecting'); pollTimer = setInterval(() => void poll(), pollMs); void poll(); void connect(); }
    return () => { stopped = true; controller.abort(); clearTimeout(retryTimer); clearInterval(pollTimer); dropSocket(); };
    // An existing snapshot is an initial value. Poll/socket events own subsequent updates for this ID.
  }, [id, socketUrl, client, connectSocket, pollMs, retryMs]);
  return { snapshot: snapshot?.id === id ? snapshot : null, connection: id ? connection : 'idle', error: id ? error : '' };
}
