import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const maxBytes = 256 * 1024;
const visible = name => name && !name.startsWith('.') && name !== 'node_modules';
const allowed = name => /\.(wlk|wtest|wpgm|md)$/.test(name);
const string = type => ({ type, ...(type === 'string' ? { maxLength: maxBytes } : {}) });

function tool(name, description, properties, run) {
  return { definition: { type: 'function', function: {
    name, description, parameters: {
      type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
    },
  } }, run };
}

export async function workspaceTools(directory) {
  const root = await realpath(directory);

  async function pathFor(file) {
    if (typeof file !== 'string' || /[\\\x00-\x1f]/.test(file) || !allowed(file)) {
      throw Error('Usá una ruta relativa a un archivo Wollok o Markdown.');
    }
    const parts = file.split('/');
    if (!parts.every(visible)) throw Error('Ruta fuera del ejercicio.');
    let parent = root;
    for (const part of parts.slice(0, -1)) {
      parent = join(parent, part);
      if (!(await lstat(parent)).isDirectory()) throw Error('La ruta tiene un directorio inválido.');
    }
    return join(parent, parts.at(-1));
  }

  async function read(path) {
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > maxBytes) throw Error('Archivo inválido o demasiado grande.');
      return { text: await handle.readFile('utf8'), mode: stat.mode & 0o777 };
    } finally {
      await handle.close();
    }
  }

  async function list(directory, prefix, files) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (!visible(entry.name)) continue;
      const relative = prefix + entry.name;
      if (entry.isDirectory()) await list(join(directory, entry.name), relative + '/', files);
      if (entry.isFile() && allowed(entry.name)) files.push(relative);
    }
  }

  return [
    tool('listFiles', 'Lista archivos Wollok y Markdown del ejercicio.', {}, async () => {
      const files = [];
      await list(root, '', files);
      return files.sort();
    }),
    tool('readFile', 'Lee el texto actual de un archivo del ejercicio.', { path: string('string') },
      async ({ path }) => (await read(await pathFor(path))).text),
    tool('applyPatch', 'Reemplaza una única coincidencia exacta de before por after. Para crear un archivo nuevo, usá before: null.', {
      path: string('string'), before: { type: ['string', 'null'] }, after: string('string'),
    }, async ({ path, before, after }) => {
      if (typeof after !== 'string' || (before !== null && (typeof before !== 'string' || !before))) {
        throw Error('Parche inválido.');
      }
      const target = await pathFor(path);
      if (before === null) {
        if (Buffer.byteLength(after) > maxBytes) throw Error('Archivo demasiado grande.');
        await writeFile(target, after, { flag: 'wx' });
        return { path, created: true };
      }
      const { text, mode } = await read(target);
      const start = text.indexOf(before);
      if (start < 0 || text.indexOf(before, start + 1) >= 0) {
        throw Error('El texto esperado debe aparecer exactamente una vez. Volvé a leer el archivo.');
      }
      const updated = text.slice(0, start) + after + text.slice(start + before.length);
      if (Buffer.byteLength(updated) > maxBytes) throw Error('Archivo demasiado grande.');
      const temporary = join(dirname(target), '.wollokia-' + randomUUID());
      try {
        await writeFile(temporary, updated, { flag: 'wx', mode });
        if ((await read(target)).text !== text) throw Error('El archivo cambió. Volvé a leerlo.');
        await rename(temporary, target);
      } finally {
        await rm(temporary, { force: true });
      }
      return { path, changed: updated !== text };
    }),
  ];
}
