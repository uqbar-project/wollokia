import React, { useEffect, useId, useState } from 'react';

const formatTokens = new Intl.NumberFormat('es-AR');

export function ModelContext({ invoke, revision, questionId }) {
  const tooltipId = useId();
  const [usage, setUsage] = useState(null);
  useEffect(() => {
    let current = true;
    invoke('readUsage', {}).then(
      value => { if (current) setUsage(value); },
      () => { if (current) setUsage(null); },
    );
    return () => { current = false; };
  }, [invoke, revision, questionId]);

  const context = usage?.context;
  if (!context) return null;
  const { usedTokens, limitTokens } = context;
  const used = usedTokens === null ? null : formatTokens.format(usedTokens);
  const limit = limitTokens === null ? null : formatTokens.format(limitTokens);
  const fill = used !== null && limit !== null ? 100 * usedTokens / limitTokens : null;
  const description = fill !== null
    ? `${used} de ${limit} tokens`
    : used !== null ? `${used} tokens usados` : `${limit} tokens de capacidad`;

  return <div className="model-context">
    <span className="context-ring" tabIndex={0} role="img" aria-label="Ocupación del contexto"
      aria-describedby={tooltipId}>
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden="true">
        <circle className="context-track" cx="12" cy="12" r="8.5" strokeWidth="2.5" />
        {fill > 0 && <circle cx="12" cy="12" r="8.5" pathLength="100" stroke="currentColor"
          strokeWidth="2.5" strokeLinecap="round" strokeDasharray={`${Math.min(fill, 100)} 100`}
          transform="rotate(-90 12 12)" />}
      </svg>
    </span>
    <div id={tooltipId} className="context-tooltip" role="tooltip">
      <div className="context-tooltip-heading">
        <strong>Contexto</strong>
        {fill !== null && <span>{Math.round(fill)}%</span>}
      </div>
      <div>{description}</div>
      <div className="context-model">{usage.provider}/{usage.model}</div>
    </div>
  </div>;
}
