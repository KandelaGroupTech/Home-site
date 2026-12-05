import React, { forwardRef, useEffect, useId, useImperativeHandle, useRef } from 'react';

type TurnstileRenderOptions = {
  sitekey: string;
  theme?: 'light' | 'dark' | 'auto';
  appearance?: 'always' | 'execute' | 'interaction-only';
  callback?: (token: string) => void;
  'error-callback'?: () => void;
  'expired-callback'?: () => void;
};

type TurnstileApi = {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export type ContactGuardsHandle = {
  reset: () => void;
};

type Props = {
  active: boolean;
  honeypot: string;
  onHoneypot: (value: string) => void;
  onToken: (token: string) => void;
  theme?: 'light' | 'dark' | 'auto';
};

const SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY || '').trim();

let turnstileLoader: Promise<void> | null = null;

function loadTurnstile(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (turnstileLoader) return turnstileLoader;
  turnstileLoader = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      turnstileLoader = null;
      reject(new Error('Turnstile failed to load'));
    };
    document.head.appendChild(script);
  });
  return turnstileLoader;
}

export function turnstileEnabled(): boolean {
  return SITE_KEY.length > 0;
}

/** Reads the honeypot from React state and from the DOM, in case a bot set the input without an event. */
export function readHoneypot(form: HTMLFormElement, stateValue: string): string {
  const field = form.elements.namedItem('kdg_hp');
  const domValue = field instanceof HTMLInputElement ? field.value : '';
  return stateValue.trim() || domValue.trim();
}

/**
 * Honeypot plus a managed Turnstile widget. The widget stays invisible unless
 * Cloudflare asks for a click. Both values are checked again on the server.
 */
export const ContactGuards = forwardRef<ContactGuardsHandle, Props>(function ContactGuards(
  { active, honeypot, onHoneypot, onToken, theme = 'auto' },
  ref,
) {
  const honeypotId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | undefined>(undefined);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  useImperativeHandle(ref, () => ({
    reset() {
      onTokenRef.current('');
      if (widgetIdRef.current) window.turnstile?.reset(widgetIdRef.current);
    },
  }));

  useEffect(() => {
    if (!active || !SITE_KEY) return undefined;
    let cancelled = false;
    onTokenRef.current('');

    loadTurnstile()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: SITE_KEY,
          theme,
          appearance: 'interaction-only',
          callback: (token) => onTokenRef.current(token),
          'expired-callback': () => {
            onTokenRef.current('');
            if (widgetIdRef.current) window.turnstile?.reset(widgetIdRef.current);
          },
          'error-callback': () => onTokenRef.current(''),
        });
      })
      .catch(() => {
        if (!cancelled) onTokenRef.current('');
      });

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = undefined;
      }
    };
  }, [active, theme]);

  return (
    <>
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: 'hidden',
          clipPath: 'inset(50%)',
          whiteSpace: 'nowrap',
          border: 0,
        }}
      >
        <label htmlFor={honeypotId}>Leave this field blank</label>
        <input
          id={honeypotId}
          name="kdg_hp"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={honeypot}
          onChange={(event) => onHoneypot(event.target.value)}
          data-1p-ignore="true"
          data-lpignore="true"
        />
      </div>
      {SITE_KEY ? <div ref={containerRef} /> : null}
    </>
  );
});
