// broadcastBridge.svelte.ts — Local LAN WebSocket & Cross-Device Handout Broadcast Bridge (Svelte 5 Runes)
// Dispatches sanitized parchment handouts across the Axum WebSocket server and handles player client overlays.

import { createRuneStore } from '../utils/runeStore.svelte';
import { sendWsEvent } from '../../stores/websocketStore';
import { dispatchSoundEvent } from '../audio/soundboardBridge';
import { sessionStore } from '../../stores/sessionStore';
import { stripSecretCallouts } from '../utils/markdownRenderer';
import type {
  TradeOfferPayload,
  TradeAcceptPayload,
  TradeDeclinePayload,
  TradeAuditLogPayload,
} from '../types/item';

export type HandoutTheme = 'bounty' | 'proclamation' | 'journal' | 'contract' | 'classic';
export type WaxSealType = 'wax_red' | 'wax_gold' | 'imperial_black' | 'none';

export interface HandoutDocument {
  id: string;
  title: string;
  subtitle?: string;
  theme: HandoutTheme;
  sealType: WaxSealType;
  sealText?: string;
  contentMarkdown: string;
  dmNotes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface PlayerBroadcastPayload {
  handout_id: string;
  title: string;
  subtitle?: string;
  content_markdown: string;
  theme: HandoutTheme;
  seal_type: WaxSealType;
  seal_text?: string;
  timestamp: number;
}

const STORAGE_ACTIVE_BROADCAST_KEY = 'vtt_active_broadcast_handout';

// ── Svelte 5 Rune Stores for Received Player Handouts & Trading ──────────────
export const activePlayerHandoutStore = createRuneStore<PlayerBroadcastPayload | null>(null);
export const activeTradeOfferStore = createRuneStore<TradeOfferPayload | null>(null);
export const tradeAuditLogsStore = createRuneStore<TradeAuditLogPayload[]>([]);

// Initialize from storage on browser boot
if (typeof window !== 'undefined') {
  try {
    const raw = localStorage.getItem(STORAGE_ACTIVE_BROADCAST_KEY);
    if (raw) {
      activePlayerHandoutStore.set(JSON.parse(raw) as PlayerBroadcastPayload);
    }
  } catch (err) {
    console.warn('[broadcastBridge] Failed to restore active broadcast handout:', err);
  }

  window.addEventListener('vtt:handout-broadcast', (e: Event) => {
    const detail = (e as CustomEvent<PlayerBroadcastPayload>).detail;
    if (detail) {
      activePlayerHandoutStore.set(detail);
      dispatchSoundEvent('turn_bell');
    }
  });

  window.addEventListener('vtt:handout-dismiss', () => {
    activePlayerHandoutStore.set(null);
  });

  // Peer Trade Listeners
  window.addEventListener('vtt:trade-offer', (e: Event) => {
    const offer = (e as CustomEvent<TradeOfferPayload>).detail;
    if (offer) {
      activeTradeOfferStore.set(offer);
      dispatchSoundEvent('turn_bell');
    }
  });

  window.addEventListener('vtt:trade-accept', (e: Event) => {
    const detail = (e as CustomEvent<TradeAcceptPayload>).detail;
    if (detail && activeTradeOfferStore.current?.trade_id === detail.trade_id) {
      activeTradeOfferStore.set(null);
    }
  });

  window.addEventListener('vtt:trade-decline', (e: Event) => {
    const detail = (e as CustomEvent<TradeDeclinePayload>).detail;
    if (detail && activeTradeOfferStore.current?.trade_id === detail.trade_id) {
      activeTradeOfferStore.set(null);
    }
  });

  window.addEventListener('vtt:trade-audit', (e: Event) => {
    const audit = (e as CustomEvent<TradeAuditLogPayload>).detail;
    if (audit) {
      tradeAuditLogsStore.update((logs) => [audit, ...logs].slice(0, 50));
    }
  });
}

/**
 * Broadcasts a rendered parchment handout to all connected player screens.
 * Strips secret DM notes before serialization to guarantee zero player leakage.
 */
export function broadcastHandoutToParty(handout: HandoutDocument): PlayerBroadcastPayload {
  const sanitizedContent = stripSecretCallouts(handout.contentMarkdown);
  const sanitizedPayload: PlayerBroadcastPayload = {
    handout_id: handout.id,
    title: handout.title,
    subtitle: handout.subtitle || undefined,
    content_markdown: sanitizedContent,
    theme: handout.theme,
    seal_type: handout.sealType,
    seal_text: handout.sealText || undefined,
    timestamp: Date.now(),
  };

  sendWsEvent({
    type: 'HANDOUT_BROADCAST',
    handout_id: sanitizedPayload.handout_id,
    title: sanitizedPayload.title,
    subtitle: sanitizedPayload.subtitle,
    content_markdown: sanitizedPayload.content_markdown,
    theme: sanitizedPayload.theme,
    seal_type: sanitizedPayload.seal_type,
    seal_text: sanitizedPayload.seal_text,
    timestamp: sanitizedPayload.timestamp,
  });

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_ACTIVE_BROADCAST_KEY, JSON.stringify(sanitizedPayload));
    } catch (err) {
      console.warn('[broadcastBridge] Failed to persist active handout:', err);
    }
    window.dispatchEvent(
      new CustomEvent('vtt:handout-broadcast', { detail: sanitizedPayload })
    );
  }

  dispatchSoundEvent('turn_bell');

  return sanitizedPayload;
}

