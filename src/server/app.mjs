import { fileURLToPath } from 'node:url';
import { assistant, createApplicationRuntimeProtocol, inProcessTasks, ontahi } from '@ontahi/core/runtime/server';
import { ontahiExpress } from '@ontahi/runtime-express';
import { createExpressRuntimeProtocolWebSocketServer } from '@ontahi/runtime-express/runtime-protocol';
import express from 'express';
import { createConversation } from './conversation/service.mjs';
import { conversationGraph, conversationStore } from './conversation/sqlite-store.mjs';
import { MessageOrigin } from './entities/message-origin.ts';
import { conversationEntity } from './entities/conversation.ts';

export async function createWollokia({ agent, origin, workspace, graphDatabase, taskStorage, devtools = false, frontend }) {
  const principal = { kind: 'user', subject: 'wollokia-local' };
  const graph = conversationGraph(graphDatabase);
  const storage = conversationStore(graph, () => Conversation);
  const conversation = createConversation({
    agent, workspace, storage,
    getRun: run => application.getTaskSnapshot(run),
    respondToRun: (run, response) => application.respondToTaskInteraction(run, response, {
      actor: { kind: principal.kind, id: principal.subject },
    }),
  });
  const Conversation = conversationEntity(conversation, workspace);
  const application = ontahi({
    storage: graph, entities: [Conversation, MessageOrigin],
    tasks: inProcessTasks({ storage: taskStorage }),
  });
  application.registerBoundEntities({
    AssistantConversation: assistant.entities.Conversation,
    AssistantMessage: assistant.entities.Message,
  });
  await conversation.load();
  const receiver = createApplicationRuntimeProtocol({ application, policies: [] });
  const app = express();
  app.disable('x-powered-by');
  app.use((request, response, next) => {
    if (request.get('host') !== new URL(origin).host ||
        (request.method !== 'GET' && request.get('origin') !== origin)) {
      response.sendStatus(403);
      return;
    }
    next();
  });
  app.get('/wollokia-config', (_request, response) =>
    response.set('Cache-Control', 'no-store').json({ devtools }));
  app.use(ontahiExpress(application, {
    legacyRuntimeEndpoints: false,
    runtimeProtocol: { receiver, context: () => ({ principal }) },
  }));
  app.use(frontend ?? express.static(fileURLToPath(new URL('../../dist', import.meta.url))));
  app.observeRuns = server => createExpressRuntimeProtocolWebSocketServer({
    server, receiver, context: () => ({ principal }),
    authorizeUpgrade: request => request.headers.origin === origin && request.headers.host === new URL(origin).host,
  });
  return app;
}
