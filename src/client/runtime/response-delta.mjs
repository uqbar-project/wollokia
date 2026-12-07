// Progress snapshots repeat the whole turn. Track text by OpenCode part ID.
export function createResponseDelta() {
  const previousParts = new Map();
  return message => {
    let messages;
    try {
      messages = JSON.parse(message);
    } catch {
      return '';
    }
    if (!Array.isArray(messages)) return '';
    const chunks = [];
    for (const part of messages) {
      if (part?.role !== 'assistant' || part.callId || typeof part.id !== 'string' ||
          typeof part.text !== 'string') continue;
      const previous = previousParts.get(part.id) ?? '';
      if (previous.startsWith(part.text)) continue;
      let offset = 0;
      for (const character of part.text) {
        if (!previous.startsWith(character, offset)) break;
        offset += character.length;
      }
      chunks.push(part.text.slice(offset));
      previousParts.set(part.id, part.text);
    }
    return chunks.join('\n');
  };
}
