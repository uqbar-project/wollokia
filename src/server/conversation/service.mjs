import { accumulateTestResult, changesBetween, snapshotId } from '../workspace.mjs';
import { runAssistantTurn } from './assistant-turn.ts';

/**
 * @param {{
 *   agent: import('./assistant-turn.ts').AssistantTurnEngine & {
 *     check(): Promise<void>;
 *     create(): Promise<{ id: string }>;
 *     readUsage(session?: string): Promise<unknown>;
 *   };
 *   workspace: ReturnType<typeof import('../workspace.mjs').wollokWorkspace>;
 *   storage: ReturnType<typeof import('./sqlite-store.mjs').conversationStore>;
 *   getRun: (run: import('@ontahi/core/runtime/contracts').TaskRunIdentity) => Promise<import('@ontahi/core/runtime/contracts').TaskSnapshot>;
 *   respondToRun: (run: import('@ontahi/core/runtime/contracts').TaskRunIdentity, response: { interactionId: string; value: string }) => Promise<unknown>;
 * }} options
 */
export function createConversation({ agent, workspace, storage, getRun, respondToRun }) {
  let session;
  let activeTurn;
  let lastRun;
  let testResult;
  let messages = [];
  const diffs = new Map();
  let interrupted = false;
  let mutating = false;
  let testRun = null;
  let inspecting;

  async function load() {
    const saved = await storage.load();
    session = saved.session;
    activeTurn = saved.activeTurn ? {
      ...saved.activeTurn, before: new Map(saved.activeTurn.before), recovered: true,
    } : undefined;
    lastRun = saved.lastRun;
    testResult = saved.testResult;
    interrupted = saved.interrupted ?? false;
    messages = saved.messages;
    for (const [turnId, changes] of saved.diffs ?? []) diffs.set(turnId, changes);
  }

  const persist = messageRun => storage.save({
    session,
    activeTurn: activeTurn && {
      started: activeTurn.started, previous: activeTurn.previous ?? null, before: [...activeTurn.before], run: activeTurn.run,
    },
    testResult,
    lastRun,
    diffs: [...diffs],
    interrupted,
  }, messages, messageRun);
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

  async function inspectEngine() {
    const observedTurn = activeTurn;
    const state = session ? await agent.snapshot(session).catch(error =>
      ({ ...blank, error: error.message, unavailable: true })) : blank;
    if (!state.unavailable) {
      const ordered = new Map(messages.map(message => [message.id, message]));
      for (const message of state.messages) ordered.set(message.id, message);
      messages = [...ordered.values()];
    }
    let testSnapshot;
    if (!state.unavailable && activeTurn && activeTurn === observedTurn && !state.busy && !state.pendingQuestionId &&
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
        if (state.finished && !state.error && changes?.length) testSnapshot = after;
      }
    }
    if (!state.unavailable && activeTurn && activeTurn === observedTurn && (state.turnId ?? null) === activeTurn.previous && !state.busy &&
        Date.now() - activeTurn.started > 15_000) {
      lastRun = activeTurn.run;
      activeTurn = undefined;
      interrupted = true;
    }
    if (!state.unavailable && session) {
      const messageRun = observedTurn && state.turnId && state.turnId !== observedTurn.previous
        ? { turnId: state.turnId, runId: observedTurn.run.runId }
        : undefined;
      await persist(messageRun);
    }
    if (testSnapshot) {
      void executeTests().catch(error => {
        testResult = { status: 'error', message: error.message, revision: snapshotId(testSnapshot) };
      });
    }
    const revision = testResult ? snapshotId(await workspace.snapshot()) : null;
    return {
      messages,
      turnId: state.turnId,
      usage: state.usage,
      lastRun: lastRun ?? null,
      error: state.error || (interrupted ? 'El turno se interrumpió. Podés seguir con un nuevo mensaje.' : ''),
      busy: state.busy || Boolean(state.pendingQuestionId || activeTurn),
      run: activeTurn?.run ?? null,
      question: state.question,
      diffs: Object.fromEntries(diffs),
      testing: Boolean(testRun),
      testRun,
      testResult: testResult ? {
        ...testResult, stale: testResult.revision !== revision || Boolean(testResult.changedWhileRunning),
      } : null,
    };
  }

  function inspect() {
    inspecting ??= inspectEngine().finally(() => { inspecting = undefined; });
    return inspecting;
  }

  async function startTurn({ text }, run) {
    if (text.length > 8000) throw new Error('El mensaje es demasiado largo.');
    const current = await inspect();
    if (current.busy || testRun) throw new Error('Hay una ejecución en curso.');
    if (!session) {
      await agent.check();
      session = (await agent.create()).id;
    }
    const previous = (await agent.snapshot(session)).turnId ?? null;
    const turn = { previous, before: await workspace.snapshot(), started: Date.now(), run };
    activeTurn = turn;
    interrupted = false;
    await persist();
    return turn;
  }

  function streamTurn(turn, input, reportProgress, signal) {
    return runAssistantTurn({
      engine: agent, session, turn, input, inspect, reportProgress, signal,
      isActive: () => activeTurn === turn,
      onStartFailed: async () => {
        activeTurn = undefined;
        await persist();
      },
    });
  }

  const answer = exclusive(async ({ questionId, text }) => {
    if (!session || !text.trim() || text.length > 500) throw new Error('Respuesta inválida.');
    const run = activeTurn?.run;
    const task = run && await getRun(run);
    if (task?.status !== 'waiting' || task.interaction?.id !== questionId ||
        (await agent.snapshot(session)).question?.id !== questionId) {
      throw new Error('La pregunta ya no está pendiente.');
    }
    await respondToRun(run, { interactionId: questionId, value: text });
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
    throw new Error('El turno se interrumpió. Podés seguir con un nuevo mensaje.');
  }

  return { load, inspectForClient, send, resume, answer, runTests, readUsage: () => agent.readUsage(session) };
}
