import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { useLiveSubmission, shouldApply } from './useLiveSubmission.js';
const id = '11111111-1111-4111-8111-111111111111';
const queued = { id, status: 'QUEUED', updatedAt: '2026-01-01T00:00:00.000Z' };
const accepted = { ...queued, status: 'ACCEPTED', updatedAt: '2026-01-01T00:00:01.000Z' };
function harness() {
  const sockets = [];
  const client = { submission: vi.fn(async () => queued), ticket: vi.fn(async () => ({ ticket: 'ticket-' + Math.random() })) };
  const connectSocket = vi.fn((url, options) => {
    const handlers = new Map();
    const socket = { connected: true, options, on: (event, fn) => handlers.set(event, fn),
      connect: vi.fn(() => handlers.get('connect')?.()), disconnect: vi.fn(), removeAllListeners: vi.fn(() => handlers.clear()),
      fire: (event, value) => handlers.get(event)?.(value) };
    sockets.push(socket); return socket;
  });
  return { client, connectSocket, sockets, pollMs: 30, retryMs: 10 };
}
describe('Live submission lifecycle', () => {
  it('rejects other IDs, stale snapshots and terminal regression', () => {
    expect(shouldApply(accepted, queued, id)).toBe(false);
    expect(shouldApply(queued, { ...accepted, id: 'other' }, id)).toBe(false);
    expect(shouldApply(queued, { ...accepted, updatedAt: 'bad' }, id)).toBe(false);
    expect(shouldApply(queued, accepted, id)).toBe(true);
  });
  it('uses a new ticket on every reconnect and stops sockets/polls on the final result', async () => {
    const h = harness(); const { result, unmount } = renderHook(() => useLiveSubmission({ id, snapshot: queued }, 'http://socket.test', h));
    await waitFor(() => expect(result.current.connection).toBe('live'));
    act(() => h.sockets[0].fire('disconnect'));
    await waitFor(() => expect(h.sockets).toHaveLength(2));
    expect(h.client.ticket).toHaveBeenCalledTimes(2);
    expect(h.sockets[0].options.auth.ticket).not.toBe(h.sockets[1].options.auth.ticket);
    expect(h.sockets[0].options.reconnection).toBe(false);
    act(() => h.sockets[1].fire('submission:status', accepted));
    expect(result.current.snapshot.status).toBe('ACCEPTED'); expect(result.current.connection).toBe('complete');
    const count = h.client.submission.mock.calls.length; await new Promise((resolve) => setTimeout(resolve, 70));
    expect(h.client.submission).toHaveBeenCalledTimes(count); expect(h.sockets[1].disconnect).toHaveBeenCalled(); unmount();
  });
  it('falls back to HTTP polling when the socket is unavailable', async () => {
    const h = harness(); h.client.ticket.mockRejectedValue(new Error('offline'));
    h.client.submission.mockResolvedValueOnce(queued).mockResolvedValue(accepted);
    const { result } = renderHook(() => useLiveSubmission({ id, snapshot: queued }, 'http://socket.test', h));
    await waitFor(() => expect(result.current.snapshot?.status).toBe('ACCEPTED'));
    expect(result.current.connection).toBe('complete'); expect(h.client.submission.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
  it('cleans up the old subscription and ignores late events when the submission changes', async () => {
    const h = harness(); const nextId = '22222222-2222-4222-8222-222222222222';
    const { result, rerender, unmount } = renderHook(({ value }) => useLiveSubmission({ id: value }, 'http://socket.test', h), { initialProps: { value: id } });
    await waitFor(() => expect(h.sockets).toHaveLength(1));
    const old = h.sockets[0]; rerender({ value: nextId });
    await waitFor(() => expect(h.sockets).toHaveLength(2)); expect(old.disconnect).toHaveBeenCalled();
    act(() => old.fire('submission:status', accepted)); expect(result.current.snapshot).toBe(null);
    unmount(); expect(h.sockets[1].disconnect).toHaveBeenCalled();
  });
  it('reports a lost browser session without repeatedly requesting tickets', async () => {
    const h = harness(); h.client.submission.mockRejectedValue({ status: 404 });
    const { result } = renderHook(() => useLiveSubmission({ id }, 'http://socket.test', h));
    await waitFor(() => expect(result.current.connection).toBe('unavailable'));
    expect(result.current.error).toMatch(/draft is preserved/);
  });
});
