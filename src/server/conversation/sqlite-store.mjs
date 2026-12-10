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

mapEntity(MessageOrigin).toTable('message_origins', { turnId: 'turn_id', callId: 'call_id', createdAt: 'created_at' });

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
      turn_usage TEXT NOT NULL DEFAULT '[]',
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
      created_at TEXT,
      call_id TEXT
    );
  `);
  if (!database.prepare('PRAGMA table_info(message_origins)').all().some(column => column.name === 'created_at')) {
    database.exec('ALTER TABLE message_origins ADD COLUMN created_at TEXT');
  }
  if (!database.prepare('PRAGMA table_info(conversations)').all().some(column => column.name === 'turn_usage')) {
    database.exec("ALTER TABLE conversations ADD COLUMN turn_usage TEXT NOT NULL DEFAULT '[]'");
  }
  return createSqliteDataGraphStorage({ database });
}

export function conversationStore(graph, getConversation) {
  let runtime;
  let savedState;
  let queued = Promise.resolve();
  const timestamps = new Map();

  function withTimestamp(message) {
    if (message.role !== 'assistant') return message;
    if (!timestamps.has(message.id)) timestamps.set(message.id, new Date().toISOString());
    const createdAt = timestamps.get(message.id);
    return createdAt ? { ...message, createdAt } : message;
  }

  const upsert = (root, payload) => ({
    kind: 'command',
    operation: 'upsert',
    root,
    selection: { kind: 'none' },
    payload,
    upsert: { conflictOn: ['id'], strategy: 'merge' },
  });

  return {
    withTimestamp,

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
      for (const { id, createdAt } of origins) timestamps.set(id, createdAt);
      const originById = new Map(origins.map(origin => [origin.id, origin]));
      const rows = (transcript?.messages ?? []).map(({ id, role, text, position }) => {
        const { turnId, callId } = originById.get(id);
        return { id, role, text, turnId, callId, position };
      });
      savedState = JSON.stringify(conversation ?? null);
      return {
        ...conversation,
        messages: rows.map(({ id, turnId, role, text, callId }) => ({
          id, turnId, role, text, ...(callId ? { callId } : {}),
        })).map(withTimestamp),
      };
    },

    history(engine) {
      return assistant.observeHistory(engine, {
        conversationId: id,
        transaction: work => runtime.transaction(work),
        writeMessageMetadata: (tx, messages) => tx.runCommand(upsert(MessageOrigin,
          messages.map(withTimestamp).map(({ id, turnId, callId, createdAt }) => ({
            id, turnId, callId: callId ?? null, createdAt: createdAt ?? null,
          })))),
      });
    },

    save(value) {
      const Conversation = getConversation();
      const record = {
        id,
        session: value.session ?? null,
        activeTurn: value.activeTurn ?? null,
        lastRun: value.lastRun ?? null,
        testResult: value.testResult ?? null,
        diffs: value.diffs,
        turnUsage: value.turnUsage,
        interrupted: value.interrupted,
      };
      const encoded = JSON.stringify(record);
      const write = queued.catch(() => {}).then(async () => {
        if (encoded === savedState) return;
        await Effect.runPromise(runtime.runCommand(upsert(Conversation, record)));
        savedState = encoded;
      });
      queued = write;
      return write;
    },
  };
}
