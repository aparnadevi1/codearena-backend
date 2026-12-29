import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { it, expect, vi, beforeEach } from 'vitest';
vi.mock('./api.js', () => ({ api: { session: vi.fn(), problems: vi.fn(), create: vi.fn(), submission: vi.fn(), ticket: vi.fn() } }));
vi.mock('./useLiveSubmission.js', () => ({ useLiveSubmission: vi.fn(() => ({ snapshot: null, connection: 'idle', error: '' })) }));
import { api } from './api.js';
import { useLiveSubmission } from './useLiveSubmission.js';
import App from './App.jsx';
import ResultPanel from './ResultPanel.jsx';
const problem = { id: '11111111-1111-4111-8111-111111111111', title: 'Sum Two Integers', difficulty: 'Easy', description: 'Read two integers.', inputFormat: 'Two integers', outputFormat: 'Their sum', constraints: 'Small integers', timeLimitMs: 2000, memoryLimitMb: 256,
  examples: [{ input: '2 3\n', output: '5\n' }], languageConfigs: [{ language: 'python', starterCode: '# Python draft\n' }, { language: 'cpp', starterCode: '// C++ draft\n' }] };
beforeEach(() => { vi.clearAllMocks(); api.session.mockResolvedValue({ socketUrl: 'http://socket.test' }); api.problems.mockResolvedValue([problem]); useLiveSubmission.mockReturnValue({ snapshot: null, connection: 'idle', error: '' }); });
it('submits exact code, preserves per-language drafts and never requires a browser API key', async () => {
  api.create.mockResolvedValue({ id: '22222222-2222-4222-8222-222222222222', problemId: problem.id, language: 'python', status: 'QUEUED' });
  render(<App />); const editor = await screen.findByLabelText('Solution code');
  fireEvent.change(editor, { target: { value: '  print(5)\n\n' } });
  fireEvent.change(screen.getByLabelText('Programming language'), { target: { value: 'cpp' } }); expect(editor).toHaveValue('// C++ draft\n');
  fireEvent.change(screen.getByLabelText('Programming language'), { target: { value: 'python' } }); expect(editor).toHaveValue('  print(5)\n\n');
  fireEvent.click(screen.getByRole('button', { name: /Submit solution/ }));
  await waitFor(() => expect(api.create).toHaveBeenCalledWith({ problemId: problem.id, language: 'python', sourceCode: '  print(5)\n\n' }));
  expect(localStorage.getItem('codearena-learning:active')).toContain('22222222'); expect(screen.queryByLabelText(/API key/i)).not.toBeInTheDocument();
});
it('shows a recoverable error without automatically repeating a creation request', async () => {
  api.create.mockRejectedValue(new Error('Could not confirm submission'));
  render(<App />); await screen.findByLabelText('Solution code'); fireEvent.click(screen.getByRole('button', { name: /Submit solution/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm submission'); expect(api.create).toHaveBeenCalledTimes(1);
});
it('renders verdicts and untrusted visible output as text, while hiding private-case output', () => {
  const snapshot = { id: 'test-id', status: 'ACCEPTED', result: { passed: 2, total: 2, cases: [
    { index: 1, hidden: false, verdict: 'ACCEPTED', timeMs: 1, stdout: '<script>attack()</script>', stderr: '' },
    { index: 2, hidden: true, verdict: 'ACCEPTED', timeMs: 1, stdout: 'HIDDEN_PRIVATE', stderr: 'HIDDEN_PRIVATE' }
  ] } };
  const { container } = render(<ResultPanel snapshot={snapshot} connection="complete" error="" />);
  expect(screen.getByRole('heading', { name: 'Accepted' })).toBeInTheDocument(); expect(screen.getByText('2 of 2 test cases passed')).toBeInTheDocument();
  expect(screen.getByText('<script>attack()</script>')).toBeInTheDocument(); expect(container.querySelector('script')).toBe(null); expect(container.textContent).not.toContain('HIDDEN_PRIVATE');
});
