const labels = { ACCEPTED: 'Accepted', WRONG_ANSWER: 'Wrong answer', COMPILATION_ERROR: 'Compilation error', RUNTIME_ERROR: 'Runtime error',
  TIME_LIMIT_EXCEEDED: 'Time limit exceeded', MEMORY_LIMIT_EXCEEDED: 'Memory limit exceeded', OUTPUT_LIMIT_EXCEEDED: 'Output limit exceeded',
  SYSTEM_ERROR: 'Execution service error', QUEUED: 'Queued for evaluation', PENDING: 'Dispatch not yet confirmed' };
export const connectionLabels = { idle: 'Ready when you are', connecting: 'Connecting live updates', live: 'Live updates connected',
  reconnecting: 'Reconnecting · status refresh active', refresh: 'Status refresh active', complete: 'Result saved', unavailable: 'Session unavailable' };
export default function ResultPanel({ snapshot, connection, error }) {
  const result = snapshot?.result;
  return <section className="result-panel" aria-labelledby="results-heading">
    <div className="section-title"><h2 id="results-heading">Test results</h2><span className={'connection connection-' + connection}><i />{connectionLabels[connection]}</span></div>
    {error && <p role="alert" className="error-message">{error}</p>}
    {!snapshot ? <div className="empty-result"><span className="empty-symbol">↳</span><p>{connection === 'idle' ? 'Your next solution starts here.' : 'Fetching your saved submission…'}</p><small>Submit your code to see test results in this panel.</small></div> : <>
      <div className={'verdict verdict-' + snapshot.status.toLowerCase()} role="status" aria-live="polite">
        <span className="verdict-mark">{snapshot.status === 'ACCEPTED' ? '✓' : result ? '!' : '◌'}</span>
        <div><h3>{labels[snapshot.status] || snapshot.status}</h3><p>{result ? `${result.passed} of ${result.total} test cases passed` : 'Your code is saved. Waiting for the execution worker.'}</p></div>
      </div>
      {result?.message && <p className="result-message">{result.message}</p>}
      <div className="case-list">{result?.cases?.map((item) => <details key={item.index} className="test-case">
        <summary><span className={'case-dot ' + (item.verdict === 'ACCEPTED' ? 'passed' : 'failed')} /><span>Case {item.index}{item.hidden ? ' · Hidden' : ''}</span><span className="case-verdict">{labels[item.verdict] || item.verdict}</span><span className="case-time">{item.timeMs} ms</span></summary>
        {item.hidden ? <p className="hidden-note">Hidden test input and output are kept private.</p> : <div className="case-output"><div><h4>Standard output</h4><pre>{item.stdout || '(empty)'}</pre></div><div><h4>Standard error</h4><pre>{item.stderr || '(empty)'}</pre></div></div>}
      </details>)}</div>
      <p className="submission-id">Submission <code>{snapshot.id}</code>{snapshot.completedAt && <> · Saved {new Date(snapshot.completedAt).toLocaleTimeString()}</>}</p>
    </>}
  </section>;
}
