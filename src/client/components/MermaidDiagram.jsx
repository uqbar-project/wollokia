import React, { useEffect, useState } from 'react';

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
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      htmlLabels: false,
      theme: 'base',
      themeVariables: {
        darkMode: matchMedia('(prefers-color-scheme: dark)').matches,
        fontFamily: 'system-ui, sans-serif',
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
      },
      class: { hideEmptyMembersBox: true },
      themeCSS: `
        .node > rect, g.stateGroup > rect, .cluster > rect { rx: 7px; ry: 7px; }
        .node > g.outer-path { clip-path: inset(0 round 7px) fill-box; }
        .node .outer-path path { stroke-linejoin: round; }
        .node .label-group text { fill: ${heading}; font-weight: 700; }
        .node .divider, .node .divider path { opacity: 0.65; }
      `,
    });
    return mermaid;
  });
  return renderer;
}

export function MermaidDiagram({ source }) {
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
        const width = Math.ceil(image.viewBox.baseVal.width);
        // Render as an image so the generated SVG stays outside the interactive document.
        url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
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
  const code = <pre><code>{source}</code></pre>;
  if (!current?.url) return <>
    {current?.error && <p className="muted">No se pudo dibujar el diagrama Mermaid.</p>}
    {code}
  </>;

  return <figure className="mermaid-diagram">
    <img src={current.url} width={current.width || undefined} alt="Diagrama Mermaid" />
    <details>
      <summary>Ver código Mermaid</summary>
      {code}
    </details>
  </figure>;
}
