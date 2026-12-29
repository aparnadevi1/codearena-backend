import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { it, expect, vi, beforeEach } from 'vitest';
vi.mock('./api.js', () => ({ api: { session: vi.fn(), problems: vi.fn(), create: vi.fn(), submission: vi.fn(), ticket: vi.fn(), history: vi.fn(), login: vi.fn(), register: vi.fn(), logout: vi.fn() } }));
vi.mock('./useLiveSubmission.js', () => ({ useLiveSubmission: vi.fn(() => ({ snapshot: null, connection: 'idle', error: '' })) }));
import { api } from './api.js';
import { useLiveSubmission } from './useLiveSubmission.js';
import App from './App.jsx';
import ResultPanel from './ResultPanel.jsx';
const problem = { id: '11111111-1111-4111-8111-111111111111', title: 'Sum Two Integers', difficulty: 'Easy', description: 'Read two integers.', inputFormat: 'Two integers', outputFormat: 'Their sum', constraints: 'Small integers', timeLimitMs: 2000, memoryLimitMb: 256,
  examples: [{ input: '2 3\n', output: '5\n' }], languageConfigs: [{ language: 'python', starterCode: '# Python draft\n' }, { language: 'cpp', starterCode: '// C++ draft\n' }] };
beforeEach(() => { vi.clearAllMocks(); api.session.mockResolvedValue({ socketUrl: 'http://socket.test', user: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Alice', email: 'alice@example.com' } }); api.history.mockResolvedValue([]); api.problems.mockResolvedValue([problem]); useLiveSubmission.mockReturnValue({ snapshot: null, connection: 'idle', error: '' }); });
it('submits exact code, preserves per-language drafts and never requires a browser API key', async () => {
  api.create.mockResolvedValue({ id: '22222222-2222-4222-8222-222222222222', problemId: problem.id, language: 'python', status: 'QUEUED' });
  render(<App />); const editor = await screen.findByLabelText('Solution code');
  fireEvent.change(editor, { target: { value: '  print(5)\n\n' } });
  fireEvent.change(screen.getByLabelText('Programming language'), { target: { value: 'cpp' } }); expect(editor).toHaveValue('// C++ draft\n');
  fireEvent.change(screen.getByLabelText('Programming language'), { target: { value: 'python' } }); expect(editor).toHaveValue('  print(5)\n\n');
  fireEvent.click(screen.getByRole('button', { name: /Submit solution/ }));
  await waitFor(() => expect(api.create).toHaveBeenCalledWith({ problemId: problem.id, language: 'python', sourceCode: '  print(5)\n\n' }));
  expect(localStorage.getItem('codearena-learning:active:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')).toContain('22222222'); expect(screen.queryByLabelText(/API key/i)).not.toBeInTheDocument();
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

it('requires login before creating a submission and supports account registration without storing credentials', async () => {
  api.session.mockResolvedValue({ socketUrl: 'http://socket.test', user: null });
  api.register.mockResolvedValue({ socketUrl: 'http://socket.test', user: { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: 'Bob', email: 'bob@example.com' } });
  render(<App />); await screen.findByLabelText('Solution code');
  fireEvent.click(screen.getByRole('button', { name: /Sign in to submit/ })); expect(api.create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Create an account', exact: true }));
  fireEvent.change(screen.getByLabelText('Name', { exact: true }), { target: { value: 'Bob' } });
  fireEvent.change(screen.getByLabelText('Email', { exact: true }), { target: { value: 'bob@example.com' } });
  fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: 'A valid password 77!' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create account', exact: true }));
  await screen.findByRole('button', { name: 'Sign out', exact: true }); expect(api.register).toHaveBeenCalledWith({ name: 'Bob', email: 'bob@example.com', password: 'A valid password 77!' });
  expect(JSON.stringify(localStorage)).not.toContain('A valid password'); expect(screen.queryByLabelText('Password', { exact: true })).not.toBeInTheDocument();
});

it('shows a login failure without exposing or persisting the password', async () => {
  api.session.mockResolvedValue({ socketUrl: 'http://socket.test', user: null }); api.login.mockRejectedValue(new Error('Email or password is incorrect'));
  render(<App />); await screen.findByLabelText('Solution code'); fireEvent.click(screen.getByRole('button', { name: 'Sign in', exact: true }));
  fireEvent.change(screen.getByLabelText('Email', { exact: true }), { target: { value: 'bob@example.com' } });
  fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: 'A wrong password 99!' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Sign in', exact: true }).at(-1));
  expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect'); expect(JSON.stringify(localStorage)).not.toContain('A wrong password');
});

it('ignores a late creation response after the login session is cleared', async () => {
  let resolve; api.create.mockImplementation(() => new Promise((done) => { resolve = done; }));
  render(<App />); await screen.findByLabelText('Solution code'); fireEvent.click(screen.getByRole('button', { name: /Submit solution/ }));
  await waitFor(() => expect(resolve).toBeDefined());
  act(() => window.dispatchEvent(new Event('codearena:unauthorized')));
  await act(async () => resolve({ id: '22222222-2222-4222-8222-222222222222', problemId: problem.id, language: 'python', status: 'QUEUED' }));
  expect(localStorage.getItem('codearena-learning:active:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')).toBe('null');
  expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
});

it('switches draft scopes when another tab changes the account', async () => {
  render(<App />); const editor = await screen.findByLabelText('Solution code');
  fireEvent.change(editor, { target: { value: 'ALICE_PRIVATE_DRAFT' } });
  api.session.mockResolvedValue({ socketUrl: 'http://socket.test', user: { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: 'Bob', email: 'bob@example.com' } });
  act(() => window.dispatchEvent(new StorageEvent('storage', { key: 'codearena-learning:auth-change', newValue: 'updated' })));
  await screen.findByText('Bob'); expect(editor).toHaveValue('# Python draft\n'); expect(editor).not.toHaveValue('ALICE_PRIVATE_DRAFT');
});

it('preserves legacy unowned drafts in guest mode without assigning an old submission to a user', async () => {
  api.session.mockResolvedValue({ socketUrl: 'http://socket.test', user: null });
  localStorage.setItem('codearena-learning:draft:' + problem.id + ':python', JSON.stringify('LEGACY_DRAFT'));
  localStorage.setItem('codearena-learning:active', JSON.stringify({ id: 'old-unowned', problemId: problem.id }));
  render(<App />); const editor = await screen.findByLabelText('Solution code');
  expect(editor).toHaveValue('LEGACY_DRAFT');
  expect(localStorage.getItem('codearena-learning:draft:guest:' + problem.id + ':python')).toContain('LEGACY_DRAFT');
  expect(api.submission).not.toHaveBeenCalled();
});
