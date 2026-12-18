// src/lib/services/syncClient.ts
// WebSocket synchronization client for player portal & companion displays
// Features exponential backoff, heartbeat pings, and mobile screen wake resynchronization.

import type { VttToken } from '$lib/stores/tokenStore.svelte';
import type { ChatMessage } from '$lib/services/chatCommandService';

class SyncClient {
  private ws: WebSocket | null = null;
  public isConnected = false;

  private retryCount = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private isManuallyClosed = false;
  private isOfflinePaused = false;
  private readonly maxOfflineRetries = 5;

  private lastHostname = 'localhost';
  private lastPort: number | undefined = undefined;
  private lastPin: string | undefined = undefined;
  private listenersAttached = false;

  connect(hostname = 'localhost', port?: number, pin?: string) {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;

    this.lastHostname = hostname;
    this.lastPort = port;
    if (pin !== undefined) {
      this.lastPin = pin;
    }
    this.isManuallyClosed = false;
    this.isOfflinePaused = false;
    this.retryCount = 0;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.ws) {
      this.disconnect(false);
    }

    this.attachWakeListeners();
    this.openSocket();
  }

  private openSocket() {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
    if (this.isManuallyClosed || this.isOfflinePaused) return;

    try {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const targetHost = (this.lastHostname && this.lastPort) ? `${this.lastHostname}:${this.lastPort}` : window.location.host;
      const params = new URLSearchParams({ role: 'player' });
      if (this.lastPin) {
        params.set('pin', this.lastPin);
      }
      const url = `${protocol}//${targetHost}/ws?${params.toString()}`;

      this.ws = new WebSocket(url);

      this.ws.onopen = () => {
        this.isConnected = true;
        this.isOfflinePaused = false;
        this.retryCount = 0;
        this.startHeartbeat();

        // Request full state resynchronization and verify player PIN on fresh connect or wake
        this.requestSync();
        if (this.lastPin) {
          this.sendRaw({ type: 'AUTH_REQUEST', pin: this.lastPin, role: 'player' });
        }
      };

      this.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          const eventType = data.type || data.event;
          const payload = data.payload || data.event || data;

          if (eventType === 'AUTH_SUCCESS') {
            window.dispatchEvent(new CustomEvent('sync:auth:success', { detail: data }));
          } else if (eventType === 'AUTH_FAILURE') {
            window.dispatchEvent(new CustomEvent('sync:auth:failure', { detail: data }));
          } else if (eventType === 'STATE_SNAPSHOT') {
            const tokensList = Array.isArray(data.tokens)
              ? data.tokens
              : Array.isArray(data.payload?.tokens)
                ? data.payload.tokens
                : [];
            window.dispatchEvent(
              new CustomEvent<VttToken[]>('sync:tokens:update', { detail: tokensList })
            );
            if (data.payload) {
              window.dispatchEvent(
                new CustomEvent('sync:full:update', { detail: data.payload })
              );
            }
          } else if (eventType === 'tokens:update' || data.tokens) {
            window.dispatchEvent(
              new CustomEvent<VttToken[]>('sync:tokens:update', {
                detail: data.payload || data.tokens || []
              })
            );
          } else if (eventType === 'chat:message' || data.message) {
            window.dispatchEvent(
              new CustomEvent<ChatMessage>('sync:chat:message', {
                detail: data.payload || data.message
              })
            );
          } else if (
            eventType === 'MAP_TEXTURE_UPDATE' ||
            payload?.type === 'MAP_TEXTURE_UPDATE'
          ) {
            const mapData =
              payload?.type === 'MAP_TEXTURE_UPDATE' ? payload : data;
            window.dispatchEvent(
              new CustomEvent('sync:map:update', { detail: mapData })
            );
          } else if (
            eventType === 'FOG_UPDATE' ||
            payload?.type === 'FOG_UPDATE'
          ) {
            const fogData = payload?.type === 'FOG_UPDATE' ? payload : data;
            const polygons =
              fogData.polygons ??
              fogData.fog?.polygons ??
              fogData.fog?.revealed_polygons ??
              (Array.isArray(fogData.fog) ? fogData.fog : []);
            window.dispatchEvent(
              new CustomEvent('sync:fog:update', {
                detail: Array.isArray(polygons) ? polygons : []
              })
            );
          } else if (
            eventType === 'SYNC_FULL_STATE' ||
            payload?.type === 'SYNC_FULL_STATE'
          ) {
            const stateData = payload?.payload || payload;
            window.dispatchEvent(
              new CustomEvent('sync:full:update', { detail: stateData })
            );
          } else if (eventType === 'TOKEN_MOVE' || eventType === 'SPAWN_TOKEN') {
            window.dispatchEvent(
              new CustomEvent('sync:tokens:native', { detail: data })
            );
          } else if (eventType === 'BATTLEMAT_WS_EVENT' && data.event) {
            const sub = data.event;
            if (sub.type === 'MAP_TEXTURE_UPDATE') {
              window.dispatchEvent(
                new CustomEvent('sync:map:update', { detail: sub })
              );
            } else if (sub.type === 'FOG_UPDATE') {
              const polygons =
                sub.polygons ??
                sub.fog?.polygons ??
                sub.fog?.revealed_polygons ??
                (Array.isArray(sub.fog) ? sub.fog : []);
              window.dispatchEvent(
                new CustomEvent('sync:fog:update', {
                  detail: Array.isArray(polygons) ? polygons : []
                })
              );
            } else if (sub.type === 'SYNC_FULL_STATE') {
              window.dispatchEvent(
                new CustomEvent('sync:full:update', { detail: sub.payload })
              );
            } else if (sub.type === 'TOKEN_MOVE') {
              window.dispatchEvent(
                new CustomEvent('sync:tokens:native', { detail: sub })
              );
            }
          }
        } catch (err) {
          console.warn('[SyncClient] Ignored non-JSON WebSocket frame:', err);
        }
      };

      this.ws.onclose = () => {
        this.isConnected = false;
        this.stopHeartbeat();
        this.scheduleReconnect();
      };

      this.ws.onerror = () => {
        this.isConnected = false;
        this.stopHeartbeat();
      };
    } catch (err) {
      console.warn('SyncClient failed to establish WebSocket connection:', err);
      this.scheduleReconnect();
    }
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.send('PING', { timestamp: Date.now() }, true);
      }
    }, 15000);
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect() {
    if (this.isManuallyClosed || this.isOfflinePaused) return;
    if (this.reconnectTimer) return;

    if (this.retryCount >= this.maxOfflineRetries) {
      this.isOfflinePaused = true;
      return;
    }

    // Exponential backoff capped at 30 seconds
    const delay = Math.min(30000, 1000 * Math.pow(2, this.retryCount));
    this.retryCount += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }

  /**
   * Listens for mobile screen unlock, document visibility changes, and network recovery.
   */
  private attachWakeListeners() {
    if (this.listenersAttached || typeof window === 'undefined') return;
    this.listenersAttached = true;

    const handleWakeOrFocus = () => {
      if (document.visibilityState === 'visible') {
        if (!this.isConnected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
          this.connect(this.lastHostname, this.lastPort);
        } else {
          this.requestSync();
        }
      }
    };

    const handleOnline = () => {
      this.connect(this.lastHostname, this.lastPort);
    };

    document.addEventListener('visibilitychange', handleWakeOrFocus);
    window.addEventListener('online', handleOnline);
    window.addEventListener('focus', handleWakeOrFocus);
  }

  /**
   * Sends full-sync request across WebSocket and dispatches local sync signal.
   */
  public requestSync() {
    this.sendRaw({
      type: 'CLIENT_HELLO',
      role: 'player',
      ...(this.lastPin ? { pin: this.lastPin } : {}),
      timestamp: Date.now(),
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('sync:request:full'));
    }
  }

  private sendRaw(frame: Record<string, unknown>) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(frame));
      } catch (err) {
        console.warn('[SyncClient] Failed sending WebSocket payload:', err);
      }
    }
  }

  send(type: string, payload: unknown, ephemeral = false) {
    this.sendRaw({ type, ...(ephemeral ? { ephemeral: true } : {}), payload });
  }

  disconnect(manual = true) {
    this.isManuallyClosed = manual;
    this.stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch (err) {
        console.warn('[SyncClient] Error closing WebSocket:', err);
      }
      this.ws = null;
    }
    this.isConnected = false;
  }
}

export const syncClient = new SyncClient();
