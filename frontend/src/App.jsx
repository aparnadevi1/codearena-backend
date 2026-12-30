import { useEffect, useState, useRef } from 'react';
import { api } from './api.js';
import { useLiveSubmission } from './useLiveSubmission.js';
import ResultPanel from './ResultPanel.jsx';
import AuthForm from './AuthForm.jsx';
import AdminPanel from './AdminPanel.jsx';
const languages = { python: 'Python 3.12', cpp: 'C++17', java: 'Java 21' };
const read = (key) => { try { return JSON.parse(localStorage.getItem('codearena-learning:' + key)); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem('codearena-learning:' + key, JSON.stringify(value)); return true; } catch { return false; } };
const draftKey = (problemId, language, owner) => `draft:${owner}:${problemId}:${language}`;
const readDraft = (problemId, language, owner) => {
  const current = read(draftKey(problemId, language, owner));
  if (typeof current === 'string') return current;
  if (owner === 'guest') {
    const legacy = read(`draft:${problemId}:${language}`);
    if (typeof legacy === 'string') { write(draftKey(problemId, language, owner), legacy); return legacy; }
  }
  return null;
};

export default function App() {
  const [problems, setProblems] = useState([]), [selected, setSelected] = useState(''), [language, setLanguage] = useState('python');
  const [code, setCode] = useState(''), [socketUrl, setSocketUrl] = useState('');
  const [active, setActive] = useState(null), [loading, setLoading] = useState(true), [posting, setPosting] = useState(false);
  const [error, setError] = useState(''), [reload, setReload] = useState(0), [draftSaved, setDraftSaved] = useState(true);
  const [user, setUser] = useState(null), [authMode, setAuthMode] = useState(null), [history, setHistory] = useState([]), [authBusy, setAuthBusy] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const currentUser = useRef(null);
  const accountVersion = useRef(0);
  const scope = user?.id || 'guest';
  const problem = problems.find((item) => item.id === selected);
  const live = useLiveSubmission(user && active?.problemId === selected ? active : null, socketUrl);
  function choose(item, preferred, owner = scope) {
    const config = item.languageConfigs.find((value) => value.language === preferred) || item.languageConfigs[0];
    setSelected(item.id); setLanguage(config.language);
    const saved = readDraft(item.id, config.language, owner);
    setCode(typeof saved === 'string' ? saved : config.starterCode); write('selected:' + owner, item.id);
  }
  useEffect(() => {
    const controller = new AbortController();
    const version = accountVersion.current;
    setLoading(true); setError('');
    (async () => {
      try {
        const session = await api.session(controller.signal);
        const items = await api.problems(controller.signal);
        if (controller.signal.aborted) return;
        const account = version === accountVersion.current ? session.user : currentUser.current;
        setSocketUrl(session.socketUrl); currentUser.current = account; setUser(account); setProblems(items);
        const owner = account?.id || 'guest';
        const restored = account ? read('active:' + owner) : null; setActive(restored);
        const item = items.find((value) => value.id === (restored?.problemId || read('selected:' + owner))) || items[0];
        if (item) choose(item, restored?.language || 'python', owner);
      } catch { if (!controller.signal.aborted) setError('Could not load the practice workspace. Check the local gateway and Problem Service, then retry.'); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    })();
    return () => controller.abort();
  }, [reload]);
  function selectProblem(item) { choose(item, language); setActive(null); write('active:' + scope, null); setError(''); }
  function changeLanguage(value) {
    setLanguage(value);
    const saved = readDraft(problem.id, value, scope);
    setCode(typeof saved === 'string' ? saved : problem.languageConfigs.find((config) => config.language === value).starterCode);
  }
  function saveActive(snapshot) {
    const value = { id: snapshot.id, problemId: snapshot.problemId, language: snapshot.language };
    setActive({ ...value, snapshot }); write('active:' + scope, value);
  }
  async function submit(event) {
    event.preventDefault(); if (!user) { setAuthMode('login'); return; } setPosting(true); setError('');
    const owner = user.id;
    try { const snapshot = await api.create({ problemId: selected, language, sourceCode: code }); if (currentUser.current?.id === owner) saveActive(snapshot); }
    catch (value) {
      if (currentUser.current?.id !== owner) return;
      if (value.data?.id) saveActive(value.data);
      setError(value.message || 'The request could not be confirmed. Check the services before submitting again.');
    } finally { setPosting(false); }
  }
  useEffect(() => {
    if (!user) { setHistory([]); return; }
    const controller = new AbortController();
    const owner = user.id;
    api.history(controller.signal).then((items) => { if (!controller.signal.aborted && currentUser.current?.id === owner) setHistory(items); }).catch(() => {});
    return () => controller.abort();
  }, [user?.id, live.snapshot?.status]);
  function clearAccount() {
    accountVersion.current++;
    currentUser.current = null;
    if (user) write('active:' + user.id, null);
    setActive(null); setUser(null); setHistory([]);
    if (problem) choose(problem, language, 'guest');
  }
  useEffect(() => {
    const expired = () => { clearAccount(); setAuthMode('login'); setError('Your session expired. Please sign in again.'); };
    window.addEventListener('codearena:unauthorized', expired);
    return () => window.removeEventListener('codearena:unauthorized', expired);
  }, [user?.id, selected, language]);
  function authenticated(data) {
    const wasGuest = !currentUser.current;
    accountVersion.current++;
    currentUser.current = data.user;
    setActive(null); setHistory([]); setUser(data.user); setSocketUrl(data.socketUrl); setAuthMode(null); setError('');
    if (problem) {
      const ownDraft = readDraft(problem.id, language, data.user.id);
      choose(problem, language, data.user.id);
      if (wasGuest && ownDraft === null) { setCode(code); write(draftKey(problem.id, language, data.user.id), code); }
    }
    write('auth-change', Date.now());
  }
  async function logout() {
    setAuthBusy(true);
    try { await api.logout(); clearAccount(); write('auth-change', Date.now()); setError(''); }
    catch (value) { setError(value.message || 'Logout could not be confirmed. Please retry.'); }
    finally { setAuthBusy(false); }
  }
  function openHistory(snapshot) {
    const item = problems.find((value) => value.id === snapshot.problemId);
    if (item) { choose(item, snapshot.language); saveActive(snapshot); setError(''); }
    else setError('This saved submission belongs to a problem that is no longer available.');
  }
  useEffect(() => {
    let controller;
    const synchronize = async () => {
      controller?.abort(); const request = new AbortController(); controller = request;
      const version = accountVersion.current;
      try {
        const session = await api.session(request.signal);
        if (request.signal.aborted || version !== accountVersion.current || session.user?.id === currentUser.current?.id) return;
        accountVersion.current++;
        setActive(null); setHistory([]); currentUser.current = session.user; setUser(session.user); setSocketUrl(session.socketUrl);
        if (problem) choose(problem, language, session.user?.id || 'guest');
      } catch { /* A transient auth outage must not invent a different account. */ }
    };
    const changed = (event) => { if (event.key === 'codearena-learning:auth-change') void synchronize(); };
    window.addEventListener('storage', changed); window.addEventListener('focus', synchronize);
    return () => { controller?.abort(); window.removeEventListener('storage', changed); window.removeEventListener('focus', synchronize); };
  }, [selected, language, user?.id]);
  return <div className="app-shell">
    <header className="topbar"><a className="brand" href="/" aria-label="CodeArena home"><span className="brand-symbol">{'{ }'}</span>CodeArena<span className="brand-dot">.</span></a><span className="workspace-label">PRACTICE WORKSPACE</span><span className="local-badge"><i />Local environment</span><div className="account-actions"><button onClick={() => setAdminOpen(true)}>Admin console</button>{user ? <><span className="account-name">{user.name}</span><button disabled={authBusy || posting} onClick={logout}>Sign out</button></> : <button onClick={() => setAuthMode('login')}>Sign in</button>}</div></header>
    <main>
      <div className="page-heading"><div><p className="eyebrow">A LITTLE PRACTICE, EVERY DAY</p><h1>Think. Code. Improve.</h1><p>Choose a challenge and turn your approach into a working solution.</p></div><span className="workspace-count">{problems.length.toString().padStart(2, '0')}<small>challenges</small></span></div>
      {authMode && <AuthForm key={authMode} mode={authMode} setMode={setAuthMode} onSuccess={authenticated} onClose={() => setAuthMode(null)} />}
      {adminOpen && <AdminPanel onClose={() => setAdminOpen(false)} onChanged={() => setReload((value) => value + 1)} />}
      {error && <div className="page-error" role="alert">{error}{!problems.length && <button onClick={() => setReload((value) => value + 1)}>Retry loading</button>}</div>}
      {loading ? <div className="loading-state" role="status">Loading your workspace…</div> : !problems.length ? <div className="loading-state">No problems yet. Run the local seed command, then reload this page.</div> : <div className="workspace-grid">
        <aside className="problem-list" aria-label="Problems"><div className="sidebar-title"><h2>Challenges</h2><span>{problems.length}</span></div>
          {problems.map((item, index) => <button key={item.id} className={'problem-option ' + (selected === item.id ? 'selected' : '')} aria-pressed={selected === item.id} disabled={posting} onClick={() => selectProblem(item)}><span className="problem-number">{String(index + 1).padStart(2, '0')}</span><span><strong>{item.title}</strong><small className={'difficulty ' + item.difficulty.toLowerCase()}>{item.difficulty}</small></span><span className="option-arrow">↗</span></button>)}
          <p className="sidebar-note">Progress is built one problem at a time.</p>{user && <section className="history-list" aria-label="Your submissions"><h3>Your submissions</h3>{history.length ? history.map((item) => <button key={item.id} onClick={() => openHistory(item)}><strong>{problems.find((value) => value.id === item.problemId)?.title || 'Unavailable problem'}</strong><span>{item.status.replaceAll('_', ' ')} · {new Date(item.createdAt).toLocaleDateString()}</span></button>) : <p>No saved submissions yet.</p>}</section>}
        </aside>
        {problem && <div className="workspace-main"><section className="problem-description" aria-labelledby="problem-heading"><div className="problem-meta"><span className={'difficulty ' + problem.difficulty.toLowerCase()}>{problem.difficulty}</span><span>{problem.timeLimitMs} ms</span><span>{problem.memoryLimitMb} MB</span></div><h2 id="problem-heading">{problem.title}</h2><p className="description-text">{problem.description}</p>
          <div className="format-grid">{[['Input', problem.inputFormat], ['Output', problem.outputFormat]].map(([label, text]) => <div key={label}><h3>{label}</h3><p>{text || 'See the problem description.'}</p></div>)}</div>
          {problem.constraints && <div className="constraints"><h3>Constraints</h3><p>{problem.constraints}</p></div>}
          {problem.examples.map((example, index) => <div className="example" key={index}><h3>Example {index + 1}</h3><div className="example-grid"><div><span>INPUT</span><pre>{example.input}</pre></div><div><span>OUTPUT</span><pre>{example.output}</pre></div></div>{example.explanation && <p>{example.explanation}</p>}</div>)}
        </section>
        <section className="solution-panel" aria-labelledby="solution-heading"><form onSubmit={submit}><div className="editor-toolbar"><h2 id="solution-heading">Your solution</h2><label className="language-label">Language<select aria-label="Programming language" value={language} onChange={(event) => changeLanguage(event.target.value)} disabled={posting}>{problem.languageConfigs.map((config) => <option key={config.language} value={config.language}>{languages[config.language]}</option>)}</select></label></div>
          <label className="sr-only" htmlFor="solution-code">Solution code</label><textarea id="solution-code" className="code-editor" value={code} spellCheck={false} autoCapitalize="off" autoCorrect="off" maxLength={50000} onChange={(event) => { setCode(event.target.value); setDraftSaved(write(draftKey(selected, language, scope), event.target.value)); }} />
          <div className="editor-footer"><span>{draftSaved ? 'Draft saved on this laptop' : 'Draft kept in this tab'}<small>UTF-8 · {code.split('\n').length} lines</small></span><button className="submit-button" type="submit" disabled={posting || !code.trim() || code.length > 50000}>{posting ? 'Submitting…' : user ? 'Submit solution' : 'Sign in to submit'}<span>↗</span></button></div>
        </form></section>
        <ResultPanel {...live} />
        </div>}
      </div>}
      <footer className="page-footer"><span>Built for focused practice.</span><span>Code stays local until you submit.</span></footer>
    </main>
  </div>;
}
