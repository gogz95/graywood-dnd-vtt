<!-- frontend/src/routes/mobile/+page.svelte -->
<!-- Mobile Companion Shell: Touch-First Character Dashboard, HP Sync & Resilient Auto-Reconnect (Svelte 5 Runes) -->

<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import MobileDiceTray, { type DiceResultItem } from '$lib/components/mobile/MobileDiceTray.svelte';
  import { broadcaster } from '$lib/services/broadcaster';
  import {
    broadcastAuth,
    initCompanionSync,
    saveLocalAuth,
    type AuthPayload,
  } from '$lib/services/companionSync';

  import MobileSpellbook from '$lib/components/mobile/MobileSpellbook.svelte';
  import MobileInventory, { type InventoryItem, type Currency } from '$lib/components/mobile/MobileInventory.svelte';
  import { compendiumDb } from '$lib/db/compendiumDb';
  import Dice3DOverlay from '$lib/components/dice/Dice3DOverlay.svelte';
  import ConditionBadgeTooltip from '$lib/components/combat/ConditionBadgeTooltip.svelte';
  import { safeStorageGetItem, safeStorageSetItem } from '$lib/utils/safeStorage';

  // ── Svelte 5 Rune State ───────────────────────────────────────────────────
  type MobileTab = 'core' | 'spells' | 'inventory' | 'dice' | 'chat';
  let activeTab = $state<MobileTab>('core');

  interface MobileChatMessage {
    id: string;
    sender_id: string;
    sender_name: string;
    content: string;
    recipient_id?: string | null;
    is_system: boolean;
    timestamp: number;
  }
  let mobileChatMessages = $state<MobileChatMessage[]>([]);
  let mobileChatInput = $state('');

  function loadMobile3dSetting(): boolean {
    return safeStorageGetItem('vtt_mobile_3d_dice') === 'true';
  }
  let enable3dDice = $state(loadMobile3dSetting());


  let connectionStatus = $state<
    'disconnected' | 'connecting' | 'authenticating' | 'connected' | 'reconnecting' | 'error'
  >('disconnected');

  let session = $state<{
    sessionId: string;
    campaignName: string;
    characterName: string;
  } | null>(null);

  let rollHistory = $state<DiceResultItem[]>([]);
  let syncedCombatants = $state<any[]>([]);
  let activeHandout = $state<{
    id: string;
    title: string;
    content: string;
    imageUrl?: string | null;
  } | null>(null);

  // Authentication & Form
  let pin = $state('');
  let activePin = $state('');
  let characterId = $state<string | null>(safeStorageGetItem('vtt_companion_char_id') || null);
  let characterName = $state(safeStorageGetItem('vtt_companion_char_name') || '');
  let errorMessage = $state<string | null>(null);
  let userDisconnected = $state(false);

  // Ping Map Radar Tool State
  let isPingToolActive = $state(false);
  let lastPingCoord = $state<{ px: number; py: number } | null>(null);

  function handleMobilePingTap(e: MouseEvent) {
    const target = e.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    const touchX = e.clientX - rect.left;
    const touchY = e.clientY - rect.top;
    const normX = Math.max(0, Math.min(1, touchX / rect.width));
    const normY = Math.max(0, Math.min(1, touchY / rect.height));

    lastPingCoord = {
      px: Math.round(normX * 100),
      py: Math.round(normY * 100),
    };

    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate?.([30, 20, 30]);
    }

    const mapW = 2400;
    const mapH = 1800;
    const worldX = Math.round(normX * mapW);
    const worldY = Math.round(normY * mapH);
    const sender = session?.characterName || characterName.trim() || 'Player Companion';

    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(
        JSON.stringify({
          type: 'PingPoint',
          x: worldX,
          y: worldY,
          color: '#38bdf8',
          sender_name: sender,
        })
      );
    }
  }

  // Character Stats & HP State
  let currentHp = $state(28);
  let maxHp = $state(32);
  let tempHp = $state(0);
  let armorClass = $state(16);
  let conditions = $state<string[]>([]);

  // ── High-Priority Automated Concentration Check State ──────────────────────
  interface MobileConcentrationPrompt {
    entityId: string;
    entityName: string;
    dc: number;
    damageTaken: number;
    rollResult: { d20: number; total: number; success: boolean } | null;
  }
  let mobileConcentrationPrompt = $state<MobileConcentrationPrompt | null>(null);

  function rollMobileConcentrationSave() {
    if (!mobileConcentrationPrompt) return;
    const conMod = 2; // Default CON save modifier
    const d20 = Math.floor(Math.random() * 20) + 1;
    const total = d20 + conMod;
    const success = total >= mobileConcentrationPrompt.dc;
    mobileConcentrationPrompt.rollResult = { d20, total, success };

    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(
        JSON.stringify({
          type: 'RollDice',
          expression: `1d20+${conMod}`,
          character_name: mobileConcentrationPrompt.entityName || characterName || 'Player Companion',
        })
      );
    }
  }

  function dropMobileConcentration() {
    if (!mobileConcentrationPrompt) return;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(
        JSON.stringify({
          type: 'DropConcentration',
          entity_id: mobileConcentrationPrompt.entityId,
        })
      );
    }
    conditions = conditions.filter((c) => c.toLowerCase() !== 'concentrating');
    mobileConcentrationPrompt = null;
  }

  // Spell Slots State (Levels 1 to 9)
  let spellSlots = $state<Record<number, { total: number; used: number }>>({

    1: { total: 4, used: 1 },
    2: { total: 3, used: 0 },
    3: { total: 2, used: 1 },
    4: { total: 0, used: 0 },
    5: { total: 0, used: 0 },
    6: { total: 0, used: 0 },
    7: { total: 0, used: 0 },
    8: { total: 0, used: 0 },
    9: { total: 0, used: 0 },
  });

  // Inventory & Currency State
  let inventoryItems = $state<InventoryItem[]>([
    {
      id: 'item-longsword',
      name: 'Longsword +1',
      type: 'weapon',
      quantity: 1,
      equipped: true,
      damage: '1d8+3',
      attackBonus: 5,
      weight: 3,
      rarity: 'Uncommon',
    },
    {
      id: 'item-shortbow',
      name: 'Shortbow',
      type: 'weapon',
      quantity: 1,
      equipped: true,
      damage: '1d6+2',
      attackBonus: 4,
      weight: 2,
      rarity: 'Common',
    },
    {
      id: 'item-chainmail',
      name: 'Chain Mail',
      type: 'armor',
      quantity: 1,
      equipped: true,
      armorClass: 16,
      weight: 55,
      rarity: 'Common',
    },
    {
      id: 'item-healing-potion',
      name: 'Potion of Healing',
      type: 'potion',
      quantity: 3,
      equipped: false,
      damage: '2d4+2',
      weight: 0.5,
      rarity: 'Common',
    },
    {
      id: 'item-torch',
      name: 'Torch',
      type: 'gear',
      quantity: 5,
      equipped: false,
      weight: 1,
    },
    {
      id: 'item-rope',
      name: 'Hempen Rope (50 ft)',
      type: 'gear',
      quantity: 1,
      equipped: false,
      weight: 10,
    },
  ]);

  let currency = $state<Currency>({
    cp: 14,
    sp: 25,
    ep: 0,
    gp: 120,
    pp: 2,
  });

  // Dexie & WebSocket sync for character state
  async function persistCharacterState() {
    const charName = session?.characterName || characterName.trim() || 'Player Companion';
    try {
      await compendiumDb.characterState.put({
        characterName: charName,
        spellSlots: $state.snapshot(spellSlots),
        inventory: $state.snapshot(inventoryItems),
        currency: $state.snapshot(currency),
        updatedAt: Date.now(),
      });
    } catch (e) {
      console.warn('Dexie character state persist error:', e);
    }

    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(
        JSON.stringify({
          type: 'CharacterSync',
          ...(characterId ? { character_id: characterId } : {}),
          character_name: charName,
          current_hp: currentHp,
          temp_hp: tempHp,
          spell_slots: $state.snapshot(spellSlots),
          inventory: $state.snapshot(inventoryItems),
          currency: $state.snapshot(currency),
        })
      );
    }
  }

  async function loadCharacterState(charName: string) {
    try {
      const record = await compendiumDb.characterState.get(charName);
      if (record) {
        if (record.spellSlots) spellSlots = record.spellSlots;
        if (record.inventory) inventoryItems = record.inventory as any;
        if (record.currency) currency = record.currency;
      }
    } catch (e) {
      console.warn('Dexie character state load error:', e);
    }
  }

  // Calculator Mode
  let calcInput = $state('');
  let calcMode = $state<'quick' | 'calculator'>('quick');

  // Network & Auto-Reconnect Engine
  let socket = $state<WebSocket | null>(null);
  let heartbeatTimer: any = null;
  let reconnectTimer: any = null;
  let reconnectAttempt = $state(0);
  const BACKOFF_DELAYS = [1000, 2000, 5000, 10000];

  // ── Keypad Input Handlers ──────────────────────────────────────────────────
  function handleKeyPress(digit: string) {
    if (connectionStatus === 'connecting' || connectionStatus === 'authenticating') return;
    errorMessage = null;
    if (pin.length < 4) {
      pin += digit;
      if (pin.length === 4) {
        handleSubmitAuth();
      }
    }
  }

  function handleBackspace() {
    if (connectionStatus === 'connecting' || connectionStatus === 'authenticating') return;
    errorMessage = null;
    if (pin.length > 0) {
      pin = pin.slice(0, -1);
    }
  }

  function handleClear() {
    if (connectionStatus === 'connecting' || connectionStatus === 'authenticating') return;
    pin = '';
    errorMessage = null;
  }

  // ── WebSocket Connection & Auto-Reconnect Engine ───────────────────────────
  function connectWebSocket() {
    if (socket) {
      try {
        socket.close();
      } catch (_) {}
      socket = null;
    }

    const pinToUse = activePin || pin;
    if (pinToUse.length !== 4) return;

    connectionStatus = reconnectAttempt > 0 ? 'reconnecting' : 'connecting';
    errorMessage = null;

    try {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const host = window.location.host;
      const wsUrl = `${protocol}//${host}/ws/companion`;

      socket = new WebSocket(wsUrl);

      socket.addEventListener('open', () => {
        connectionStatus = 'authenticating';
        const cleanCharName = characterName.trim() || 'Player Companion';
        const authPayload = {
          type: 'Auth',
          pin: pinToUse,
          device_name: cleanCharName,
          role: 'player',
        };
        socket?.send(JSON.stringify(authPayload));
      });

      socket.addEventListener('message', (event) => {
        try {
          const msg = JSON.parse(event.data as string);
          if (msg.type === 'AuthSuccess') {
            if (typeof msg.character_id === 'string' && msg.character_id.trim()) {
              characterId = msg.character_id.trim();
              safeStorageSetItem('vtt_companion_char_id', characterId);
            }
            if (!characterName.trim() && typeof msg.character_name === 'string' && msg.character_name.trim()) {
              characterName = msg.character_name.trim();
              safeStorageSetItem('vtt_companion_char_name', characterName);
            }
            const cleanCharName = characterName.trim() || msg.character_name || 'Player Companion';
            session = {
              sessionId: msg.session_id,
              campaignName: msg.campaign_name || 'Active Campaign',
              characterName: cleanCharName,
            };
            connectionStatus = 'connected';
            errorMessage = null;
            reconnectAttempt = 0;
            startHeartbeat();

            // Persist + fan out the companion session so sibling tabs inherit it
            // without re-entering the Table PIN.
            const broadcastPayload: AuthPayload = {
              roomCode: msg.campaign_name || 'Active Campaign',
              token: pinToUse,
              playerId: msg.character_id || msg.session_id,
            };
            saveLocalAuth(broadcastPayload);
            broadcastAuth(broadcastPayload);
            loadCharacterState(cleanCharName).then(() => {
              persistCharacterState();
            });
          } else if (msg.type === 'AuthError') {
            connectionStatus = 'error';
            errorMessage = msg.reason || 'Authentication failed. Please verify Table PIN.';
            pin = '';
            activePin = '';
            disconnectSocket();
          } else if (msg.type === 'CombatantSync' && Array.isArray(msg.combatants)) {
            handleCombatantSync(msg.combatants);
          } else if (msg.type === 'CharacterSync' || msg.type === 'CHARACTER_SYNC') {
            const targetName = (session?.characterName || characterName.trim() || '').toLowerCase();
            const idMatches = Boolean(characterId && msg.character_id === characterId);
            const nameMatches = Boolean(
              targetName &&
                typeof msg.character_name === 'string' &&
                msg.character_name.toLowerCase() === targetName
            );
            if (idMatches || nameMatches) {
              if (typeof msg.current_hp === 'number' && Number.isFinite(msg.current_hp)) {
                currentHp = Math.max(0, Math.min(maxHp, msg.current_hp));
              }
              if (typeof msg.temp_hp === 'number' && Number.isFinite(msg.temp_hp)) {
                tempHp = Math.max(0, msg.temp_hp);
              }
              if (msg.spell_slots && typeof msg.spell_slots === 'object') {
                spellSlots = msg.spell_slots;
              }
              if (Array.isArray(msg.inventory)) {
                inventoryItems = msg.inventory;
              }
              if (msg.currency && typeof msg.currency === 'object') {
                currency = msg.currency;
              }
            }
          } else if (msg.type === 'DiceResult') {
            const rollItem: DiceResultItem = {
              roll_id: msg.roll_id || `roll-${Date.now()}`,
              roller: msg.roller || 'Player Companion',
              expression: msg.expression || '',
              total: typeof msg.total === 'number' ? msg.total : 0,
              breakdown: msg.breakdown || '',
              timestamp: Date.now(),
            };
            rollHistory = [rollItem, ...rollHistory.slice(0, 49)];
          } else if (msg.type === 'Handout' || msg.type === 'HANDOUT') {
            activeHandout = {
              id: msg.id || `handout-${Date.now()}`,
              title: msg.title || 'Campaign Handout',
              content: msg.content || '',
              imageUrl: msg.image_url || null,
            };
          } else if (msg.type === 'PingPoint' || msg.type === 'PING_POINT') {
            if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
              navigator.vibrate?.(25);
            }
          } else if (msg.type === 'ConcentrationCheckRequired') {
            const cleanChar = (characterName.trim() || 'Player Companion').toLowerCase();
            const promptName = (msg.entity_name || '').toLowerCase();
            const promptId = msg.entity_id;
            if (
              !promptName ||
              promptName === cleanChar ||
              promptId === session?.sessionId ||
              cleanChar.includes(promptName) ||
              promptName.includes(cleanChar)
            ) {
              mobileConcentrationPrompt = {
                entityId: msg.entity_id,
                entityName: msg.entity_name,
                dc: msg.dc,
                damageTaken: msg.damage_taken,
                rollResult: null,
              };
            }
          } else if (msg.type === 'Chat' || msg.type === 'CHAT') {
            if (msg.message && msg.message.id) {
              if (!mobileChatMessages.some(m => m.id === msg.message.id)) {
                mobileChatMessages = [...mobileChatMessages, msg.message];
              }
            }
          }
        } catch {
          // Ignore invalid socket payloads
        }
      });

      socket.addEventListener('error', () => {
        if (connectionStatus !== 'connected') {
          connectionStatus = 'error';
          errorMessage = 'Unable to establish WebSocket connection with host workstation.';
        }
      });

      socket.addEventListener('close', () => {
        stopHeartbeat();
        if (!userDisconnected && activePin) {
          scheduleReconnect();
        } else {
          connectionStatus = 'disconnected';
          session = null;
        }
      });
    } catch (err: any) {
      connectionStatus = 'error';
      errorMessage = err?.message || 'Failed to initialize WebSocket client.';
      if (!userDisconnected && activePin) {
        scheduleReconnect();
      }
    }
  }

  function scheduleReconnect() {
    if (userDisconnected || !activePin) return;
    connectionStatus = 'reconnecting';
    const delay = BACKOFF_DELAYS[Math.min(reconnectAttempt, BACKOFF_DELAYS.length - 1)];

    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      reconnectAttempt++;
      connectWebSocket();
    }, delay);
  }

  function handleSubmitAuth() {
    if (pin.length !== 4) {
      errorMessage = 'Please enter a 4-digit Table PIN';
      return;
    }

    const cleanCharName = characterName.trim() || 'Player Companion';
    safeStorageSetItem('vtt_companion_char_name', cleanCharName);

    activePin = pin;
    userDisconnected = false;
    reconnectAttempt = 0;
    connectWebSocket();
  }

  function disconnectSocket() {
    userDisconnected = true;
    activePin = '';
    stopHeartbeat();
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (socket) {
      try {
        socket.close();
      } catch (_) {}
      socket = null;
    }
    connectionStatus = 'disconnected';
    session = null;
  }

  function startHeartbeat() {
    stopHeartbeat();
    heartbeatTimer = setInterval(() => {
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'Heartbeat' }));
      }
    }, 15000);
  }

  function stopHeartbeat() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  // ── Sync & HP Mutation Handlers ────────────────────────────────────────────
  function handleCombatantSync(combatants: any[]) {
    syncedCombatants = combatants;
    const targetName = (characterName.trim() || 'Player Companion').toLowerCase();
    const found = combatants.find(
      (c) =>
        (characterId && c.id === characterId) ||
        c.name?.toLowerCase() === targetName ||
        (session?.sessionId && c.id === session.sessionId)
    );

    if (found) {
      if (typeof found.id === 'string' && found.id.trim()) {
        characterId = found.id.trim();
        safeStorageSetItem('vtt_companion_char_id', characterId);
      }
      currentHp = typeof found.hp === 'number' ? found.hp : currentHp;
      maxHp = typeof found.max_hp === 'number' ? found.max_hp : maxHp;
      tempHp = typeof found.temp_hp === 'number' ? Math.max(0, found.temp_hp) : tempHp;
      armorClass = typeof found.ac === 'number' ? found.ac : armorClass;
      conditions = Array.isArray(found.conditions) ? found.conditions : [];
    }
  }

  function emitHpUpdate(newHp: number, nextTempHp: number = tempHp) {
    currentHp = Math.max(0, newHp);
    tempHp = Math.max(0, nextTempHp);
    const charId = characterId || session?.characterName || characterName.trim() || 'Player Companion';

    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(
        JSON.stringify({
          type: 'UpdateHp',
          entity_id: charId,
          current_hp: currentHp,
          temp_hp: tempHp,
        })
      );
    }
  }

  function adjustQuickHp(delta: number) {
    if (delta > 0) {
      // Heal
      const nextHp = Math.min(maxHp, currentHp + delta);
      emitHpUpdate(nextHp);
    } else {
      // Damage
      const dmg = Math.abs(delta);
      applyDamage(dmg);
    }
  }

  function applyDamage(amount: number) {
    let remaining = amount;
    let nextTemp = tempHp;
    if (nextTemp > 0) {
      if (nextTemp >= remaining) {
        nextTemp -= remaining;
        remaining = 0;
      } else {
        remaining -= nextTemp;
        nextTemp = 0;
      }
    }
    const nextHp = remaining > 0 ? Math.max(0, currentHp - remaining) : currentHp;
    emitHpUpdate(nextHp, nextTemp);
  }

  function applyHeal(amount: number) {
    emitHpUpdate(Math.min(maxHp, currentHp + amount));
  }

  function handleApplyCalculator(type: 'damage' | 'heal' | 'temp') {
    const val = parseInt(calcInput, 10);
    if (isNaN(val) || val <= 0) return;

    if (type === 'damage') {
      applyDamage(val);
    } else if (type === 'heal') {
      applyHeal(val);
    } else if (type === 'temp') {
      emitHpUpdate(currentHp, val);
    }
    calcInput = '';
  }

  // ── Mobile Lifecycle & Visibility Change ───────────────────────────────────
  function handleVisibilityChange() {
    if (typeof document === 'undefined') return;
    if (document.visibilityState === 'visible') {
      if (
        !userDisconnected &&
        activePin &&
        (!socket || socket.readyState === WebSocket.CLOSED || socket.readyState === WebSocket.CLOSING)
      ) {
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectAttempt = 0;
        connectWebSocket();
      }
    }
  }

  function handleOnline() {
    if (!userDisconnected && activePin && (!socket || socket.readyState !== WebSocket.OPEN)) {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectAttempt = 0;
      connectWebSocket();
    }
  }

  let unsubBroadcaster: (() => void) | null = null;

  // Cross-tab session synchronization unsubscribe handle (BroadcastChannel).
  let companionSyncUnsubscribe: (() => void) | null = null;

  /**
   * Cross-tab session adoption handler.
   *
   * Invoked when another authenticated surface (DM workstation, projector window,
   * or a sibling player tab) broadcasts credentials over the `vtt_companion_sync`
   * BroadcastChannel. The companion hub authenticates with a 4-digit Table PIN, so
   * the inherited credential is that PIN — connect with it directly instead of
   * making the player re-enter it.
   */
  function handleAdoptedAuth(authData: AuthPayload) {
    if (activePin || connectionStatus === 'connected' || connectionStatus === 'authenticating') return;
    if (!/^\d{4}$/.test(authData.token)) return;

    pin = authData.token;
    activePin = authData.token;
    userDisconnected = false;
    reconnectAttempt = 0;
    connectWebSocket();
  }

  onMount(() => {
    if (typeof window !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
      window.addEventListener('online', handleOnline);

      unsubBroadcaster = broadcaster.subscribe((event) => {
        if (event.type === 'SHOW_HANDOUT') {
          activeHandout = {
            id: event.payload.id || `handout-${Date.now()}`,
            title: event.payload.title || 'Campaign Handout',
            content: event.payload.content || '',
            imageUrl: event.payload.image_url || event.payload.url || null,
          };
        } else if (event.type === 'HIDE_HANDOUT') {
          activeHandout = null;
        }
      });

      // Zero-Configuration QR Code Auto-Pairing: parse ?pin= parameter
      const params = new URLSearchParams(window.location.search);
      const urlPin = params.get('pin');
      if (urlPin && urlPin.trim().length === 4) {
        pin = urlPin.trim();
        activePin = pin;
        userDisconnected = false;
        reconnectAttempt = 0;
        connectWebSocket();
      } else {
        // Cross-tab session inheritance: adopt the Table PIN broadcast by an
        // already-authenticated surface instead of re-entering it by hand.
        companionSyncUnsubscribe = initCompanionSync(handleAdoptedAuth);
      }
    }
  });

  onDestroy(() => {
    disconnectSocket();
    companionSyncUnsubscribe?.();
    companionSyncUnsubscribe = null;
    unsubBroadcaster?.();
    if (typeof window !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    }
  });

  // Derived HP bar calculation
  let hpPercent = $derived(
    Math.min(100, Math.max(0, Math.round((currentHp / (maxHp || 1)) * 100)))
  );
