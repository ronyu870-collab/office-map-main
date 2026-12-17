import { expectFullscreenResearch, openMapDrawingTools, returnResearchToSplit } from './workspace-actions.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { installSyntheticMap } from '../performance/fixtures/map-adapter.mjs';

// Provide the public overlay APIs needed by the active V3 renderer. Tile/GPU
// behavior is outside this isolated business-and-layout regression.
function installNativeOverlays() {
  const BaseMap = window.AMap.Map, BaseMarker = window.AMap.Marker;
  const coordinates = value => Array.isArray(value) ? value : [value.getLng?.() ?? value.lng, value.getLat?.() ?? value.lat];
  function setMarkerImage(marker, url, width, height) {
    // Keep the projected marker box intact even beyond the viewport edge.
    // Tailwind's image max-width otherwise resolves against a shrink-to-fit box.
    marker.style.width = `${width}px`;
    marker.style.height = `${height}px`;
    const image = marker.firstElementChild;
    image.src = url;
    image.style.width = '100%';
    image.style.height = '100%';
  }
  class Marker extends BaseMarker {
    constructor(options) { super(options); this.options = options; this.content.style.zIndex = options.zIndex; }
    setOpacity(value) { this.content.style.opacity = value; }
  }
  class LabelsLayer {
    constructor(options) {
      this.content = document.createElement('div');
      this.content.style.cssText = `position:absolute;inset:0;pointer-events:none;opacity:${options.opacity};z-index:${options.zIndex}`;
    }
    add(markers) {
      for (const marker of markers) this.content.append(marker.content);
      window.__submarketMap.position();
    }
    remove(markers) { for (const marker of markers) marker.content.remove(); }
    clear() { this.content.replaceChildren(); }
    setOpacity(value) {
      this.content.style.opacity = value;
      this.content.style.visibility = value ? 'visible' : 'hidden';
    }
  }
  class MassMarks extends BaseMarker {
    constructor(data, options) {
      super({});
      this.styles = options.style;
      this.content.style.cssText = `position:absolute;inset:0;opacity:${options.opacity};z-index:${options.zIndex};pointer-events:none`;
      for (const point of data) {
        const marker = document.createElement('span');
        marker.dataset.position = JSON.stringify(point.lnglat);
        marker.dataset.dotStyle = point.style;
        marker.append(document.createElement('img'));
        this.content.append(marker);
      }
      this.setStyle(this.styles);
    }
    setMap(map) { this.map?.remove(this); this.map = map; map?.add(this); }
    clear() { this.content.replaceChildren(); }
    setOpacity(value) { this.content.style.opacity = value; }
    setStyle(styles) {
      for (const dot of this.content.children) {
        const style = styles[Number(dot.dataset.dotStyle)];
        setMarkerImage(dot, style.url, style.size.width, style.size.height);
      }
    }
  }
  class LabelMarker extends BaseMarker {
    constructor(options) {
      super({});
      this.content.dataset.position = JSON.stringify(options.position);
      this.content.style.pointerEvents = 'auto';
      if (options.icon) {
        this.content.dataset.fixtureMarker = options.extData.id;
        this.content.append(document.createElement('img'));
        this.setIcon(options.icon);
      } else if (options.text) {
        const { fontSize, fontWeight, fillColor, strokeColor, strokeWidth } = options.text.style;
        this.content.textContent = options.text.content;
        this.content.dataset.fixtureName = options.extData.id;
        this.content.style.cssText = `font:${fontWeight} ${fontSize}px Arial,sans-serif;color:${fillColor};white-space:nowrap;pointer-events:none;paint-order:stroke fill;-webkit-text-stroke:${strokeWidth}px ${strokeColor}`;
        this.content.dataset.nameOffset = options.text.offset[0];
      }
      this.content.onmouseover = originEvent => this.emit('mouseover', { originEvent });
      this.content.onmouseout = originEvent => this.emit('mouseout', { originEvent });
    }
    setIcon(icon) {
      setMarkerImage(this.content, icon.image, ...icon.size);
      this.content.firstElementChild.alt = '';
    }
    setOpacity(value) { this.content.style.opacity = value; }
  }
  const svg = tag => document.createElementNS('http://www.w3.org/2000/svg', tag);
  function geometry(tag) {
    return class {
      constructor(options) {
        this.options = options;
        this.content = svg('svg');
        this.content.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
        this.shape = svg(tag);
        this.shape.dataset.fixtureGeometry = tag;
        this.shape.setAttribute('stroke', options.strokeColor);
        this.shape.setAttribute('stroke-width', options.strokeWeight);
        this.shape.setAttribute('stroke-opacity', options.strokeOpacity);
        this.shape.setAttribute('fill', options.fillColor ?? 'none');
        if (options.fillColor) this.shape.setAttribute('fill-opacity', options.fillOpacity);
        if (options.strokeStyle === 'dashed') this.shape.setAttribute('stroke-dasharray', options.strokeDasharray?.join(' ') ?? '4 4');
        this.content.append(this.shape);
      }
      draw(project) {
        if (tag === 'ellipse') {
          const center = project(this.options.center);
          const [lng, lat] = this.options.center;
          const radius = this.options.radius / 111320;
          const east = project([lng + radius / Math.cos(lat * Math.PI / 180), lat]);
          const north = project([lng, lat + radius]);
          for (const [key, value] of Object.entries({ cx: center.x, cy: center.y, rx: east.x - center.x, ry: center.y - north.y })) {
            this.shape.setAttribute(key, value);
          }
        } else this.shape.setAttribute('points', this.options.path.map(point => {
          const { x, y } = project(point);
          return `${x},${y}`;
        }).join(' '));
      }
    };
  }
  window.AMap.Polygon = geometry('polygon');
  window.AMap.Polyline = geometry('polyline');
  window.AMap.Circle = geometry('ellipse');
  window.AMap.LngLat = class { constructor(lng, lat) { this.lng = lng; this.lat = lat; } getLng() { return this.lng; } getLat() { return this.lat; } };
  window.AMap.Pixel = class { constructor(x, y) { this.x = x; this.y = y; } };
  window.AMap.Size = class { constructor(width, height) { this.width = width; this.height = height; } };
  window.AMap.Marker = Marker; window.AMap.LabelsLayer = LabelsLayer;
  window.AMap.MassMarks = MassMarks; window.AMap.LabelMarker = LabelMarker;
  window.AMap.Map = class extends BaseMap {
    constructor(id, options) { super(id, options); this.host = document.getElementById(id); this.zoom = 11; this.center = [116.4, 39.94]; this.markers = new Set(); window.__submarketMap = this; window.__submarketMapInstances = (window.__submarketMapInstances ?? 0) + 1; }
    getContainer() { return this.host; }
    lngLatToContainer(point) { return super.lngLatToContainer(coordinates(point)); }
    position() {
      const place = (element, coordinate) => {
        const point = coordinates(coordinate);
        if (!point.every(Number.isFinite)) return;
        const p = this.lngLatToContainer(point);
        element.style.position = 'absolute';
        element.style.left = `${p.x + Number(element.dataset.nameOffset ?? 0)}px`;
        element.style.top = `${p.y}px`;
        element.style.transform = element.dataset.nameOffset ? 'translateY(-50%)' : 'translate(-50%, -50%)';
      };
      for (const marker of this.markers) {
        if (marker.options?.position) place(marker.content, marker.options.position);
        marker.draw?.(coordinate => this.lngLatToContainer(coordinate));
        for (const element of marker.content?.querySelectorAll('[data-position]') ?? []) {
          place(element, JSON.parse(element.dataset.position));
        }
      }
    }
    add(objects) { super.add(objects); for (const object of [].concat(objects)) this.markers.add(object); this.position(); }
    remove(objects) { super.remove(objects); for (const object of [].concat(objects)) this.markers.delete(object); }
    setZoomAndCenter(zoom, center) { this.emit('zoomstart'); super.setZoomAndCenter(zoom, coordinates(center)); this.position(); this.emit('zoomchange'); this.emit('zoomend'); }
    setCenter(center) { this.center = coordinates(center); this.position(); this.emit('moveend'); }
    resize() { this.position(); }
  };
}

