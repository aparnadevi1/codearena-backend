import { useEffect, useState } from 'react';
import { api } from './api.js';
import { useLiveSubmission } from './useLiveSubmission.js';
import ResultPanel from './ResultPanel.jsx';
const languages = { python: 'Python 3.12', cpp: 'C++17', java: 'Java 21' };
const read = (key) => { try { return JSON.parse(localStorage.getItem('codearena-learning:' + key)); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem('codearena-learning:' + key, JSON.stringify(value)); return true; } catch { return false; } };
const draftKey = (problemId, language) => `draft:${problemId}:${language}`;

export default function App() {
  const [problems, setProblems] = useState([]), [selected, setSelected] = useState(''), [language, setLanguage] = useState('python');
  const [code, setCode] = useState(''), [socketUrl, setSocketUrl] = useState('');
  const [active, setActive] = useState(() => read('active')), [loading, setLoading] = useState(true), [posting, setPosting] = useState(false);
  const [error, setError] = useState(''), [reload, setReload] = useState(0), [draftSaved, setDraftSaved] = useState(true);
  const problem = problems.find((item) => item.id === selected);
  const live = useLiveSubmission(active?.problemId === selected ? active : null, socketUrl);
  function choose(item, preferred) {
    const config = item.languageConfigs.find((value) => value.language === preferred) || item.languageConfigs[0];
    setSelected(item.id); setLanguage(config.language);
    const saved = read(draftKey(item.id, config.language));
    setCode(typeof saved === 'string' ? saved : config.starterCode); write('selected', item.id);
  }
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    (async () => {
      try {
        const session = await api.session(controller.signal);
        const items = await api.problems(controller.signal);
        if (controller.signal.aborted) return;
        setSocketUrl(session.socketUrl); setProblems(items);
        const restored = read('active');
        const item = items.find((value) => value.id === (restored?.problemId || read('selected'))) || items[0];
        if (item) choose(item, restored?.language || 'python');
      } catch { if (!controller.signal.aborted) setError('Could not load the practice workspace. Check the local gateway and Problem Service, then retry.'); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    })();
    return () => controller.abort();
  }, [reload]);
  function selectProblem(item) { choose(item, language); setActive(null); write('active', null); setError(''); }
  function changeLanguage(value) {
    setLanguage(value);
    const saved = read(draftKey(problem.id, value));
    setCode(typeof saved === 'string' ? saved : problem.languageConfigs.find((config) => config.language === value).starterCode);
  }
  function saveActive(snapshot) {
    const value = { id: snapshot.id, problemId: snapshot.problemId, language: snapshot.language };
    setActive({ ...value, snapshot }); write('active', value);
  }
  async function submit(event) {
    event.preventDefault(); setPosting(true); setError('');
    try { saveActive(await api.create({ problemId: selected, language, sourceCode: code })); }
    catch (value) {
      if (value.data?.id) saveActive(value.data);
      setError(value.message || 'The request could not be confirmed. Check the services before submitting again.');
    } finally { setPosting(false); }
  }
  return <div className="app-shell">
    <header className="topbar"><a className="brand" href="/" aria-label="CodeArena home"><span className="brand-symbol">{'{ }'}</span>CodeArena<span className="brand-dot">.</span></a><span className="workspace-label">PRACTICE WORKSPACE</span><span className="local-badge"><i />Local environment</span></header>
    <main>
      <div className="page-heading"><div><p className="eyebrow">A LITTLE PRACTICE, EVERY DAY</p><h1>Think. Code. Improve.</h1><p>Choose a challenge and turn your approach into a working solution.</p></div><span className="workspace-count">{problems.length.toString().padStart(2, '0')}<small>challenges</small></span></div>
      {error && <div className="page-error" role="alert">{error}{!problems.length && <button onClick={() => setReload((value) => value + 1)}>Retry loading</button>}</div>}
      {loading ? <div className="loading-state" role="status">Loading your workspace…</div> : !problems.length ? <div className="loading-state">No problems yet. Run the local seed command, then reload this page.</div> : <div className="workspace-grid">
        <aside className="problem-list" aria-label="Problems"><div className="sidebar-title"><h2>Challenges</h2><span>{problems.length}</span></div>
          {problems.map((item, index) => <button key={item.id} className={'problem-option ' + (selected === item.id ? 'selected' : '')} aria-pressed={selected === item.id} disabled={posting} onClick={() => selectProblem(item)}><span className="problem-number">{String(index + 1).padStart(2, '0')}</span><span><strong>{item.title}</strong><small className={'difficulty ' + item.difficulty.toLowerCase()}>{item.difficulty}</small></span><span className="option-arrow">↗</span></button>)}
          <p className="sidebar-note">Progress is built one problem at a time.</p>
        </aside>
        {problem && <div className="workspace-main"><section className="problem-description" aria-labelledby="problem-heading"><div className="problem-meta"><span className={'difficulty ' + problem.difficulty.toLowerCase()}>{problem.difficulty}</span><span>{problem.timeLimitMs} ms</span><span>{problem.memoryLimitMb} MB</span></div><h2 id="problem-heading">{problem.title}</h2><p className="description-text">{problem.description}</p>
          <div className="format-grid">{[['Input', problem.inputFormat], ['Output', problem.outputFormat]].map(([label, text]) => <div key={label}><h3>{label}</h3><p>{text || 'See the problem description.'}</p></div>)}</div>
          {problem.constraints && <div className="constraints"><h3>Constraints</h3><p>{problem.constraints}</p></div>}
          {problem.examples.map((example, index) => <div className="example" key={index}><h3>Example {index + 1}</h3><div className="example-grid"><div><span>INPUT</span><pre>{example.input}</pre></div><div><span>OUTPUT</span><pre>{example.output}</pre></div></div>{example.explanation && <p>{example.explanation}</p>}</div>)}
        </section>
        <section className="solution-panel" aria-labelledby="solution-heading"><form onSubmit={submit}><div className="editor-toolbar"><h2 id="solution-heading">Your solution</h2><label className="language-label">Language<select aria-label="Programming language" value={language} onChange={(event) => changeLanguage(event.target.value)} disabled={posting}>{problem.languageConfigs.map((config) => <option key={config.language} value={config.language}>{languages[config.language]}</option>)}</select></label></div>
          <label className="sr-only" htmlFor="solution-code">Solution code</label><textarea id="solution-code" className="code-editor" value={code} spellCheck={false} autoCapitalize="off" autoCorrect="off" maxLength={50000} onChange={(event) => { setCode(event.target.value); setDraftSaved(write(draftKey(selected, language), event.target.value)); }} />
          <div className="editor-footer"><span>{draftSaved ? 'Draft saved on this laptop' : 'Draft kept in this tab'}<small>UTF-8 · {code.split('\n').length} lines</small></span><button className="submit-button" type="submit" disabled={posting || !code.trim() || code.length > 50000}>{posting ? 'Submitting…' : 'Submit solution'}<span>↗</span></button></div>
        </form></section>
        <ResultPanel {...live} />
        </div>}
      </div>}
      <footer className="page-footer"><span>Built for focused practice.</span><span>Code stays local until you submit.</span></footer>
    </main>
  </div>;
}
