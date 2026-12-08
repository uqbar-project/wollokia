import { setTimeout as delay } from 'node:timers/promises';
import { accumulateTestResult, changesBetween, snapshotId } from '../workspace.mjs';

export function createConversation({ agent, workspace, storage, getRun, respondToRun }) {
  const saved = storage?.data ?? {};
  let session = saved.session;
  let mutating = false;
  let activeTurn = saved.activeTurn ? {
    ...saved.activeTurn, before: new Map(saved.activeTurn.before), recovered: true,
  } : undefined;
  let lastRun = saved.lastRun;
  let testRun = null;
  let testResult = saved.testResult;
  let interrupted = false;
  const diffs = new Map(saved.diffs);
  const persist = () => storage?.save({
    session,
    activeTurn: activeTurn && {
      started: activeTurn.started, previous: activeTurn.previous, before: [...activeTurn.before], run: activeTurn.run,
    },
    testResult,
    lastRun,
    diffs: [...diffs],
  });
  const blank = { messages: [], error: '', question: null, busy: false };
  const exclusive = action => async (...args) => {
    if (mutating) throw new Error('Ya hay una solicitud en curso.');
    mutating = true;
    try {
      return await action(...args);
    } finally {
      mutating = false;
    }
  };

  async function executeTests(testId) {
    testRun = { testId: testId ?? null };
    try {
      testResult = accumulateTestResult(testResult, await workspace.test(testId));
      await persist();
    } finally {
      testRun = null;
    }
  }

  async function inspect() {
    const observedTurn = activeTurn;
    const state = session ? await agent.snapshot(session) : blank;
    if (activeTurn && activeTurn === observedTurn && !state.busy && !state.question &&
        ((state.finished && state.turnId && state.turnId !== activeTurn.previous) || activeTurn.recovered)) {
      const turn = activeTurn;
      const after = await workspace.snapshot();
      if (activeTurn === turn) {
        let changes;
        if (state.turnId && state.turnId !== turn.previous) {
          changes = changesBetween(turn.before, after);
          diffs.set(state.turnId, changes);
        }
        interrupted = turn.recovered && (!state.finished || state.turnId === turn.previous);
        lastRun = turn.run;
        activeTurn = undefined;
        const persisted = persist();
        if (state.finished && !state.error && changes?.length) {
          void executeTests().catch(error => {
            testResult = { status: 'error', message: error.message, revision: snapshotId(after) };
          });
        }
        await persisted;
      }
    }
    if (activeTurn && activeTurn === observedTurn && state.turnId === activeTurn.previous && !state.busy &&
        Date.now() - activeTurn.started > 15_000) {
      activeTurn = undefined;
      interrupted = true;
      await persist();
    }
    const pending = state.question;
    const question = pending?.questions[0];
    const open = pending?.questions.length === 1 && question.options.length === 0 && question.custom !== false;
    const revision = testResult ? snapshotId(await workspace.snapshot()) : null;
    return {
      messages: state.messages,
      turnId: state.turnId,
      usage: state.usage,
      lastRun: lastRun ?? null,
      error: pending && !open ? 'OpenCode pidió una interacción que esta versión no admite.' :
        state.error || (interrupted ? 'El turno se interrumpió. Podés seguir con un nuevo mensaje.' : ''),
      busy: state.busy || Boolean(pending || activeTurn),
      run: activeTurn?.run ?? null,
      question: open ? {
        id: pending.id, text: question.question,
        ...(pending.tool?.callID ? { callId: pending.tool.callID } : {}),
      } : null,
      diffs: Object.fromEntries(diffs),
      testing: Boolean(testRun),
      testRun,
      testResult: testResult ? {
        ...testResult, stale: testResult.revision !== revision || Boolean(testResult.changedWhileRunning),
      } : null,
    };
  }

  async function startTurn({ text }, run) {
    if (text.length > 8000) throw new Error('El mensaje es demasiado largo.');
    if ((await inspect()).busy || testRun) throw new Error('Hay una ejecución en curso.');
    if (!session) {
      await agent.check();
      session = (await agent.create()).id;
    }
    const previous = (await agent.snapshot(session)).turnId;
    const turn = { previous, before: await workspace.snapshot(), started: Date.now(), run };
    activeTurn = turn;
    interrupted = false;
    await persist();
    return turn;
  }

  async function streamTurn(turn, { text, response }, reportProgress, signal) {
    const controller = new AbortController();
    const streamSignal = AbortSignal.any([controller.signal, signal]);
    const parts = new Map();
    let changed = false;
    let refresh = true;
    let sent = !text;
    try {
      try {
        const connectTimeout = setTimeout(() => controller.abort(), 3000);
        try {
          const stream = await agent.subscribe(session, streamSignal, ({ type, properties }) => {
            if (type === 'message.part.updated') {
              const { part } = properties;
              if (part.type === 'text' && !part.synthetic && !part.ignored) {
                parts.set(part.id, { text: part.text, streamed: parts.get(part.id)?.streamed ?? false });
                changed = true;
              } else if (parts.delete(part.id)) changed = true;
            } else if (type === 'message.part.delta' && properties.field === 'text') {
              const part = parts.get(properties.partID);
              if (part) {
                part.text += properties.delta;
                part.streamed = true;
                changed = true;
              }
            } else if (type === 'message.part.removed') {
              if (parts.delete(properties.partID)) changed = true;
            } else if (type.startsWith('question.') || type.startsWith('session.')) {
              refresh = true;
            }
          });
          void stream.closed.catch(() => {});
        } finally {
          clearTimeout(connectTimeout);
        }
      } catch {
        // The session snapshot can still finish the run if its event stream is unavailable.
      }
      signal.throwIfAborted();
      if (text) {
        await agent.send(session, text);
        sent = true;
      }
      if (response) {
        const { question } = await agent.snapshot(session);
        if (question?.id === response.interactionId) {
          turn.recovered = false;
          await agent.answer(session, response.interactionId, response.value);
        }
      }
      let state;
      let nextRefresh = 0;
      let lastProgress;
      while (activeTurn === turn && !signal.aborted) {
        if (refresh || Date.now() >= nextRefresh) {
          refresh = false;
          state = await inspect();
          nextRefresh = Date.now() + 500;
          changed = true;
        }
        if (changed && activeTurn === turn) {
          changed = false;
          const currentTurn = state.messages.at(-1)?.turnId;
          const messages = currentTurn && currentTurn !== turn.previous
            ? state.messages.filter(message => message.turnId === currentTurn) : [];
          const present = new Set(messages.map(message => message.id));
          const streamed = [...parts].filter(([id, part]) => part.streamed && !present.has(id));
          const progress = {
            phase: state.question ? 'question' : 'responding',
            usage: state.turnId !== turn.previous ? state.usage : undefined,
            messages: messages.map(message => parts.get(message.id)?.streamed && message.role === 'assistant'
              ? { ...message, text: parts.get(message.id).text } : message),
          };
          if (currentTurn !== turn.previous && currentTurn) {
            progress.messages.push(...streamed.map(([id, part]) =>
              ({ id, role: 'assistant', text: part.text, turnId: currentTurn })));
          }
          const serialized = JSON.stringify(progress);
          if (lastProgress !== serialized) {
            await reportProgress(progress);
            lastProgress = serialized;
          }
        }
        if (state.question) return state.question;
        if (activeTurn === turn) await delay(80, undefined, { signal });
      }
      const complete = await inspect();
      if (complete.turnId && complete.turnId !== turn.previous) {
        await reportProgress({
          phase: complete.error ? 'failed' : 'finished',
          messages: complete.messages.filter(message => message.turnId === complete.turnId),
          usage: complete.usage,
        });
      }
      if (complete.error) throw new Error(complete.error);
      return null;
    } catch (error) {
      if (activeTurn === turn && !sent) {
        activeTurn = undefined;
        await persist();
      }
      throw error;
    } finally {
      controller.abort();
    }
  }

  const answer = exclusive(async ({ questionId, text }) => {
    if (!session || !text.trim() || text.length > 500) throw new Error('Respuesta inválida.');
    if (activeTurn?.run) {
      const run = activeTurn.run;
      const task = await getRun(run);
      if (task.status !== 'waiting' || task.interaction?.id !== questionId) {
        throw new Error('La pregunta ya no está pendiente.');
      }
      await respondToRun(run, { interactionId: questionId, value: text });
    } else {
      await agent.answer(session, questionId, text);
    }
    return true;
  });

  async function inspectForClient() {
    const { usage, turnId, ...state } = await inspect();
    if (!state.question || !state.run) return state;
    const task = await getRun(state.run);
    return task.status === 'waiting' && task.interaction?.id === state.question.id
      ? state : { ...state, question: null };
  }

  const runTests = exclusive(async testId => {
    if ((await inspect()).busy || testRun) throw new Error('Ya hay una ejecución en curso.');
    await executeTests(testId);
    return true;
  });

  async function send(input, run, reportProgress, signal) {
    if (activeTurn?.run?.runId === run.runId) return streamTurn(activeTurn, {}, reportProgress, signal);
    const turn = await exclusive(startTurn)(input, run);
    return streamTurn(turn, input, reportProgress, signal);
  }

  async function resume(run, response, reportProgress, signal) {
    if (activeTurn?.run?.runId === run.runId) {
      return streamTurn(activeTurn, { response }, reportProgress, signal);
    }
    return null;
  }

  return { inspectForClient, send, resume, answer, runTests, readUsage: () => agent.readUsage(session) };
}
