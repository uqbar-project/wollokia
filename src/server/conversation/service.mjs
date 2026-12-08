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
 *   storage?: Awaited<ReturnType<typeof import('./local-state.mjs').localState>>;
 *   getRun: (run: import('@ontahi/core/runtime/contracts').TaskRunIdentity) => Promise<import('@ontahi/core/runtime/contracts').TaskSnapshot>;
 *   respondToRun: (run: import('@ontahi/core/runtime/contracts').TaskRunIdentity, response: { interactionId: string; value: string }) => Promise<unknown>;
 * }} options
 */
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
    if (activeTurn && activeTurn === observedTurn && !state.busy && !state.pendingQuestionId &&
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
    const revision = testResult ? snapshotId(await workspace.snapshot()) : null;
    return {
      messages: state.messages,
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
