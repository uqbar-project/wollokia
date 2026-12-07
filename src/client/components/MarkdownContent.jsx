import React from 'react';
import Markdown from 'react-markdown';
import { CodeView } from './CodeView.jsx';
import { MermaidDiagram } from './MermaidDiagram.jsx';

function MarkdownBlock({ children, streaming }) {
  const code = React.isValidElement(children) && children.type === 'code' ? children.props : null;
  const language = code?.className?.match(/\blanguage-([\w-]+)/)?.[1]?.toLowerCase();
  if (typeof code?.children !== 'string') return <pre>{children}</pre>;
  const source = code.children.replace(/\n$/, '');
  if (language === 'mermaid' || (!language && /^\s*(?:classDiagram|sequenceDiagram|stateDiagram(?:-v2)?|flowchart|graph\s+(?:TB|TD|BT|RL|LR))\b/.test(source))) {
    return streaming ? <pre>{children}</pre> : <MermaidDiagram source={source} />;
  }
  if (language && !['wollok', 'wlk', 'wtest', 'wpgm'].includes(language)) return <pre>{children}</pre>;
  return <CodeView file="Bloque de código Wollok" text={source} lineNumbers={false} />;
}

const markdownComponents = { pre: MarkdownBlock };
const streamingComponents = { pre: props => <MarkdownBlock {...props} streaming /> };

export function MarkdownContent({ children, streaming }) {
  return <Markdown skipHtml disallowedElements={['img']} components={streaming ? streamingComponents : markdownComponents}>{children}</Markdown>;
}
