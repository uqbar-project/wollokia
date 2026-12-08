import { field } from '@ontahi/core';
import { entity } from '@ontahi/core/entity';

export const Message = entity({
  name: 'Message',
  fields: {
    id: field.id(),
    conversation: field.ref(entity.ref('Conversation')),
    position: field.number(),
    turnId: field.string(),
    role: field.enum(['user', 'assistant']),
    text: field.string(),
    callId: field.nullable(field.string()),
  },
});