</script>

<div
  class="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans select-none pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)]"
>
  <main class="w-full max-w-md mx-auto flex-1 flex flex-col p-4 sm:p-5 justify-between">
    <!-- ═════════════════════════════════════════════════════════════════════════
         HEADER & REAL-TIME CONNECTION STATUS BADGE
    ══════════════════════════════════════════════════════════════════════════ -->
    <header class="flex items-center justify-between pb-3 border-b border-slate-800/80">
      <div class="flex items-center gap-2.5">
        <span class="text-lg">🛡️</span>
        <div>
          <h1 class="text-xs font-black uppercase tracking-widest text-slate-200">
            Graywood Mobile
          </h1>
          <p class="text-[10px] text-slate-400 font-mono truncate max-w-[150px]">
            {session?.campaignName || 'Player Companion'}
          </p>
        </div>
      </div>

      <div class="flex items-center gap-1.5">
        <!-- Low-Power 3D WebGL Physics Toggle -->
        <button
          type="button"
          class="px-2 py-1 rounded-lg border text-[10px] font-mono flex items-center gap-1 transition-all {enable3dDice ? 'bg-amber-950/80 border-amber-600 text-amber-300' : 'bg-slate-900 border-slate-700 text-slate-400'}"
          onclick={() => {
            enable3dDice = !enable3dDice;
            safeStorageSetItem('vtt_mobile_3d_dice', String(enable3dDice));
          }}
          title="Toggle 3D WebGL physics dice rendering on mobile"
        >
          <span>🎲</span>
          <span class="font-bold">{enable3dDice ? '3D' : '2D'}</span>
        </button>

        <!-- Status Badge -->
        {#if connectionStatus === 'connected'}

          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-950/80 border border-emerald-500/40 text-emerald-300">
            <span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
            Connected
          </span>
        {:else if connectionStatus === 'reconnecting'}
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-950/80 border border-amber-500/40 text-amber-300">
            <span class="w-2 h-2 rounded-full bg-amber-400 animate-ping"></span>
            Reconnecting…
          </span>
        {:else if connectionStatus === 'connecting' || connectionStatus === 'authenticating'}
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-950/80 border border-amber-500/40 text-amber-300">
            <span class="w-2 h-2 rounded-full bg-amber-400 animate-pulse"></span>
            Connecting…
          </span>
        {:else}
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-slate-900 border border-slate-700 text-slate-400">
            <span class="w-2 h-2 rounded-full bg-slate-600"></span>
            Offline
          </span>
        {/if}

        {#if connectionStatus === 'connected' || connectionStatus === 'reconnecting'}
          <button
            type="button"
            onclick={disconnectSocket}
            class="px-2 py-1 text-[10px] font-semibold text-rose-400 hover:text-rose-300 bg-rose-950/40 hover:bg-rose-900/60 border border-rose-800/50 rounded-lg transition-colors active:scale-95"
            title="Disconnect from session"
          >
            Leave
          </button>
        {/if}
      </div>
    </header>

    <!-- ═════════════════════════════════════════════════════════════════════════
         ACTIVE COMPANION DASHBOARD (CONNECTED / RECONNECTING)
    ══════════════════════════════════════════════════════════════════════════ -->
    {#if (connectionStatus === 'connected' || connectionStatus === 'reconnecting') && session}
      <section class="flex-1 flex flex-col justify-start py-4 space-y-4 animate-in fade-in pb-20">
        <!-- ── TAB 1: CORE (HP, STATS & CONDITIONS) ────────────────────────── -->
        {#if activeTab === 'core'}
          <!-- Character Identity & AC Bar -->
        <div class="flex items-center justify-between px-1">
          <div>
            <span class="text-[10px] uppercase font-bold text-indigo-400 tracking-wider">Player Character</span>
            <h2 class="text-xl font-black text-slate-100">{session.characterName}</h2>
          </div>
          <div class="flex items-center gap-2">
            <!-- Ping Map Crosshair Toggle -->
            <button
              type="button"
              onclick={() => (isPingToolActive = !isPingToolActive)}
              class="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all shadow-sm {isPingToolActive
                ? 'bg-amber-500/20 border-amber-400 text-amber-300 ring-2 ring-amber-400/50 animate-pulse'
                : 'bg-slate-900/90 border-slate-800 text-slate-300 hover:bg-slate-800'}"
              title="Toggle Tap-to-Ping Map Radar"
            >
              <span>🎯</span>
              <span>{isPingToolActive ? 'Pinging...' : 'Ping Map'}</span>
            </button>

            <!-- AC Bar -->
            <div class="flex items-center gap-2 bg-slate-900/90 border border-slate-800 px-3 py-1.5 rounded-xl shadow-sm">
              <span class="text-xs">🛡️</span>
              <span class="text-[10px] font-bold uppercase text-slate-400">AC</span>
              <span class="text-base font-black text-slate-200 font-mono">{armorClass}</span>
            </div>
          </div>
        </div>

        <!-- ── INTERACTIVE MOBILE PING RADAR TOUCHPAD ────────────────────────── -->
        {#if isPingToolActive}
          <div class="p-4 rounded-2xl bg-gradient-to-b from-slate-900 to-indigo-950/40 border border-amber-500/50 shadow-2xl space-y-3 animate-in fade-in slide-in-from-top-2">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2">
                <span class="text-amber-400">🎯</span>
                <div>
                  <h4 class="text-xs font-black uppercase tracking-wider text-amber-300">Tactical Attention Radar</h4>
                  <p class="text-[10px] text-slate-400">Tap anywhere on the tactical grid below to ping the tabletop</p>
                </div>
              </div>
              <button
                type="button"
                onclick={() => (isPingToolActive = false)}
                class="text-xs font-bold text-slate-400 hover:text-white px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800"
              >
                Done
              </button>
            </div>

            <!-- Interactive Touch Grid Pad -->
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
              class="relative w-full h-40 rounded-xl bg-slate-950 border border-indigo-900/60 overflow-hidden cursor-crosshair select-none flex items-center justify-center"
              style="background-image: radial-gradient(circle at center, #1e1b4b 1px, transparent 1px); background-size: 20px 20px;"
              onclick={handleMobilePingTap}
            >
              <!-- Center Crosshair Reticle -->
              <div class="absolute inset-0 flex items-center justify-center pointer-events-none opacity-25">
                <div class="w-full h-px bg-indigo-400"></div>
                <div class="h-full w-px bg-indigo-400 absolute"></div>
                <div class="w-20 h-20 rounded-full border border-indigo-400 absolute"></div>
                <div class="w-32 h-32 rounded-full border border-indigo-400/50 absolute"></div>
              </div>

              {#if lastPingCoord}
                <div
                  class="absolute w-8 h-8 rounded-full border-2 border-amber-400 bg-amber-400/30 -translate-x-1/2 -translate-y-1/2 pointer-events-none animate-ping"
                  style="left: {lastPingCoord.px}%; top: {lastPingCoord.py}%;"
                ></div>
                <div
                  class="absolute px-2 py-0.5 rounded bg-slate-950/90 border border-amber-400 text-amber-300 font-mono text-[9px] font-bold pointer-events-none -translate-x-1/2"
                  style="left: {lastPingCoord.px}%; top: calc({lastPingCoord.py}% - 22px);"
                >
                  {session.characterName}
                </div>
              {/if}

              <div class="pointer-events-none text-center space-y-1 opacity-70">
                <span class="text-xl">📍</span>
                <p class="text-[11px] font-bold text-indigo-300">Tap to Ping Map</p>
                {#if lastPingCoord}
                  <p class="text-[10px] font-mono text-emerald-400">Ping sent to DM & Projector!</p>
                {/if}
              </div>
            </div>
          </div>
        {/if}

        <!-- ── PROMINENT HP MANAGEMENT CARD ──────────────────────────────────── -->
        <div class="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 shadow-xl space-y-4">
          <!-- HP Numerics & Health Bar -->
          <div class="space-y-2">
            <div class="flex items-baseline justify-between">
              <span class="text-xs font-bold uppercase tracking-wider text-slate-400">Hit Points</span>
              <div class="flex items-baseline gap-1 font-mono">
                <span class="text-3xl font-black {currentHp <= (maxHp * 0.2) ? 'text-rose-400 animate-pulse' : currentHp <= (maxHp * 0.5) ? 'text-amber-400' : 'text-emerald-400'}">
                  {currentHp}
                </span>
                <span class="text-slate-500 font-bold text-sm">/ {maxHp}</span>
                {#if tempHp > 0}
                  <span class="ml-2 text-xs font-bold text-cyan-400 bg-cyan-950/80 px-2 py-0.5 rounded-full border border-cyan-800/60">
                    +{tempHp} Temp
                  </span>
                {/if}
              </div>
            </div>

            <!-- Health Bar Gauge -->
            <div class="w-full h-3 bg-slate-950 rounded-full overflow-hidden border border-slate-800/80 p-0.5">
              <div
                class="h-full rounded-full transition-all duration-300 {hpPercent <= 20 ? 'bg-gradient-to-r from-rose-600 to-rose-400' : hpPercent <= 50 ? 'bg-gradient-to-r from-amber-600 to-amber-400' : 'bg-gradient-to-r from-emerald-600 to-emerald-400'}"
                style="width: {hpPercent}%"
              ></div>
            </div>
          </div>

          <!-- Mode Toggle: Quick Increment vs Calculator -->
          <div class="flex rounded-xl bg-slate-950 p-1 border border-slate-800">
            <button
              type="button"
              onclick={() => (calcMode = 'quick')}
              class="flex-1 py-1.5 text-xs font-bold rounded-lg transition-colors {calcMode === 'quick' ? 'bg-slate-800 text-slate-100 shadow-sm' : 'text-slate-400 hover:text-slate-200'}"
            >
              Quick (+/-)
            </button>
            <button
              type="button"
              onclick={() => (calcMode = 'calculator')}
              class="flex-1 py-1.5 text-xs font-bold rounded-lg transition-colors {calcMode === 'calculator' ? 'bg-slate-800 text-slate-100 shadow-sm' : 'text-slate-400 hover:text-slate-200'}"
            >
              Damage / Heal Calc
            </button>
          </div>

          <!-- Sub-View A: Quick +/- Buttons -->
          {#if calcMode === 'quick'}
            <div class="grid grid-cols-4 gap-2 pt-1">
              <button
                type="button"
                onclick={() => adjustQuickHp(-5)}
                class="min-h-[48px] rounded-xl bg-rose-950/40 hover:bg-rose-900/60 active:bg-rose-800 text-rose-300 font-mono font-bold text-sm border border-rose-800/50 transition-all active:scale-95 shadow-sm"
              >
                -5
              </button>
              <button
                type="button"
                onclick={() => adjustQuickHp(-1)}
                class="min-h-[48px] rounded-xl bg-rose-950/40 hover:bg-rose-900/60 active:bg-rose-800 text-rose-300 font-mono font-bold text-sm border border-rose-800/50 transition-all active:scale-95 shadow-sm"
              >
                -1
              </button>
              <button
                type="button"
                onclick={() => adjustQuickHp(1)}
                class="min-h-[48px] rounded-xl bg-emerald-950/40 hover:bg-emerald-900/60 active:bg-emerald-800 text-emerald-300 font-mono font-bold text-sm border border-emerald-800/50 transition-all active:scale-95 shadow-sm"
              >
                +1
              </button>
              <button
                type="button"
                onclick={() => adjustQuickHp(5)}
                class="min-h-[48px] rounded-xl bg-emerald-950/40 hover:bg-emerald-900/60 active:bg-emerald-800 text-emerald-300 font-mono font-bold text-sm border border-emerald-800/50 transition-all active:scale-95 shadow-sm"
              >
                +5
              </button>
            </div>
          {:else}
            <!-- Sub-View B: Damage & Heal Calculator -->
            <div class="space-y-2.5 pt-1">
              <input
                type="number"
                min="1"
                placeholder="Enter amount…"
                bind:value={calcInput}
                class="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-center text-lg font-mono font-bold text-slate-100 placeholder-slate-600 focus:outline-none focus:border-indigo-500"
              />
              <div class="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onclick={() => handleApplyCalculator('damage')}
                  class="py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 active:bg-rose-700 text-white font-bold text-xs shadow-md shadow-rose-950/40 active:scale-95 transition-all"
                >
                  💔 Damage
                </button>
                <button
                  type="button"
                  onclick={() => handleApplyCalculator('heal')}
                  class="py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white font-bold text-xs shadow-md shadow-emerald-950/40 active:scale-95 transition-all"
                >
                  💚 Heal
                </button>
                <button
                  type="button"
                  onclick={() => handleApplyCalculator('temp')}
                  class="py-2.5 rounded-xl bg-cyan-700 hover:bg-cyan-600 active:bg-cyan-800 text-white font-bold text-xs shadow-md shadow-cyan-950/40 active:scale-95 transition-all"
                >
                  🛡️ Temp HP
                </button>
              </div>
            </div>
          {/if}
        </div>

        <!-- Active Conditions Pill Tray -->
        {#if conditions.length > 0}
          <div class="space-y-1.5">
            <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Active Conditions</span>
            <div class="flex flex-wrap gap-1.5">
              {#each conditions as cond}
                <ConditionBadgeTooltip condition={cond} />
              {/each}
            </div>
          </div>
        {/if}

        {/if}

        <!-- ── TAB 2: SPELLBOOK & SLOTS ────────────────────────────────────── -->
        {#if activeTab === 'spells'}
          <MobileSpellbook
            characterName={session.characterName}
            {socket}
            bind:spellSlots
            onSlotsChanged={() => persistCharacterState()}
          />
        {/if}

        <!-- ── TAB 3: INVENTORY & EQUIPMENT ────────────────────────────────── -->
        {#if activeTab === 'inventory'}
          <MobileInventory
            characterName={session.characterName}
            {socket}
            bind:items={inventoryItems}
            bind:currency
            onInventoryChanged={() => persistCharacterState()}
          />
        {/if}

        <!-- ── TAB 4: QUICK DICE ROLLER & LIVE FEED ────────────────────────── -->
        {#if activeTab === 'dice'}
          <MobileDiceTray
            characterName={session.characterName}
            {socket}
            combatants={syncedCombatants}
            bind:rollHistory
          />
        {/if}

        <!-- ── TAB 5: TABLETOP CHAT & WHISPERS ─────────────────────────────── -->
        {#if activeTab === 'chat'}
          <div class="flex-1 flex flex-col h-[70vh] bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
            <div class="p-3 border-b border-slate-800 bg-slate-950/80 flex items-center justify-between">
              <div class="flex items-center gap-2">
                <span class="text-base">💬</span>
                <span class="text-xs font-black uppercase tracking-wider text-slate-200">Tabletop Chat</span>
              </div>
              <span class="text-[10px] font-mono text-indigo-400 font-bold">{mobileChatMessages.length} msgs</span>
            </div>

            <!-- Messages Stream -->
            <div class="flex-1 overflow-y-auto p-3 space-y-2">
              {#if mobileChatMessages.length === 0}
                <div class="text-center py-12 text-slate-500 space-y-1">
                  <span class="text-2xl block">💬</span>
                  <p class="text-xs">No chat messages yet.</p>
                  <p class="text-[10px] text-slate-600">Send public messages or /w, /gm, /ooc</p>
                </div>
              {/if}

              {#each mobileChatMessages as m (m.id)}
                <div class="p-2.5 rounded-xl border text-xs {m.recipient_id ? 'bg-purple-950/60 border-purple-800 text-purple-200' : m.content.startsWith('(( ') ? 'bg-sky-950/40 border-sky-800 text-sky-200' : 'bg-slate-950/80 border-slate-800 text-slate-200'}">
                  <div class="flex items-center justify-between gap-1 mb-1">
                    <span class="font-bold text-slate-100 truncate">{m.sender_name}</span>
                    {#if m.recipient_id}
                      <span class="px-1.5 py-0.2 rounded text-[8px] font-black uppercase bg-purple-900 text-purple-200 border border-purple-700">
                        🔒 Whisper
                      </span>
                    {:else if m.content.startsWith('(( ')}
                      <span class="px-1.5 py-0.2 rounded text-[8px] font-bold uppercase bg-sky-900 text-sky-200 border border-sky-700">
                        OOC
                      </span>
                    {/if}
                  </div>
                  <p class="whitespace-pre-wrap leading-relaxed">{m.content}</p>
                </div>
              {/each}
            </div>

            <!-- Chat Input Bar -->
            <form
              onsubmit={(e) => {
                e.preventDefault();
                const raw = mobileChatInput.trim();
                if (!raw) return;

                const senderName = session?.characterName || 'Player Companion';
                const senderId = senderName.toLowerCase().replace(/\s+/g, '-');
                const msgId = `mobile-msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
                const timestamp = Date.now();

                let recipientId: string | null = null;
                let formattedContent = raw;

                const whisperMatch = raw.match(/^\/(?:w|whisper)\s+(\S+)\s+(.+)$/i);
                const gmMatch = raw.match(/^\/gm\s+(.+)$/i);
                const oocMatch = raw.match(/^\/ooc\s+(.+)$/i);
                const rollMatch = raw.match(/^\/(?:r|roll)\s+(.+)$/i);

                if (rollMatch) {
                  // Direct to dice roll
                  if (socket && socket.readyState === WebSocket.OPEN) {
                    socket.send(JSON.stringify({
                      type: 'RollDice',
                      expression: rollMatch[1].trim(),
                      character_name: senderName,
                    }));
                  }
                  mobileChatInput = '';
                  return;
                }

                if (gmMatch) {
                  recipientId = 'dm';
                  formattedContent = gmMatch[1].trim();
                } else if (whisperMatch) {
                  recipientId = whisperMatch[1].trim();
                  formattedContent = whisperMatch[2].trim();
                } else if (oocMatch) {
                  formattedContent = `(( ${oocMatch[1].trim()} ))`;
                }

                const chatPayload: MobileChatMessage = {
                  id: msgId,
                  sender_id: senderId,
                  sender_name: senderName,
                  content: formattedContent,
                  recipient_id: recipientId,
                  is_system: false,
                  timestamp,
                };

                // Add to local state
                mobileChatMessages = [...mobileChatMessages, chatPayload];

                // Send across WebSocket
                if (socket && socket.readyState === WebSocket.OPEN) {
                  socket.send(JSON.stringify({
                    type: 'Chat',
                    message: chatPayload,
                  }));
                }

                mobileChatInput = '';
              }}
              class="p-2 border-t border-slate-800 bg-slate-950 flex gap-1.5"
            >
              <input
                type="text"
                bind:value={mobileChatInput}
                placeholder="Chat or /w, /gm, /ooc, /r..."
                class="flex-1 bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 font-mono"
              />
              <button
                type="submit"
                class="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-md transition-all active:scale-95"
              >
                Send
              </button>
            </form>
          </div>
        {/if}
      </section>

      <!-- ═════════════════════════════════════════════════════════════════════════
           FIXED BOTTOM NAVIGATION & TAB BAR (TOUCH ERGONOMICS & PB-SAFE)
      ══════════════════════════════════════════════════════════════════════════ -->
      <nav
        class="fixed bottom-0 left-0 right-0 z-40 bg-slate-950/95 backdrop-blur-md border-t border-slate-800/90 px-3 pt-2 pb-[max(0.6rem,env(safe-area-inset-bottom))] shadow-2xl"
        aria-label="Companion Tabs Navigation"
      >
        <div class="max-w-md mx-auto grid grid-cols-5 gap-1">
          <button
            type="button"
            onclick={() => activeTab = 'core'}
            class="flex flex-col items-center justify-center py-1.5 rounded-xl transition-all {activeTab === 'core' ? 'bg-indigo-950/70 text-indigo-300 border border-indigo-700/50 shadow-sm' : 'text-slate-400 hover:text-slate-200'}"
          >
            <span class="text-base">❤️</span>
            <span class="text-[10px] font-bold mt-0.5 tracking-tight">Core HP</span>
          </button>

          <button
            type="button"
            onclick={() => activeTab = 'spells'}
            class="flex flex-col items-center justify-center py-1.5 rounded-xl transition-all {activeTab === 'spells' ? 'bg-indigo-950/70 text-indigo-300 border border-indigo-700/50 shadow-sm' : 'text-slate-400 hover:text-slate-200'}"
          >
            <span class="text-base">✨</span>
            <span class="text-[10px] font-bold mt-0.5 tracking-tight">Spells</span>
          </button>

          <button
            type="button"
            onclick={() => activeTab = 'inventory'}
            class="flex flex-col items-center justify-center py-1.5 rounded-xl transition-all {activeTab === 'inventory' ? 'bg-indigo-950/70 text-indigo-300 border border-indigo-700/50 shadow-sm' : 'text-slate-400 hover:text-slate-200'}"
          >
            <span class="text-base">🎒</span>
            <span class="text-[10px] font-bold mt-0.5 tracking-tight">Items</span>
          </button>

          <button
            type="button"
            onclick={() => activeTab = 'dice'}
            class="flex flex-col items-center justify-center py-1.5 rounded-xl transition-all {activeTab === 'dice' ? 'bg-indigo-950/70 text-indigo-300 border border-indigo-700/50 shadow-sm' : 'text-slate-400 hover:text-slate-200'}"
          >
            <span class="text-base">🎲</span>
            <span class="text-[10px] font-bold mt-0.5 tracking-tight">Dice</span>
          </button>

          <button
            type="button"
            onclick={() => activeTab = 'chat'}
            class="flex flex-col items-center justify-center py-1.5 rounded-xl transition-all {activeTab === 'chat' ? 'bg-indigo-950/70 text-indigo-300 border border-indigo-700/50 shadow-sm' : 'text-slate-400 hover:text-slate-200'}"
          >
            <span class="text-base">💬</span>
            <span class="text-[10px] font-bold mt-0.5 tracking-tight">Chat</span>
          </button>
        </div>
      </nav>
    {:else}
      <!-- ═════════════════════════════════════════════════════════════════════════
           AUTHENTICATION PIN & KEYPAD VIEW
      ══════════════════════════════════════════════════════════════════════════ -->
      <section class="flex-1 flex flex-col justify-center py-4 space-y-5">
        <div class="space-y-3 text-center">
          <div class="w-12 h-12 rounded-2xl bg-indigo-950/80 border border-indigo-700/60 mx-auto flex items-center justify-center text-xl shadow-lg shadow-indigo-950/50">
            🎲
          </div>
          <div>
            <h2 class="text-base font-black text-slate-100">Join Table Session</h2>
            <p class="text-xs text-slate-400 mt-0.5">
              Enter your character name and 4-digit Table PIN
            </p>
          </div>

          <!-- Character Name Input -->
          <div class="text-left pt-1">
            <label for="char-name-input" class="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
              Character / Player Name
            </label>
            <input
              id="char-name-input"
              type="text"
              bind:value={characterName}
              placeholder="e.g. Valerius the Paladin"
              maxlength="32"
              class="w-full bg-slate-900 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all font-medium"
            />
          </div>
        </div>

        <!-- 4-Digit PIN Visual Display -->
        <div class="space-y-2">
          <div class="flex items-center justify-center gap-3 py-2">
            {#each [0, 1, 2, 3] as idx}
              <div
                class="w-12 h-14 rounded-xl border-2 flex items-center justify-center text-2xl font-mono font-black transition-all duration-150 {pin.length > idx
                  ? 'border-indigo-500 bg-indigo-950/40 text-indigo-300 shadow-md shadow-indigo-950/60 scale-105'
                  : 'border-slate-800 bg-slate-900/60 text-slate-600'}"
              >
                {pin.length > idx ? '●' : '—'}
              </div>
            {/each}
          </div>

          <!-- Error Alert Banner -->
          {#if errorMessage}
            <div class="p-2.5 rounded-xl bg-rose-950/60 border border-rose-800/80 text-rose-300 text-xs text-center font-medium animate-in fade-in">
              {errorMessage}
            </div>
          {/if}
        </div>

        <!-- Touch-Optimized Numeric Keypad -->
        <div class="grid grid-cols-3 gap-2.5 pt-1">
          {#each ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as num}
            <button
              type="button"
              onclick={() => handleKeyPress(num)}
              disabled={connectionStatus === 'connecting' || connectionStatus === 'authenticating'}
              class="min-h-[58px] rounded-2xl bg-slate-900/90 hover:bg-slate-800/90 active:bg-indigo-600 border border-slate-800 hover:border-slate-700 active:border-indigo-500 text-xl font-bold text-slate-100 transition-all active:scale-95 disabled:opacity-50 shadow-sm flex items-center justify-center"
            >
              {num}
            </button>
          {/each}

          <!-- Bottom Row: Clear, 0, Backspace -->
          <button
            type="button"
            onclick={handleClear}
            disabled={connectionStatus === 'connecting' || connectionStatus === 'authenticating'}
            class="min-h-[58px] rounded-2xl bg-slate-900/60 hover:bg-slate-800/60 active:bg-slate-700 border border-slate-800 text-xs font-bold text-slate-400 uppercase tracking-wider transition-all active:scale-95 disabled:opacity-50 flex items-center justify-center"
          >
            Clear
          </button>

          <button
            type="button"
            onclick={() => handleKeyPress('0')}
            disabled={connectionStatus === 'connecting' || connectionStatus === 'authenticating'}
            class="min-h-[58px] rounded-2xl bg-slate-900/90 hover:bg-slate-800/90 active:bg-indigo-600 border border-slate-800 hover:border-slate-700 active:border-indigo-500 text-xl font-bold text-slate-100 transition-all active:scale-95 disabled:opacity-50 shadow-sm flex items-center justify-center"
          >
            0
          </button>

          <button
            type="button"
            onclick={handleBackspace}
            disabled={connectionStatus === 'connecting' || connectionStatus === 'authenticating'}
            class="min-h-[58px] rounded-2xl bg-slate-900/60 hover:bg-slate-800/60 active:bg-slate-700 border border-slate-800 text-lg font-bold text-slate-400 transition-all active:scale-95 disabled:opacity-50 flex items-center justify-center"
            aria-label="Backspace"
          >
            ⌫
          </button>
        </div>

        <!-- Manual Connect Button -->
        <button
          type="button"
          onclick={handleSubmitAuth}
          disabled={pin.length !== 4 || connectionStatus === 'connecting' || connectionStatus === 'authenticating'}
          class="w-full py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:hover:bg-indigo-600 text-white font-bold text-sm transition-all active:scale-[0.98] shadow-lg shadow-indigo-950/60 flex items-center justify-center gap-2"
        >
          {#if connectionStatus === 'connecting' || connectionStatus === 'authenticating'}
            <div class="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
            <span>Authenticating…</span>
          {:else}
            <span>Connect to Table</span>
          {/if}
        </button>
      </section>
    {/if}

    <!-- Footer Notice -->
    <footer class="pt-3 border-t border-slate-800/80 text-center text-[10px] text-slate-500 font-mono">
      Graywood VTT Companion &bull; Safe-Area Notch Guarded
    </footer>
  </main>
</div>

{#if activeHandout}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    class="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 select-none cursor-pointer animate-in fade-in duration-200"
    role="dialog"
    tabindex="-1"
    aria-modal="true"
    onclick={() => activeHandout = null}
  >
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="w-full max-w-sm bg-zinc-900 border border-amber-500/50 rounded-2xl p-4 shadow-2xl flex flex-col max-h-[85vh] text-zinc-100 cursor-default animate-in zoom-in-95 duration-200"
      onclick={(e) => e.stopPropagation()}
      role="document"
    >
      <div class="flex items-center justify-between border-b border-zinc-800 pb-2.5 mb-3">
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-xl">📜</span>
          <h3 class="text-sm font-bold text-amber-200 truncate">{activeHandout.title}</h3>
        </div>
        <button
          type="button"
          onclick={() => activeHandout = null}
          class="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800"
          aria-label="Dismiss handout"
        >
          ✕
        </button>
      </div>

      <div class="flex-1 overflow-y-auto space-y-3 pr-1 text-sm text-zinc-200">
        {#if activeHandout.imageUrl}
          <div class="rounded-xl overflow-hidden border border-zinc-800 bg-black/40">
            <img src={activeHandout.imageUrl} alt={activeHandout.title} class="w-full max-h-56 object-contain" />
          </div>
        {/if}
        {#if activeHandout.content}
          <div class="whitespace-pre-wrap font-sans text-xs bg-zinc-950/70 p-3 rounded-xl border border-zinc-800/80 leading-relaxed">
            {activeHandout.content}
          </div>
        {/if}
      </div>

      <div class="mt-3 pt-2.5 border-t border-zinc-800">
        <button
          type="button"
          onclick={() => activeHandout = null}
          class="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold text-xs shadow-md transition-all active:scale-[0.98]"
        >
          Dismiss Handout
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- ── High-Priority Mobile Concentration Check Modal ──────────────────────── -->
{#if mobileConcentrationPrompt}
  <div class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fade-in select-none">
    <div class="w-full max-w-sm bg-zinc-900 border-2 border-amber-500/80 rounded-3xl p-5 shadow-2xl flex flex-col gap-4 text-zinc-100">
      <div class="flex items-center gap-3 pb-3 border-b border-zinc-800">
        <div class="w-12 h-12 rounded-2xl bg-amber-500/20 border border-amber-500/50 flex items-center justify-center text-2xl text-amber-400">
          ⚡
        </div>
        <div>
          <h3 class="text-sm font-black text-amber-200 uppercase tracking-wider">Concentration Check</h3>
          <p class="text-xs text-amber-400/80 font-mono">DC {mobileConcentrationPrompt.dc} &bull; {mobileConcentrationPrompt.damageTaken} Dmg Taken</p>
        </div>
      </div>

      <div class="bg-zinc-950/80 border border-zinc-800 rounded-2xl p-3.5 text-xs text-zinc-300 leading-relaxed">
        <p class="font-bold text-white text-xs mb-1">
          Concentration Check Required: DC {mobileConcentrationPrompt.dc}. Roll CON Save?
        </p>
        <p class="text-[11px] text-zinc-400">
          Target: <span class="text-amber-300 font-semibold">{mobileConcentrationPrompt.entityName}</span>
        </p>
      </div>

      {#if mobileConcentrationPrompt.rollResult}
        <div class="p-3.5 rounded-2xl border flex items-center justify-between {mobileConcentrationPrompt.rollResult.success ? 'bg-emerald-950/80 border-emerald-500/80 text-emerald-200' : 'bg-rose-950/80 border-rose-500/80 text-rose-200'}">
          <div class="flex items-center gap-2.5">
            <span class="text-2xl">{mobileConcentrationPrompt.rollResult.success ? '🛡️' : '💥'}</span>
            <div>
              <span class="text-xs font-bold block">{mobileConcentrationPrompt.rollResult.success ? 'Save Succeeded!' : 'Save Failed!'}</span>
              <span class="text-[10px] font-mono">d20({mobileConcentrationPrompt.rollResult.d20}) + 2 = {mobileConcentrationPrompt.rollResult.total} vs DC {mobileConcentrationPrompt.dc}</span>
            </div>
          </div>

          {#if !mobileConcentrationPrompt.rollResult.success}
            <button
              type="button"
              onclick={dropMobileConcentration}
              class="py-2 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs shadow-md transition-all active:scale-95 animate-pulse"
            >
              Drop Concentration
            </button>
          {/if}
        </div>
      {/if}

      <div class="flex items-center gap-2 pt-1">
        {#if !mobileConcentrationPrompt.rollResult}
          <button
            type="button"
            onclick={rollMobileConcentrationSave}
            class="flex-1 py-3 rounded-2xl bg-amber-500 hover:bg-amber-400 active:scale-95 text-zinc-950 font-bold text-xs shadow-lg transition-all flex items-center justify-center gap-2"
          >
            <span>🎲</span>
            <span>Roll CON Save</span>
          </button>
        {/if}

        <button
          type="button"
          onclick={() => mobileConcentrationPrompt = null}
          class="px-4 py-3 rounded-2xl bg-zinc-800 hover:bg-zinc-700 active:scale-95 text-zinc-300 font-semibold text-xs transition-colors"
        >
          {mobileConcentrationPrompt.rollResult ? 'Done' : 'Dismiss'}
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- ── 3D Physics Mobile Dice Overlay (Toggleable for Low-Power Devices) ──── -->
{#if enable3dDice}
  <Dice3DOverlay enabled={enable3dDice} theme="gemstone" />
{/if}


