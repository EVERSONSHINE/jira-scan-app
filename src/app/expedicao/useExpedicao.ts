'use client';
import { useEffect, useRef, useState } from 'react';
import { expedicaoView, type ExpedicaoData } from '@/lib/expedicao';
import { marcarSucesso } from '@/lib/autoreload';

const POLL_MS = 15_000;

export interface ExpedicaoState {
  data: ExpedicaoData | null;
  errorAt: string | null;
  updatedAt: string;
  quadroExpedido: string | null;
}

/** Polling de /api/expedicao. Compartilhado por /expedicao e /painel. */
export function useExpedicao(): ExpedicaoState {
  const [data, setData] = useState<ExpedicaoData | null>(null);
  const [errorAt, setErrorAt] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string>('');
  const [quadroExpedido, setQuadroExpedido] = useState<string | null>(null);
  const ultimaSaida = useRef<number | null>(null);

  // A primeira resposta estabelece a referência, inclusive quando a fila está vazia.
  useEffect(() => {
    if (!data) return;
    const instante = Date.parse(data.expeditedAt ?? '');
    const anterior = ultimaSaida.current;
    if (data.idle) {
      ultimaSaida.current ??= 0;
      return;
    }
    if (!data.subtask || !Number.isFinite(instante)) return;
    ultimaSaida.current = Math.max(anterior ?? 0, instante);
    if (anterior === null || instante <= anterior || expedicaoView(data).showIdle) return;
    setQuadroExpedido(data.subtask.key);
  }, [data]);

  useEffect(() => {
    if (!quadroExpedido) return;
    // Encerra após a confirmação visual, antes do SVG reiniciar aos 8 s.
    const timer = setTimeout(() => setQuadroExpedido(null), 7100);
    return () => clearTimeout(timer);
  }, [quadroExpedido]);

  const inFlight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();

    const tick = async () => {
      if (inFlight.current || document.hidden) return;
      inFlight.current = true;
      try {
        const res = await fetch('/api/expedicao', { signal: controller.signal });
        const json = await res.json().catch(() => null);
        if (!res.ok || json?.error) throw new Error(json?.error ?? `HTTP ${res.status}`);
        setData(json);
        setErrorAt(null);
        marcarSucesso();
        setUpdatedAt(new Date().toLocaleTimeString('pt-BR'));
      } catch (e) {
        if (!(e instanceof DOMException && e.name === 'AbortError')) {
          const msg = e instanceof Error ? e.message : String(e);
          setErrorAt(`${msg.slice(0, 60)} · ${new Date().toLocaleTimeString('pt-BR')}`);
        }
      } finally {
        inFlight.current = false;
      }
    };

    tick();
    const id = setInterval(tick, POLL_MS);
    return () => { clearInterval(id); controller.abort(); };
  }, []);

  return { data, errorAt, updatedAt, quadroExpedido };
}