export async function verifySubmarketDesign(context, { base, width, stock, future, shots }) {
  const page = await context.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.stack));
  // Region centers are from the read-only production catalog check; asset and
  // metric rows below are synthetic and never enter the production database.
  const areas = [
    ['通惠河传媒走廊', 116.51813,39.90654], ['望京-酒仙桥',116.48324,39.99600],
    ['丰台科技园',116.30214,39.82607], ['东城商务区',116.42604,39.92177],
    ['CBD',116.46342,39.91027], ['上地',116.31249,40.04658], ['丽泽',116.32785,39.86588],
    ['中关村',116.32715,39.97725], ['亚奥',116.40568,39.98505], ['亦庄',116.53554,39.78477],
    ['北清路',116.22279,40.07554], ['四季青',116.25896,39.95206], ['燕莎',116.45988,39.95145],
    ['玉渊潭',116.28677,39.92823], ['通州',116.66822,39.91444], ['金融街',116.35914,39.91624],
  ];
  const names = areas.map(area => area[0]);
  // Synthetic buildings have new identities. Do not inherit identity-bound
  // photo records from the CBD fixture: research now previews them on visibility.
  const rows = names.map((name, i) => ({ ...stock[0], id: `design-${i}`, name: `${name}测试楼`, submarket: name, grade: ['通惠河传媒走廊','丰台科技园','上地','四季青','北清路'].includes(name) ? 'BP' : 'A',
    photos: [], location_lng: areas[i][1], location_lat: areas[i][2],
    leed_certification: i === 3 ? null : i % 2 ? "Gold" : "N",
    building_metrics: stock[0].building_metrics.map((m, index) => ({ ...m, id: `design-metric-${i}-${index}`, building_id: `design-${i}`, net_effective_rent: i === 3 ? null : i === 1 ? 205.3 : 81.2 + i * 18, vacancy_rate: i === 3 ? .163 : .12 })) }));
  // Park-only and mixed product fixtures exercise actual aggregation, while
  // 四季青 intentionally retains a single observation.
  for (const [market, grade, rent, index] of [['上地','BP',180,16], ['望京-酒仙桥','BP',900,17], ['望京-酒仙桥','B',205.3,18], ['东城商务区','A',null,19]]) {
    const baseRow = rows.find(row => row.submarket === market);
    rows.push({ ...baseRow, id: `design-${index}`, name: market + '第二项目', grade,
      building_metrics: baseRow.building_metrics.map((m,i)=>({...m,id:`design-metric-${index}-${i}`,building_id:`design-${index}`,net_effective_rent:rent})) });
  }
  // Keep one catalog region as profile-only.
  rows.splice(rows.findIndex(row => row.submarket === '玉渊潭'), 1);
  assert.ok(rows.every(row => !row.photos.length && row.building_metrics.every(metric => metric.building_id === row.id)), 'design fixtures never inherit another building’s assets');
  const supplies = future.map(supply => ({ ...supply, leed_certification: 'Gold' })).map(supply => supply.status === 'pending' ? { ...supply, launch_year: 2030, launch_quarter: 'Q1' } : supply);
  try {
    await page.route('**/data/beijing_map_data.json', route => route.fulfill({ json: {
      districts: [{ name: '朝阳区', boundaries: [[[116.434, 39.85], [116.434, 39.97], [116.53, 39.97], [116.53, 39.85]]] }],
      subways: [{ name: '地铁1号线', path: [[116.438, 39.907], [116.46, 39.907], [116.467, 39.909], [116.49, 39.91]],
        stations: [{ id: 'design-station', name: '建国门站', center: [116.46, 39.907] }] }],
    } }));
    await page.route('https://webapi.amap.com/maps**', route => route.fulfill({ contentType: 'application/javascript', body: `(${installSyntheticMap})();(${installNativeOverlays})();` }));
    await page.route('**/api/map/data**', route => {
      const url = new URL(route.request().url());
      return route.fulfill({ json: url.searchParams.get('mode') === 'future' ? { future_supplies: supplies } : { buildings: rows, display_overrides: [] } });
    });
    await page.goto(new URL('/map', base).href);
    await page.locator('#map-container[data-marker-tier="submarket"] [data-submarket="通惠河传媒走廊"]').waitFor();
    await openMapDrawingTools(page);
    const modes = ['default', 'rent', 'vacancy', 'leed'];
    const submarketLegendTitles = {
      default: '子市场', rent: '子市场净有效租金（元/㎡/月）', vacancy: '子市场空置率', leed: '子市场 LEED 认证情况',
    };
    const marketScope = '租金与空置率统计甲乙级写字楼，纯园区子市场展示园区行情。';
    const supplyScope = '未来供应点位仅在楼宇层级显示。';
    const setMode = async mode => {
      const select = page.getByRole('combobox', { name: '地图显示模式', exact: true });
      if (await select.isVisible()) await select.selectOption(mode);
      else await page.getByRole('group', { name: '地图显示模式' }).getByRole('button', { name: { default: '项目', rent: '租金', vacancy: '空置', leed: 'LEED' }[mode], exact: true }).click();
    };
    // The collision solver runs after the layer swap and the translation has
    // its own animation. Wait for a genuinely settled painted layout, not a
    // fixed delay that can sample half-completed translations on CI.
    const visibleBubbles = page.locator('#map-container .map-submarket-bubble:visible');
    const waitForSettledBubbles = async (mode, expectedNames = names) => {
      await page.waitForFunction(({ mode, expectedNames }) => {
        const container=document.querySelector('#map-container');
        if (!container?.matches('[data-marker-tier="submarket"]') || container.matches('.map-marker-swapping,.map-marker-rendering,.map-is-zooming,.map-is-moving')) return false;
        const bubbles=[...container.querySelectorAll('.map-submarket-bubble')].filter(el=>el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
        return bubbles.length===expectedNames.length && expectedNames.every(name=>bubbles.some(el=>el.dataset.submarket===name&&el.dataset.renderMode===mode));
      }, { mode, expectedNames });
      await page.evaluate(async () => {
        const deadline=performance.now()+5000;
        let previous='', stableSince=performance.now();
        while (performance.now()<deadline) {
          await new Promise(resolve=>requestAnimationFrame(resolve));
          const container=document.querySelector('#map-container');
          const snapshot=[...container.querySelectorAll('.map-submarket-bubble')].map(el=>{
            const box=el.getBoundingClientRect();
            return [el.dataset.submarket,el.dataset.renderMode,box.x,box.y,box.width,box.height,getComputedStyle(el.parentElement).opacity];
          });
          const value=JSON.stringify(snapshot);
          if(value!==previous||container.matches('.map-marker-swapping,.map-marker-rendering,.map-is-zooming,.map-is-moving')){previous=value;stableSince=performance.now();}
          if(performance.now()-stableSince>=260)return;
        }
        throw new Error('Submarket overlay geometry did not settle');
      });
    };
    for (const mode of modes) {
      await setMode(mode);
      await page.locator(`.map-submarket-bubble[data-render-mode="${mode}"][data-submarket="通惠河传媒走廊"]`).waitFor();
      await waitForSettledBubbles(mode);
      const bubbles = await page.locator('#map-container .map-submarket-bubble').evaluateAll(elements => elements.map(element => {
        const box = element.getBoundingClientRect();
        const css = getComputedStyle(element);
        const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        const rects = [];
        while (text.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(text.currentNode);
          rects.push(...range.getClientRects());
        }
        const fits = rects.every(rect => {
          const dx = Math.max(Math.abs(rect.left - box.x - box.width / 2), Math.abs(rect.right - box.x - box.width / 2));
          const dy = Math.max(Math.abs(rect.top - box.y - box.height / 2), Math.abs(rect.bottom - box.y - box.height / 2));
          return Math.hypot(dx, dy) <= box.width / 2;
        });
        return {
          name: element.dataset.submarket, text: element.textContent,
          x: box.x, y: box.y, width: box.width, height: box.height,
          background: css.backgroundColor, radius: css.borderRadius, fits,
          alpha: css.opacity, parentAlpha: getComputedStyle(element.parentElement).opacity,
        };
      }));
      const mapBounds = await page.locator('#map-container').boundingBox();
      assert.deepEqual(bubbles.map(bubble => bubble.name).sort(), [...names].sort(), 'each named region appears exactly once');
      for (const [index, a] of bubbles.entries()) {
        assert.equal(a.radius, '50%');
        assert.equal(a.width, width <= 640 ? 108 : 116);
        assert.equal(a.height, a.width);
        assert.ok(a.fits, `${a.name} text fits inside the circle ${JSON.stringify(a)}`);
        assert.match(a.background, /^rgb\(/, 'solid fill without alpha');
        assert.equal(a.alpha, '1', 'the displayed circle is fully opaque');
        assert.equal(a.parentAlpha, '1', 'the native marker wrapper is fully opaque');
        assert.doesNotMatch(a.text, /¥—|甲乙级 0|样本不足|未收录/, 'no invented metric or visible missing-data text');
        assert.ok(a.x >= mapBounds.x + 7.5 && a.y >= mapBounds.y + 7.5 &&
          a.x + a.width <= mapBounds.x + mapBounds.width - 7.5 &&
          a.y + a.height <= mapBounds.y + mapBounds.height - 7.5, `${a.name} fits the map extent`);
        for (const b of bubbles.slice(index + 1)) {
          const gap = Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2) -
            (a.width + b.width) / 2;
          const minimumGap = width >= 1200 ? 7.5 : 0;
          assert.ok(gap >= minimumGap, `${a.name} and ${b.name} need ${minimumGap}px clearance, got ${gap}`);
        }
      }
      const profile = bubbles.find(bubble => bubble.name === '玉渊潭');
      assert.equal(profile.text, '玉渊潭区域资料');
      assert.equal(profile.background, 'rgb(89, 107, 120)');
      if (mode === 'default') {
        assert.equal(bubbles.find(b => b.name === '丰台科技园').text, '丰台科技园产业园 1 个');
        assert.match(bubbles.find(b => b.name === '上地').text, /产业园 2 个/);
        assert.equal(bubbles.find(b => b.name === '上地').background, 'rgb(136, 91, 62)');
        assert.match(bubbles.find(b => b.name === '望京-酒仙桥').text, /¥205\.3·12\.0%甲乙级 2园区 1/);
        assert.equal(bubbles.find(b => b.name === '四季青').background, profile.background);
      }
      if (mode === 'vacancy') assert.equal(await page.locator('[data-submarket="东城商务区"] .map-submarket-bubble__primary').textContent(), '16.3%');
      assert.deepEqual(errors, [], 'active native overlay has no runtime errors');

      const legend = page.locator('.map-workspace-legend > summary');
      assert.equal(await page.getByText(marketScope, { exact: true }).count(), 0);
      await legend.press('Enter');
      const menu = page.locator('.map-disclosure-content');
      await menu.getByRole('heading', { name: submarketLegendTitles[mode], exact: true }).waitFor();
      const scope = menu.getByText(marketScope, { exact: true });
      if (mode === 'rent' || mode === 'vacancy') {
        await scope.waitFor();
        assert.ok(await scope.evaluate(element => parseFloat(getComputedStyle(element).fontSize) >= 12));
      } else {
        assert.equal(await scope.count(), 0);
      }
      await menu.getByText(supplyScope, { exact: true }).waitFor();
      const legendStyle = await menu.evaluate(panel => {
        const style = getComputedStyle(panel);
        const neutral = getComputedStyle(panel.querySelector('.map-legend-swatch--neutral'));
        const circle = getComputedStyle(document.querySelector('.map-submarket-bubble[data-submarket="玉渊潭"]'));
        return { opacity: style.opacity, background: style.backgroundColor, borderWidth: neutral.borderTopWidth,
          borderStyle: neutral.borderTopStyle, borderColor: neutral.borderTopColor, circleBorder: circle.borderTopColor,
          neutralFill: neutral.backgroundColor };
      });
      assert.equal(legendStyle.opacity, '1');
      assert.equal(legendStyle.background, 'rgb(248, 250, 252)');
      assert.equal(legendStyle.borderWidth, '1px');
      assert.equal(legendStyle.borderStyle, 'solid');
      assert.equal(legendStyle.borderColor, legendStyle.circleBorder);
      assert.equal(legendStyle.neutralFill, profile.background);
      assert.equal(await menu.locator('[data-legend-supply]').count(), 0);
      const swatches = await menu.locator('.map-legend-swatch').evaluateAll(elements => elements.map(element => getComputedStyle(element).backgroundColor));
      for (const bubble of bubbles) assert.ok(swatches.includes(bubble.background), `${bubble.name} fill belongs to the ${mode} legend`);
      if (mode === 'rent') assert.equal(bubbles.find(bubble => bubble.name === '望京-酒仙桥').background, swatches[2], '205.3 belongs to the 200–<300 rent band');
      if (shots && width === 1536 && mode === 'rent') await page.screenshot({ path: join(shots, '02-desktop-submarkets-rent.png') });
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached' });
      if (shots && mode === 'default') await page.screenshot({ path: join(shots, `submarkets-${width}.png`) });
    }
    await setMode('default');
    const selectedName = '通惠河传媒走廊';
    const target = visibleBubbles.and(page.locator(`[data-submarket="${selectedName}"]`));
    const defaultTarget = target.and(page.locator('[data-render-mode="default"]'));
    const viewControls = page.getByRole('group', { name: '地图视角' });
    const legendTrigger = page.locator('.map-workspace-legend > summary');
    await defaultTarget.click();
    await expectFullscreenResearch(page, selectedName);
    const briefSelector = '.map-workspace-layout[data-expanded] > .map-workspace-right[data-open]';
    const brief = page.locator(briefSelector);
    await brief.locator('.submarket-lead').waitFor();
    await page.waitForFunction(selector => {
      const pane = document.querySelector(selector);
      return pane && !pane.getAnimations().some(animation => animation.pending || animation.playState === 'running');
    }, briefSelector);
    const viewport = await brief.evaluate(element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height, innerWidth, innerHeight, fits: element.scrollWidth <= element.clientWidth };
    });
    assert.ok(Math.abs(viewport.x) < 1 && Math.abs(viewport.y) < 1 && viewport.width === viewport.innerWidth && viewport.height === viewport.innerHeight && viewport.fits,
      `fullscreen research fills the viewport without horizontal overflow: ${JSON.stringify(viewport)}`);
    if (shots) await page.screenshot({ path: join(shots, `overview-${width}.png`), animations: 'disabled' });
    await brief.getByRole('button', { name: '关闭子市场介绍', exact: true }).click();
    const selectedProject = rows.find(row => row.submarket === selectedName);
    await page.locator(`#map-container[data-marker-tier="building"] [data-fixture-name="${selectedProject.id}"]`).waitFor();
    if (shots) await page.screenshot({ path: join(shots, `projects-${width}.png`), animations: 'disabled' });
    await viewControls.getByRole('button', { name: '复位视角' }).press('Enter');
    await waitForSettledBubbles('default');
    assert.equal(await target.getAttribute('aria-pressed'), 'true');
    await defaultTarget.press('Enter');
    await expectFullscreenResearch(page, selectedName);
    await returnResearchToSplit(page);
    const pane = page.locator('.map-workspace-layout[data-map-layout-ready="true"] > .map-workspace-right[data-open]');
    await pane.waitFor();
    await setMode('rent');
    await viewControls.getByRole('button', { name: '复位视角' }).press('Enter');
    const compact = await page.locator('.map-workspace-layout[data-compact]').count() === 1;
    await waitForSettledBubbles('rent', compact ? [selectedName] : names);
    assert.equal(await target.getAttribute('aria-pressed'), 'true');
    if (compact) {
      assert.equal(await visibleBubbles.count(), 1, 'only the selected circle remains visible above the bottom drawer');
      assert.ok(await target.evaluate(circle => getComputedStyle(circle).opacity === '1' &&
        getComputedStyle(circle).borderRadius === '50%' && getComputedStyle(circle.parentElement).opacity === '1'),
      'the selected circle is fully painted');
      const circle = await target.boundingBox();
      assert.equal(circle.width, 108);
      assert.equal(circle.height, 108);
      const map = await page.locator('#map-container').boundingBox();
      const drawer = await pane.boundingBox();
      const viewportMiddle = await page.evaluate(() => window.innerHeight / 2);
      const bottom = Math.min(map.y + map.height / 2, drawer.y, viewportMiddle);
      assert.ok(circle.x >= map.x + 7.5 && circle.x + circle.width <= map.x + map.width - 7.5 &&
        circle.y >= map.y + 7.5 && circle.y + circle.height <= bottom - 7.5, 'the selected circle clears the map edges and the bottom drawer');
      if (shots && width === 390) await page.screenshot({ path: join(shots, '07-mobile-compact-legend.png') });
    }
    await pane.getByRole('button', { name: '关闭子市场介绍', exact: true }).click();
    await page.locator('#map-container[data-marker-tier="building"]').waitFor();
    await viewControls.getByRole('button', { name: '复位视角' }).press('Enter');
    await waitForSettledBubbles('rent');
    const mutedColors = await page.locator('.map-submarket-bubble[data-submarket="CBD"]').evaluate(circle => {
      const { backgroundColor, color, opacity } = getComputedStyle(circle);
      return { backgroundColor, color, opacity };
    });
    assert.deepEqual(mutedColors, { backgroundColor: 'rgb(226, 232, 238)', color: 'rgb(36, 54, 71)', opacity: '1' });
    assert.equal(await visibleBubbles.count(), 16, 'resetting the view restores all circles while the selected region persists');
    assert.equal(await target.getAttribute('aria-pressed'), 'true');
    if (shots) await page.screenshot({ path: join(shots, `selected-${width}.png`), animations: 'disabled' });
    if (width <= 1100) {
      await page.getByRole('button', { name: '筛选', exact: true }).click();
      const drawer = page.locator('.map-workspace-left[data-open]');
      const summary = drawer.getByRole('group', { name: '已生效筛选条件', exact: true });
      await summary.waitFor();
      await summary.getByRole('button', { name: '清空', exact: true }).click();
      await drawer.getByRole('button', { name: '关闭筛选', exact: true }).click();
      await drawer.waitFor({ state: 'detached' });
    } else {
      await page.locator('.map-workspace-toolbar').getByRole('button', { name: '清空', exact: true }).click();
    }
    for (const mode of ['vacancy','leed','rent','default']) await setMode(mode);
    await waitForSettledBubbles('default');
    assert.equal(await page.locator('.map-submarket-bubble[data-submarket="通惠河传媒走廊"]').count(), 1, 'rapid changes dispose replaced layers');
    assert.equal(await page.locator('.map-submarket-bubble[data-submarket="通惠河传媒走廊"]').getAttribute('aria-pressed'), 'false', 'clearing scope removes selection');
    const mapTier = tier => page.locator(`#map-container[data-marker-tier="${tier}"]`).waitFor();
    const checkControls = () => viewControls.evaluate(group => [...group.querySelectorAll('button')].every(button => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }));
    assert.ok(await checkControls(), 'all camera controls are reachable in the map');
    const initialZoom = await page.evaluate(() => window.__submarketMap.getZoom());
    await viewControls.getByRole('button', { name: '放大', exact: true }).press('Enter');
    await mapTier('dot');
    assert.equal(await page.evaluate(() => window.__submarketMap.getZoom()), initialZoom + 1);
    await legendTrigger.press('Enter');
    const dotLegend = page.locator('.map-disclosure-content');
    await dotLegend.getByRole('heading', { name: '项目类型', exact: true }).waitFor();
    await dotLegend.getByText('甲级写字楼', { exact: true }).waitFor();
    await dotLegend.getByText(supplyScope, { exact: true }).waitFor();
    assert.equal(await dotLegend.getByText(marketScope, { exact: true }).count(), 0);
    assert.equal(await dotLegend.locator('[data-legend-supply]').count(), 0);
    await page.keyboard.press('Escape');
    await dotLegend.waitFor({ state: 'detached' });
    await page.evaluate(() => {
      const map = window.__submarketMap;
      map.emit('zoomstart');
      map.zoom = 12.33;
      map.position();
      map.emit('zoomchange');
    });
    try {
      const transition = await page.evaluate(async () => {
        const badge = document.querySelector('[data-fixture-marker="design-4"] img');
        const dots = [...document.querySelectorAll('[data-dot-style] img')];
        await Promise.all([badge, ...dots].map(image => image.decode()));
        return [badge.width, decodeURIComponent(badge.src).includes('viewBox="0 0 34 34"'), [...new Set(dots.map(dot => dot.width))]];
      });
      assert.deepEqual(transition, [34, false, [15]], 'badge artwork and dots scale during the overlap while preserving the badge box');
      if (shots && width === 1536) await page.screenshot({ path: join(shots, '09-desktop-marker-transition.png') });
    } finally {
      await page.evaluate(zoom => {
        const map = window.__submarketMap;
        map.zoom = zoom;
        map.position();
        map.emit('zoomend');
      }, initialZoom + 1);
    }
    await viewControls.getByRole('button', { name: '缩小', exact: true }).press('Enter');
    await mapTier('submarket');
    await viewControls.getByRole('button', { name: '复位视角' }).press('Enter');
    await page.waitForFunction(() => window.__submarketMap.getZoom() === 11.2);
    const resetCenter = await page.evaluate(() => {
      const { lng, lat } = window.__submarketMap.getCenter();
      return [lng, lat];
    });
    assert.deepEqual(resetCenter, [116.460787, 39.905477]);

    if (width === 390) {
      await setMode('rent');
      await waitForSettledBubbles('rent');
      const group = await page.locator('.map-toolbar-mode-group').boundingBox();
      const actions = await page.locator('.map-toolbar-actions').boundingBox();
      assert.ok(group.x + group.width + 6 <= actions.x);
      assert.ok((await page.locator('.map-toolbar-search').boundingBox()).width >= 200);
      assert.ok((await legendTrigger.boundingBox()).height >= 44);
      assert.equal(await legendTrigger.locator('.map-legend-label').innerText(), '图例');
      assert.equal(await legendTrigger.locator('.map-legend-preview i:visible').count(), 4);
      const preview = await legendTrigger.locator('.map-legend-preview i').evaluateAll(dots => dots.map(dot => getComputedStyle(dot).backgroundColor));
      await legendTrigger.press('Enter');
      const legend = page.locator('.map-disclosure-content');
      const palette = await legend.locator('.map-legend-swatch').evaluateAll(dots => dots.map(dot => getComputedStyle(dot).backgroundColor));
      assert.deepEqual(preview, palette.slice(0, 4));
      await page.keyboard.press('Escape');
      await legend.waitFor({ state: 'detached' });
      for (const control of await viewControls.getByRole('button').all()) {
        const hit = await control.boundingBox();
        assert.ok(hit.width >= 44 && hit.height >= 44);
      }
      await page.getByRole('button', { name: '筛选', exact: true }).click();
      await page.locator('.map-workspace-left[data-open]').waitFor();
      await waitForSettledBubbles('rent', []);
      assert.equal(await visibleBubbles.count(), 0, 'a bottom drawer without a selected region hides the overview cards');
      assert.ok(await checkControls(), 'camera controls sit above the mobile filter drawer');
      await page.getByRole('button', { name: '关闭筛选', exact: true }).click();
      await waitForSettledBubbles('rent');
    }
    if (width >= 1200) {
      await page.evaluate(() => window.__submarketMap.setZoomAndCenter(14, [116.463, 39.913]));
      await mapTier('building');
      for (const mode of modes) {
        await setMode(mode);
        await legendTrigger.press('Enter');
        const legend = page.locator('.map-disclosure-content');
        await legend.locator('[data-legend-supply="future"]').waitFor();
        assert.equal(await legend.getByText(marketScope, { exact: true }).count(), 0);
        assert.equal(await legend.getByText(supplyScope, { exact: true }).count(), 0);
        const glyph = mode === 'default' ? 'F' : mode === 'leed' ? 'G' : '–';
        for (const [type, id] of [['future', 'future-cbd'], ['pending', 'future-pending']]) {
          const legendImage = legend.locator(`[data-legend-supply="${type}"]`);
          const expected = await legendImage.getAttribute('src');
          const markerGlyph = mode === 'default' && type === 'pending' ? '?' : glyph;
          assert.ok(decodeURIComponent(expected).includes(`>${markerGlyph}</text>`));
          await page.waitForFunction(({ id, expected }) => [...document.querySelectorAll(`[data-fixture-marker="${id}"] img`)].some(image => image.src === expected), { id, expected });
        }
        if (shots && width === 1536 && mode === 'leed') await page.screenshot({ path: join(shots, '08-desktop-leed-legend.png') });
        await page.keyboard.press('Escape');
        await legend.waitFor({ state: 'detached' });
      }
      await setMode('default');
      await page.waitForFunction(() => {
        const images = document.querySelectorAll('[data-fixture-marker="design-4"] img');
        return images.length === 1 && decodeURIComponent(images[0].src).includes('>A</text>');
      });
      const tooltip = page.getByRole('tooltip');
      for (const [id, texts, screenshot] of [
        ['design-4', ['CBD测试楼', '净有效租金', '¥153', '空置率', '12.0%'], '03-desktop-hover-stock.png'],
        ['future-cbd', ['CBD未来楼', '未来供应', '预计入市', '2027年 Q2', '体量', '80,000 ㎡']],
        ['future-pending', ['待核实未来楼', '待核实项目', '时间状态', '待核实', '体量', '50,000 ㎡'], '04-desktop-hover-future.png'],
      ]) {
        await page.locator(`[data-fixture-marker="${id}"]`).hover();
        await tooltip.waitFor();
        for (const text of texts) assert.ok((await tooltip.innerText()).includes(text), `${id} shows ${text}`);
        if (id === 'future-pending') assert.doesNotMatch(await tooltip.innerText(), /预计入市|2030/);
        const computed = await tooltip.evaluate(element => {
          const styles = selector => getComputedStyle(element.querySelector(selector));
          const css = getComputedStyle(element);
          const box = element.getBoundingClientRect();
          return {
            background: css.backgroundColor, border: css.borderColor, radius: css.borderRadius,
            title: [styles('.map-hover-tooltip__heading').fontSize, styles('.map-hover-tooltip__heading').fontWeight],
            value: [styles('.map-hover-tooltip__value').fontSize, styles('.map-hover-tooltip__value').fontWeight, styles('.map-hover-tooltip__value').color],
            label: [styles('.map-hover-tooltip__label').fontSize, styles('.map-hover-tooltip__label').fontWeight, styles('.map-hover-tooltip__label').color],
            fits: box.x >= 0 && box.y >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
            inlineChildren: element.querySelectorAll('[style]').length,
          };
        });
        assert.deepEqual(computed, {
          background: 'rgb(248, 250, 252)', border: 'rgb(217, 224, 232)', radius: '8px',
          title: ['14px', '600'], value: ['14px', '600', 'rgb(23, 32, 51)'],
          label: ['12px', '400', 'rgb(102, 112, 133)'], fits: true, inlineChildren: 0,
        });
        if (shots && screenshot) await page.screenshot({ path: join(shots, screenshot), animations: 'disabled' });
        await page.mouse.move(1, 1);
        await tooltip.waitFor({ state: 'hidden' });
      }
      await page.getByRole('button', { name: '筛选', exact: true }).click();
      const filters = page.locator('.map-workspace-left[data-open]');
      const ensureSection = async name => {
        const button = filters.getByRole('button', { name, exact: true });
        if (await button.getAttribute('aria-expanded') !== 'true') await button.click();
      };
      await ensureSection('行政区划');
      await filters.getByRole('checkbox', { name: /开启行政区边界线/ }).check();
      await ensureSection('地铁通勤辐射圈');
      await filters.getByRole('combobox', { name: '地铁线路' }).selectOption('地铁1号线');
      await filters.getByRole('combobox', { name: '地铁站点' }).selectOption({ label: '建国门站' });
      await filters.getByRole('button', { name: '3km', exact: true }).click();
      for (const [tag, color, weight, stroke, fill] of [
        ['polyline', '#003e7e', '3.5', '0.88'], ['ellipse', '#003e7e', '1.8', '0.48', '0.06'],
        ['polygon', '#003e7e', '1.5', '0.45', '0.03'],
      ]) {
        const overlay = page.locator(`[data-fixture-geometry="${tag}"][stroke="${color}"]`).last();
        await overlay.waitFor();
        assert.equal(await overlay.getAttribute('stroke'), color);
        assert.equal(await overlay.getAttribute('stroke-width'), weight);
        assert.equal(await overlay.getAttribute('stroke-opacity'), stroke);
        if (fill) assert.equal(await overlay.getAttribute('fill-opacity'), fill);
      }
      await page.getByRole('button', { name: '筛选', exact: true }).click();
      await page.waitForFunction(() => !document.querySelector('.map-workspace-layout [data-exiting]'));
      await page.evaluate(() => window.__submarketMap.setZoomAndCenter(14.5, [116.463, 39.913]));
      const label = page.locator('[data-fixture-name="design-4"]');
      await page.waitForFunction(() => {
        const container = document.querySelector('#map-container[data-marker-tier="building"]');
        if (!container || container.matches('.map-marker-swapping,.map-marker-rendering,.map-is-zooming')) return false;
        return [
          '[data-fixture-marker="design-4"] img', '[data-fixture-name="design-4"]',
          'polygon[data-fixture-geometry]', 'polyline[data-fixture-geometry][stroke="#003e7e"]', 'ellipse[data-fixture-geometry]',
        ].every(selector => {
          const element = container.querySelector(selector);
          if (!element) return false;
          if (element instanceof HTMLImageElement && element.naturalWidth === 0) return false;
          const { left, right, top, bottom } = element.getBoundingClientRect();
          return right > 0 && bottom > 0 && left < innerWidth && top < innerHeight;
        });
      });
      assert.deepEqual(await label.evaluate(element => {
        const style = getComputedStyle(element);
        return [style.fontSize, style.fontWeight, style.webkitTextStrokeWidth, style.backgroundColor];
      }), ['12px', '600', '2px', 'rgba(0, 0, 0, 0)']);
      assert.ok(await checkControls());
      if (shots && width === 1536) await page.screenshot({ path: join(shots, '06-desktop-building-overlays.png') });
    }
    assert.equal(await page.evaluate(() => window.__submarketMapInstances), 1, 'mode updates reuse the map');
    if (width === 390) {
      const separated = { ...selectedProject, id: 'design-distant', name: '通惠河东侧项目', location_lng: selectedProject.location_lng + .18, building_metrics: [] };
      rows.push(separated);
      await page.reload();
      await page.locator('#map-container[data-marker-tier="submarket"]').waitFor();
      await setMode('default');
      await waitForSettledBubbles('default');
      await defaultTarget.press('Enter');
      await expectFullscreenResearch(page, selectedName);
      await page.getByRole('button', { name: '关闭子市场介绍', exact: true }).click();
      await page.waitForFunction(ids => {
        const map = document.querySelector('#map-container[data-marker-tier="building"]');
        if (!map) return false;
        const { left, right, top, bottom } = map.getBoundingClientRect();
        return ids.some(id => {
          const marker = map.querySelector(`[data-fixture-marker="${id}"]`);
          if (!marker) return false;
          const bounds = marker.getBoundingClientRect();
          return bounds.width > 0 && bounds.left >= left && bounds.right <= right && bounds.top >= top && bounds.bottom <= bottom;
        });
      }, [selectedProject.id, separated.id]);
      await page.setViewportSize({ width: 320, height: 844 });
      await openMapDrawingTools(page);
      assert.match(await page.getByRole('button', { name: '筛选', exact: true }).innerText(), /筛选/);
      const search = await page.locator('.map-toolbar-search').boundingBox();
      assert.ok(search.width >= 200, 'the filter label leaves enough room for search even at 320px');
    }
    assert.deepEqual(errors, [], 'selection and quick mode changes have no runtime errors');
    return { width, submarketDesign: true, names, modes, solidFill: true, completeLongNames: true, keyboardSelection: true, quickModesStable: true, desktopHover: width >= 1200, synchronizedLegend: true, cameraControls: true, platesWithPanelOpen: compact ? 1 : 16, platesAfterClose: 16, mapInstances: 1 };
  } catch (error) {
    if (shots) await page.screenshot({ path: join(shots, `failure-${width}.png`) }).catch(() => {});
    console.error('Submarket design failure state', { width, url: page.url(), errors });
    throw error;
  } finally { await page.close(); }
}
