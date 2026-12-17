'use client';

import * as React from 'react';

import type { MapController } from '@/src/services/MapController';
import type { Camera } from '../workspace/continuity';
import { installMapInteractionHardening } from './mapInteractionHardening';
import { installMapStartupOptimization } from './mapStartupOptimization';
import { recordMapStartup } from '@/src/utils/mapStartupProbe';

type MapRuntimeOptions = {
  enabled: boolean;
  containerId: string;
  userRole: string;
  currentUserId: string | null;
  initialCamera?: Camera | null;
  onEditBuildingMetrics: (buildingId: string, buildingName: string) => void;
  onReady: (controller: MapController, isCancelled: () => boolean) => Promise<void> | void;
  onError: (message: string | null) => void;
};

export type MapRuntimeHandle = {
  controllerRef: React.MutableRefObject<any>;
  mapReady: boolean;
  mapStage: 'sdk' | 'tiles' | 'ready' | 'error';
  controllerGeneration: number;
  shouldReloadOnRetry: () => boolean;
  retryMap: () => void;
};

type RetryReloadReason = 'sdk_timeout' | 'chunk' | null;

const MAP_SURFACE_HIDDEN_ATTRIBUTES = ['inert', 'aria-hidden', 'hidden'];
const MAP_SURFACE_HIDDEN_SELECTOR = '[inert], [aria-hidden="true"], [hidden]';
const INITIAL_TILES_GRACE_MS = 4000;
const INITIAL_TILES_POLL_MS = 500;
const CANVAS_PROBE_SIZE = 32;

type AMapInstanceLike = {
  on?: (eventName: string, handler: () => void) => void;
  off?: (eventName: string, handler: () => void) => void;
  resize?: () => void;
  getLayers?: () => unknown[];
  setLayers?: (layers: unknown[]) => void;
  setMapStyle?: (style: string) => void;
};

type MapVisualSnapshot = {
  width: number;
  height: number;
  amapRootPresent: boolean;
  amapRootVisible: boolean;
  renderNodeCount: number;
  canvasCount: number;
  overlayRootPresent: boolean;
  layerCount: number | null;
};

function getControllerMap(controller: MapController): AMapInstanceLike | null {
  const getMapInstance = (controller as MapController & { getMapInstance?: () => unknown }).getMapInstance;
  if (typeof getMapInstance !== 'function') return null;
  return (getMapInstance.call(controller) as AMapInstanceLike | null) ?? null;
}

function buildAmapConfigHint(): string {
  const missingConfig: string[] = [];
  if (!process.env.NEXT_PUBLIC_AMAP_KEY?.trim()) missingConfig.push('NEXT_PUBLIC_AMAP_KEY');
  if (!process.env.NEXT_PUBLIC_AMAP_SECURITY_CODE?.trim()) missingConfig.push('NEXT_PUBLIC_AMAP_SECURITY_CODE');

  if (missingConfig.length > 0) {
    return `Vercel Production 环境缺少 ${missingConfig.join('、')}`;
  }

  return '请检查高德 Web JS API 配置、浏览器 WebGL/硬件加速以及当前网络是否能访问高德地图资源';
}

function assertMapInstanceCreated(controller: MapController) {
  if (getControllerMap(controller)) return;
  throw new Error(`高德地图初始化失败：未创建地图实例。${buildAmapConfigHint()}`);
}

