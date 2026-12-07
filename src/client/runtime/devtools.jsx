import React, { useState } from 'react';
import { createDiagnosticRuntimeTransportRouter } from '@ontahi/devtools';
import { OntahiDevtools } from '@ontahi/devtools/react';
import { createResponseDelta } from './response-delta.mjs';

const backgroundOperations = new Set(['Conversation.inspect', 'Conversation.readCode', 'Conversation.listTests']);

const responseTextPreference = 'wollokia.devtools.responseText';
const terminalStatuses = new Set(['completed', 'failed', 'cancelled']);

function ResponseTextSetting({ getEnabled, onChange }) {
  const [enabled, setEnabled] = useState(getEnabled);
  return (
    <label>
      <input type="checkbox" checked={enabled} onChange={({ target }) => {
        setEnabled(target.checked);
        onChange(target.checked);
      }} />
      Mostrar texto nuevo de las próximas actualizaciones en Activity
    </label>
  );
}

export function createDevtools(request, socket) {
  let showResponseText = localStorage.getItem(responseTextPreference) !== 'off';
  const observedRuns = new Set();
  const livePayloads = new WeakMap();
  const diagnosticSocket = {
    ...socket,
    durableOperation: {
      async *observe(run, options) {
        const responseDelta = createResponseDelta();
        for await (const snapshot of socket.durableOperation.observe(run, options)) {
          if (!snapshot.progress?.message) {
            yield snapshot;
            continue;
          }
          const { message, ...progress } = snapshot.progress;
          const delta = run.taskId === 'Conversation.send' ? responseDelta(message) : '';
          const summary = {
            ...snapshot,
            progress: showResponseText && delta && !terminalStatuses.has(snapshot.status)
              ? { ...progress, message: delta } : progress,
          };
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
        // Keep names and outcomes available in Activity without capturing invocation payloads.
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
        if (terminalStatuses.has(snapshot.status)) {
          observedRuns.add(run.runId);
          break;
        }
      }
    },
    panel: (
      <div className="ontahi-devtools">
        <OntahiDevtools runtimeTransport={transport} console={false} applicationSettings={(
          <ResponseTextSetting getEnabled={() => showResponseText} onChange={enabled => {
            showResponseText = enabled;
            localStorage.setItem(responseTextPreference, enabled ? 'on' : 'off');
          }} />
        )} />
      </div>
    ),
  };
}
