import type { ModelResourceUsage } from '@ontahi/core/runtime/contracts';
import { projectResourceEvidence } from '@ontahi/core/runtime/server';
import { defineTaskExecution, defineTaskExecutionStep, type TaskContext } from '@ontahi/core/runtime/server/tasks';
import { Effect } from 'effect';
import type { createConversation } from './service.mjs';

type Input = { text: string };
type State = { step: 'send' | 'respond' };
type Progress = { phase: string; messages: unknown[]; usage?: ModelResourceUsage[] };

const runRef = ({ taskId, runId }: TaskContext) => ({ taskId, runId });
const reportProgress = (context: TaskContext, signal: AbortSignal) => ({ phase, messages, usage }: Progress) => {
  const resourceEvidence = projectResourceEvidence(usage ?? [], 'summary');
  return Effect.runPromise(context.progress({
    phase, message: JSON.stringify(messages),
    ...(resourceEvidence?.visibility === 'summary' ? { resourceEvidence } : {}),
  }), { signal });
};

const next = (question: { id: string; text: string } | null) => question
  ? {
    kind: 'interaction' as const,
    state: { step: 'respond' as const },
    interaction: { id: question.id, kind: 'input' as const, prompt: question.text, input: { type: 'string' as const } },
  }
  : { kind: 'complete' as const, result: true };

export const turnExecution = (conversation: ReturnType<typeof createConversation>) =>
  defineTaskExecution<Input, State, boolean>({
    initial: () => ({ step: 'send' }),
    steps: {
      send: defineTaskExecutionStep({
        run: ({ context, input }) => Effect.promise(async signal =>
          next(await conversation.send(input, runRef(context), reportProgress(context, signal), signal))),
      }),
      respond: defineTaskExecutionStep({
        run: ({ context, response }) => Effect.promise(async signal => {
          if (!response || !('value' in response) || typeof response.value !== 'string' ||
              !response.value.trim() || response.value.length > 500) {
            throw new Error('Respuesta inválida.');
          }
          return next(await conversation.resume(runRef(context), response, reportProgress(context, signal), signal));
        }),
      }),
    },
  });
