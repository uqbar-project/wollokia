import React from 'react';
import Markdown from 'react-markdown';
import { CodeView, InlineCode } from './CodeView.jsx';
import { MermaidDiagram } from './MermaidDiagram.jsx';

function MarkdownBlock({ children, streaming }) {
  const code = React.isValidElement(children) && (children.type === 'code' || children.type === MarkdownInlineCode) ? children.props : null;
  const language = code?.className?.match(/\blanguage-([\w-]+)/)?.[1]?.toLowerCase();
  if (typeof code?.children !== 'string') return <pre>{children}</pre>;
  const plainBlock = <pre><code className={code.className}>{code.children}</code></pre>;
  const source = code.children.replace(/\n$/, '');
  if (language === 'mermaid' || (!language && /^\s*(?:classDiagram|sequenceDiagram|stateDiagram(?:-v2)?|flowchart|graph\s+(?:TB|TD|BT|RL|LR))\b/.test(source))) {
    return streaming ? plainBlock : <MermaidDiagram source={source} />;
  }
  if (language && !['wollok', 'wlk', 'wtest', 'wpgm'].includes(language)) return plainBlock;
  return <CodeView file="Bloque de código Wollok" text={source} lineNumbers={false} />;
}

function MarkdownInlineCode({ children }) {
  return typeof children === 'string' ? <InlineCode text={children} /> : <code>{children}</code>;
}

const markdownComponents = { pre: MarkdownBlock };
const streamingComponents = { pre: props => <MarkdownBlock {...props} streaming /> };

const assistantComponents = { ...markdownComponents, code: MarkdownInlineCode };
const streamingAssistantComponents = { ...streamingComponents, code: MarkdownInlineCode };

export function MarkdownContent({ children, streaming, highlightInline }) {
  const components = highlightInline
    ? (streaming ? streamingAssistantComponents : assistantComponents)
    : (streaming ? streamingComponents : markdownComponents);
  return <Markdown skipHtml disallowedElements={['img']} components={components}>{children}</Markdown>;
}
