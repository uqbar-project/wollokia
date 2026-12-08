import { setTimeout as delay } from 'node:timers/promises';
import type { ModelResourceUsage } from '@ontahi/core/runtime/contracts';

export type AssistantMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  turnId: string;
  callId?: string;
};

export type AssistantQuestion = { id: string; text: string; callId?: string };
export type AssistantTurnSnapshot = {
  turnId?: string;
  messages: readonly AssistantMessage[];
  question: AssistantQuestion | null;
  usage?: readonly ModelResourceUsage[];
  error: string;
};

export type AssistantTurnProgress = {
  phase: 'question' | 'responding' | 'failed' | 'finished';
  messages: readonly AssistantMessage[];
  usage?: readonly ModelResourceUsage[];
};

export type AssistantTextPart = { text: string; streamed: boolean };
export type AssistantTurnUpdate = 'text' | 'snapshot';
type AssistantEngineSnapshot = AssistantTurnSnapshot & {
  busy: boolean;
  finished: boolean;
  pendingQuestionId?: string;
};

export type AssistantTurnEngine = {
  observeTurn(
    session: string,
    signal: AbortSignal,
    onUpdate: (update: AssistantTurnUpdate) => void,
  ): Promise<ReadonlyMap<string, AssistantTextPart>>;
  snapshot(session: string): Promise<AssistantEngineSnapshot>;
  send(session: string, text: string): Promise<unknown>;
  answer(session: string, questionId: string, text: string): Promise<void>;
};

type OpenQuestionResponse = { interactionId: string; value: string };
type TurnInput =
  | { text: string; response?: never }
  | { text?: never; response: OpenQuestionResponse }
  | { text?: never; response?: never };

type AssistantTurnOptions = {
  engine: AssistantTurnEngine;
  session: string;
  turn: { previous?: string | null; recovered?: boolean };
  input: TurnInput;
  inspect: () => Promise<AssistantTurnSnapshot>;
  isActive: () => boolean;
  onStartFailed: () => Promise<void>;
  reportProgress: (progress: AssistantTurnProgress) => Promise<void>;
  signal: AbortSignal;
};

function progressFor(
  state: AssistantTurnSnapshot,
  previous: string | null | undefined,
  parts: ReadonlyMap<string, AssistantTextPart>,
): AssistantTurnProgress {
  const current = state.messages.at(-1)?.turnId;
  const messages = current && current !== previous
    ? state.messages.filter(message => message.turnId === current) : [];
  const present = new Set(messages.map(message => message.id));
  const visible = messages.map(message => {
    const part = parts.get(message.id);
    return part?.streamed && message.role === 'assistant' ? { ...message, text: part.text } : message;
  });
  if (current && current !== previous) {
    for (const [id, part] of parts) {
      if (part.streamed && !present.has(id)) {
        visible.push({ id, role: 'assistant', text: part.text, turnId: current });
      }
    }
  }
  return {
    phase: state.question ? 'question' : 'responding',
    usage: state.turnId !== previous ? state.usage : undefined,
    messages: visible,
  };
}

// The conversation owns the durable run and its workspace artifacts. The engine owns the
// session, pending question and translation of provider events.
export async function runAssistantTurn({
  engine, session, turn, input: { text, response }, inspect, isActive, onStartFailed, reportProgress, signal,
}: AssistantTurnOptions): Promise<AssistantQuestion | null> {
  const controller = new AbortController();
  const streamSignal = AbortSignal.any([controller.signal, signal]);
  let refresh = true;
  let changed = false;
  let sent = !text;
  try {
    let parts: ReadonlyMap<string, AssistantTextPart> = new Map();
    try {
      parts = await engine.observeTurn(session, streamSignal, kind => {
        if (kind === 'snapshot') refresh = true;
        else changed = true;
      });
    } catch {
      // Snapshots still track the turn if the event stream is unavailable.
    }
    signal.throwIfAborted();
    if (text) {
      await engine.send(session, text);
      sent = true;
    }
    if (response) {
      const { pendingQuestionId } = await engine.snapshot(session);
      if (pendingQuestionId === response.interactionId) {
        turn.recovered = false;
        await engine.answer(session, response.interactionId, response.value);
      }
    }

    let state: AssistantTurnSnapshot | undefined;
    let nextRefresh = 0;
    let lastProgress: string | undefined;
    while (isActive() && !signal.aborted) {
      if (!state || refresh || Date.now() >= nextRefresh) {
        refresh = false;
        state = await inspect();
        nextRefresh = Date.now() + 500;
        changed = true;
      }
      if (changed && isActive()) {
        changed = false;
        const progress = progressFor(state, turn.previous, parts);
        const serialized = JSON.stringify(progress);
        if (serialized !== lastProgress) {
          await reportProgress(progress);
          lastProgress = serialized;
        }
      }
      if (state.question) return state.question;
      if (isActive()) await delay(80, undefined, { signal });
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
    if (isActive() && !sent) await onStartFailed();
    throw error;
  } finally {
    controller.abort();
  }
}
