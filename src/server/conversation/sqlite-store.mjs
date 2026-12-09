import { mapEntity, mapRelation, query } from '@ontahi/core';
import { assistant } from '@ontahi/core/runtime/server';
import { createSqliteDataGraphStorage } from '@ontahi/sqlite/data-graph';
import { Effect } from 'effect';
import { MessageOrigin } from '../entities/message-origin.ts';

const { Conversation: Transcript, Message } = assistant.entities;
mapEntity(Transcript).toTable('assistant_conversations', { activeRunId: 'active_run_id' });
mapEntity(Message).toTable('assistant_messages', { conversation: 'conversation_id', runId: 'run_id' });
mapRelation(Transcript, 'messages', {
  type: 'one-to-many',
  from: 'assistant_conversations.id',
  to: 'assistant_messages.conversation_id',
  orderBy: 'assistant_messages.position',
});

const id = 'local';

export function conversationGraph(database) {
  database.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY NOT NULL,
      session TEXT,
      active_turn TEXT,
      last_run TEXT,
      test_result TEXT,
      diffs TEXT NOT NULL,
      interrupted INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assistant_conversations (
      id TEXT PRIMARY KEY NOT NULL,
      active_run_id TEXT
    );

    CREATE TABLE IF NOT EXISTS assistant_messages (
      id TEXT PRIMARY KEY NOT NULL,
      conversation_id TEXT NOT NULL REFERENCES assistant_conversations(id),
      position INTEGER NOT NULL,
      role TEXT NOT NULL,
      text TEXT NOT NULL,
      run_id TEXT,
      UNIQUE (conversation_id, position)
    );

    CREATE TABLE IF NOT EXISTS message_origins (
      id TEXT PRIMARY KEY NOT NULL REFERENCES assistant_messages(id),
      turn_id TEXT NOT NULL,
      call_id TEXT
    );
  `);
  return createSqliteDataGraphStorage({ database });
}

export function conversationStore(graph, getConversation) {
  let runtime;
  let savedState;
  let savedTranscript;
  let savedMessageRun;
  let savedMessages = new Map();
  let queued = Promise.resolve();

  const upsert = (root, payload) => ({
    kind: 'command',
    operation: 'upsert',
    root,
    selection: { kind: 'none' },
    payload,
    upsert: { conflictOn: ['id'], strategy: 'merge' },
  });

  return {
    async load() {
      const Conversation = getConversation();
      runtime = graph.createRuntime();
      const conversation = await Effect.runPromise(runtime.get(
        query(Conversation).where(row => row.id.eq(id)), undefined,
      ));
      const transcript = await Effect.runPromise(runtime.get(
        query(Transcript).where(row => row.id.eq(id)).include(row => ({
          messages: row.messages.orderBy(message => message.position),
        })), undefined,
      ));
      const origins = transcript?.messages.length
        ? await Effect.runPromise(runtime.run(query(MessageOrigin), undefined))
        : [];
      const originById = new Map(origins.map(origin => [origin.id, origin]));
      const rows = (transcript?.messages ?? []).map(({ id, role, text, position }) => {
        const { turnId, callId } = originById.get(id);
        return { id, role, text, turnId, callId, position };
      });
      savedTranscript = transcript?.activeRunId;
      savedState = JSON.stringify(conversation ?? null);
      savedMessages = new Map(rows.map(({ id, turnId, role, text, callId, position }) =>
        [id, JSON.stringify({ id, turnId, role, text, callId, position })]));
      return {
        ...conversation,
        messages: rows.map(({ id, turnId, role, text, callId }) => ({
          id, turnId, role, text, ...(callId ? { callId } : {}),
        })),
      };
    },

    save(value, messages, messageRun) {
      const Conversation = getConversation();
      const record = {
        id,
        session: value.session ?? null,
        activeTurn: value.activeTurn ?? null,
        lastRun: value.lastRun ?? null,
        testResult: value.testResult ?? null,
        diffs: value.diffs,
        interrupted: value.interrupted,
      };
      const encoded = JSON.stringify(record);
      const rows = messages.map(({ id, turnId, role, text, callId }, position) =>
        ({ id, turnId, role, text, callId: callId ?? null, position }));
      const activeRunId = value.activeTurn?.run?.runId ?? null;
      const correlation = messageRun?.runId;
      const write = queued.catch(() => {}).then(async () => {
        const changed = rows.filter(row => savedMessages.get(row.id) !== JSON.stringify(row));
        const correlated = correlation && correlation !== savedMessageRun;
        const historyChanged = activeRunId !== savedTranscript || changed.length || correlated;
        if (encoded === savedState && !historyChanged) return;
        await Effect.runPromise(runtime.transaction(tx => Effect.gen(function* () {
          if (encoded !== savedState) yield* tx.runCommand(upsert(Conversation, record));
          if (historyChanged) {
            yield* assistant.writeHistory(tx, {
              conversationId: id,
              activeRunId,
              messages: (correlated ? rows : changed).map(({ id, role, text, turnId }) => ({
                id, role, text,
                ...(turnId === messageRun?.turnId ? { runId: correlation } : {}),
              })),
            });
          }
          if (changed.length) {
            yield* tx.runCommand(upsert(MessageOrigin, changed.map(({ id, turnId, callId }) =>
              ({ id, turnId, callId }))));
          }
        })));
        savedTranscript = activeRunId;
        if (correlation) savedMessageRun = correlation;
        savedState = encoded;
        for (const row of changed) savedMessages.set(row.id, JSON.stringify(row));
      });
      queued = write;
      return write;
    },
  };
}
