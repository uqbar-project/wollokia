import { createWebSocketRuntimeTransport } from '@ontahi/react/graph';

async function requestRuntime(envelope) {
  const response = await fetch('/runtime', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(envelope),
  });
  if (!response.ok) throw new Error('No se pudo completar la solicitud.');
  return response.json();
}

function createInvoker(request) {
  return async (operation, input) => {
    const envelope = await request({
      protocol: 'ontahi.runtime', version: 1, kind: 'request', id: crypto.randomUUID(), family: 'operation',
      body: { version: 1, kind: 'invoke', operationId: `Conversation.${operation}`, input },
    });
    const result = envelope.body?.result;
    if (!result?.ok) throw new Error('No se pudo completar la solicitud.');
    return result.value;
  };
}

export async function connectRuntime() {
  const config = await fetch('/wollokia-config')
    .then(response => response.ok ? response.json() : null).catch(() => null);
  const socket = createWebSocketRuntimeTransport({ url: '/runtime' });
  const devtools = config?.devtools === true
    ? await import('./devtools.jsx').then(module => module.createDevtools(requestRuntime, socket)).catch(error => {
      console.error('No se pudo cargar Ontahí Devtools.', error);
      return null;
    }) : null;
  const invoke = createInvoker(devtools?.request ?? requestRuntime);
  const observe = devtools?.observe ?? socket.durableOperation.observe;
  return { invoke, observe, restore: devtools?.restore, panel: devtools?.panel };
}
