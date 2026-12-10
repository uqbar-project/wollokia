import { assistant } from '@ontahi/core/runtime/server';
import { Annotation, END, START, StateGraph, interrupt } from '@langchain/langgraph';
import { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite';

const state = Annotation.Root(Object.fromEntries([
  'turnId', 'text', 'history', 'interactions', 'summary', 'usage',
].map(key => [key, Annotation()])));

const result = (call, payload) => ({
  role: 'tool', tool_call_id: call.id, content: JSON.stringify(payload),
});

export function createTurnGraph(options) {
  const { checkpoint, infer, instructions, tools, emit, openQuestion = assistant.question() } = options;
  const ask = openQuestion && { type: 'function', function: {
    name: openQuestion.tool.name, description: openQuestion.tool.description,
    parameters: openQuestion.tool.inputSchema,
  } };
  const byName = new Map(tools.map(tool => [tool.definition.function.name, tool.run]));
  const definitions = tools.map(tool => tool.definition);
  if (ask) definitions.push(ask);
  const checkpointer = SqliteSaver.fromConnString(checkpoint);
  return new StateGraph(state)
    .addNode('startTurn', ({ text, history = [] }) => ({
      history: [...history, { role: 'user', content: text }],
      interactions: [], summary: null, usage: [],
    }))
    .addNode('model', async ({ history, turnId, usage: previous }) => {
      if (previous.length >= 14) throw Error('Se alcanzó el límite de pasos del turno.');
      const { message, usage } = await infer([{ role: 'system', content: instructions }, ...history], {
        tools: definitions, toolChoice: 'auto', onText: text => emit(turnId, text),
      });
      return {
        history: [...history, message],
        usage: [...previous, ...(usage ? [usage] : [null])],
        summary: message.tool_calls?.length ? null : message.content ?? 'Turno finalizado.',
      };
    })
    .addNode('question', ({ history, interactions }) => {
      const requests = history.at(-1).tool_calls.filter(call => call.function.name === ask?.function.name);
      const replies = requests.map(call => {
        const { prompt } = openQuestion.toInteraction({
          kind: 'tool', id: call.id, name: call.function.name, arguments: JSON.parse(call.function.arguments),
        });
        const answer = interrupt({ id: call.id, prompt });
        if (typeof answer !== 'string' || !answer.trim()) throw Error('Falta una respuesta de texto.');
        return { id: call.id, prompt, answer };
      });
      return { interactions: [...interactions, ...replies] };
    })
    .addNode('tools', async ({ history, interactions }) => {
      const outputs = [];
      for (const call of history.at(-1).tool_calls) {
        try {
          const name = call.function.name;
          const payload = name === ask?.function.name
            ? { answer: interactions.find(reply => reply.id === call.id).answer }
            : await byName.get(name)(JSON.parse(call.function.arguments));
          outputs.push(result(call, payload));
        } catch (error) {
          outputs.push(result(call, { error: error.message }));
        }
      }
      return { history: [...history, ...outputs] };
    })
    .addEdge(START, 'startTurn')
    .addEdge('startTurn', 'model')
    .addConditionalEdges('model', ({ history }) => {
      const calls = history.at(-1).tool_calls ?? [];
      if (calls.some(call => call.function.name === ask?.function.name)) return 'question';
      return calls.length ? 'tools' : END;
    })
    .addEdge('question', 'tools')
    .addEdge('tools', 'model')
    .compile({ checkpointer });
}