/**
 * Dismisses the active broadcast handout from all player client displays.
 */
export function dismissHandoutFromParty(handoutId?: string): void {
  sendWsEvent({
    type: 'HANDOUT_DISMISS',
    handout_id: handoutId,
  });

  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(STORAGE_ACTIVE_BROADCAST_KEY);
    } catch (err) {
      console.warn('[broadcastBridge] Failed to clear stored handout:', err);
    }
    window.dispatchEvent(
      new CustomEvent('vtt:handout-dismiss', { detail: { handout_id: handoutId } })
    );
  }

  activePlayerHandoutStore.set(null);
}

/**
 * Dispatches an official trade audit log across the WebSocket server and to the DM Copilot dock.
 */
export function dispatchTradeAudit(audit: TradeAuditLogPayload): void {
  sendWsEvent(audit);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('vtt:trade-audit', { detail: audit }));
  }

  tradeAuditLogsStore.update((curr) => [audit, ...curr].slice(0, 50));
}

/**
 * Initiates a peer-to-peer trade offer across the WebSocket bridge and alerts DM Copilot.
 */
export function sendTradeOffer(
  offerData: Omit<TradeOfferPayload, 'trade_id' | 'timestamp'> & {
    trade_id?: string;
    timestamp?: number;
  }
): TradeOfferPayload {
  const trade_id = offerData.trade_id || `trade-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const timestamp = offerData.timestamp || Date.now();

  const fullOffer: TradeOfferPayload = {
    ...offerData,
    trade_id,
    timestamp,
  };

  sendWsEvent(fullOffer);

  dispatchTradeAudit({
    trade_id: fullOffer.trade_id,
    sender_id: fullOffer.sender_id,
    sender_name: fullOffer.sender_name,
    receiver_id: fullOffer.receiver_id,
    receiver_name: fullOffer.receiver_name,
    item_id: fullOffer.item.id,
    item_name: fullOffer.item.name,
    quantity: fullOffer.quantity,
    status: 'OFFERED',
    timestamp,
    notes: fullOffer.notes || `Offered ${fullOffer.quantity}x ${fullOffer.item.name}`,
  });

  return fullOffer;
}

/**
 * Accepts an incoming peer-to-peer trade, atomically executing inventory transfer
 * and notifying the DM Copilot dock.
 */
export function acceptTradeOffer(offer: TradeOfferPayload): { success: boolean; error?: string } {
  const transferResult = sessionStore.executePeerTrade(
    offer.sender_id,
    offer.receiver_id,
    offer.item.id,
    offer.quantity
  );

  if (!transferResult.success) {
    console.error('Peer trade execution failed:', transferResult.error);
    return transferResult;
  }

  const acceptPayload: TradeAcceptPayload = {
    trade_id: offer.trade_id,
    sender_id: offer.sender_id,
    sender_name: offer.sender_name,
    receiver_id: offer.receiver_id,
    receiver_name: offer.receiver_name,
    item_id: offer.item.id,
    item_name: offer.item.name,
    quantity: offer.quantity,
    timestamp: Date.now(),
  };

  sendWsEvent({
    type: 'TRADE_ACCEPT',
    ...acceptPayload,
  });

  dispatchTradeAudit({
    trade_id: offer.trade_id,
    sender_id: offer.sender_id,
    sender_name: offer.sender_name,
    receiver_id: offer.receiver_id,
    receiver_name: offer.receiver_name,
    item_id: offer.item.id,
    item_name: offer.item.name,
    quantity: offer.quantity,
    status: 'ACCEPTED',
    timestamp: Date.now(),
    notes: 'Atomic transfer confirmed with complete metadata preservation',
  });

  dispatchSoundEvent('turn_bell');
  activeTradeOfferStore.set(null);

  return { success: true };
}

/**
 * Rejects or cancels an incoming peer-to-peer trade and notifies DM Copilot.
 */
export function declineTradeOffer(offer: TradeOfferPayload, reason: string = 'Declined by recipient'): void {
  const declinePayload: TradeDeclinePayload = {
    trade_id: offer.trade_id,
    sender_id: offer.sender_id,
    sender_name: offer.sender_name,
    receiver_id: offer.receiver_id,
    receiver_name: offer.receiver_name,
    item_id: offer.item.id,
    item_name: offer.item.name,
    timestamp: Date.now(),
    reason,
  };

  sendWsEvent({
    type: 'TRADE_DECLINE',
    ...declinePayload,
  });

  dispatchTradeAudit({
    trade_id: offer.trade_id,
    sender_id: offer.sender_id,
    sender_name: offer.sender_name,
    receiver_id: offer.receiver_id,
    receiver_name: offer.receiver_name,
    item_id: offer.item.id,
    item_name: offer.item.name,
    quantity: offer.quantity,
    status: 'DECLINED',
    timestamp: Date.now(),
    notes: reason,
  });

  activeTradeOfferStore.set(null);
}
