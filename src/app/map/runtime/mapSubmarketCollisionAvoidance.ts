'use client';

type LayoutNode = {
  element: HTMLElement;
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
  radius: number;
  name: string;
};

type AvoidRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

const SETTINGS = {
  collisionGap: 8,
  uiGap: 8,
  edgeGap: 8,
  iterations: 52,
  attractionIterations: 36,
  spring: 0.06,
  strongSpring: 0.13,
  strongSpringDistance: 64,
  settleDelayMs: 120,
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteNumber(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function collectAvoidRects(container: HTMLElement): AvoidRect[] {
  const workspace = container.closest('.map-workspace-layout') ?? container.parentElement;
  if (!workspace) return [];

  const containerRect = container.getBoundingClientRect();
  const result: AvoidRect[] = [];
  const candidates = workspace.querySelectorAll<HTMLElement>('.map-workspace-left[data-open], .map-workspace-right[data-open], [data-map-avoidance], .workspace-restore-filter');

  for (const element of candidates) {
    if (element === container || container.contains(element)) continue;

    const style = window.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    const rect = element.getBoundingClientRect();
    if (rect.width < 24 || rect.height < 24) continue;

    // Full-map loading/error scrims are not useful avoidance targets. They are
    // transient and would make every bubble unsatisfiable while they are shown.
    const nearlyFullMap = rect.width >= containerRect.width * 0.97 && rect.height >= containerRect.height * 0.9;
    if (nearlyFullMap) continue;

    const left = rect.left - containerRect.left;
    const top = rect.top - containerRect.top;
    const right = rect.right - containerRect.left;
    const bottom = rect.bottom - containerRect.top;
    if (right <= 0 || bottom <= 0 || left >= containerRect.width || top >= containerRect.height) continue;

    result.push({
      left: clamp(left, 0, containerRect.width),
      top: clamp(top, 0, containerRect.height),
      right: clamp(right, 0, containerRect.width),
      bottom: clamp(bottom, 0, containerRect.height),
    });
  }

  return result;
}

function keepInsideMap(node: LayoutNode, width: number, height: number): void {
  const minX = node.radius + SETTINGS.edgeGap;
  const maxX = width - node.radius - SETTINGS.edgeGap;
  const minY = node.radius + SETTINGS.edgeGap;
  const maxY = height - node.radius - SETTINGS.edgeGap;

  if (maxX >= minX) node.x = clamp(node.x, minX, maxX);
  if (maxY >= minY) node.y = clamp(node.y, minY, maxY);
}

function pushOutsideUi(node: LayoutNode, rect: AvoidRect, width: number, height: number): void {
  const padding = node.radius + SETTINGS.uiGap;
  const expanded = {
    left: rect.left - padding,
    top: rect.top - padding,
    right: rect.right + padding,
    bottom: rect.bottom + padding,
  };

  if (
    node.x <= expanded.left ||
    node.x >= expanded.right ||
    node.y <= expanded.top ||
    node.y >= expanded.bottom
  ) {
    return;
  }

  const minX = node.radius + SETTINGS.edgeGap;
  const maxX = width - node.radius - SETTINGS.edgeGap;
  const minY = node.radius + SETTINGS.edgeGap;
  const maxY = height - node.radius - SETTINGS.edgeGap;

  const candidates = [
    { x: expanded.left, y: node.y },
    { x: expanded.right, y: node.y },
    { x: node.x, y: expanded.top },
    { x: node.x, y: expanded.bottom },
  ].filter(candidate => (
    candidate.x >= minX &&
    candidate.x <= maxX &&
    candidate.y >= minY &&
    candidate.y <= maxY
  ));

  if (!candidates.length) return;

  candidates.sort((a, b) => {
    const aDistance = (a.x - node.x) ** 2 + (a.y - node.y) ** 2;
    const bDistance = (b.x - node.x) ** 2 + (b.y - node.y) ** 2;
    return aDistance - bDistance;
  });

  node.x = candidates[0].x;
  node.y = candidates[0].y;
}

function separatePair(a: LayoutNode, b: LayoutNode, aIndex: number, bIndex: number): void {
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  const distance = Math.hypot(dx, dy);
  const minimumDistance = a.radius + b.radius + SETTINGS.collisionGap;
  if (distance >= minimumDistance) return;

  if (distance < 0.001) {
    const angle = (((aIndex + 1) * 53 + (bIndex + 1) * 97) % 360) * (Math.PI / 180);
    dx = Math.cos(angle);
    dy = Math.sin(angle);
  } else {
    dx /= distance;
    dy /= distance;
  }
  const push = (minimumDistance - distance) / 2 + 0.05;
  a.x -= dx * push;
  a.y -= dy * push;
  b.x += dx * push;
  b.y += dy * push;
}

function solve(nodes: LayoutNode[], avoidRects: AvoidRect[], width: number, height: number): void {
  nodes.sort((a, b) => (
    a.anchorY - b.anchorY ||
    a.anchorX - b.anchorX ||
    a.name.localeCompare(b.name, 'zh-CN')
  ));

  for (let iteration = 0; iteration < SETTINGS.iterations; iteration += 1) {
    // Finish with pure separation. Attraction on the last pass can pull
    // nearby markers back into one another on a dense city overview.
    if (iteration > 0 && iteration < SETTINGS.attractionIterations) {
      for (const node of nodes) {
        const displacement = Math.hypot(node.x - node.anchorX, node.y - node.anchorY);
        const spring = displacement > SETTINGS.strongSpringDistance
          ? SETTINGS.strongSpring
          : SETTINGS.spring;
        node.x += (node.anchorX - node.x) * spring;
        node.y += (node.anchorY - node.y) * spring;
      }
    }

    for (let aIndex = 0; aIndex < nodes.length; aIndex += 1) {
      for (let bIndex = aIndex + 1; bIndex < nodes.length; bIndex += 1) {
        separatePair(nodes[aIndex], nodes[bIndex], aIndex, bIndex);
      }
    }

    for (const node of nodes) {
      for (const rect of avoidRects) pushOutsideUi(node, rect, width, height);
      keepInsideMap(node, width, height);
    }
  }
  if (nodes.some((a, index) => nodes.slice(index + 1).some(b =>
    Math.hypot(a.x - b.x, a.y - b.y) < a.radius + b.radius + SETTINGS.collisionGap - 0.15
  ))) packCrowdedCircles(nodes, avoidRects, width, height);
}

type Point = { x: number; y: number };

function findCircleSlots(nodes: LayoutNode[], avoidRects: AvoidRect[], width: number, height: number, gap: number): Point[] | undefined {
  const radius = Math.max(...nodes.map(node => node.radius));
  const inset = radius + SETTINGS.edgeGap;
  const padding = radius + SETTINGS.uiGap;
  // Allow for quarter-pixel rounding when publishing positions.
  const distance = 2 * radius + gap + 0.5;
  let best: Point[] | undefined;
  let bestCost = Infinity;

  for (const transpose of [false, true]) {
    const [across, along] = transpose ? [height, width] : [width, height];
    // Stagger adjacent lanes and use the available width before adding rows.
    const laneCount = Math.max(1, Math.floor((across - 2 * inset) / (distance * 0.75)));
    const lane = clamp((across - 2 * inset) / laneCount, distance * 0.75, distance * Math.sqrt(3) / 2);
    const stagger = Math.sqrt(distance ** 2 - lane ** 2);
    for (const [step, offset] of [[distance, 0], [lane, stagger]]) {
      for (const phase of offset ? [0, 1] : [0]) {
        const free: Point[] = [];
        for (let u = inset, column = phase; u <= across - inset + 1e-6; u += step, column += 1) {
          for (let v = inset + (column % 2) * offset; v <= along - inset; v += offset ? 2 * offset : distance) {
            const [x, y] = transpose ? [v, u] : [u, v];
            if (avoidRects.some(rect => x > rect.left - padding && x < rect.right + padding &&
              y > rect.top - padding && y < rect.bottom + padding)) continue;
            free.push({ x, y });
          }
        }
        if (free.length < nodes.length) continue;

        let cost = 0;
        const placements = nodes.map(node => {
          const distanceToAnchor = ({ x, y }: Point) => (x - node.anchorX) ** 2 + (y - node.anchorY) ** 2;
          free.sort((a, b) => distanceToAnchor(a) - distanceToAnchor(b));
          const point = free.shift()!;
          cost += distanceToAnchor(point);
          return point;
        });
        if (cost >= bestCost) continue;
        best = placements;
        bestCost = cost;
      }
    }
  }
  return best;
}

function packCrowdedCircles(nodes: LayoutNode[], avoidRects: AvoidRect[], width: number, height: number): void {
  // On tight viewports, preserve distinct circles and UI clearance even when
  // there is no placement with the preferred distance between every pair.
  const placements = findCircleSlots(nodes, avoidRects, width, height, SETTINGS.collisionGap) ??
    findCircleSlots(nodes, avoidRects, width, height, 0);
  placements?.forEach(({ x, y }, index) => {
    nodes[index].x = x;
    nodes[index].y = y;
  });
}

function resetBubbleShift(element: HTMLElement): void {
  element.style.removeProperty('--sm-collision-x');
  element.style.removeProperty('--sm-collision-y');
  delete element.dataset.collisionX;
  delete element.dataset.collisionY;
  delete element.dataset.collisionShifted;
}

export function installSubmarketCollisionAvoidance(
  map: any,
  container: HTMLElement,
): () => void {
  const workspace = container.closest<HTMLElement>('.map-workspace-layout');
  const openDrawer = () => workspace?.hasAttribute('data-compact')
    ? workspace.querySelector<HTMLElement>(':scope > aside[data-open]') : null;
  let drawerOpen = false;
  let frame: number | null = null;
  let settleTimer: number | null = null;
  let disposed = false;

  const schedule = () => {
    if (disposed || frame !== null) return;
    frame = window.requestAnimationFrame(() => {
      frame = null;
      layout();
    });
  };

  const scheduleSettled = () => {
    if (disposed) return;
    if (settleTimer !== null) window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(() => {
      settleTimer = null;
      schedule();
    }, SETTINGS.settleDelayMs);
  };

  const syncDrawerVisibility = () => {
    const drawer = Boolean(openDrawer());
    if (drawer || drawerOpen) {
      container.querySelectorAll<HTMLElement>('.map-submarket-bubble').forEach(bubble => {
        bubble.hidden = drawer && bubble.getAttribute('aria-pressed') !== 'true';
      });
    }
    drawerOpen = drawer;
  };

  const layout = () => {
    if (disposed || container.dataset.markerTier !== 'submarket') return;
    if (
      container.classList.contains('map-is-zooming') ||
      container.classList.contains('map-is-moving') ||
      container.classList.contains('map-marker-swapping')
    ) {
      scheduleSettled();
      return;
    }

    const containerRect = container.getBoundingClientRect();
    if (containerRect.width <= 0 || containerRect.height <= 0) return;

    const bubbles = Array.from(container.querySelectorAll<HTMLElement>('.map-submarket-bubble:not([hidden])'))
      .filter(element => {
        const style = window.getComputedStyle(element);
        return style.display !== 'none' && style.visibility !== 'hidden';
      });
    if (!bubbles.length) return;

    const nodes: LayoutNode[] = [];
    for (const element of bubbles) {
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;

      const previousX = finiteNumber(element.dataset.collisionX);
      const previousY = finiteNumber(element.dataset.collisionY);
      const computed = window.getComputedStyle(element);
      const renderedWidth = finiteNumber(computed.width, rect.width);
      const renderedHeight = finiteNumber(computed.height, rect.height);
      const radius = Math.max(renderedWidth, renderedHeight) / 2;

      const currentCenterX = rect.left - containerRect.left + rect.width / 2;
      const currentCenterY = rect.top - containerRect.top + rect.height / 2;
      // Read the currently painted translation, not the previous animation target.
      // Otherwise an interrupted CSS transition feeds its own displacement back in.
      let paintedX = previousX, paintedY = previousY;
      try {
        if (computed.transform && computed.transform !== 'none' && typeof DOMMatrixReadOnly !== 'undefined') {
          const matrix = new DOMMatrixReadOnly(computed.transform);
          paintedX = matrix.m41; paintedY = matrix.m42;
        }
      } catch { /* Older SDK browsers retain the last published translation. */ }
      const anchorX = currentCenterX - paintedX;
      const anchorY = currentCenterY - paintedY;

      nodes.push({
        element,
        anchorX,
        anchorY,
        // Solve from the geographic anchors each time; changing mode or
        // rebuilding markers must produce the same screen offsets.
        x: anchorX,
        y: anchorY,
        radius,
        name: element.dataset.submarket || element.title || element.textContent || '',
      });
    }
    if (!nodes.length) return;

    const drawer = openDrawer();
    let height = containerRect.height;
    if (drawer && workspace) {
      // Use the drawer's layout position so its slide animation cannot move the card below the final edge.
      const drawerTop = drawer.offsetHeight
        ? workspace.getBoundingClientRect().top + drawer.offsetTop
        : drawer.getBoundingClientRect().top;
      height = Math.min(height / 2, drawerTop - containerRect.top, window.innerHeight / 2 - containerRect.top);
    }
    if (height <= 0) return;
    solve(nodes, collectAvoidRects(container), containerRect.width, height);

    for (const node of nodes) {
      const shiftX = Math.round((node.x - node.anchorX) * 4) / 4;
      const shiftY = Math.round((node.y - node.anchorY) * 4) / 4;
      if (shiftX === finiteNumber(node.element.dataset.collisionX) && shiftY === finiteNumber(node.element.dataset.collisionY)) continue;
      node.element.style.setProperty('--sm-collision-x', `${shiftX}px`);
      node.element.style.setProperty('--sm-collision-y', `${shiftY}px`);
      node.element.dataset.collisionX = String(shiftX);
      node.element.dataset.collisionY = String(shiftY);
      if (Math.hypot(shiftX, shiftY) >= 6) node.element.dataset.collisionShifted = 'true';
      else delete node.element.dataset.collisionShifted;
    }
  };

  const observer = new MutationObserver(() => {
    syncDrawerVisibility();
    scheduleSettled();
    if (drawerOpen) schedule();
  });
  observer.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-pressed'] });
  const panels = new MutationObserver(() => {
    const wasOpen = drawerOpen;
    syncDrawerVisibility();
    if (wasOpen || drawerOpen) schedule();
    scheduleSettled();
  });
  if (workspace) panels.observe(workspace, { attributes: true, subtree: true, attributeFilter: ['data-open', 'data-expanded', 'data-compact'] });
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleSettled);
  resize?.observe(container);
  workspace?.querySelectorAll<HTMLElement>('.map-workspace-left, .map-workspace-right').forEach(panel => resize?.observe(panel));

  const onViewportSettled = () => schedule();
  map.on?.('zoomend', onViewportSettled);
  map.on?.('moveend', onViewportSettled);
  window.addEventListener('resize', scheduleSettled, { passive: true });

  syncDrawerVisibility();
  scheduleSettled();

  return () => {
    disposed = true;
    observer.disconnect();
    panels.disconnect(); resize?.disconnect();
    if (frame !== null) window.cancelAnimationFrame(frame);
    if (settleTimer !== null) window.clearTimeout(settleTimer);
    map.off?.('zoomend', onViewportSettled);
    map.off?.('moveend', onViewportSettled);
    window.removeEventListener('resize', scheduleSettled);
    for (const element of container.querySelectorAll<HTMLElement>('.map-submarket-bubble')) {
      element.hidden = false;
      resetBubbleShift(element);
    }
  };
}
