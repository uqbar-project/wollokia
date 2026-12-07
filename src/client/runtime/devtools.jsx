import React from 'react';
import { createDiagnosticRuntimeTransportRouter } from '@ontahi/devtools';
import { OntahiDevtools } from '@ontahi/devtools/react';

const backgroundOperations = new Set(['Conversation.inspect', 'Conversation.readCode', 'Conversation.listTests']);

export function createDevtools(request, socket) {
  const observedRuns = new Set();
  const livePayloads = new WeakMap();
  const diagnosticSocket = {
    ...socket,
    durableOperation: {
      async *observe(run, options) {
        for await (const snapshot of socket.durableOperation.observe(run, options)) {
          if (!snapshot.progress?.message) {
            yield snapshot;
            continue;
          }
          const { message, ...progress } = snapshot.progress;
          const summary = { ...snapshot, progress };
          livePayloads.set(summary, message);
          yield summary;
        }
      },
    },
  };
  const transport = createDiagnosticRuntimeTransportRouter({
    diagnostics: {
      capacity: 200,
      capturePayloads: true,
      redact: body => {
        // Keep names and outcomes available in Activity without retaining the exercise or chat.
        if (body?.kind === 'invoke') return { kind: body.kind, operationId: body.operationId };
        if (body?.kind === 'invocation-result') {
          return { kind: body.kind, result: { ok: body.result.ok, kind: body.result.kind } };
        }
        return undefined;
      },
    },
    transports: { http: { descriptor: { kind: 'fetch' }, request }, socket: diagnosticSocket },
    routing: { operation: 'http', 'durable.operation.observe': 'socket' },
  });
  return {
    request: envelope => backgroundOperations.has(envelope.body?.operationId)
      ? request(envelope) : transport.request(envelope),
    async *observe(run, options) {
      observedRuns.add(run.runId);
      for await (const snapshot of transport.durableOperation.observe(run, options)) {
        const message = livePayloads.get(snapshot);
        yield message === undefined ? snapshot : { ...snapshot, progress: { ...snapshot.progress, message } };
      }
    },
    async restore(run, options) {
      if (observedRuns.has(run.runId)) return;
      for await (const snapshot of transport.durableOperation.observe(run, options)) {
        if (['completed', 'failed', 'cancelled'].includes(snapshot.status)) {
          observedRuns.add(run.runId);
          break;
        }
      }
    },
    panel: (
      <div className="ontahi-devtools">
        <OntahiDevtools runtimeTransport={transport} console={false} />
      </div>
    ),
  };
}
