import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

const clock = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit' });
const dateTime = new Intl.DateTimeFormat('es-AR', { dateStyle: 'medium', timeStyle: 'short' });

const tokens = new Intl.NumberFormat('es-AR');

export function ReplyActions({ message, usage }) {
  const [status, setStatus] = useState('');
  const date = message.createdAt ? new Date(message.createdAt) : null;
  const counts = usage && [
    usage.inputTokens == null ? null : tokens.format(usage.inputTokens) + ' entrada',
    usage.outputTokens == null ? null : tokens.format(usage.outputTokens) + ' salida',
  ].filter(Boolean).join(' · ');

  async function copy() {
    try {
      await navigator.clipboard.writeText(message.text);
      setStatus('Copiado');
    } catch {
      setStatus('No se pudo copiar');
    }
  }

  return <footer className="reply-actions" onMouseLeave={() => setStatus('')}>
    <button type="button" aria-label="Copiar respuesta" onClick={copy} onBlur={() => setStatus('')}>
      {status === 'Copiado' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
    </button>
    {date && <time dateTime={message.createdAt} title={dateTime.format(date)}>{clock.format(date)}</time>}
    {counts && <span aria-label={'Tokens del turno: ' + counts}>Tokens del turno · {counts}</span>}
    <span role="status">{status}</span>
  </footer>;
}
