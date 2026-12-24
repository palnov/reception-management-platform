'use client';

import { useEffect, useRef } from 'react';

const FALLBACK_SYNC_MS = 30000;
const BASE_RECONNECT_MS = 3000;
const MAX_RECONNECT_MS = 30000;

type ScheduleRealtimeOptions = {
  monthKey: string;
  onMonthChanged: () => void;
};

export function useScheduleRealtime({ monthKey, onMonthChanged }: ScheduleRealtimeOptions) {
  const callbackRef = useRef(onMonthChanged);
  const monthKeyRef = useRef(monthKey);

  useEffect(() => {
    callbackRef.current = onMonthChanged;
  }, [onMonthChanged]);

  useEffect(() => {
    monthKeyRef.current = monthKey;
  }, [monthKey]);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let fallbackTimer: number | null = null;
    let disposed = false;
    let connectedOnce = false;
    let reconnectAttempt = 0;
    const realtimeUrl = process.env.NEXT_PUBLIC_REALTIME_URL;

    const refresh = () => callbackRef.current();

    const startFallback = (reason: string) => {
      if (disposed) return;
      if (fallbackTimer === null) {
        console.warn(`[SCHEDULE_REALTIME] Fallback polling enabled (${reason}).`);
        fallbackTimer = window.setInterval(refresh, FALLBACK_SYNC_MS);
      }
    };

    const stopFallback = () => {
      if (fallbackTimer !== null) {
        window.clearInterval(fallbackTimer);
        fallbackTimer = null;
      }
    };

    const connect = () => {
      if (disposed) return;
      if (!realtimeUrl || typeof window.WebSocket === 'undefined') {
        if (!realtimeUrl) {
          console.warn('[SCHEDULE_REALTIME] WebSocket URL is not configured; using fallback polling.');
          startFallback('WebSocket URL is not configured');
        } else {
          startFallback('WebSocket is not supported by this browser');
        }
        return;
      }

      console.info(`[SCHEDULE_REALTIME] Connecting to realtime URL: ${realtimeUrl}`);
      startFallback('waiting for WebSocket connection');
      const currentSocket = new WebSocket(realtimeUrl);
      socket = currentSocket;
      currentSocket.onopen = () => {
        if (disposed) {
          currentSocket.close();
          return;
        }
        reconnectAttempt = 0;
        stopFallback();
        if (connectedOnce) refresh();
        connectedOnce = true;
        console.info('[SCHEDULE_REALTIME] WebSocket connected.');
      };
      currentSocket.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data);
          if (message.type === 'schedule.changed' && message.month === monthKeyRef.current) {
            refresh();
          }
        } catch {
          // Ignore malformed realtime messages.
        }
      };
      currentSocket.onerror = () => {
        console.error(`[SCHEDULE_REALTIME] WebSocket connection error for ${realtimeUrl}.`);
        currentSocket.close();
      };
      currentSocket.onclose = (event) => {
        if (socket === currentSocket) socket = null;
        if (disposed) return;

        console.warn(`[SCHEDULE_REALTIME] WebSocket disconnected (${event.code}); using fallback until reconnect.`);
        startFallback('WebSocket disconnected');
        if (reconnectTimer === null) {
          const delay = Math.min(MAX_RECONNECT_MS, BASE_RECONNECT_MS * Math.pow(2, reconnectAttempt));
          reconnectAttempt += 1;
          reconnectTimer = window.setTimeout(() => {
            reconnectTimer = null;
            connect();
          }, delay);
        }
      };
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        refresh();
        if (!socket || socket.readyState === WebSocket.CLOSED) connect();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    connect();

    return () => {
      disposed = true;
      stopFallback();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
      socket?.close();
    };
  }, []);

  return null;
}
