import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createResponseDelta } from './response-delta.mjs';

test('shows new assistant text while ignoring repeated snapshots and interaction text', () => {
  const delta = createResponseDelta();
  const response = (text, id = 'answer') => ({ id, role: 'assistant', text });
  const update = (...parts) => delta(JSON.stringify(parts));

  assert.equal(update({ role: 'user', id: 'prompt', text: 'Hola' }, response('Voy a')), 'Voy a');
  assert.equal(update(response('Voy a leer.')), ' leer.');
  assert.equal(update(response('Voy a')), '');
  assert.equal(update(response('Voy a leer.'), { ...response('¿Cuál?', 'question'), callId: 'call' }), '');
  assert.equal(update(response('Voy a leer.'), response('Listo', 'next')), 'Listo');
  assert.equal(update(response('Voy a leer.'), response('Listo ✅', 'next')), ' ✅');
  assert.equal(update(response('Voy a leer.'), response('Listo ❌', 'next')), '❌');
  assert.equal(delta('invalid'), '');
});
