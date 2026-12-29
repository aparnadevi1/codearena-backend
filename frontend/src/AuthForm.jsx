import { useState } from 'react';
import { api } from './api.js';
export default function AuthForm({ mode, setMode, onSuccess, onClose }) {
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const register = mode === 'register';
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const data = register ? await api.register({ name, email, password }) : await api.login({ email, password });
      setPassword(''); onSuccess(data);
    } catch (value) { setError(value.message || 'Authentication is temporarily unavailable'); }
    finally { setBusy(false); }
  }
  return <section className="auth-panel" aria-labelledby="auth-heading"><div><p className="eyebrow">YOUR PRACTICE, SAVED</p><h2 id="auth-heading">{register ? 'Create your account' : 'Welcome back'}</h2><p>Sign in to save submissions and return to your results.</p></div>
    <form onSubmit={submit}>
      {register && <label>Name<input required maxLength={60} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} /></label>}
      <label>Email<input required type="email" maxLength={254} autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
      <label>Password<input required type="password" minLength={12} maxLength={128} autoComplete={register ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      <small>Use 12–128 characters. Passwords are not saved in browser storage.</small>
      {error && <p role="alert" className="error-message">{error}</p>}
      <div className="auth-actions"><button type="submit" disabled={busy}>{busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'}</button><button type="button" disabled={busy} onClick={() => { setError(''); setPassword(''); setMode(register ? 'login' : 'register'); }}>{register ? 'Use an existing account' : 'Create an account'}</button><button type="button" disabled={busy} onClick={onClose}>Close</button></div>
    </form>
  </section>;
}
