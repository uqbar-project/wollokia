import { createOpenCodeEngine } from '@ontahi/opencode';
import { appAgentHeading } from './agent-config.mjs';

export function openCode(options) {
  return createOpenCodeEngine({
    ...options,
    agentName: 'estudiante',
    sessionTitle: 'Wollok.ia local',
    validateAgent(agent) {
      if (!agent?.prompt?.startsWith(appAgentHeading)) {
        throw new Error('OpenCode no cargó el agente de Wollok.ia. Iniciá la app con pnpm local.');
      }
    },
  });
}
