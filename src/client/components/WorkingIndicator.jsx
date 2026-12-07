import React, { useEffect, useState } from 'react';
import { Bird, Brain, CodeXml, Send, Shapes } from 'lucide-react';

function Viking() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true">
      <path d="M6 11a6 6 0 0 1 12 0M5 11h14M6 9C3 9 2 7 2 4l5 3m11 2c3 0 4-2 4-5l-5 3M7 11v4a5 5 0 0 0 10 0v-4M10 14h.01M14 14h.01M11 17h2" />
    </svg>
  );
}

const phrases = [
  { text: 'Wollokeando', Icon: CodeXml },
  { text: 'Lombardizando', Icon: Viking },
  { text: 'Mandando mensajes', Icon: Send },
  { text: 'Buscando el polimorfismo', Icon: Shapes },
  { text: 'Hablando con Pepita', Icon: Bird },
  { text: 'Pensando el próximo paso', Icon: Brain },
];

export function WorkingIndicator() {
  const [index, setIndex] = useState(() => Math.floor(Math.random() * phrases.length));
  useEffect(() => {
    const timer = setInterval(() => {
      const offset = 1 + Math.floor(Math.random() * (phrases.length - 1));
      setIndex(current => (current + offset) % phrases.length);
    }, 6500);
    return () => clearInterval(timer);
  }, []);

  const { text, Icon } = phrases[index];
  return (
    <p role="status" className="activity">
      <Icon size={16} aria-hidden="true" />
      <span className="activity-text">{text}…</span>
    </p>
  );
}
