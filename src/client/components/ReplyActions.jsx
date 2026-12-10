import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

const clock = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit' });
const dateTime = new Intl.DateTimeFormat('es-AR', { dateStyle: 'medium', timeStyle: 'short' });

export function ReplyActions({ message }) {
  const [status, setStatus] = useState('');
  const date = message.createdAt ? new Date(message.createdAt) : null;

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
    <span role="status">{status}</span>
  </footer>;
}
