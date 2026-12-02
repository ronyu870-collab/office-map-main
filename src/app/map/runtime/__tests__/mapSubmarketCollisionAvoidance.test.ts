// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { installSubmarketCollisionAvoidance } from '../mapSubmarketCollisionAvoidance';

afterEach(() => { document.body.replaceChildren(); vi.useRealTimers(); });
it('avoids real sibling workspaces, settles without drift, pauses during gestures and cleans up', async () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div class="map-workspace-layout"><aside class="map-workspace-left" data-open="true"></aside><main><div id="map-container" data-marker-tier="submarket"><button class="map-submarket-bubble" style="width:108px;height:108px">CBD</button></div></main></div>';
  const container = document.getElementById('map-container')!;
  const bubble = container.querySelector<HTMLButtonElement>('button')!;
  const panel = document.querySelector<HTMLElement>('aside')!;
  const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} });
  container.getBoundingClientRect = () => rect(0, 0, 800, 500);
  panel.getBoundingClientRect = () => rect(0, 0, 300, 500);
  bubble.getBoundingClientRect = () => rect(160 + Number(bubble.dataset.collisionX ?? 0), 166 + Number(bubble.dataset.collisionY ?? 0), 108, 108);
  const callbacks = new Map<string, () => void>();
  const map = { on: (name: string, callback: () => void) => callbacks.set(name, callback), off: (name: string) => callbacks.delete(name) };
  const dispose = installSubmarketCollisionAvoidance(map, container);
  await vi.advanceTimersByTimeAsync(200);
  expect(bubble.getBoundingClientRect().left).toBeGreaterThanOrEqual(308);
  const settled = bubble.dataset.collisionX;
  callbacks.get('moveend')?.(); await vi.advanceTimersByTimeAsync(200);
  expect(bubble.dataset.collisionX).toBe(settled);
  container.classList.add('map-is-moving'); panel.removeAttribute('data-open');
  await vi.advanceTimersByTimeAsync(300);
  expect(bubble.dataset.collisionX).toBe(settled);
  container.classList.remove('map-is-moving'); callbacks.get('moveend')?.();
  await vi.advanceTimersByTimeAsync(250);
  expect(Number(bubble.dataset.collisionX)).toBeLessThan(Number(settled));
  dispose();
  expect(callbacks.size).toBe(0); expect(bubble.dataset.collisionX).toBeUndefined();
  expect(bubble.style.getPropertyValue('--sm-collision-x')).toBe('');
});

function placeBubble(container: HTMLElement, x: number, y: number) {
  const bubble = document.createElement('button');
  bubble.className = 'map-submarket-bubble';
  bubble.getBoundingClientRect = () => new DOMRect(
    x + Number(bubble.dataset.collisionX ?? 0),
    y + Number(bubble.dataset.collisionY ?? 0),
    108,
    108,
  );
  container.append(bubble);
  return bubble;
}

it('keeps diagonal circles at their anchors when their boxes overlap but their edges clear', async () => {
  vi.useFakeTimers();
  const container = document.createElement('div');
  container.dataset.markerTier = 'submarket';
  document.body.append(container);
  container.getBoundingClientRect = () => new DOMRect(0, 0, 390, 420);
  const first = placeBubble(container, 8, 8);
  const second = placeBubble(container, 92, 92);
  const third = placeBubble(container, 230, 280);
  const fourth = placeBubble(container, 230, 280);
  const dispose = installSubmarketCollisionAvoidance({}, container);
  try {
    await vi.advanceTimersByTimeAsync(200);
    expect(first.getBoundingClientRect()).toMatchObject({ x: 8, y: 8 });
    expect(second.getBoundingClientRect()).toMatchObject({ x: 92, y: 92 });
    const a = third.getBoundingClientRect();
    const b = fourth.getBoundingClientRect();
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(115.5);
  } finally { dispose(); }
});

