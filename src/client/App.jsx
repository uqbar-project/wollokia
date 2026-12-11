import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PanelRightClose, PanelRightOpen, Play } from 'lucide-react';
import { ReplyActions } from './components/ReplyActions.jsx';
import { AssistantReply } from './components/AssistantReply.jsx';
import { CodeView } from './components/CodeView.jsx';
import { Composer } from './components/Composer.jsx';
import { MarkdownContent } from './components/MarkdownContent.jsx';
import { TestResults, testLabels } from './components/TestResults.jsx';
import { TurnDiff } from './components/TurnDiff.jsx';
import { ModelContext } from './components/ModelContext.jsx';
import { WorkingIndicator } from './components/WorkingIndicator.jsx';

export function App({ invoke, observe, restore }) {
  const [state, setState] = useState(null);
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState('');
  const [recentAnswers, setRecentAnswers] = useState([]);
  const [working, setWorking] = useState(false);
  const [startingRun, setStartingRun] = useState(null);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  const [localTestRun, setLocalTestRun] = useState(null);
  const [testCases, setTestCases] = useState([]);
  const [showCode, setShowCode] = useState(true);
  const [pane, setPane] = useState('code');
  const [files, setFiles] = useState([]);
  const [selected, setSelected] = useState('');
  const [sourceTarget, setSourceTarget] = useState(null);
  const [codeError, setCodeError] = useState(false);
  const [exercise, setExercise] = useState(undefined);
  const [exerciseError, setExerciseError] = useState(false);
  const generation = useRef(0);
  const history = useRef(null);
  const followLatest = useRef(true);
  const runId = startingRun?.runId ?? state?.run?.runId;
  const taskId = startingRun?.taskId ?? state?.run?.taskId;

  useEffect(() => {
    if (!runId || !taskId) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function follow() {
      try {
        for await (const snapshot of observe({ runId, taskId }, { signal })) {
          if (signal.aborted) return;
          if (snapshot.progress?.message && !['completed', 'failed', 'cancelled'].includes(snapshot.status)) {
            setProgress({ runId, messages: JSON.parse(snapshot.progress.message) });
          }
          if (['completed', 'failed', 'cancelled'].includes(snapshot.status)) {
            if (snapshot.status === 'failed') setError('El asistente no pudo completar el turno.');
            const next = await invoke('inspect', {});
            if (!signal.aborted) {
              generation.current++;
              setState(next);
              setProgress(null);
              setStartingRun(null);
            }
          }
        }
      } catch {
        if (!signal.aborted) {
          setProgress(null);
          setStartingRun(null);
        }
      }
    }
    follow();
    return () => controller.abort();
  }, [invoke, observe, runId, taskId]);

  const lastRunId = state?.lastRun?.runId;
  const lastTaskId = state?.lastRun?.taskId;
  useEffect(() => {
    if (runId || !restore || !lastRunId || !lastTaskId) return;
    const controller = new AbortController();
    void restore({ runId: lastRunId, taskId: lastTaskId }, { signal: controller.signal }).catch(() => {});
    return () => controller.abort();
  }, [restore, runId, lastRunId, lastTaskId]);

  useEffect(() => {
    let active = true;
    let timer;
    async function refresh() {
      const observed = generation.current;
      try {
        const snapshot = await invoke('inspect', {});
        if (active && observed === generation.current) {
          setState(snapshot);
          setOffline(false);
        }
      } catch {
        if (active && observed === generation.current) setOffline(true);
      } finally {
        if (showCode && pane === 'code' && active) {
          try {
            const nextFiles = await invoke('readCode', {});
            if (active) {
              setFiles(nextFiles);
              setCodeError(false);
            }
          } catch {
            if (active) setCodeError(true);
          }
        }
        if (active) timer = setTimeout(refresh, 1000);
      }
    }
    refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [invoke, showCode, pane]);

  const busy = Boolean(state?.busy || startingRun);
  const turnCount = Object.keys(state?.diffs ?? {}).length;
  useEffect(() => {
    if (!showCode || pane !== 'tests') return;
    let active = true;
    invoke('listTests', {}).then(cases => {
      if (active) setTestCases(cases);
    }).catch(() => {
      if (active) setTestCases([]);
    });
    return () => { active = false; };
  }, [invoke, pane, showCode, turnCount, state?.testResult?.revision]);

  useEffect(() => {
    if (!showCode || pane !== 'exercise') return;
    let active = true;
    setExerciseError(false);
    invoke('readExercise', {}).then(content => {
      if (active) setExercise(content);
    }).catch(() => {
      if (active) setExerciseError(true);
    });
    return () => { active = false; };
  }, [invoke, showCode, pane]);

  async function submit(event, operation, input, clear) {
    event.preventDefault();
    if (working || !input.text.trim()) return;
    followLatest.current = true;
    if (history.current) history.current.scrollTop = history.current.scrollHeight;
    generation.current++;
    setWorking(true);
    setError('');
    const text = input.text.trim();
    const question = operation === 'answer' ? state?.question : undefined;
    const precedingMessage = state?.messages.at(-1);
    try {
      const result = await invoke(operation, { ...input, text });
      if (operation === 'send') setStartingRun(result);
      if (question && precedingMessage) {
        setRecentAnswers(current => [...current, { question, answer: text, after: precedingMessage.id }]);
      }
      setState(current => ({ ...current, busy: true, question: null }));
      clear('');
    } catch (failure) {
      setError(failure.message);
    } finally {
      generation.current++;
      setWorking(false);
    }
  }

  async function runTests(testId) {
    setError('');
    setLocalTestRun({ testId: testId ?? null });
    try {
      await invoke(testId ? 'runTest' : 'runTests', testId ? { testId } : {});
      const snapshot = await invoke('inspect', {});
      generation.current++;
      setState(snapshot);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setLocalTestRun(null);
    }
  }

  const savedMessages = state?.messages ?? [];
  const liveMessages = progress && progress.runId === runId ? progress.messages : [];
  const liveTurn = liveMessages[0]?.turnId;
  const recorded = liveTurn
    ? [...savedMessages.filter(message => message.turnId !== liveTurn), ...liveMessages]
    : savedMessages;
  const recordedCalls = new Set(recorded.map(message => message.callId).filter(Boolean));
  const turnsWithQuestions = new Set(recorded.filter(message => message.callId).map(message => message.turnId));
  const pendingQuestion = state?.question && !recordedCalls.has(state.question.callId) &&
    !recentAnswers.some(({ question }) => question.id === state.question.id) ? state.question : null;
  const messages = recorded.flatMap(message => [
    message,
    ...recentAnswers.flatMap(({ question, answer, after }) => {
      if (after !== message.id || recordedCalls.has(question.callId)) return [];
      return [
        { id: `${question.id}:question`, role: 'assistant', turnId: message.turnId, text: question.text },
        { id: `${question.id}:answer`, role: 'user', turnId: message.turnId, text: answer },
      ];
    }),
  ]);
  const testRun = localTestRun ?? state?.testRun ?? (state?.testing ? { testId: null } : null);
  const testing = Boolean(testRun);
  const testsDisabled = working || offline || !state || busy || testing;
  const result = state?.testResult;
  const status = testing ? 'running' : result?.stale ? 'stale' : result?.status ?? 'idle';
  const statusLabel = ({
    running: 'Corriendo tests…', stale: 'Resultado desactualizado', idle: 'Tests sin correr',
  })[status] ?? testLabels[status];
  const current = files.find(file => file.file === selected) ?? files[0];
  useLayoutEffect(() => {
    if (followLatest.current && history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [messages.length, messages.at(-1)?.text, state?.question?.id, state?.busy, working, error, Object.keys(state?.diffs ?? {}).length]);

  return (
    <main className={showCode ? 'with-code' : undefined}>
      <header className="masthead">
        <div className="identity">
          <img className="brand" src="/wollok.png" alt="" width="40" height="40" />
          <div><h1>Wollok.ia</h1><p className="muted">Práctica de diseño con Wollok</p></div>
        </div>
        <div className="actions">
          <button className="secondary icon-control" aria-expanded={showCode} aria-controls="code-pane"
            aria-label={showCode ? 'Ocultar panel' : 'Mostrar panel'} title={showCode ? 'Ocultar panel' : 'Mostrar panel'}
            onClick={() => setShowCode(value => !value)}>
            {showCode ? <PanelRightClose size={19} aria-hidden="true" /> : <PanelRightOpen size={19} aria-hidden="true" />}
          </button>
        </div>
      </header>
      <div className="workspace-layout">
      <div className="conversation-pane">
      <div className="chat-history" ref={history} onScroll={event => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        followLatest.current = scrollHeight - scrollTop - clientHeight < 80;
      }}>
      {offline && <p role="alert">No se pudo conectar con el backend local. Reintentando…</p>}
      <section aria-label="Conversación">
        {messages.map((message, index) => {
          const streaming = busy && !state?.question && message.turnId === liveTurn;
          const endsTurn = messages[index + 1]?.turnId !== message.turnId;
          const changes = endsTurn && state.diffs?.[message.turnId];
          return (
            <React.Fragment key={message.id}>
              <article className={message.role === 'user' ? 'student' : 'assistant'}>
                {message.role === 'user' ? <p>{message.text}</p> :
                  <AssistantReply text={message.text} streaming={streaming} canCollapse={turnsWithQuestions.has(message.turnId) && !message.callId} />}
                {message.role === 'assistant' && !streaming && <ReplyActions message={message} usage={endsTurn && !message.callId ? state?.turnUsage?.[message.turnId] : undefined} />}
              </article>
              {changes && changes.length > 0 && (
                <section className="turn-changes" aria-label="Cambios del turno">
                  <div className="changes-label">Cambios del turno · {changes.length} {changes.length === 1 ? 'archivo' : 'archivos'}</div>
                  {changes.map(change => <TurnDiff key={change.file} {...change} />)}
                </section>
              )}
            </React.Fragment>
          );
        })}
        {pendingQuestion && (
          <article className="assistant pending-question" id="pending-question" role="status">
            <MarkdownContent>{pendingQuestion.text}</MarkdownContent>
          </article>
        )}
      </section>
      {busy && !pendingQuestion && !state?.error && <WorkingIndicator />}
      {(error || state?.error) && <p role="alert">{error || state.error}</p>}
      </div>
      <Composer key={pendingQuestion?.id ?? 'message'} replying={Boolean(pendingQuestion)}
        contextIndicator={<ModelContext invoke={invoke} revision={state?.lastRun?.runId}
          questionId={pendingQuestion?.id} />}
        value={pendingQuestion ? answer : text} onChange={pendingQuestion ? setAnswer : setText}
        disabled={working || offline || (!pendingQuestion && (!state || state.busy || startingRun || testing))}
        onSubmit={event => pendingQuestion
          ? submit(event, 'answer', { questionId: pendingQuestion.id, text: answer }, setAnswer)
          : submit(event, 'send', { text }, setText)} />
      </div>
      {showCode && (
        <div className="exercise-workbench">
        <aside className="code-pane" id="code-pane" aria-label="Panel del ejercicio">
          <nav className="pane-tabs" aria-label="Vistas del ejercicio">
            {[['exercise', 'Enunciado'], ['code', 'Código'], ['tests', 'Tests']].map(([id, label]) => (
              <button key={id} aria-pressed={pane === id} onClick={() => setPane(id)}>{label}</button>
            ))}
          </nav>
          {pane === 'exercise' && <section className="exercise">
            {exerciseError ? <p role="alert">No se pudo leer el enunciado.</p> :
              exercise === undefined ? <p className="muted">Cargando enunciado…</p> :
                !exercise?.trim() ? <p className="muted">Este repo no tiene un enunciado.</p> :
                  <MarkdownContent>{exercise}</MarkdownContent>}
          </section>}
          {pane === 'code' && codeError && <p role="alert">No se pudo leer el código actual.</p>}
          {pane === 'code' && current && <>
            <nav className="files" aria-label="Archivos del ejercicio">
              {files.map(({ file }) => <button key={file} aria-pressed={file === current.file}
                onClick={() => { setSourceTarget(null); setSelected(file); }}>{file}</button>)}
            </nav>
            <CodeView file={current.file} text={current.text} target={sourceTarget} />
          </>}
          {pane === 'tests' && <TestResults result={result} testRun={testRun}
            cases={testCases} onRun={runTests} disabled={testsDisabled} onSource={({ file, line }) => {
              setSelected(file);
              setSourceTarget({ file, line });
              setPane('code');
            }} />}
        </aside>
      <footer className="workbench-status">
        <button className="test-indicator" onClick={() => setPane('tests')}>
          <span aria-hidden="true" className={`status-light ${status}`} />
          <span role="status">{statusLabel}</span>
        </button>
        <button className="run-tests icon-control" onClick={() => runTests()} disabled={testsDisabled}
          aria-label="Correr tests" title="Correr tests">
          <Play size={16} aria-hidden="true" />
        </button>
      </footer>
        </div>
      )}
      </div>
    </main>
  );
}
