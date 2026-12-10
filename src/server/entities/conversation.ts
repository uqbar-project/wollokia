import { field, graphSchema as schema } from '@ontahi/core';
import { entity } from '@ontahi/core/entity';
import { Effect } from 'effect';
import { turnExecution } from '../conversation/turn-execution.ts';
import type { createConversation } from '../conversation/service.mjs';
import type { wollokWorkspace } from '../workspace.mjs';

export function conversationEntity(
  conversation: ReturnType<typeof createConversation>,
  workspace: ReturnType<typeof wollokWorkspace>,
) {
  return entity({
    name: 'Conversation',
    fields: {
      id: field.id(),
      session: field.nullable(field.string()),
      activeTurn: field.nullable(field.json()),
      lastRun: field.nullable(field.json()),
      testResult: field.nullable(field.json()),
      diffs: field.json(),
      turnUsage: field.json(),
      interrupted: field.boolean(),
    },
    domainOperationDefaults: { authority: 'server', exposure: 'bridge' },
    operations: ({ operation }) => ({
      inspect: operation({
        output: schema.json(),
        run: () => Effect.promise(conversation.inspectForClient),
      }),
      readUsage: operation({
        output: schema.json(),
        run: () => Effect.promise(() => conversation.readUsage()),
      }),
      send: operation({
        input: schema.object({ text: schema.nonEmptyString() }),
        durable: {
          runtime: 'in-process',
          progress: schema.object({ phase: schema.string(), message: schema.string(), resourceEvidence: schema.optional(schema.json()) }),
          finalOutput: schema.boolean(),
          execution: turnExecution(conversation),
        },
        run: () => Effect.dieMessage('El turno requiere ejecución con checkpoints.'),
      }),
      answer: operation({
        input: schema.object({ questionId: schema.nonEmptyString(), text: schema.nonEmptyString() }),
        output: schema.boolean(),
        run: input => Effect.promise(() => conversation.answer(input)),
      }),
      runTests: operation({
        output: schema.boolean(),
        run: () => Effect.promise(() => conversation.runTests()),
      }),
      runTest: operation({
        input: schema.object({ testId: schema.nonEmptyString() }),
        output: schema.boolean(),
        run: ({ testId }) => Effect.promise(() => conversation.runTests(testId)),
      }),
      listTests: operation({
        output: schema.json(),
        run: () => Effect.promise(() => workspace.listTests()),
      }),
      readCode: operation({
        output: schema.json(),
        run: () => Effect.promise(async () => [...await workspace.snapshot()].map(([file, text]) => ({ file, text }))),
      }),
      readExercise: operation({
        output: schema.nullable(schema.string()),
        run: () => Effect.promise(() => workspace.exercise()),
      }),
    }),
  });
}