function nextPaint(): Promise<void> {
  return new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function readVisualSnapshot(controller: MapController, containerId: string): MapVisualSnapshot {
  const map = getControllerMap(controller);
  const container = document.getElementById(containerId);
  const rect = container?.getBoundingClientRect();
  const amapRoot = container?.querySelector<HTMLElement>('.amap-maps, .amap-map') ?? null;
  const rootStyle = amapRoot ? window.getComputedStyle(amapRoot) : null;
  const rootRect = amapRoot?.getBoundingClientRect();
  const amapRootVisible = Boolean(
    amapRoot &&
    rootStyle &&
    rootStyle.display !== 'none' &&
    rootStyle.visibility !== 'hidden' &&
    Number(rootStyle.opacity || '1') > 0 &&
    (rootRect?.width ?? 0) > 0 &&
    (rootRect?.height ?? 0) > 0
  );

  let layerCount: number | null = null;
  try {
    const layers = map?.getLayers?.();
    if (Array.isArray(layers)) layerCount = layers.length;
  } catch {
    layerCount = null;
  }

  return {
    width: Math.round(rect?.width ?? 0),
    height: Math.round(rect?.height ?? 0),
    amapRootPresent: Boolean(amapRoot),
    amapRootVisible,
    renderNodeCount: container?.querySelectorAll('.amap-layer, .amap-layers, canvas, .amap-tile, .amap-tile-container').length ?? 0,
    canvasCount: container?.querySelectorAll('canvas').length ?? 0,
    overlayRootPresent: Boolean(container?.querySelector('.amap-overlays')),
    layerCount,
  };
}

function snapshotLooksHealthy(snapshot: MapVisualSnapshot): boolean {
  // Layout owns the usable map size. A rendered short-stage surface can be
  // under 100px high; health checks must still reject zero size or missing layers.
  return snapshot.width > 0 &&
    snapshot.height > 0 &&
    snapshot.amapRootPresent &&
    snapshot.amapRootVisible &&
    snapshot.renderNodeCount > 0 &&
    snapshot.layerCount !== 0;
}

function inspectCanvasSurface(canvas: HTMLCanvasElement): 'painted' | 'blank' | 'empty' | 'unreadable' {
  const size = CANVAS_PROBE_SIZE;
  let ctx: CanvasRenderingContext2D | null;
  try {
    const probe = document.createElement('canvas');
    probe.width = size;
    probe.height = size;
    ctx = probe.getContext('2d', { willReadFrequently: true });
    if (!ctx) return 'unreadable';
    ctx.clearRect(0, 0, size, size);
  } catch {
    return 'unreadable';
  }

  let pixels: ImageData;
  try {
    ctx.drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, size, size);
    pixels = ctx.getImageData(0, 0, size, size);
  } catch {
    return 'unreadable';
  }

  const { data } = pixels;
  let firstVisible = -1;
  let variedCount = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] <= 16) continue;
    if (firstVisible === -1) {
      firstVisible = i;
      continue;
    }
    const colorDelta = Math.abs(data[i] - data[firstVisible]) +
      Math.abs(data[i + 1] - data[firstVisible + 1]) +
      Math.abs(data[i + 2] - data[firstVisible + 2]);
    if (colorDelta >= 12 || Math.abs(data[i + 3] - data[firstVisible + 3]) >= 16) {
      variedCount++;
      if (variedCount >= 4) return 'painted';
    }
  }
  return firstVisible === -1 ? 'empty' : 'blank';
}

function snapshotHasRenderedSurface(snapshot: MapVisualSnapshot, container: HTMLElement): boolean {
  if (!snapshotLooksHealthy(snapshot)) return false;
  const containerRect = container.getBoundingClientRect();

  const isVisible = (element: HTMLElement) => {
    if (element.closest(MAP_SURFACE_HIDDEN_SELECTOR)) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const intersectsContainer = rect.right > containerRect.left && rect.left < containerRect.right &&
      rect.bottom > containerRect.top && rect.top < containerRect.bottom;
    if (!intersectsContainer) return false;
    for (let node: HTMLElement | null = element; node && node !== container; node = node.parentElement) {
      const style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || '1') <= 0) return false;
    }
    return true;
  };

  return Array.from(container.querySelectorAll<HTMLImageElement>('img.amap-tile, .amap-tile img')).some(tile => (
    tile.complete && tile.naturalWidth > 0 && tile.naturalHeight > 0 && isVisible(tile)
  )) || Array.from(container.querySelectorAll('canvas')).some(canvas => (
    canvas.width > 0 && canvas.height > 0 && isVisible(canvas) && inspectCanvasSurface(canvas) === 'painted'
  ));
}

function formatVisualSnapshot(snapshot: MapVisualSnapshot): string {
  return [
    `容器 ${snapshot.width}×${snapshot.height}`,
    `AMap根节点 ${snapshot.amapRootPresent ? '存在' : '缺失'}`,
    `根节点 ${snapshot.amapRootVisible ? '可见' : '不可见'}`,
    `渲染节点 ${snapshot.renderNodeCount}`,
    `Canvas ${snapshot.canvasCount}`,
    `Overlay ${snapshot.overlayRootPresent ? '存在' : '缺失'}`,
    `底图层 ${snapshot.layerCount ?? '未知'}`,
  ].join('；');
}

/** A full reading surface intentionally makes the canvas inert/hidden. */
async function waitForMapSurfaceVisibility(containerId: string, signal: AbortSignal): Promise<void> {
  const hidden = () => document.getElementById(containerId)?.closest(MAP_SURFACE_HIDDEN_SELECTOR);
  if (signal.aborted || !hidden()) return;
  await new Promise<void>(resolve => {
    const finish = () => { observer.disconnect(); signal.removeEventListener('abort', finish); resolve(); };
    const check = () => { if (signal.aborted || !hidden()) finish(); };
    const observer = new MutationObserver(check);
    observer.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: MAP_SURFACE_HIDDEN_ATTRIBUTES });
    signal.addEventListener('abort', finish, { once: true });
    check();
  });
}

