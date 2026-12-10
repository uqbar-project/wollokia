import { join } from 'node:path';
import { createPiEngine } from '@ontahi/pi';
import { openCodeModel } from '../opencode/model.mjs';

export async function pi({ directory, stateDirectory, model = 'deepseek/deepseek-flash' }) {
  if (!stateDirectory) throw Error('Configurá WOLLOKIA_STATE_DIR para guardar la sesión de Pi.');
  const { providerID, modelID } = openCodeModel(model);
  return createPiEngine({
    directory,
    stateDirectory: join(stateDirectory, 'pi'),
    model: { provider: providerID, id: modelID },
    instructions: [
      'Respondé en español rioplatense.',
      'Si falta una decisión necesaria, usá la herramienta de pregunta abierta y esperá antes de editar. Pedí el dato en texto libre, sin sugerir opciones.',
      'Para editar, inspeccioná primero el ejercicio y aplicá solo el cambio acordado en los archivos del ejercicio.',
    ].join(' '),
    tools: ['read', 'edit', 'write', 'grep', 'find', 'ls'],
  });
}
