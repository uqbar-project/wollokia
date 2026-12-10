import { field } from '@ontahi/core';
import { entity } from '@ontahi/core/entity';

export const MessageOrigin = entity({
  name: 'MessageOrigin',
  fields: {
    id: field.id(),
    turnId: field.string(),
    createdAt: field.nullable(field.string()),
    callId: field.nullable(field.string()),
  },
});
