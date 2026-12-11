import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({ load: vi.fn(), reset: vi.fn() }));
vi.mock('@amap/amap-jsapi-loader', () => ({ default: sdk }));
const auditBuildingReading = vi.hoisted(() => vi.fn());
vi.mock('@/src/utils/buildingReadingAudit', () => ({ auditBuildingReading }));

import { useMapRuntime } from '@/src/app/map/runtime/useMapRuntime';
import type { MapController } from '@/src/services/MapController';
import type { WorkspaceBuilding } from '../workspace/buildingDetail';

type TileTiming = 'early' | 'late' | 'missing';
type AmapFixture = {
  instance: (options: unknown) => void;
  listeners: Array<() => void>;
  add: (marker: unknown) => void;
  remove: (marker: unknown) => void;
};

function installAmapFixture(timing: TileTiming, surface = '', id = 'initial-tiles-map') {
  const wrapper = document.createElement('div');
  const container = document.createElement('div');
  container.id = id;
  wrapper.append(container);
  document.body.append(wrapper);
  const visibleRect = new DOMRect(0, 0, 1280, 720);
  vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(visibleRect);

  const listeners: Array<() => void> = [];
  const complete = vi.fn(() => {
    [...listeners].forEach(listener => listener());
  });
  const instance = vi.fn<(options: unknown) => void>(() => {
    container.innerHTML = `<div class="amap-maps"><div class="amap-layer">${surface}</div></div>`;
    vi.spyOn(container.firstElementChild!, 'getBoundingClientRect').mockReturnValue(visibleRect);
    for (const medium of container.querySelectorAll('canvas, img')) {
      vi.spyOn(medium, 'getBoundingClientRect').mockReturnValue(visibleRect);
    }
    if (timing === 'early') queueMicrotask(complete);
  });
  const add = vi.fn();
  const remove = vi.fn();
  fixtures.set(id, { instance, listeners, add, remove });
  return { complete, container, instance, listeners, wrapper, add, remove };
}

const fixtures = new Map<string, AmapFixture>();
const amap = {
  Map: class {
    private readonly fixture: AmapFixture;

    constructor(id: string, options: unknown) {
      this.fixture = fixtures.get(id)!;
      this.fixture.instance(options);
    }
    on(event: string, callback: () => void) {
      if (event === 'complete') this.fixture.listeners.push(callback);
    }
    off(event: string, callback: () => void) {
      if (event !== 'complete') return;
      const index = this.fixture.listeners.indexOf(callback);
      if (index !== -1) this.fixture.listeners.splice(index, 1);
    }
    resize() {}
    add(marker: unknown) { this.fixture.add(marker); }
    remove(marker: unknown) { this.fixture.remove(marker); }
    getLayers() { return [{}]; }
    destroy() { this.fixture.listeners.length = 0; }
  },
  InfoWindow: class { close() {} },
  Marker: class { constructor(readonly options: { position: number[] }) {} },
  Pixel: class {},
};

function startMap(containerId = 'initial-tiles-map') {
  const onError = vi.fn();
  const hook = renderHook(() => useMapRuntime({
    enabled: true,
    containerId,
    userRole: 'viewer',
    currentUserId: 'test-viewer',
    onEditBuildingMetrics: vi.fn(),
    onReady: vi.fn(),
    onError,
  }));
  return { ...hook, onError };
}

