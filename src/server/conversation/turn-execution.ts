import { assistant } from '@ontahi/core/runtime/server';
import type { createConversation } from './service.mjs';

export const turnExecution = (conversation: ReturnType<typeof createConversation>) =>
  assistant.turn<{ text: string }>({
    conversation,
    input: assistant.nativeInput({ validateReply: text => text.length <= 500 }),
  });
