import React, { useEffect, useState } from 'react';
import { CodeView } from './CodeView.jsx';

let renderer;
let diagramId = 0;

function loadMermaid() {
  renderer ??= import('mermaid').then(({ default: mermaid }) => {
    const styles = getComputedStyle(document.documentElement);
    const color = name => styles.getPropertyValue(name).trim();
    const border = color('--diagram-border');
    const heading = color('--diagram-heading');
    const text = color('--ink');
    const panel = color('--pane');
    const node = color('--tint');
    const mono = 'ui-monospace, SFMono-Regular, Menlo, monospace';
    const sans = 'system-ui, sans-serif';
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      htmlLabels: false,
      theme: 'base',
      themeVariables: {
        darkMode: matchMedia('(prefers-color-scheme: dark)').matches,
        fontFamily: mono,
        fontSize: '13px',
        background: panel,
        primaryColor: node,
        mainBkg: node,
        primaryBorderColor: border,
        primaryTextColor: text,
        secondaryColor: panel,
        tertiaryColor: panel,
        tertiaryTextColor: text,
        textColor: text,
        lineColor: border,
        nodeBorder: border,
        classText: text,
        labelColor: text,
        edgeLabelBackground: panel,
        actorBkg: node,
        actorBorder: border,
        actorTextColor: heading,
        actorLineColor: color('--muted'),
        signalColor: text,
        signalTextColor: text,
        noteBkgColor: node,
        noteBorderColor: border,
        noteTextColor: text,
      },
      class: { hideEmptyMembersBox: true },
      sequence: {
        wrap: true,
        wrapPadding: 14,
        width: 188,
        height: 46,
        noteMargin: 12,
        actorFontFamily: sans,
        actorFontSize: 13,
        actorFontWeight: 600,
        noteFontFamily: sans,
        noteFontSize: 13,
        messageFontFamily: mono,
        messageFontSize: 13,
        mirrorActors: false,
      },
      themeCSS: `
        rect.actor, rect.note { rx: 9px; ry: 9px; }
        text.actor, text.actor tspan, .noteText, .noteText tspan {
          font-family: ${sans};
          font-size: 13px;
        }
        .messageText, .messageText tspan { font-family: ${mono}; font-size: 13px; }
        .node > rect, g.stateGroup > rect, .cluster > rect { rx: 7px; ry: 7px; }
        .node .label-group text { fill: ${heading}; font-weight: 600; }
        .node .members-group text, .node .methods-group text { fill: ${color('--muted')}; }
        .node .divider, .node .divider path { opacity: 0.65; }
      `,
    });
    return mermaid;
  });
  return renderer;
}

function roundClassOutlines(image) {
  const outlines = image.querySelectorAll('.node:has(> .label-group) > g.outer-path');
  if (!outlines.length) return;
  const ns = image.namespaceURI;
  const measure = document.createElementNS(ns, 'svg');
  measure.style.cssText = 'position:absolute;width:0;height:0;visibility:hidden';
  measure.setAttribute('aria-hidden', 'true');
  document.body.append(measure);
  try {
    for (const outline of outlines) {
      const path = outline.querySelector('path[d]');
      if (!path) continue;
      // Measure only the path geometry. The generated document stays detached.
      const sample = document.createElementNS(ns, 'path');
      sample.setAttribute('d', path.getAttribute('d'));
      measure.replaceChildren(sample);
      const { x, y, width, height } = sample.getBBox();
      if (!(width > 0 && height > 0)) continue;
      const rect = image.ownerDocument.createElementNS(ns, 'rect');
      for (const [key, value] of Object.entries({ x, y, width, height, rx: 9, ry: 9 })) {
        rect.setAttribute(key, String(value));
      }
      rect.setAttribute('class', outline.getAttribute('class'));
      outline.replaceWith(rect);
    }
  } finally {
    measure.remove();
  }
}

export function MermaidDiagram({ source }) {
  const [showCode, setShowCode] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    let cancelled = false;
    let url;
    const render = async () => {
      try {
        const mermaid = await loadMermaid();
        if (cancelled) return;
        const { svg } = await mermaid.render(`wollokia-mermaid-${++diagramId}`, source);
        if (cancelled) return;
        const image = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
        roundClassOutlines(image);
        const width = Math.ceil(image.viewBox.baseVal.width);
        // Render as an image so the generated SVG stays outside the interactive document.
        url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(image)], { type: 'image/svg+xml' }));
        setResult({ source, url, width });
      } catch {
        if (!cancelled) setResult({ source, error: true });
      }
    };
    void render();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [source]);

  const current = result?.source === source ? result : null;
  const code = <CodeView file="Código Mermaid" language="mermaid" text={source} lineNumbers={false} />;
  if (!current?.url) return <>
    {current?.error && <p className="muted">No se pudo dibujar el diagrama Mermaid.</p>}
    {code}
  </>;

  return <figure className="mermaid-diagram">
    <div className="mermaid-modes" role="group" aria-label="Vista Mermaid">
      <button type="button" aria-pressed={!showCode} onClick={() => setShowCode(false)}>Diagrama</button>
      <button type="button" aria-pressed={showCode} onClick={() => setShowCode(true)}>Código</button>
    </div>
    {showCode ? code : <img src={current.url} width={current.width || undefined} alt="Diagrama Mermaid" />}
  </figure>;
}
