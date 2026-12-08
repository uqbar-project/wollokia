import type { AssistantTextPart, AssistantTurnUpdate } from '../conversation/assistant-turn.ts';

type OpenCodeStreamPart = {
  id: string;
  type: string;
  text?: string;
  synthetic?: boolean;
  ignored?: boolean;
};

type OpenCodeEvent = {
  type: string;
  properties: {
    part?: OpenCodeStreamPart;
    partID?: string;
    field?: string;
    delta?: string;
  };
};

type Subscribe = (
  session: string,
  signal: AbortSignal,
  onEvent: (event: OpenCodeEvent) => void,
) => Promise<{ closed: Promise<void> }>;

// OpenCode sends text snapshots and deltas independently of its session snapshot.
export async function observeOpenCodeTurn(
  subscribe: Subscribe,
  session: string,
  signal: AbortSignal,
  onUpdate: (update: AssistantTurnUpdate) => void,
): Promise<ReadonlyMap<string, AssistantTextPart>> {
  const parts = new Map<string, AssistantTextPart>();
  const connection = new AbortController();
  const timeout = setTimeout(() => connection.abort(), 3000);
  try {
    const stream = await subscribe(session, AbortSignal.any([signal, connection.signal]), ({ type, properties }) => {
      if (type === 'message.part.updated' && properties.part) {
        const { part } = properties;
        if (part.type === 'text' && typeof part.text === 'string' && !part.synthetic && !part.ignored) {
          parts.set(part.id, { text: part.text, streamed: parts.get(part.id)?.streamed ?? false });
          onUpdate('text');
        } else if (parts.delete(part.id)) onUpdate('text');
      } else if (type === 'message.part.delta' && properties.field === 'text' &&
          properties.partID && typeof properties.delta === 'string') {
        const part = parts.get(properties.partID);
        if (part) {
          part.text += properties.delta;
          part.streamed = true;
          onUpdate('text');
        }
      } else if (type === 'message.part.removed' && properties.partID) {
        if (parts.delete(properties.partID)) onUpdate('text');
      } else if (type.startsWith('question.') || type.startsWith('session.')) {
        onUpdate('snapshot');
      }
    });
    void stream.closed.catch(() => {});
    return parts;
  } finally {
    clearTimeout(timeout);
  }
}
