import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, Mic, Square } from 'lucide-react';

function releaseRecognition(active) {
  const recognition = active.current;
  if (!recognition) return;
  active.current = null;
  recognition.onresult = recognition.onerror = recognition.onend = null;
  recognition.abort();
}

function useSpeechInput(value, onChange, maxLength) {
  const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
  const active = useRef(null);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => releaseRecognition(active), []);

  function toggle() {
    if (active.current) {
      active.current.stop();
      return;
    }
    if (!Recognition) return;
    setError('');
    try {
      const recognition = new Recognition();
      active.current = recognition;
      recognition.lang = 'es-AR';
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      const prefix = value.trimEnd();
      let receivedText = false;
      recognition.onresult = event => {
        if (active.current !== recognition) return;
        const transcript = Array.from(event.results, result => result[0]?.transcript ?? '').join(' ').trim();
        receivedText ||= Boolean(transcript);
        if (transcript) onChange([prefix, transcript].filter(Boolean).join(' ').slice(0, maxLength));
      };
      recognition.onerror = event => {
        if (active.current !== recognition) return;
        setError(({
          'not-allowed': 'Dale permiso al micrófono desde el navegador para dictar.',
          'service-not-allowed': 'El navegador no permite el servicio de dictado.',
          'no-speech': 'No se detectó voz. Podés volver a intentar.',
          'audio-capture': 'No se encontró un micrófono.',
        })[event.error] ?? 'El dictado no está disponible. Podés seguir escribiendo.');
        releaseRecognition(active);
        setListening(false);
      };
      recognition.onend = () => {
        if (active.current !== recognition) return;
        active.current = null;
        setListening(false);
        if (!receivedText) setError('El dictado terminó sin reconocer voz.');
      };
      setListening(true);
      recognition.start();
    } catch {
      releaseRecognition(active);
      setListening(false);
      setError('No se pudo iniciar el dictado. Podés seguir escribiendo.');
    }
  }
  return { supported: Boolean(Recognition), listening, error, toggle };
}

function submitOnShortcut(event) {
  if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) ||
      event.nativeEvent.isComposing || event.defaultPrevented) return;
  event.preventDefault();
  if (event.repeat) return;
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  if (button && !button.disabled) form.requestSubmit(button);
}

export function Composer({ replying, value, onChange, onSubmit, disabled, contextIndicator }) {
  const maxLength = replying ? 500 : 8000;
  const field = replying ? 'answer' : 'message';
  const speech = useSpeechInput(value, onChange, maxLength);
  const micLabel = !speech.supported ? 'Dictado no disponible en este navegador' :
    speech.listening ? 'Detener dictado' : 'Dictar con el micrófono';
  const sendLabel = replying ? 'Enviar respuesta' : 'Enviar mensaje';

  return (
    <div className="composer">
      <form noValidate onKeyDown={submitOnShortcut} onSubmit={event => {
        event.preventDefault();
        if (!disabled && !speech.listening && value.trim()) onSubmit(event);
      }}>
        <label className="sr-only" htmlFor={field}>{replying ? 'Respuesta' : 'Mensaje'}</label>
        <textarea id={field} rows={2} placeholder={replying ? 'Escribí tu respuesta…' : 'Escribí un mensaje…'}
          aria-describedby={replying ? 'pending-question' : undefined}
          value={value} onChange={event => onChange(event.target.value)} maxLength={maxLength}
          readOnly={speech.listening} required />
        <div className="composer-actions">
          {contextIndicator}
          <button className="dictate" type="button" aria-label={micLabel} title={micLabel}
            aria-pressed={speech.listening} disabled={!speech.supported || (disabled && !speech.listening)}
            onClick={speech.toggle}>
            {speech.listening ? <Square aria-hidden="true" size={17} /> : <Mic aria-hidden="true" size={18} />}
          </button>
          <button className="send" type="submit" aria-label={sendLabel} title={`${sendLabel} (⌘+Enter)`}
            aria-keyshortcuts="Meta+Enter Control+Enter" disabled={disabled || speech.listening || !value.trim()}>
            <ArrowUp aria-hidden="true" size={19} />
          </button>
        </div>
      </form>
      {speech.listening && <p className="dictation-feedback" role="status">Escuchando…</p>}
      {speech.error && <p className="dictation-feedback" role="alert">{speech.error}</p>}
    </div>
  );
}
