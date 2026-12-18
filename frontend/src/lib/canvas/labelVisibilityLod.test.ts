import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  computeClampedPinScale,
  computeClampedWorldFontSize,
  filterForRoleView,
  isVisibleForRole,
  shouldRenderAtZoom,
} from './labelVisibilityLod';
import { drawingStore } from '../stores/drawingStore.svelte';
import { renderSharedDrawingsOnCanvas2D } from '../components/canvas/drawingRenderHelper';
import type { TextDrawing } from '../types/drawing';

function makeTextDrawing(
  id: string,
  layer: TextDrawing['layer'],
  opts: Partial<TextDrawing> = {}
): TextDrawing {
  return {
    id,
    layer,
    type: 'text',
    text: opts.text ?? `Label ${id}`,
    x: 100,
    y: 200,
    fontSize: opts.fontSize ?? 18,
    color: '#ffffff',
    strokeColor: '#ffffff',
    strokeWidth: 2,
    alpha: 1,
    revealed: opts.revealed,
    minZoom: opts.minZoom,
  };
}

describe('P2 Role-Gated Canvas Labels, Pins & LOD Culling', () => {
  beforeEach(() => {
    vi.stubGlobal('window', {
      location: { pathname: '/', search: '' },
    });
    drawingStore.clearDrawings('all', false);
  });

  afterEach(() => {
    drawingStore.clearDrawings('all', false);
    vi.unstubAllGlobals();
  });

  it('gates dm, players, shared, and shared-on-reveal visibility by role cleanly', () => {
    const items = [
      makeTextDrawing('dm-1', 'dm'),
      makeTextDrawing('plr-1', 'players'),
      makeTextDrawing('shr-1', 'shared'),
      makeTextDrawing('rev-hidden', 'shared-on-reveal', { revealed: false }),
      makeTextDrawing('rev-shown', 'shared-on-reveal', { revealed: true }),
      { ...makeTextDrawing('sec-flag', 'players'), isSecret: true },
    ];

    expect(filterForRoleView(items, false).map((i) => i.id)).toEqual([
      'plr-1',
      'shr-1',
      'rev-shown',
    ]);
    expect(filterForRoleView(items, true).map((i) => i.id)).toHaveLength(6);
    expect(isVisibleForRole({ visibility: 'dm' }, false)).toBe(false);
    expect(isVisibleForRole({ visibility: 'shared-on-reveal', revealed: false }, false)).toBe(false);
    expect(isVisibleForRole({ visibility: 'shared-on-reveal', revealed: true }, false)).toBe(true);
  });

  it('handles reveal/hide state transitions and blocks secret remote frames on player clients', () => {
    const secretRev = makeTextDrawing('trap-glyph', 'shared-on-reveal', { revealed: false });
    drawingStore.addDrawing(secretRev, false);
    expect(drawingStore.sharedDrawings).toHaveLength(0);
    expect(drawingStore.dmDrawings.map((d) => d.id)).toEqual(['trap-glyph']);

    drawingStore.revealDrawing('trap-glyph', false);
    expect(drawingStore.sharedDrawings.map((d) => d.id)).toEqual(['trap-glyph']);

    drawingStore.hideDrawing('trap-glyph', false);
    expect(drawingStore.sharedDrawings).toHaveLength(0);

    // Simulate /play or /projector non-DM client receiving remote WS updates
    drawingStore.clearDrawings('all', false);
    drawingStore.handleRemoteUpdate(
      { action: 'upsert', drawing: makeTextDrawing('dm-leak', 'dm') },
      false
    );
    expect(drawingStore.drawings).toHaveLength(0);

    // Reveal pushes visible entry to player, then hiding removes it from player state
    drawingStore.handleRemoteUpdate(
      { action: 'upsert', drawing: makeTextDrawing('rune-1', 'shared-on-reveal', { revealed: true }) },
      false
    );
    expect(drawingStore.drawings.map((d) => d.id)).toEqual(['rune-1']);

    drawingStore.handleRemoteUpdate(
      { action: 'upsert', drawing: makeTextDrawing('rune-1', 'shared-on-reveal', { revealed: false }) },
      false
    );
    expect(drawingStore.drawings).toHaveLength(0);
  });

  it('culls out-of-range zoom levels and clamps world text sizes on Canvas2D rendering', () => {
    expect(shouldRenderAtZoom(0.2, { minZoom: 0.5 })).toBe(false);
    expect(shouldRenderAtZoom(0.6, { minZoom: 0.5 })).toBe(true);
    expect(shouldRenderAtZoom(0.2, { baseFontSize: 18, minScreenPx: 6 })).toBe(false); // 3.6px < 6px
    expect(shouldRenderAtZoom(1.0, { baseFontSize: 18, minScreenPx: 6 })).toBe(true);

    // At very low zoom (0.25x), world font grows so screen height stays >= minScreenPx (9px)
    expect(computeClampedWorldFontSize(14, 0.25, 9, 28)).toBe(36);
    // At high zoom (4.0x), world font shrinks so screen height never exceeds maxScreenPx (28px)
    expect(computeClampedWorldFontSize(18, 4.0, 9, 28)).toBe(7);

    // Pin scale clamping remains bounded cleanly
    expect(computeClampedPinScale(4.0, 0.65, 1.5)).toBe(0.65);
    expect(computeClampedPinScale(0.25, 0.65, 1.5)).toBe(1.5);

    const fillText = vi.fn();
    const ctxMock = {
      save: vi.fn(),
      restore: vi.fn(),
      fillText,
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      strokeRect: vi.fn(),
      fillRect: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      font: '',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      globalAlpha: 1,
      lineCap: 'round',
      lineJoin: 'round',
      shadowColor: '',
      shadowBlur: 0,
    } as unknown as CanvasRenderingContext2D;

    const sceneDrawings = [
      makeTextDrawing('dm-secret', 'dm', { text: 'DM TRAP' }),
      makeTextDrawing('unrevealed', 'shared-on-reveal', { text: 'SECRET DOOR', revealed: false }),
      makeTextDrawing('revealed', 'shared-on-reveal', { text: 'ANCIENT SEAL', revealed: true }),
      makeTextDrawing('player-note', 'players', { text: 'PARTY CAMP', minZoom: 0.8 }),
    ];

    // At 0.5x zoom, only 'revealed' passes role + minZoom LOD
    renderSharedDrawingsOnCanvas2D(ctxMock, sceneDrawings, 0.5);
    expect(fillText).toHaveBeenCalledTimes(1);
    expect(fillText.mock.calls[0][0]).toBe('ANCIENT SEAL');

    // At 1.0x zoom, both 'revealed' and 'player-note' render; 'dm-secret' & 'unrevealed' never render
    fillText.mockClear();
    renderSharedDrawingsOnCanvas2D(ctxMock, sceneDrawings, 1.0);
    expect(fillText.mock.calls.map((c) => c[0])).toEqual(['ANCIENT SEAL', 'PARTY CAMP']);
  });
});
