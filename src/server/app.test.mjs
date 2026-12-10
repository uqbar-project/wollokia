import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createSqliteTaskStorage } from '@ontahi/sqlite/tasks';
import { openCode } from './opencode/client.mjs';
import { appAgentHeading } from './opencode/agent-config.mjs';
import { createWollokia } from './app.mjs';
import { snapshotId } from './workspace.mjs';

async function exerciseConversation(t, { losePendingQuestion = false } = {}) {
  const model = { providerID: 'opencode', modelID: 'big-pickle' };
  const metered = (id, input, output) => ({
    id, type: 'step-finish', tokens: { input, output, total: input + output },
  });
  const beforeQuestion = metered('step_before', 120, 30);
  let pending = false;
  let engineOnline = true;
  let engineHistory = true;
  let engineStoppedWaiting = false;
  let prompts = 0;
  let replies = 0;
  let runs = 0;
  let events;
  const emit = (type, properties) => events.enqueue(new TextEncoder().encode(
    `data: ${JSON.stringify({ type, properties: { sessionID: 'ses_fixture', ...properties } })}\n\n`,
  ));
  let files = new Map([['solucion.wlk', '// cambio previo\n']]);
  const agent = openCode({
    origin: 'http://127.0.0.1:49172',
    directory: '/tmp/fake-wollokia',
    model,
    async request(url, options) {
      if (!engineOnline) throw new Error('OpenCode no está disponible.');
      const json = value => Response.json(value);
      assert.equal(url.searchParams.get('directory'), '/tmp/fake-wollokia');
      switch (url.pathname) {
        case '/agent': return json([{ name: 'estudiante', prompt: appAgentHeading, permission: [
          { permission: 'question', pattern: '*', action: 'allow' },
        ] }]);
        case '/provider': return json({ all: [{ id: 'opencode', models: {
          'big-pickle': { limit: { context: 200_000 } },
        } }] });
        case '/session': return json({ id: 'ses_fixture' });
        case '/event':
          return new Response(new ReadableStream({ start(controller) {
            events = controller;
            options.signal.addEventListener('abort', () => controller.close(), { once: true });
          } }), { headers: { 'content-type': 'text/event-stream' } });
        case '/session/ses_fixture/prompt_async':
          assert.equal(JSON.parse(options.body).agent, 'estudiante');
          prompts++;
          emit('message.part.updated', { part: { id: 'part_preview', type: 'text', text: '' } });
          emit('message.part.delta', { partID: 'part_preview', field: 'text', delta: 'Voy a' });
          return new Response(null, { status: 204 });
        case '/session/ses_fixture/message': return json(prompts && engineHistory ? [
          { info: { id: 'msg_user', role: 'user' }, parts: [
            { id: 'part_user', type: 'text', text: 'Agregá una clase vacía.' },
          ] },
          { info: { id: 'msg_question', role: 'assistant', parentID: 'msg_user', finish: 'tool-calls', ...model }, parts: [beforeQuestion, {
            id: 'part_question',
            type: 'tool',
            tool: 'question',
            callID: 'call_fixture',
            state: {
              status: replies ? 'completed' : 'running',
              input: { questions: [{ question: '¿Cómo querés llamar a la clase?', options: [] }] },
              ...(replies ? { metadata: { answers: [['PedidoSpike']] } } : {}),
            },
          }] },
          ...(replies ? [{ info: {
            id: 'msg_assistant', role: 'assistant', parentID: 'msg_user',
            finish: 'stop', time: { completed: 1 }, ...model,
          }, parts: [beforeQuestion, metered('step_after', 75, 25),
            { id: 'part_pending_text', type: 'text' },
            { id: 'part_assistant', type: 'text', text: 'Agregué la clase.' }] }] : []),
        ] : []);
        case '/session/status': return json(prompts && !replies && !engineStoppedWaiting ? { ses_fixture: { type: 'busy' } } : {});
        case '/question': return json(pending ? [{
          id: 'que_fixture', sessionID: 'ses_fixture',
          tool: { callID: 'call_fixture' },
          questions: [{ question: '¿Cómo querés llamar a la clase?', options: [] }],
        }] : []);
        case '/question/que_fixture/reply':
          assert.deepEqual(JSON.parse(options.body), { answers: [['PedidoSpike']] });
          replies++;
          pending = false;
          files = new Map([['solucion.wlk', '// cambio previo\nclass PedidoSpike { }\n']]);
          return json(true);
        default: throw new Error(`Unexpected OpenCode request: ${url.pathname}`);
      }
    },
  });
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const workspace = {
    snapshot: async () => files,
    test: async () => {
      runs++;
      return { status: 'passed', code: 0, output: 'OK', revision: snapshotId(files) };
    },
  };
  const directory = await mkdtemp(path.join(tmpdir(), 'wollokia-persistence-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const legacyPath = path.join(directory, 'conversation.json');
  const legacy = JSON.stringify({ session: 'legacy', diffs: [['legacy', []]] });
  await writeFile(legacyPath, legacy);
  let database;
  let graphDatabase;
  t.after(() => { database?.close(); graphDatabase?.close(); });
  const mount = async (devtools = false) => {
    server.removeAllListeners('request');
    database?.close();
    graphDatabase?.close();
    graphDatabase = new DatabaseSync(path.join(directory, 'conversation.sqlite'));
    database = new DatabaseSync(path.join(directory, 'tasks.sqlite'));
    const app = await createWollokia({
      agent, origin, workspace, graphDatabase, devtools,
      taskStorage: createSqliteTaskStorage({ database }),
    });
    server.on('request', app);
    return app;
  };
  await mount();
  const config = () => fetch(`${origin}/wollokia-config`).then(response => response.json());
  assert.deepEqual(await config(), { devtools: false });
  async function request(family, body) {
    const response = await fetch(`${origin}/runtime`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        protocol: 'ontahi.runtime', version: 1, kind: 'request', id: crypto.randomUUID(), family,
        body: { version: 1, ...body },
      }),
    });
    return response.json();
  }
  async function invoke(name, input = {}) {
    const envelope = await request('operation', { kind: 'invoke', operationId: `Conversation.${name}`, input });
    assert.ok(envelope.body?.result, JSON.stringify(envelope));
    return envelope.body.result;
  }
  async function until(read, matches) {
    let value;
    for (let attempt = 0; attempt < 100; attempt++) {
      value = await read();
      if (matches(value)) return value;
      await delay(30);
    }
    assert.fail(`No se observó el estado esperado: ${JSON.stringify(value)}`);
  }
  const empty = await invoke('inspect');
  assert.equal(empty.ok, true, JSON.stringify(empty));
  assert.deepEqual(empty.value.messages, []);
  assert.deepEqual(empty.value.diffs, {});
  assert.deepEqual((await invoke('readUsage')).value, {
    provider: 'opencode', model: 'big-pickle',
    context: { limitTokens: 200_000, usedTokens: null }, quotas: null,
  });
  const accepted = await invoke('send', { text: 'Agregá una clase vacía.' });
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  const { taskId, runId } = accepted.value;
  assert.equal(taskId, 'Conversation.send');
  const run = { taskId, runId };
  const inspectRun = async () => (await request('durable.operation', { kind: 'inspect', run })).body?.snapshot;
  const partial = await until(inspectRun, snapshot => snapshot?.progress?.message &&
    JSON.parse(snapshot.progress.message).some(message => message.text === 'Voy a'));
  assert.equal(partial.progress.phase, 'responding');
  emit('message.part.delta', { partID: 'part_preview', field: 'text', delta: ' agregarla.' });
  const expanded = await until(inspectRun, snapshot => snapshot?.progress?.message &&
    JSON.parse(snapshot.progress.message).some(message => message.text === 'Voy a agregarla.'));
  assert.equal(expanded.status, 'running');
  pending = true;
  emit('question.asked', {});
  const waiting = await until(inspectRun, snapshot => snapshot?.status === 'waiting');
  assert.equal(waiting.runId, runId);
  assert.equal(waiting.interaction?.id, 'que_fixture');
  assert.equal(waiting.interaction?.kind, 'input');
  assert.deepEqual(waiting.interaction?.input, { type: 'string' });
  const usage = snapshot => snapshot.progress.resourceEvidence.resources[0];
  assert.equal(usage(waiting).inputTokens, 120);
  assert.equal(usage(waiting).outputTokens, 30);
  const first = (await invoke('inspect')).value;
  assert.deepEqual(first.run, run);
  assert.deepEqual(first.question, { id: 'que_fixture', text: '¿Cómo querés llamar a la clase?', callId: 'call_fixture' });
  assert.equal(first.messages.length, 1);
  await mount(true);
  assert.equal(graphDatabase.prepare('SELECT active_run_id FROM assistant_conversations WHERE id = ?').get('local').active_run_id, runId);
  assert.equal((await inspectRun()).status, 'waiting');
  assert.deepEqual((await invoke('inspect')).value.run, run);
  if (losePendingQuestion) {
    pending = false;
    engineStoppedWaiting = true;
    const stopped = (await invoke('inspect')).value;
    assert.equal(stopped.question, null);
    assert.equal(stopped.busy, false);
    assert.equal(stopped.lastRun.runId, runId);
    assert.match(stopped.error, /se interrumpió/);
    assert.deepEqual(stopped.messages, first.messages);
    assert.equal((await invoke('answer', { questionId: first.question.id, text: 'PedidoSpike' })).ok, false);
    assert.equal(replies, 0);
    await mount();
    assert.match((await invoke('inspect')).value.error, /se interrumpió/);
    return;
  }
  assert.deepEqual((await invoke('inspect')).value.question, first.question);
  const answer = { questionId: first.question.id, text: 'PedidoSpike' };
  assert.equal((await invoke('answer', answer)).ok, true);
  assert.equal((await invoke('answer', answer)).ok, false);
  const finished = await until(inspectRun, snapshot => snapshot?.status === 'completed');
  assert.equal(finished.runId, runId);
  assert.equal(usage(finished).attempts, 2);
  assert.equal(usage(finished).inputTokens, 195);
  assert.equal(usage(finished).outputTokens, 55);
  const complete = (await invoke('inspect')).value;
  assert.deepEqual((await invoke('readUsage')).value.context, {
    usedTokens: 100, limitTokens: 200_000,
  });
  assert.deepEqual(complete.turnUsage.msg_user, { inputTokens: 195, outputTokens: 55 });
  assert.equal(complete.question, null);
  assert.equal(complete.busy, false);
  assert.deepEqual(complete.messages.map(({ role, turnId, text }) => [role, turnId, text]), [
    ['user', 'msg_user', 'Agregá una clase vacía.'],
    ['assistant', 'msg_user', '¿Cómo querés llamar a la clase?'],
    ['user', 'msg_user', 'PedidoSpike'],
    ['assistant', 'msg_user', 'Agregué la clase.'],
  ]);
  const persistedMessages = graphDatabase.prepare(
    'SELECT id, run_id FROM assistant_messages WHERE conversation_id = ? ORDER BY position',
  ).all('local');
  assert.deepEqual(persistedMessages.map(row => row.id), complete.messages.map(message => message.id));
  assert.deepEqual(persistedMessages.map(row => row.run_id), complete.messages.map(() => runId));
  assert.deepEqual(complete.messages.slice(1, 3).map(message => message.callId), ['call_fixture', 'call_fixture']);
  assert.equal(complete.diffs.msg_user.length, 1);
  assert.match(complete.diffs.msg_user[0].patch, /^\+class PedidoSpike/m);
  assert.doesNotMatch(complete.diffs.msg_user[0].patch, /^\+\/\/ cambio previo/m);
  await until(async () => (await invoke('inspect')).value, value => value.testResult && !value.testing);
  assert.equal(runs, 1);
  assert.equal((await invoke('runTests')).ok, true);
  assert.equal(runs, 2);
  assert.equal((await invoke('inspect')).value.testResult.stale, false);
  await mount(true);
  assert.deepEqual(await config(), { devtools: true });
  assert.deepEqual(usage(await inspectRun()), usage(finished));
  assert.equal((await invoke('inspect')).value.testResult.output, 'OK');
  assert.deepEqual((await invoke('inspect')).value.diffs, complete.diffs);
  assert.deepEqual((await invoke('inspect')).value.turnUsage, complete.turnUsage);
  assert.deepEqual((await invoke('inspect')).value.messages, complete.messages);
  engineOnline = false;
  await mount();
  const offline = (await invoke('inspect')).value;
  assert.match(offline.error, /no está disponible/i);
  assert.deepEqual(offline.messages, complete.messages);
  assert.deepEqual(offline.diffs, complete.diffs);
  assert.equal(offline.testResult.output, 'OK');

  engineOnline = true;
  engineHistory = false;
  assert.deepEqual((await invoke('inspect')).value.messages, complete.messages);
  assert.equal(await readFile(legacyPath, 'utf8'), legacy);
  files = new Map([['solucion.wlk', '// cambio posterior\n']]);
  assert.equal((await invoke('inspect')).value.testResult.stale, true);
  assert.deepEqual((await invoke('inspect')).value.diffs, complete.diffs);
  assert.equal(prompts, 1);
  assert.equal(replies, 1);
}
test('observes partial output, answers an open question in the same run, and persists history', exerciseConversation);
test('restores the history and refuses a stale answer when OpenCode loses its pending question', t =>
  exerciseConversation(t, { losePendingQuestion: true }));
