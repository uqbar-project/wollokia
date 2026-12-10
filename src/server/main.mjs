import { mkdir, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createSqliteTaskStorage } from '@ontahi/sqlite/tasks';
import { createWollokia } from './app.mjs';
import { openCode } from './opencode/client.mjs';
import { openCodeModel } from './opencode/model.mjs';
import { wollokWorkspace } from './workspace.mjs';

async function main() {
  if (!process.env.WOLLOKIA_REPO) throw new Error('Configurá WOLLOKIA_REPO con un clon descartable.');
  const directory = await realpath(process.env.WOLLOKIA_REPO);
  await stat(path.join(directory, '.git'));
  await stat(path.join(directory, 'solucion.wlk'));
  const port = Number(process.env.PORT ?? 4180);
  const origin = `http://127.0.0.1:${port}`;
  const password = process.env.OPENCODE_SERVER_PASSWORD;
  const stateDirectory = process.env.WOLLOKIA_STATE_DIR;
  if (stateDirectory) await mkdir(stateDirectory, { recursive: true, mode: 0o700 });
  const agent = process.env.WOLLOKIA_ENGINE === 'pi'
    ? await import('./pi/client.mjs').then(({ pi }) => pi({ directory, stateDirectory, model: process.env.WOLLOKIA_MODEL }))
    : process.env.WOLLOKIA_ENGINE === 'langgraph'
    ? await import('./langgraph/client.mjs').then(({ langGraph }) => langGraph({
      directory, stateDirectory, apiKey: process.env.DEEPSEEK_API_KEY, model: process.env.WOLLOKIA_MODEL,
    }))
    : openCode({
      directory,
      origin: process.env.OPENCODE_URL ?? 'http://127.0.0.1:49172',
      authorization: password && `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`,
      model: openCodeModel(process.env.WOLLOKIA_MODEL),
    });
  await agent.check();
  const graphDatabase = new DatabaseSync(stateDirectory ? path.join(stateDirectory, 'conversation.sqlite') : ':memory:');
  const database = new DatabaseSync(stateDirectory ? path.join(stateDirectory, 'tasks.sqlite') : ':memory:');
  database.exec('PRAGMA busy_timeout = 5000');
  const server = createServer();
  const vite = process.env.WOLLOKIA_WATCH === '1'
    ? await import('./watch.mjs').then(({ watchFrontend }) => watchFrontend(server))
    : undefined;
  const app = await createWollokia({
    agent, origin, workspace: wollokWorkspace(directory), graphDatabase,
    devtools: process.env.WOLLOKIA_DEVTOOLS === '1',
    frontend: vite?.middlewares,
    taskStorage: createSqliteTaskStorage({ database }),
  });
  server.on('request', app);
  app.observeRuns(server);
  server.listen(port, '127.0.0.1', () => console.log(origin));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
