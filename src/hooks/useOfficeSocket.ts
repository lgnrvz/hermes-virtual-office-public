import { useEffect, useRef, useState } from 'react';
import type { OfficeSnapshot, WsServerMessage } from '../types/hermes';

const EMPTY_SNAPSHOT: OfficeSnapshot = {
  hermesConnected: false,
  lastHermesEventAt: null,
  agents: [],
  metrics: {
    activeCount: 0,
    workingCount: 0,
    idleCount: 0,
    errorCount: 0,
    completedCount: 0,
    activeModels: [],
  },
  roster: [],
  activeTasks: [],
  taskHistory: [],
  totals: { running: 0, tasks: 0, history: 0, tokens: 0, cost: null },
  usdPhp: null,
  mainChatActive: false,
  mainChatLastAt: null,
  mainChatWindow: 150,
  bossBusy: false,
  now: 0,
};

export function useOfficeSocket() {
  const [snapshot, setSnapshot] = useState<OfficeSnapshot>(EMPTY_SNAPSHOT);
  const [wsConnected, setWsConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const norm = (data: OfficeSnapshot | null | undefined): OfficeSnapshot | null => {
    if (!data || typeof data !== 'object') return null;
    return { ...EMPTY_SNAPSHOT, ...data };
  };

  useEffect(() => {
    let active = true;

    const connect = () => {
      if (!active) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        if (active) setWsConnected(true);
      };

      ws.onmessage = (evt) => {
        if (!active) return;
        try {
          const msg = JSON.parse(evt.data) as WsServerMessage;
          if (msg.type === 'snapshot') {
            const s = norm(msg.payload);
            if (s) setSnapshot(s);
          } else if (msg.type === 'event') {
            const s = norm(msg.payload.snapshot);
            if (s) setSnapshot(s);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setWsConnected(false);
        reconnectTimer.current = setTimeout(connect, 1800);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    // Fetch initial snapshot over HTTP as fast fallback
    fetch('/api/hermes/state')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: OfficeSnapshot | null) => {
        const s = norm(data);
        if (active && s) setSnapshot(s);
      })
      .catch(() => {});

    connect();

    return () => {
      active = false;
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      if (wsRef.current) wsRef.current.close();
    };
  }, []);

  return { snapshot, wsConnected };
}
