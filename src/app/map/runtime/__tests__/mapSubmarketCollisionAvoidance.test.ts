// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { installSubmarketCollisionAvoidance } from '../mapSubmarketCollisionAvoidance';

afterEach(() => { document.body.replaceChildren(); vi.useRealTimers(); });
it('avoids real sibling workspaces, settles without drift, pauses during gestures and cleans up', async () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div class="map-workspace-layout"><aside class="map-workspace-left" data-open="true"></aside><main><div id="map-container" data-marker-tier="submarket"><button class="map-submarket-bubble" style="width:136px;height:48px">CBD</button></div></main></div>';
  const container = document.getElementById('map-container')!;
  const bubble = container.querySelector<HTMLButtonElement>('button')!;
  const panel = document.querySelector<HTMLElement>('aside')!;
  const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} });
  container.getBoundingClientRect = () => rect(0, 0, 800, 500);
  panel.getBoundingClientRect = () => rect(0, 0, 300, 500);
  bubble.getBoundingClientRect = () => rect(146 + Number(bubble.dataset.collisionX ?? 0), 196 + Number(bubble.dataset.collisionY ?? 0), 136, 48);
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

it('packs unequal plates using both dimensions, including at a viewport edge', async () => {
  vi.useFakeTimers();
  const container = document.createElement('div');
  container.dataset.markerTier = 'submarket';
  document.body.append(container);
  const rect = (x: number, y: number, width: number, height: number) =>
    new DOMRect(x, y, width, height);
  container.getBoundingClientRect = () => rect(0, 0, 390, 420);
  const plates = [[8, 0, 180, 58], [15, 12, 80, 44], [20, 104, 162, 58]].map(([x, y, width, height]) => {
    const button = document.createElement('button');
    button.className = 'map-submarket-bubble';
    button.getBoundingClientRect = () =>
      rect(x + Number(button.dataset.collisionX ?? 0), y + Number(button.dataset.collisionY ?? 0), width, height);
    container.append(button);
    return button;
  });
  const dispose = installSubmarketCollisionAvoidance({}, container);
  await vi.advanceTimersByTimeAsync(200);
  const boxes = plates.map(plate => plate.getBoundingClientRect());
  for (const [index, a] of boxes.entries()) {
    expect(a.left).toBeGreaterThanOrEqual(8);
    expect(a.top).toBeGreaterThanOrEqual(8);
    expect(a.right).toBeLessThanOrEqual(382);
    expect(a.bottom).toBeLessThanOrEqual(412);
    for (const b of boxes.slice(index + 1)) {
      const gap = Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom);
      expect(gap).toBeGreaterThanOrEqual(7.5);
    }
  }
  expect(boxes[0].x).toBe(8);
  expect(boxes[1].x).toBe(15);
  dispose();
});

it('separates 16 uneven plates in a narrow overview after edge constraints crowd their anchors', async () => {
  vi.useFakeTimers();
  const container = document.createElement('div');
  container.dataset.markerTier = 'submarket';
  document.body.append(container);
  container.getBoundingClientRect = () => new DOMRect(0, 0, 390, 540);
  const anchors = [
    [367, 334], [316, 164], [53, 486], [233, 305], [287, 326], [68, 67],
    [90, 411], [89, 199], [203, 184], [392, 565], [-63, 12], [-10, 247],
    [282, 248], [30, 292], [586, 319], [136, 315],
  ];
  const plates = anchors.map(([x, y], index) => {
    const compact = [2, 10, 11, 13].includes(index);
    const width = compact ? 88 : index === 1 ? 179 : 125;
    const height = compact ? 44 : 59;
    const button = document.createElement('button');
    button.className = 'map-submarket-bubble';
    button.dataset.submarket = String(index);
    button.getBoundingClientRect = () => new DOMRect(
      x - width / 2 + Number(button.dataset.collisionX ?? 0),
      y - height / 2 + Number(button.dataset.collisionY ?? 0),
      width,
      height,
    );
    container.append(button);
    return button;
  });
  const dispose = installSubmarketCollisionAvoidance({}, container);
  await vi.advanceTimersByTimeAsync(200);
  const boxes = plates.map(plate => plate.getBoundingClientRect());
  for (const [index, a] of boxes.entries()) {
    expect(a.left).toBeGreaterThanOrEqual(7.5);
    expect(a.right).toBeLessThanOrEqual(382.5);
    expect(a.top).toBeGreaterThanOrEqual(7.5);
    expect(a.bottom).toBeLessThanOrEqual(532.5);
    for (const b of boxes.slice(index + 1)) {
      expect(Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom)).toBeGreaterThanOrEqual(7.5);
    }
  }
  dispose();
});

it('shows only the selected plate above a compact drawer and immediately restores all 16 on close', async () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div class="map-workspace-layout" data-compact><main><div data-marker-tier="submarket"></div></main><aside></aside></div>';
  const container = document.querySelector<HTMLElement>('[data-marker-tier]')!;
  const drawer = document.querySelector<HTMLElement>('aside')!;
  container.getBoundingClientRect = () => new DOMRect(0, 0, 390, 640);
  drawer.getBoundingClientRect = () => new DOMRect(0, 280, 390, 360);
  const plates = Array.from({ length: 16 }, (_, index) => {
    const bubble = document.createElement('button');
    bubble.className = 'map-submarket-bubble';
    bubble.dataset.submarket = index === 14 ? '通惠河传媒走廊' : String(index);
    bubble.getBoundingClientRect = () => new DOMRect(
      8 + (index % 3) * 128 + Number(bubble.dataset.collisionX ?? 0),
      88 + Math.floor(index / 3) * 64 + Number(bubble.dataset.collisionY ?? 0), 114, 48,
    );
    container.append(bubble);
    return bubble;
  });
  const visible = () => plates.filter(plate => !plate.hidden);
  const selected = plates[14];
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
    expect(selected.getBoundingClientRect().bottom).toBeLessThanOrEqual(272);

    vi.stubGlobal('innerHeight', 500);
    window.dispatchEvent(new Event('resize'));
    await vi.advanceTimersByTimeAsync(200);
    expect(selected.getBoundingClientRect().bottom).toBeLessThanOrEqual(242);

    drawer.removeAttribute('data-open');
    await Promise.resolve();
    expect(visible()).toHaveLength(16);
    await vi.advanceTimersByTimeAsync(200);
    expect(selected.getBoundingClientRect().top).toBe(344);

    drawer.setAttribute('data-open', 'true');
    container.closest('.map-workspace-layout')!.removeAttribute('data-compact');
    await Promise.resolve();
    expect(visible()).toHaveLength(16);
  } finally { dispose(); vi.unstubAllGlobals(); }
});