function isCanvasProvablyBlank(container: HTMLElement | null): boolean {
  if (!container) return false;
  const hasVisibleTile = Array.from(container.querySelectorAll<HTMLImageElement>('img.amap-tile, .amap-tile img')).some(tile => (
    tile.complete && tile.naturalWidth > 0 && tile.naturalHeight > 0
  ));
  if (hasVisibleTile) return false;
  const canvases = Array.from(container.querySelectorAll('canvas')).filter(canvas => canvas.width > 0 && canvas.height > 0);
  if (canvases.length === 0) return false;
  let inspected = 0;
  for (const canvas of canvases) {
    const state = inspectCanvasSurface(canvas);
    if (state === 'painted' || state === 'unreadable') return false;
    inspected++;
  }
  return inspected > 0;
}

async function repairAndVerifyMapVisuals(
  controller: MapController,
  containerId: string,
  isCancelled: () => boolean,
  signal: AbortSignal,
): Promise<void> {
  const map = getControllerMap(controller);
  if (!map) return;

  await waitForMapSurfaceVisibility(containerId, signal);
  if (isCancelled()) return;
  await nextPaint();
  if (isCancelled()) return;

  try {
    map.resize?.();
  } catch (error) {
    console.warn('[MapRuntime] AMap resize failed', error);
  }

  const container = document.getElementById(containerId);

  // Check immediately after the tile wait. Give a transiently incomplete
  // visual tree or blank WebGL canvas a brief grace window before recovery.
  let snapshot = readVisualSnapshot(controller, containerId);
  if (snapshotLooksHealthy(snapshot) && !isCanvasProvablyBlank(container)) return;

  await wait(350);
  await waitForMapSurfaceVisibility(containerId, signal);
  if (isCancelled()) return;

  snapshot = readVisualSnapshot(controller, containerId);
  if (snapshotLooksHealthy(snapshot) && !isCanvasProvablyBlank(container)) return;

  console.warn('[MapRuntime] AMap visual layer unhealthy or blank; attempting recovery', snapshot);

  const amapGlobal = (window as typeof window & {
    AMap?: {
      createDefaultLayer?: (options?: Record<string, unknown>) => unknown;
      TileLayer?: new (options?: Record<string, unknown>) => unknown;
    };
  }).AMap;

  try {
    if (typeof amapGlobal?.createDefaultLayer === 'function' && typeof map.setLayers === 'function') {
      const defaultLayer = amapGlobal.createDefaultLayer({
        zooms: [3, 20],
        visible: true,
        opacity: 1,
        zIndex: 0,
      });
      map.setLayers([defaultLayer]);
    }
    map.setMapStyle?.('amap://styles/normal');
    map.resize?.();
  } catch (error) {
    console.warn('[MapRuntime] AMap standard-layer recovery failed', error);
  }

  await wait(1200);
  await waitForMapSurfaceVisibility(containerId, signal);
  if (isCancelled()) return;
  await nextPaint();
  if (isCancelled()) return;

  snapshot = readVisualSnapshot(controller, containerId);
  if (snapshotLooksHealthy(snapshot) && !isCanvasProvablyBlank(container)) {
    console.info('[MapRuntime] AMap visual layer recovered', snapshot);
    return;
  }

  // Fallback to standard raster road tiles when vector style/WebGL tile loading fails (e.g. AMap loadData rejection).
  if (typeof amapGlobal?.TileLayer === 'function' && typeof map.setLayers === 'function') {
    try {
      const rasterLayer = new amapGlobal.TileLayer({
        tileUrl: 'https://webrd0[1,2,3,4].is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x=[x]&y=[y]&z=[z]',
        zooms: [3, 20],
        visible: true,
        opacity: 1,
        zIndex: 0,
      });
      map.setLayers([rasterLayer]);
      map.resize?.();
      await wait(1000);
      await waitForMapSurfaceVisibility(containerId, signal);
      if (isCancelled()) return;
      await nextPaint();
      if (isCancelled()) return;
    } catch (error) {
      console.warn('[MapRuntime] AMap raster TileLayer fallback failed', error);
    }
  }

  snapshot = readVisualSnapshot(controller, containerId);
  if (snapshotLooksHealthy(snapshot)) {
    if (isCanvasProvablyBlank(container)) {
      console.warn('[MapRuntime] AMap base tiles remained blank after fallback; continuing with markers', snapshot);
    } else {
      console.info('[MapRuntime] AMap visual layer recovered via raster fallback', snapshot);
    }
    return;
  }

  throw new Error(
    `高德地图渲染层初始化异常（${formatVisualSnapshot(snapshot)}）。` +
    '页面业务数据已加载，但地图可视层未正常建立。请确认浏览器已开启硬件加速/WebGL，并检查当前网络是否拦截 webapi.amap.com 等高德资源。',
  );
}