it.each([
  { height: 676, camera: false, gap: 7.5 },
  { height: 660, camera: true, gap: 0 },
])('separates 16 circles in a narrow overview ($height px, camera: $camera)', async ({ height, camera, gap }) => {
  vi.useFakeTimers();
  const container = document.createElement('div');
  container.dataset.markerTier = 'submarket';
  document.body.append(container);
  container.getBoundingClientRect = () => new DOMRect(0, 0, 390, height);
  if (camera) {
    const control = document.createElement('div');
    control.dataset.mapAvoidance = '';
    control.getBoundingClientRect = () => new DOMRect(248, 8, 134, 46);
    document.body.append(control);
  }
  const anchors = [
    [367, 334], [316, 164], [53, 486], [233, 305], [287, 326], [68, 67],
    [90, 411], [89, 199], [203, 184], [392, 565], [-63, 12], [-10, 247],
    [282, 248], [30, 292], [586, 319], [136, 315],
  ];
  const bubbles = anchors.map(([x, y]) => placeBubble(container, x - 54, y - 54));
  const dispose = installSubmarketCollisionAvoidance({}, container);
  try {
    await vi.advanceTimersByTimeAsync(200);
    const boxes = bubbles.map(bubble => bubble.getBoundingClientRect());
    for (const [index, a] of boxes.entries()) {
      expect(a.left).toBeGreaterThanOrEqual(7.5);
      expect(a.right).toBeLessThanOrEqual(382.5);
      expect(a.top).toBeGreaterThanOrEqual(7.5);
      expect(a.bottom).toBeLessThanOrEqual(height - 7.5);
      if (camera) expect(a.right <= 240.5 || a.top >= 61.5).toBe(true);
      for (const b of boxes.slice(index + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual((a.width + b.width) / 2 + gap);
      }
    }
  } finally { dispose(); }
});

it('shows only the selected circle above a compact drawer and immediately restores all 16 on close', async () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div class="map-workspace-layout" data-compact><main><div data-marker-tier="submarket"></div></main><aside></aside></div>';
  const container = document.querySelector<HTMLElement>('[data-marker-tier]')!;
  const drawer = document.querySelector<HTMLElement>('aside')!;
  container.getBoundingClientRect = () => new DOMRect(0, 0, 390, 740);
  drawer.getBoundingClientRect = () => new DOMRect(0, 280, 390, 460);
  const bubbles = Array.from({ length: 16 }, (_, index) => {
    const bubble = placeBubble(container, 8 + (index % 3) * 116, 8 + Math.floor(index / 3) * 116);
    bubble.dataset.submarket = index === 14 ? '通惠河传媒走廊' : String(index);
    return bubble;
  });
  const visible = () => bubbles.filter(bubble => !bubble.hidden);
  const selected = bubbles[14];
  const dispose = installSubmarketCollisionAvoidance({}, container);
  try {
    expect(visible()).toHaveLength(16);
    drawer.setAttribute('data-open', 'true');
    await Promise.resolve();
    expect(visible()).toEqual([]);

    selected.setAttribute('aria-pressed', 'true');
    await Promise.resolve();
    expect(visible()).toEqual([selected]);
    await vi.advanceTimersByTimeAsync(200);
    expect(selected.getBoundingClientRect()).toMatchObject({ width: 108, height: 108 });
    expect(selected.getBoundingClientRect().top).toBeGreaterThanOrEqual(8);
    expect(selected.getBoundingClientRect().bottom).toBeLessThanOrEqual(272);

    vi.stubGlobal('innerHeight', 500);
    window.dispatchEvent(new Event('resize'));
    await vi.advanceTimersByTimeAsync(200);
    expect(selected.getBoundingClientRect().bottom).toBeLessThanOrEqual(242);

    drawer.removeAttribute('data-open');
    await Promise.resolve();
    expect(visible()).toHaveLength(16);
    await vi.advanceTimersByTimeAsync(200);
    expect(selected.getBoundingClientRect().top).toBe(472);

    drawer.setAttribute('data-open', 'true');
    container.closest('.map-workspace-layout')!.removeAttribute('data-compact');
    await Promise.resolve();
    expect(visible()).toHaveLength(16);
  } finally { dispose(); vi.unstubAllGlobals(); }
});
