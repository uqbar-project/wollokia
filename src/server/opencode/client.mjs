import { appAgentHeading } from './agent-config.mjs';
import { observeOpenCodeTurn } from './turn-stream.ts';

function turnUsage(messages, turnId) {
  const steps = new Map();
  for (const { info, parts } of messages) {
    if (info.role !== 'assistant' || info.parentID !== turnId) continue;
    if (!info.providerID || !info.modelID) continue;
    for (const part of parts) {
      if (part.type !== 'step-finish' || !part.id || !part.tokens) continue;
      const { input, output, total } = part.tokens;
      const usage = { provider: info.providerID, model: info.modelID };
      for (const [key, count] of Object.entries({ inputTokens: input, outputTokens: output, totalTokens: total })) {
        if (Number.isFinite(count) && count >= 0) usage[key] = count;
      }
      if ('inputTokens' in usage || 'outputTokens' in usage || 'totalTokens' in usage) steps.set(part.id, usage);
    }
  }
  return [...steps.values()];
}

function latestContext(messages) {
  for (const { info, parts } of [...messages].reverse()) {
    if (info.role !== 'assistant' || !info.providerID || !info.modelID) continue;
    const step = parts.findLast(part => part.type === 'step-finish' && part.tokens);
    if (!step) continue;
    const { total } = step.tokens;
    if (Number.isFinite(total) && total >= 0) {
      return { provider: info.providerID, model: info.modelID, usedTokens: total };
    }
    return null;
  }
  return null;
}

function conversationParts({ info, parts }) {
  const turnId = info.parentID ?? info.id;
  return parts.flatMap(part => {
    if (part.type === 'text' && !part.synthetic && !part.ignored) {
      return [{ id: part.id, role: info.role, turnId, text: part.text }];
    }
    if (part.type !== 'tool' || part.tool !== 'question' || part.state?.status !== 'completed') return [];

    const questions = part.state.input?.questions;
    const answers = part.state.metadata?.answers;
    if (!Array.isArray(questions) || !Array.isArray(answers)) return [];
    return questions.flatMap(({ question }, index) => {
      const answer = answers[index];
      if (typeof question !== 'string' || !Array.isArray(answer) ||
          !answer.length || !answer.every(value => typeof value === 'string')) return [];
      const interaction = part.callID ? { callId: part.callID } : {};
      return [
        { id: `${part.id}:question:${index}`, role: 'assistant', turnId, text: question, ...interaction },
        { id: `${part.id}:answer:${index}`, role: 'user', turnId, text: answer.join('\n'), ...interaction },
      ];
    });
  });
}

function openQuestion(pending) {
  const [question] = pending?.questions ?? [];
  if (pending?.questions.length !== 1 || question.options.length !== 0 || question.custom === false) {
    return null;
  }
  return {
    id: pending.id, text: question.question,
    ...(pending.tool?.callID ? { callId: pending.tool.callID } : {}),
  };
}

export function openCode({ origin, directory, authorization, model, request = fetch }) {
  const endpoint = new URL(origin);
  if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1') {
    throw new Error('OpenCode debe escuchar en http://127.0.0.1.');
  }

  function address(path) {
    const url = new URL(path, endpoint);
    url.searchParams.set('directory', directory);
    return url;
  }

  async function call(path, body) {
    const response = await request(address(path), {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(authorization ? { authorization } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`OpenCode: ${path} devolvió HTTP ${response.status}.`);
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

  async function subscribe(session, signal, onEvent) {
    const response = await request(address('/event'), {
      headers: { accept: 'text/event-stream', ...(authorization ? { authorization } : {}) },
      signal,
    });
    if (!response.ok || !response.body) throw new Error('OpenCode no pudo abrir el stream.');
    const closed = (async () => {
      let buffer = '';
      const decoder = new TextDecoder();
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        for (let boundary; (boundary = /\r?\n\r?\n/.exec(buffer));) {
          const frame = buffer.slice(0, boundary.index);
          buffer = buffer.slice(boundary.index + boundary[0].length);
          const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:'))
            .map(line => line.slice(5).trimStart()).join('\n');
          if (!data) continue;
          const event = JSON.parse(data);
          const properties = event.properties;
          if ((properties?.sessionID ?? properties?.part?.sessionID ?? properties?.info?.sessionID) === session) {
            onEvent(event);
          }
        }
      }
    })();
    return { closed };
  }

  return {
    async readUsage(session) {
      const [catalog, messages] = await Promise.all([
        call('/provider'),
        session ? call(`/session/${session}/message`) : [],
      ]);
      const current = latestContext(messages);
      const provider = current?.provider ?? model.providerID;
      const modelId = current?.model ?? model.modelID;
      const limitTokens = catalog.all.find(item => item.id === provider)?.models[modelId]?.limit?.context;
      const context = Number.isFinite(limitTokens) && limitTokens > 0
        ? { limitTokens, usedTokens: current?.usedTokens ?? null }
        : current && { usedTokens: current.usedTokens, limitTokens: null };
      return { provider, model: modelId, context, quotas: null };
    },
    observeTurn: (session, signal, onUpdate) => observeOpenCodeTurn(subscribe, session, signal, onUpdate),
    async check() {
      const agents = await call('/agent');
      const agent = agents.find(candidate => candidate.name === 'estudiante');
      const rule = agent?.permission?.filter(rule => rule.permission === 'question' && rule.pattern === '*').at(-1);
      if (!agent?.prompt?.startsWith(appAgentHeading) || rule?.action !== 'allow') {
        throw new Error('OpenCode no cargó el agente de Wollok.ia. Iniciá la app con pnpm local.');
      }
    },
    create: () => call('/session', { title: 'WollokIA local' }),
    send: (session, text) => call(`/session/${session}/prompt_async`, {
      agent: 'estudiante',
      model,
      tools: { question: true },
      parts: [{ type: 'text', text }],
    }),
    async snapshot(session) {
      const [messages, questions, statuses] = await Promise.all([
        call(`/session/${session}/message`), call('/question'), call('/session/status'),
      ]);
      const user = messages.findLast(({ info }) => info.role === 'user');
      const assistant = messages.findLast(({ info }) => info.role === 'assistant' && info.parentID === user?.info.id);
      const pending = questions.find(question => question.sessionID === session);
      const question = openQuestion(pending);
      return {
        turnId: user?.info.id,
        usage: turnUsage(messages, user?.info.id),
        finished: Boolean(assistant?.info.error || (assistant?.info.time?.completed &&
          assistant.info.finish && assistant.info.finish !== 'tool-calls')),
        messages: messages.flatMap(conversationParts),
        error: pending && !question ? 'OpenCode pidió una interacción que esta versión no admite.' :
          messages.at(-1)?.info.error ? 'OpenCode no pudo completar el turno.' : '',
        question,
        pendingQuestionId: pending?.id,
        busy: ['busy', 'retry'].includes(statuses[session]?.type),
      };
    },
    async answer(session, questionId, answer) {
      const questions = await call('/question');
      const pending = questions.find(question => question.id === questionId && question.sessionID === session);
      if (!pending) throw new Error('La pregunta ya no está pendiente.');
      if (!openQuestion(pending)) {
        throw new Error('Esta versión de WollokIA sólo admite una pregunta abierta.');
      }
      if (await call(`/question/${questionId}/reply`, { answers: [[answer]] }) !== true) {
        throw new Error('OpenCode no confirmó la respuesta.');
      }
    },
  };
}
