import React, { useEffect, useRef, useState } from 'react';
import { createHighlighterCore } from 'shiki/core';
import { createOnigurumaEngine } from 'shiki/engine/oniguruma';
import mermaidLanguage from 'shiki/langs/mermaid';
import dark from '@shikijs/themes/github-dark';
import light from '@shikijs/themes/github-light';
import { wollokLanguage } from 'shiki-lang-wollok';

let highlighter;
function loadHighlighter() {
  highlighter ??= createHighlighterCore({
    themes: [light, dark],
    langs: [wollokLanguage, mermaidLanguage],
    engine: createOnigurumaEngine(import('shiki/wasm')),
  });
  return highlighter;
}

function useHighlightedLines(text, language) {
  const [highlight, setHighlight] = useState(null);
  useEffect(() => {
    let current = true;
    loadHighlighter().then(engine => {
      if (current) setHighlight({
        text,
        language,
        lines: engine.codeToTokensWithThemes(text, {
          lang: language, themes: { light: 'github-light', dark: 'github-dark' },
        }),
      });
    }).catch(() => {});
    return () => { current = false; };
  }, [text, language]);
  return highlight?.text === text && highlight.language === language ? highlight.lines : text.split('\n').map(content => [{ content }]);
}

function SourceTokens({ line }) {
  return line.map(({ content, variants }, index) => (
    <span className="source-token" key={index} style={{
      '--token-light': variants?.light?.color, '--token-dark': variants?.dark?.color,
    }}>{content}</span>
  ));
}

export function InlineCode({ text }) {
  const lines = useHighlightedLines(text, 'wollok');
  return <code className="inline-code">{lines.map((line, index) => (
    <React.Fragment key={index}>{index > 0 && '\n'}<SourceTokens line={line} /></React.Fragment>
  ))}</code>;
}

export function CodeView({ text, file, language = 'wollok', lineNumbers = true, target }) {
  const lines = useHighlightedLines(text, language);
  const destination = useRef(null);
  const targetLine = target?.file === file ? target.line : undefined;
  useEffect(() => {
    if (targetLine) destination.current?.scrollIntoView({ block: 'center' });
  }, [target, targetLine]);

  return (
    <pre className={lineNumbers ? 'source' : 'source source-snippet'} aria-label={file}><code>
      {lines.map((line, number) => (
        <span className={targetLine === number + 1 ? 'source-line source-target' : 'source-line'} key={number}
          ref={targetLine === number + 1 ? destination : undefined}>
          {lineNumbers && <span className="line-number" aria-hidden="true">{number + 1}</span>}
          <span><SourceTokens line={line} /></span>
          {'\n'}
        </span>
      ))}
    </code></pre>
  );
}