async function waitForInitialMapTiles(
  controller: MapController,
  containerId: string,
  signal: AbortSignal,
  timeoutMs = 15000,
): Promise<void> {
  const map = getControllerMap(controller);
  if (!map || signal.aborted || controller.areInitialTilesReady()) return;
  const container = document.getElementById(containerId);
  const hasRenderedSurface = () => container && snapshotHasRenderedSurface(readVisualSnapshot(controller, containerId), container);

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let visibleSince: number | null = null;
    let visibleMs = 0;
    let nextCheckAt = INITIAL_TILES_GRACE_MS;
    let triedResize = false;

    const settle = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('visibilitychange', update);
      signal.removeEventListener('abort', handleComplete);
      map.off?.('complete', handleComplete);
      callback();
    };

    const handleComplete = () => settle(resolve);

    const update = () => {
      if (settled) return;
      clearTimeout(timer);
      const now = performance.now();
      if (visibleSince !== null) visibleMs += now - visibleSince;
      visibleSince = null;
      if (document.visibilityState === 'hidden' || container?.closest(MAP_SURFACE_HIDDEN_SELECTOR)) return;
      visibleSince = now;

      if (visibleMs >= nextCheckAt || visibleMs >= timeoutMs) {
        nextCheckAt = visibleMs + INITIAL_TILES_POLL_MS;
        if (hasRenderedSurface()) {
          if (!triedResize) {
            triedResize = true;
            try {
              map.resize?.();
            } catch (error) {
              console.warn('[MapRuntime] AMap resize failed', error);
            }
          }
          // resize can also deliver complete synchronously.
          if (settled) return;
          if (hasRenderedSurface()) {
            console.warn('[MapRuntime] AMap complete event delayed; proceeding with healthy visual surface');
            handleComplete();
            return;
          }
        }
      }

      if (visibleMs >= timeoutMs) {
        settle(() => reject(new Error(`高德地图初始化超时。${buildAmapConfigHint()}`)));
        return;
      }
      timer = setTimeout(update, Math.min(nextCheckAt, timeoutMs) - visibleMs);
    };

    const observer = new MutationObserver(update);
    map.on?.('complete', handleComplete);
    if (settled) return;
    if (signal.aborted) {
      handleComplete();
      return;
    }
    for (let node = container; node; node = node.parentElement) {
      observer.observe(node, { attributes: true, attributeFilter: MAP_SURFACE_HIDDEN_ATTRIBUTES });
    }
    document.addEventListener('visibilitychange', update);
    signal.addEventListener('abort', handleComplete, { once: true });
    update();
  });
}

