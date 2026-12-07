export function openCodeModel(selection = 'opencode/big-pickle') {
  const match = /^([\w.-]+)\/([\w.:/-]+)$/.exec(selection);
  if (!match) throw new Error('Indicá el modelo como proveedor/modelo.');
  const [, providerID, modelID] = match;
  return { providerID, modelID };
}
