export function deepSeekModel(apiKey, model = 'deepseek-flash') {
  return async function infer(messages, { tool, tools = tool ? [tool] : [], toolChoice = 'required', onText = () => {} } = {}) {
    const response = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(45_000),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({
        model, messages, thinking: { type: 'disabled' }, temperature: 0, max_tokens: 4096,
        stream: true, stream_options: { include_usage: true },
        ...(tools.length && { tools, tool_choice: tool && toolChoice === 'required'
          ? { type: 'function', function: { name: tool.function.name } } : toolChoice }),
      }),
    });
    if (!response.ok || !response.body) throw new Error('DeepSeek HTTP ' + response.status);
    let buffer = '';
    let text = '';
    const calls = [];
    let totals;
    for await (const bytes of response.body.pipeThrough(new TextDecoderStream())) {
      buffer += bytes;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith('data: ') || line === 'data: [DONE]') continue;
        const event = JSON.parse(line.slice(6));
        totals = event.usage ?? totals;
        const delta = event.choices?.[0]?.delta;
        if (delta?.content) {
          text += delta.content;
          onText(delta.content);
        }
        for (const part of delta?.tool_calls ?? []) {
          const call = calls[part.index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } };
          call.id += part.id ?? '';
          call.function.name += part.function?.name ?? '';
          call.function.arguments += part.function?.arguments ?? '';
        }
      }
    }
    if (tool && (calls.length || toolChoice === 'required') && calls[0]?.function.name !== tool.function.name) throw new Error('La herramienta esperada no fue invocada.');
    const usage = totals && {
      provider: 'deepseek', model,
      inputTokens: totals.prompt_tokens, outputTokens: totals.completion_tokens, totalTokens: totals.total_tokens,
    };
    return { message: { role: 'assistant', content: text || null, ...(calls.length > 0 && { tool_calls: calls }) }, usage };
  };
}
