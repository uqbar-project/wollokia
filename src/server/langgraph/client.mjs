import { join } from 'node:path';
import { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite';
import { createDeepSeekModelProvider } from '@ontahi/core/runtime/server';
import { createLangGraphAssistantEngine } from '@ontahi/runtime-langgraph';
import { workspaceFileTools } from '@ontahi/core/runtime/server/workspace-files';

export async function langGraph({ directory, stateDirectory, apiKey, model = 'deepseek/deepseek-flash' }) {
  if (!stateDirectory) throw Error('Configurá WOLLOKIA_STATE_DIR para guardar los checkpoints de LangGraph.');
  if (!apiKey) throw Error('Configurá DEEPSEEK_API_KEY para usar LangGraph.');
  if (model !== 'deepseek/deepseek-flash') throw Error('LangGraph admite el modelo deepseek/deepseek-flash.');
  return createLangGraphAssistantEngine({
    checkpointer: SqliteSaver.fromConnString(join(stateDirectory, 'assistant-engine.sqlite')),
    model: createDeepSeekModelProvider({ apiKey, model: 'deepseek-flash' }),
    contextLimitTokens: 1_048_576,
    instructions: [
      'Respondé en español rioplatense.',
      'Para cambios de código, leé el ejercicio y aplicá los cambios pedidos con las herramientas.',
      'Cuando falte una decisión necesaria, invocá la herramienta de pregunta abierta antes de editar. Esperá la respuesta. No sugieras opciones ni escribas la pregunta solo como texto del chat.',
      'Continuá al recibir la respuesta y confirmá solo lo que aplicaste.',
    ].join(' '),
    tools: await workspaceFileTools({
      root: directory,
      allow: ['list', 'read', 'applyPatch'],
      include: path => /\.(?:wlk|wtest|wpgm|md)$/.test(path),
    }),
  });
}
