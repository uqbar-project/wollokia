import { join } from 'node:path';
import { openLangGraph } from './adapter.mjs';
import { deepSeekModel } from './deepseek.mjs';
import { workspaceTools } from './workspace-tools.mjs';

export async function langGraph({ directory, stateDirectory, apiKey, model = 'deepseek/deepseek-flash' }) {
  if (!stateDirectory) throw Error('Configurá WOLLOKIA_STATE_DIR para guardar los checkpoints de LangGraph.');
  if (!apiKey) throw Error('Configurá DEEPSEEK_API_KEY para usar LangGraph.');
  if (model !== 'deepseek/deepseek-flash') throw Error('LangGraph admite el modelo deepseek/deepseek-flash.');
  return openLangGraph({
    checkpoint: join(stateDirectory, 'engine.sqlite'),
    infer: deepSeekModel(apiKey),
    contextLimitTokens: 1_048_576,
    instructions: [
      'Respondé en español rioplatense.',
      'Para cambios de código, leé el ejercicio y aplicá los cambios pedidos con las herramientas.',
      'Cuando falte una decisión necesaria, preguntá antes de editar, sin sugerir opciones.',
      'Continuá al recibir la respuesta y confirmá solo lo que aplicaste.',
    ].join(' '),
    tools: await workspaceTools(directory),
  });
}
