import { Command } from '@langchain/langgraph';
import { createTurnGraph } from './graph.mjs';

export function openLangGraph(options) {
  const partsBySession = new Map();
  const listeners = new Map();
  const active = new Map();
  const statuses = new Map();
  const config = session => ({ configurable: { thread_id: session }, recursionLimit: 40 });
  const updates = session => partsBySession.get(session) ?? partsBySession.set(session, new Map()).get(session);
  const notify = (session, kind) => {
    for (const listener of listeners.get(session) ?? []) listener(kind);
  };
  const graph = createTurnGraph({
    ...options,
    emit(turnId, text) {
      const session = active.get(turnId);
      if (!session) return;
      const id = turnId + ':assistant';
      const parts = updates(session);
      const part = parts.get(id) ?? { text: '', streamed: true };
      part.text += text;
      parts.set(id, part);
      notify(session, 'text');
    },
  });
  function launch(session, turnId, input) {
    statuses.set(session, { busy: true, error: '' });
    active.set(turnId, session);
    updates(session).clear();
    void graph.invoke(input, config(session))
      .catch(error => { statuses.set(session, { busy: true, error: error.message }); })
      .finally(() => {
        statuses.get(session).busy = false;
        active.delete(turnId);
        updates(session).clear();
        notify(session, 'snapshot');
      });
  }

  const engine = {
    async check() {},
    async create() { return { id: crypto.randomUUID() }; },
    async observeTurn(session, signal, listener) {
      const watchers = listeners.get(session) ?? new Set();
      listeners.set(session, watchers);
      watchers.add(listener);
      signal.addEventListener('abort', () => watchers.delete(listener), { once: true });
      return updates(session);
    },
    async snapshot(session) {
      const saved = await graph.getState(config(session));
      const { turnId, text, summary, usage, interactions } = saved.values;
      const busy = statuses.get(session)?.busy ?? false;
      const error = statuses.get(session)?.error ?? '';
      const pending = !busy && saved.tasks.some(task => task.interrupts.length > 0);
      const interrupt = saved.tasks.flatMap(task => task.interrupts)[0]?.value;
      const id = interrupt?.id;
      const messages = turnId ? [{ id: turnId, turnId, role: 'user', text }] : [];
      for (const reply of interactions ?? []) messages.push(
        { id: reply.id, turnId, role: 'assistant', callId: reply.id, text: reply.prompt },
        { id: reply.id + ':reply', turnId, role: 'user', callId: reply.id, text: reply.answer },
      );
      if (summary) messages.push({ id: turnId + ':assistant', turnId, role: 'assistant', text: summary });
      return {
        turnId, messages, usage: usage?.filter(Boolean), busy, error,
        finished: !busy && (Boolean(error) || Boolean(summary && !saved.next.length)),
        pendingQuestionId: pending ? id : undefined,
        question: pending ? { id, callId: id, text: interrupt.prompt } : null,
      };
    },
    async send(session, text) {
      const turnId = crypto.randomUUID();
      launch(session, turnId, { turnId, text, summary: null });
    },
    async answer(session, questionId, text) {
      const state = await engine.snapshot(session);
      if (state.pendingQuestionId !== questionId) throw new Error('La pregunta ya no está pendiente.');
      launch(session, state.turnId, new Command({ resume: text }));
    },
    async readUsage(session) {
      if (!session) return null;
      const { values } = await graph.getState(config(session));
      const latest = values.usage?.findLast(Boolean);
      if (!latest || !Number.isFinite(latest.totalTokens)) return null;
      const { provider, model, totalTokens } = latest;
      return { provider, model, context: {
        usedTokens: totalTokens, limitTokens: options.contextLimitTokens ?? null,
      } };
    },
  };
  return engine;
}