function useTileClock() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  return (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

type CanvasReadback = 'empty' | 'blank' | 'painted' | 'tainted' | 'unreadable';

function mockCanvasReadback(canvas: HTMLCanvasElement, initialReadback: CanvasReadback) {
  const getImageData = vi.fn();
  const setReadback = (readback: CanvasReadback) => {
    const data = new Uint8ClampedArray(32 * 32 * 4);
    if (readback === 'blank' || readback === 'painted') {
      for (let i = 0; i < data.length; i += 4) data.set([245, 245, 245, 255], i);
      if (readback === 'painted') {
        for (let i = 64; i < 80; i += 4) data.set([182, 200, 220, 255], i);
      }
    }
    getImageData.mockImplementation(() => {
      if (readback === 'tainted') throw new DOMException('Tainted canvas', 'SecurityError');
      if (readback === 'unreadable') throw new Error('Readback failed');
      return { data };
    });
  };
  setReadback(initialReadback);
  const probe = {
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    getImageData,
  } as unknown as CanvasRenderingContext2D;
  // A call on the SDK canvas could return a live context even though it is empty.
  const gl = {
    isContextLost: () => false,
    getContextAttributes: () => ({ preserveDrawingBuffer: false }),
  } as WebGLRenderingContext;
  const sdkGetContext = vi.spyOn(canvas, 'getContext').mockReturnValue(gl);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(type => type === '2d' ? probe : null);
  return { sdkGetContext, getImageData, setReadback };
}

beforeEach(() => {
  sdk.load.mockReset().mockResolvedValue(amap);
  sdk.reset.mockReset();
  auditBuildingReading.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  fixtures.clear();
});

describe('initial AMap tiles through the map runtime', () => {
  it('becomes ready when the SDK completes once before controller initialization returns', async () => {
    const { complete, instance } = installAmapFixture('early');
    const { result, onError } = startMap();

    await act(async () => { await vi.dynamicImportSettled(); });
    expect(complete).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current.mapReady).toBe(true));
    expect(instance).toHaveBeenCalledWith(expect.objectContaining({ WebGLParams: { preserveDrawingBuffer: true } }));
    expect(onError.mock.calls).toEqual([[null]]);
  });

  it('waits for the SDK if it has not yet completed', async () => {
    const { complete, instance } = installAmapFixture('late');
    const { result, onError } = startMap();

    await act(async () => { await vi.dynamicImportSettled(); });
    expect(instance).toHaveBeenCalledTimes(1);
    expect(result.current.mapReady).toBe(false);
    act(() => complete());
    await waitFor(() => expect(result.current.mapReady).toBe(true));
    expect(onError.mock.calls).toEqual([[null]]);
  });

  it('accepts a painted canvas after four visible seconds without complete', async () => {
    const advance = useTileClock();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { complete, container } = installAmapFixture('missing', '<canvas width="640" height="360"></canvas>');
    const { result, onError } = startMap();

    await act(async () => { await vi.dynamicImportSettled(); });
    const { sdkGetContext } = mockCanvasReadback(container.querySelector('canvas')!, 'painted');
    await advance(3999);
    expect(result.current.mapStage).toBe('tiles');
    await advance(1);
    vi.useRealTimers();
    await waitFor(() => expect(result.current.mapReady).toBe(true));
    expect(complete).not.toHaveBeenCalled();
    expect(sdkGetContext).not.toHaveBeenCalled();
    expect(onError.mock.calls).toEqual([[null]]);
    expect(warn).toHaveBeenCalledWith('[MapRuntime] AMap complete event delayed; proceeding with healthy visual surface');
  });

  it.each(['', '<canvas width="0" height="0"></canvas>', '<canvas style="display:none"></canvas>'])(
    'times out after fifteen visible seconds with no rendered surface (%s)', async surface => {
      const advance = useTileClock();
      const { instance } = installAmapFixture('missing', surface);
      const { result, onError } = startMap();

      await act(async () => { await vi.dynamicImportSettled(); });
      expect(instance).toHaveBeenCalledTimes(1);
      await advance(14999);
      expect(onError.mock.calls).toEqual([[null]]);
      await advance(1);
      expect(result.current.mapReady).toBe(false);
      expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('高德地图初始化超时'));
    },
  );

  it.each([
    { reason: 'transparent without tiles', readback: 'empty' },
    { reason: 'transparent with successful tiles', readback: 'empty', successfulTile: true },
    { reason: 'solid color with successful tiles', readback: 'blank', successfulTile: true },
    { reason: 'collapsed layout', readback: 'painted', collapsed: true },
    { reason: 'unreadable with successful tiles', readback: 'unreadable', successfulTile: true },
    { reason: 'cross-origin SecurityError', readback: 'tainted' },
  ] as const)('rejects a canvas with $reason without touching its context', async ({ readback, ...scenario }) => {
    const advance = useTileClock();
    if ('successfulTile' in scenario) {
      const now = performance.now.bind(performance);
      vi.stubGlobal('performance', {
        now,
        getEntriesByType: () => [{
          entryType: 'resource', name: 'https://vdata.amap.com/tiles?x=1', startTime: 0,
          responseEnd: 20, responseStatus: 200, decodedBodySize: 100,
        }],
      });
    }
    const { container } = installAmapFixture('missing', '<canvas width="640" height="360"></canvas>');
    const { result, onError } = startMap();

    await act(async () => { await vi.dynamicImportSettled(); });
    const canvas = container.querySelector('canvas')!;
    if ('collapsed' in scenario) vi.mocked(canvas.getBoundingClientRect).mockReturnValue({ width: 0, height: 0 } as DOMRect);
    const { sdkGetContext } = mockCanvasReadback(canvas, readback);
    await advance(4000);
    expect(result.current.mapStage).toBe('tiles');
    await advance(10999);
    expect(onError.mock.calls).toEqual([[null]]);
    await advance(1);
    expect(result.current.mapStage).toBe('error');
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('高德地图初始化超时'));
    expect(sdkGetContext).not.toHaveBeenCalled();
  });

  it('accepts a canvas painted after a delayed last poll but before the timeout', async () => {
    const advance = useTileClock();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const schedule = globalThis.setTimeout;
    vi.stubGlobal('setTimeout', (...[callback, delay, ...args]: Parameters<typeof setTimeout>) =>
      schedule(callback, performance.now() === 14000 && delay === 500 ? 600 : delay, ...args),
    );
    const { container } = installAmapFixture('missing', '<canvas width="640" height="360"></canvas>');
    const { result, onError } = startMap();

    await act(async () => { await vi.dynamicImportSettled(); });
    const { getImageData, setReadback, sdkGetContext } = mockCanvasReadback(container.querySelector('canvas')!, 'empty');
    await advance(14599);
    getImageData.mockClear();
    await advance(1);
    expect(getImageData).toHaveBeenCalledTimes(1);
    await advance(200);
    setReadback('painted');
    await advance(199);
    expect(getImageData).toHaveBeenCalledTimes(1);
    await advance(1);
    vi.unstubAllGlobals();
    vi.useRealTimers();

    await waitFor(() => expect(result.current.mapReady).toBe(true));
    expect(onError.mock.calls).toEqual([[null]]);
    expect(sdkGetContext).not.toHaveBeenCalled();
  });

  it('rechecks tiles that load after the four-second grace period', async () => {
    const advance = useTileClock();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { container } = installAmapFixture('missing', '<img class="amap-tile">');
    const { result } = startMap();

    await act(async () => { await vi.dynamicImportSettled(); });
    const tile = container.querySelector('img')!;
    const visibleRect = tile.getBoundingClientRect();
    vi.spyOn(tile, 'complete', 'get').mockReturnValue(true);
    await advance(4000);
    expect(result.current.mapStage).toBe('tiles');
    vi.spyOn(tile, 'naturalWidth', 'get').mockReturnValue(256);
    await advance(500);
    expect(warn).not.toHaveBeenCalled();
    vi.spyOn(tile, 'naturalHeight', 'get').mockReturnValue(256);
    vi.mocked(tile.getBoundingClientRect).mockReturnValue({ width: 0, height: 0 } as DOMRect);
    await advance(500);
    expect(warn).not.toHaveBeenCalled();
    vi.mocked(tile.getBoundingClientRect).mockReturnValue(visibleRect);
    await advance(500);
    vi.useRealTimers();
    await waitFor(() => expect(result.current.mapReady).toBe(true));
  });

  it.each([{ left: 1400, ready: false }, { left: 1200, ready: true }])(
    'requires a loaded tile at x=$left to intersect the map', async ({ left, ready }) => {
      const advance = useTileClock();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { container } = installAmapFixture('missing', '<img class="amap-tile">');
      const { result, onError } = startMap();

      await act(async () => { await vi.dynamicImportSettled(); });
      const tile = container.querySelector('img')!;
      vi.mocked(tile.getBoundingClientRect).mockReturnValue(new DOMRect(left, 0, 256, 256));
      vi.spyOn(tile, 'complete', 'get').mockReturnValue(true);
      vi.spyOn(tile, 'naturalWidth', 'get').mockReturnValue(256);
      vi.spyOn(tile, 'naturalHeight', 'get').mockReturnValue(256);

      await advance(4000);
      if (ready) {
        vi.useRealTimers();
        await waitFor(() => expect(result.current.mapReady).toBe(true));
        expect(onError.mock.calls).toEqual([[null]]);
      } else {
        await advance(11000);
        expect(result.current.mapStage).toBe('error');
        expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('高德地图初始化超时'));
      }
    },
  );

  it.each(['tab', 'aria-hidden', 'inert', 'hidden'])('pauses the timeout while hidden by %s', async hiddenBy => {
    const advance = useTileClock();
    const { wrapper } = installAmapFixture('missing');
    const { result, onError } = startMap();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const setHidden = (hidden: boolean) => act(async () => {
      if (hiddenBy === 'tab') {
        visibility.mockReturnValue(hidden ? 'hidden' : 'visible');
        document.dispatchEvent(new Event('visibilitychange'));
      } else if (hidden) {
        wrapper.setAttribute(hiddenBy, hiddenBy === 'aria-hidden' ? 'true' : '');
      } else {
        wrapper.removeAttribute(hiddenBy);
      }
    });

    await act(async () => { await vi.dynamicImportSettled(); });
    await advance(6000);
    await setHidden(true);
    await advance(20000);
    expect(result.current.mapStage).toBe('tiles');
    expect(onError.mock.calls).toEqual([[null]]);

    await setHidden(false);
    await advance(8999);
    expect(result.current.mapStage).toBe('tiles');
    await advance(1);
    expect(result.current.mapStage).toBe('error');
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('高德地图初始化超时'));
  });

  it('accepts complete while the map is hidden and verifies the surface once revealed', async () => {
    const advance = useTileClock();
    const { complete, listeners, wrapper } = installAmapFixture('late');
    wrapper.setAttribute('inert', '');
    const { result, onError } = startMap();

    await act(async () => { await vi.dynamicImportSettled(); });
    await advance(20000);
    expect(listeners).toHaveLength(2);
    await act(async () => { complete(); });
    expect(listeners).toHaveLength(1);
    expect(result.current.mapReady).toBe(false);
    wrapper.removeAttribute('inert');
    vi.useRealTimers();
    await waitFor(() => expect(result.current.mapReady).toBe(true));
    expect(onError.mock.calls).toEqual([[null]]);
  });

  it('loads the SDK again after failure and requests only the plugins used by the controller', async () => {
    vi.resetModules();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { instance } = installAmapFixture('early');
    let loaderFailed = false;
    sdk.load.mockImplementation(async () => {
      if (loaderFailed) throw new Error('loader stuck in failed state');
      if (sdk.load.mock.calls.length === 1) {
        loaderFailed = true;
        throw new Error('network interrupted');
      }
      return amap;
    });
    sdk.reset.mockImplementation(() => { loaderFailed = false; });
    const { result, onError } = startMap();

    await waitFor(() => expect(result.current.mapStage).toBe('error'));
    expect(result.current.shouldReloadOnRetry()).toBe(false);
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('未创建地图实例'));
    expect(instance).not.toHaveBeenCalled();

    act(() => result.current.retryMap());
    await waitFor(() => expect(result.current.mapReady).toBe(true));
    expect(sdk.load).toHaveBeenCalledTimes(2);
    expect(sdk.reset).toHaveBeenCalledTimes(1);
    expect(sdk.load).toHaveBeenLastCalledWith(expect.objectContaining({
      plugins: ['AMap.InfoWindow', 'AMap.GeometryUtil'],
    }));
    expect(instance).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenLastCalledWith(null);
  });

  it('requires reload after timeout while leaving the late SDK load intact', async () => {
    vi.resetModules();
    const advance = useTileClock();
    let resolveSdk!: (value: typeof amap) => void;
    sdk.load.mockReturnValueOnce(new Promise<typeof amap>(resolve => { resolveSdk = resolve; }));
    const { instance } = installAmapFixture('early');
    const { result, onError } = startMap();

    await act(async () => { await vi.dynamicImportSettled(); });
    expect(result.current.controllerGeneration).toBe(0);
    expect(sdk.load).toHaveBeenCalledTimes(1);
    await advance(14999);
    expect(result.current.mapStage).toBe('sdk');
    expect(sdk.reset).not.toHaveBeenCalled();
    await advance(1);
    expect(result.current.mapStage).toBe('error');
    expect(onError).toHaveBeenLastCalledWith('高德地图脚本加载超时');
    const shouldReloadOnRetry = result.current.shouldReloadOnRetry;
    expect(shouldReloadOnRetry()).toBe(true);
    expect(sdk.reset).not.toHaveBeenCalled();
    expect(instance).not.toHaveBeenCalled();

    await act(async () => { resolveSdk(amap); });
    expect(result.current.mapStage).toBe('error');
    expect(shouldReloadOnRetry()).toBe(false);
    expect(instance).not.toHaveBeenCalled();
    vi.useRealTimers();
    act(() => result.current.retryMap());
    await waitFor(() => expect(result.current.mapReady).toBe(true));
    expect(result.current.shouldReloadOnRetry()).toBe(false);
    expect(result.current.controllerGeneration).toBe(1);
    expect(sdk.load).toHaveBeenCalledTimes(1);
    expect(sdk.reset).not.toHaveBeenCalled();
    expect(instance).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenLastCalledWith(null);
  });

  it('restores the selected building after rebuilding its controller without recording another view', async () => {
    const { add, remove } = installAmapFixture('early');
    const { result } = startMap();
    const building: WorkspaceBuilding = {
      id: 'office-1', name: '测试楼宇', _dataType: 'existing', location_lng: 116.46, location_lat: 39.91,
    };

    await waitFor(() => expect(result.current.mapReady).toBe(true));
    const oldController = result.current.controllerRef.current as MapController;
    oldController.setWorkspaceDetailHandler(vi.fn());
    (oldController as unknown as { _allBuildingsCache: unknown[] })._allBuildingsCache = [{ ...building, city: '北京', metrics: [] }];
    oldController.openBuildingInfoWindow(building.id);
    expect(auditBuildingReading).toHaveBeenCalledWith('VIEW_BUILDING', expect.objectContaining({ id: building.id }), undefined, false);

    act(() => result.current.retryMap());
    await waitFor(() => expect(result.current.mapReady).toBe(true));
    const controller = result.current.controllerRef.current as MapController;
    expect(controller).not.toBe(oldController);
    add.mockClear();
    remove.mockClear();

    controller.restoreWorkspaceBuilding(building);
    expect(add).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      options: expect.objectContaining({ position: [116.46, 39.91] }),
    }));
    const updated = { ...building, name: '更新后的楼宇' };
    controller.restoreWorkspaceBuilding(updated);
    expect(controller).toHaveProperty('workspaceBuilding', updated);
    expect(add).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
    expect(auditBuildingReading).toHaveBeenCalledTimes(1);
  });

  it('shares a single pending SDK load across concurrent maps', async () => {
    vi.resetModules();
    let resolveSdk!: (value: typeof amap) => void;
    const pendingSdk = new Promise<typeof amap>(resolve => { resolveSdk = resolve; });
    sdk.load.mockReturnValueOnce(pendingSdk);
    const first = installAmapFixture('early');
    const second = installAmapFixture('early', '', 'second-initial-tiles-map');
    const firstMap = startMap();
    const secondMap = startMap('second-initial-tiles-map');

    await act(async () => { await vi.dynamicImportSettled(); });
    expect(firstMap.result.current.mapStage).toBe('sdk');
    expect(secondMap.result.current.mapStage).toBe('sdk');
    expect(sdk.load).toHaveBeenCalledTimes(1);
    expect(first.instance).not.toHaveBeenCalled();
    expect(second.instance).not.toHaveBeenCalled();

    await act(async () => { resolveSdk(amap); });
    await waitFor(() => {
      expect(firstMap.result.current.mapReady).toBe(true);
      expect(secondMap.result.current.mapReady).toBe(true);
    });
    expect(first.instance).toHaveBeenCalledTimes(1);
    expect(second.instance).toHaveBeenCalledTimes(1);
    expect(sdk.load).toHaveBeenCalledTimes(1);
    expect(sdk.reset).not.toHaveBeenCalled();
  });

  it('requires reload for a broken SDK chunk and keeps its path out of the page error', async () => {
    vi.resetModules();
    const cause = new Error('Loading chunk 123 failed. /_next/static/chunks/4f51c9.js');
    vi.doMock('@amap/amap-jsapi-loader', () => { throw cause; });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      installAmapFixture('early');
      const { result, onError } = startMap();

      await waitFor(() => expect(result.current.mapStage).toBe('error'));
      expect(onError).toHaveBeenLastCalledWith('地图组件暂时无法加载，请点击重新加载。');
      expect(log).toHaveBeenCalledWith('[MapRuntime] map initialization failed', expect.objectContaining({
        name: 'ChunkLoadError', cause: expect.any(Error),
      }));
      expect(result.current.shouldReloadOnRetry()).toBe(true);
      vi.stubGlobal('AMap', amap);
      expect(result.current.shouldReloadOnRetry()).toBe(true);
    } finally {
      vi.doUnmock('@amap/amap-jsapi-loader');
    }
  });
});
