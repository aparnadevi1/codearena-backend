import { useEffect, useState } from 'react';
import { api } from './api.js';

export default function AdminPanel({ onClose, onChanged }) {
  const [loggedIn, setLoggedIn] = useState(false), [key, setKey] = useState('');
  const [problems, setProblems] = useState([]), [title, setTitle] = useState(''), [difficulty, setDifficulty] = useState('Easy');
  const [editing, setEditing] = useState({}), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function load() { setBusy(true); setError(''); try { setProblems(await api.adminProblems()); } catch (value) { setError(value.message || 'Admin data could not be loaded'); } finally { setBusy(false); } }
  async function login(event) {
    event.preventDefault(); setBusy(true); setError('');
    try { await api.adminLogin(key); setKey(''); setLoggedIn(true); } catch (value) { setError(value.message || 'Admin login failed'); } finally { setBusy(false); }
  }
  useEffect(() => { if (loggedIn) void load(); }, [loggedIn]);
  async function create(event) {
    event.preventDefault(); if (!title.trim()) return;
    setBusy(true); setError('');
    try { const created = await api.adminCreateProblem({ title: title.trim(), difficulty }); setProblems((items) => [created, ...items]); setTitle(''); onChanged?.(); }
    catch (value) { setError(value.message || 'Problem could not be created'); } finally { setBusy(false); }
  }
  async function rename(id) {
    if (!editing[id]?.trim()) return;
    setBusy(true); setError('');
    try { const updated = await api.adminRenameProblem(id, editing[id].trim()); setProblems((items) => items.map((item) => item.id === id ? updated : item)); onChanged?.(); }
    catch (value) { setError(value.message || 'Problem could not be renamed'); } finally { setBusy(false); }
  }
  async function remove(id) {
    setBusy(true); setError('');
    try { await api.adminDeleteProblem(id); setProblems((items) => items.filter((item) => item.id !== id)); onChanged?.(); }
    catch (value) { setError(value.message || 'Problem could not be deleted'); } finally { setBusy(false); }
  }
  async function close() { if (loggedIn) { try { await api.adminLogout(); } catch {} } onClose(); }
  return <section className="admin-panel" aria-labelledby="admin-heading">
    <div className="admin-heading"><div><p className="eyebrow">LOCAL MAINTENANCE</p><h2 id="admin-heading">Problem administration</h2><p>Manage the local problem catalogue without exposing backend keys to the React bundle.</p></div><button type="button" onClick={close}>Close</button></div>
    {!loggedIn ? <form className="admin-login" onSubmit={login}><label>Admin API key<input type="password" autoComplete="off" value={key} onChange={(event) => setKey(event.target.value)} /></label><button type="submit" disabled={busy || !key}>Unlock console</button></form> : <>
      <form className="admin-create" onSubmit={create}><label>New problem title<input required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} /></label><label>Difficulty<select value={difficulty} onChange={(event) => setDifficulty(event.target.value)}><option>Easy</option><option>Medium</option><option>Hard</option></select></label><button type="submit" disabled={busy || !title.trim()}>Create problem</button></form>
      <div className="admin-list"><div className="admin-list-header"><strong>Problems</strong><button type="button" disabled={busy} onClick={() => void load()}>Refresh</button></div>{problems.map((item) => <div className="admin-row" key={item.id}><input aria-label={`Title for ${item.title}`} value={editing[item.id] ?? item.title} onChange={(event) => setEditing((values) => ({ ...values, [item.id]: event.target.value }))} /><span className={'difficulty ' + item.difficulty.toLowerCase()}>{item.difficulty}</span><button type="button" disabled={busy} onClick={() => void rename(item.id)}>Save</button><button type="button" disabled={busy} onClick={() => void remove(item.id)}>Delete</button></div>)}{!problems.length && !busy && <p className="admin-empty">No problems found.</p>}</div>
    </>}
    {error && <p className="error-message" role="alert">{error}</p>}
  </section>;
}
