import { query } from '@ontahi/core';
import { createSqliteDataGraphStorage } from '@ontahi/sqlite/data-graph';
import { Effect } from 'effect';
import { Message } from '../entities/message.ts';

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

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY NOT NULL,
      conversation_id TEXT NOT NULL REFERENCES conversations(id),
      position INTEGER NOT NULL,
      turn_id TEXT NOT NULL,
      role TEXT NOT NULL,
      text TEXT NOT NULL,
      call_id TEXT
    );
    CREATE INDEX IF NOT EXISTS messages_by_conversation_position ON messages(conversation_id, position);
  `);
  return createSqliteDataGraphStorage({ database });
}

export function conversationStore(graph, getConversation) {
  let runtime;
  let savedState;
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
      const rows = conversation ? await Effect.runPromise(runtime.run(
        query(Message).where(row => row.conversation.eq(Conversation.refById(id)))
          .orderBy(row => row.position), undefined,
      )) : [];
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

    save(value, messages) {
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
      const write = queued.catch(() => {}).then(async () => {
        const changed = rows.filter(row => savedMessages.get(row.id) !== JSON.stringify(row));
        if (encoded === savedState && !changed.length) return;
        const conversation = Conversation.refById(id);
        await Effect.runPromise(runtime.transaction(tx => Effect.gen(function* () {
          if (encoded !== savedState) yield* tx.runCommand(upsert(Conversation, record));
          if (changed.length) yield* tx.runCommand(upsert(Message, changed.map(row => ({ ...row, conversation }))));
        })));
        savedState = encoded;
        for (const row of changed) savedMessages.set(row.id, JSON.stringify(row));
      });
      queued = write;
      return write;
    },
  };
}
