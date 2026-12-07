import React from 'react';
import { MarkdownContent } from './MarkdownContent.jsx';

export function AssistantReply({ text, canCollapse, streaming }) {
  const recap = canCollapse && text.match(
    /^(?:#{1,6}\s+)?(?:\*\*)?preguntas y respuestas[^\n]{0,100}:\s*(?:\*\*)?\s*\n((?:\s*[-*+]\s+[^\n]+(?:\n[ \t]+[^\n]+)*\n*)+)/i
  );
  const inline = canCollapse && !recap && text.match(
    /^\s*pregunta(?: \([^\n)]*\))?:\s*[^\n]+?\s+respuesta(?: del estudiante)?:\s*[^\n]+?(?:[.!?](?=\s+[A-ZÁÉÍÓÚÑ])|(?=\n|$))/i
  );
  const collapsed = recap || inline;
  const markdown = content => <MarkdownContent streaming={streaming} highlightInline>{content}</MarkdownContent>;
  return collapsed ? <>
    <details className="question-recap">
      <summary>Preguntas y respuestas del turno</summary>
      {markdown((recap?.[1] ?? inline[0]).trim())}
    </details>
    {markdown(text.slice(collapsed[0].length).trimStart())}
  </> : markdown(text);
}