export function useMapRuntime({
  enabled,
  containerId,
  userRole,
  currentUserId,
  initialCamera,
  onEditBuildingMetrics,
  onReady,
  onError,
}: MapRuntimeOptions): MapRuntimeHandle {
  const controllerRef = React.useRef<any>(null);
  const [mapReady, setMapReady] = React.useState(false);
  const [mapStage, setMapStage] = React.useState<MapRuntimeHandle['mapStage']>('sdk');
  const [retryReloadReason, setRetryReloadReason] = React.useState<RetryReloadReason>(null);
  const [retryNonce, setRetryNonce] = React.useState(0);
  const [controllerGeneration, setControllerGeneration] = React.useState(0);
  const sdkReadyCheck = React.useRef<(() => boolean) | null>(null);
  const retryMap = React.useCallback(() => setRetryNonce(nonce => nonce + 1), []);
  const shouldReloadOnRetry = React.useCallback(() => (
    retryReloadReason === 'chunk' || (retryReloadReason === 'sdk_timeout' && !sdkReadyCheck.current?.())
  ), [retryReloadReason]);

  const roleRef = React.useRef(userRole);
  const userIdRef = React.useRef(currentUserId);
  const editRef = React.useRef(onEditBuildingMetrics);
  const readyRef = React.useRef(onReady);
  const errorRef = React.useRef(onError);
  const initialCameraRef = React.useRef(initialCamera);

  roleRef.current = userRole;
  userIdRef.current = currentUserId;
  editRef.current = onEditBuildingMetrics;
  readyRef.current = onReady;
  errorRef.current = onError;
  React.useEffect(() => {
    initialCameraRef.current = initialCamera;
  }, [initialCamera]);

  const applyAdminMode = React.useCallback((controller: MapController) => {
    const isAdmin = roleRef.current === 'admin';
    controller.setAdminMode(
      isAdmin,
      userIdRef.current || undefined,
      isAdmin
        ? (buildingId: string, buildingName: string) => editRef.current(buildingId, buildingName)
        : undefined,
    );
  }, []);

  React.useEffect(() => {
    setRetryReloadReason(null);
    if (!enabled) {
      setMapReady(false);
      return;
    }

    let cancelled = false;
    const visibilityAbort = new AbortController();
    let ownedController: MapController | null = null;
    let hardeningCleanup: (() => void) | null = null;
    let startupOptimizationCleanup: (() => void) | null = null;

    errorRef.current(null);
    setMapReady(false);
    setMapStage('sdk');

    void (async () => {
      try {
        recordMapStartup('authorized');
        const mapControllerModule = await import('@/src/services/MapController');
        if (cancelled) return;

        sdkReadyCheck.current = () => mapControllerModule.isAmapSdkReady();
        const controller = new mapControllerModule.MapController();
        recordMapStartup('controller_ready');
        ownedController = controller;
        controllerRef.current = controller;
        if (retryNonce > 0) setControllerGeneration(generation => generation + 1);
        // Authorized business actions do not depend on SDK visibility/readiness.
        applyAdminMode(controller);
        startupOptimizationCleanup = installMapStartupOptimization(controller);

        // Start Supabase/business-data work as soon as the controller exists.
        // MapClient's startup callback does not require an initialized AMap
        // instance, so this runs in parallel with loader/tile initialization.
        const startupWorkPromise = Promise.resolve(
          readyRef.current(controller, () => cancelled),
        ).catch((error) => {
          if (!cancelled) console.error('[MapRuntime] parallel startup work failed', error);
        });

        // A validated return snapshot is available before the SDK starts. Avoid
        // loading the default city tiles/glyphs only to replace them on restore.
        // This is an initial option, not a dependency that recreates a live map.
        const camera = initialCameraRef.current;
        if (camera) {
          await controller.initMap(containerId, { lng: camera.center[0], lat: camera.center[1] }, { zoom: camera.zoom });
        } else {
          await controller.initMap(containerId);
        }
        if (cancelled) return;

        assertMapInstanceCreated(controller);
        setMapStage('tiles');
        await waitForInitialMapTiles(controller, containerId, visibilityAbort.signal);
        if (cancelled) return;

        await repairAndVerifyMapVisuals(controller, containerId, () => cancelled, visibilityAbort.signal);
        if (cancelled) return;
        recordMapStartup('visual_ready');

        hardeningCleanup = installMapInteractionHardening(controller, containerId);

        applyAdminMode(controller);
        setMapReady(true); setMapStage('ready');
        await startupWorkPromise;
      } catch (error) {
        if (!cancelled) {
          console.error('[MapRuntime] map initialization failed', error);
          let reloadReason: RetryReloadReason = null;
          let message = error instanceof Error ? error.message : '地图初始化失败';
          if (error instanceof Error) {
            if (error.name === 'AmapSdkLoadTimeoutError') reloadReason = 'sdk_timeout';
            else if (error.name === 'ChunkLoadError' ||
              /Loading chunk .* failed|Failed to fetch dynamically imported module|Importing a module script failed/i.test(error.message)) {
              reloadReason = 'chunk';
              message = '地图组件暂时无法加载，请点击重新加载。';
            }
          }
          setRetryReloadReason(reloadReason);
          errorRef.current(message);
          setMapReady(false); setMapStage('error');
        }
      }
    })();

    return () => {
      cancelled = true;
      visibilityAbort.abort();
      setMapReady(false);
      hardeningCleanup?.();
      hardeningCleanup = null;
      startupOptimizationCleanup?.();
      startupOptimizationCleanup = null;
      if (controllerRef.current === ownedController) controllerRef.current = null;
      ownedController?.destroy();
    };
  }, [applyAdminMode, containerId, enabled, retryNonce]);

  React.useEffect(() => {
    if (!controllerRef.current) return;
    applyAdminMode(controllerRef.current as MapController);
  }, [applyAdminMode, currentUserId, mapReady, userRole]);

  return { controllerRef, mapReady, mapStage, controllerGeneration, shouldReloadOnRetry, retryMap };
}
