import assert from 'node:assert/strict';
import { expectFullscreenResearch } from './workspace-actions.mjs';

export function assertSingleRegionCamera(result,width){
  assert.equal(result.commands.length,1,`settled region close must use one camera target at ${width}: ${JSON.stringify(result.commands)}`);
}

// Observe public camera commands without replacing SDK behavior. Data and
// identity remain supplied by the caller's isolated workspace fixture.
export async function verifyRegionCamera(page, { width, base }) {
  if (base) await page.goto(new URL('/map', base).href);
  await page.waitForFunction(() => window.__workspaceMap?.getCenter() && document.querySelector('.map-live-stats')?.getAttribute('aria-busy') === 'false');
  // Let startup settle; this is a test observation boundary, not application
  // timing or a camera correction chain.
  await page.waitForTimeout(600);
  const holdProfile = Boolean(base) && width === 390;
  let delayedProfile = false;
  if (holdProfile) {
    await page.route('**/api/map/submarket?*', async route => {
      // Exercise a profile that settles after the initial fullscreen render.
      await page.waitForTimeout(220);
      delayedProfile = true;
      await route.fallback();
    });
  }
  const probe = await page.evaluateHandle(() => {
    const map = window.__workspaceMap, original = map.setZoomAndCenter;
    const commands = [];
    map.setZoomAndCenter = function (...args) {
      const box = map.getContainer().getBoundingClientRect();
      const layout = map.getContainer().closest('.map-workspace-layout');
      commands.push({ layoutReady: layout.dataset.mapLayoutReady, expanded: layout.hasAttribute('data-expanded'),
        zoom: args[0], center: [...args[1]], immediately: args[2], duration: args[3], width: box.width, height: box.height });
      return original.apply(this, args);
    };
    return { commands, restore: () => { map.setZoomAndCenter = original; } };
  });
  let result;
  try {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('map-submarket-open', { detail: { name: 'CBD' } })));
    await expectFullscreenResearch(page, 'CBD');
    if (holdProfile) {
      await page.locator('[data-map-submarket-panel] .submarket-lead').waitFor();
      assert.ok(delayedProfile, 'the fullscreen camera check exercises a delayed profile response');
    }
    assert.equal(await probe.evaluate(state => state.commands.length), 0, 'the hidden map does not move');
    await page.getByRole('button', { name: '关闭子市场介绍', exact: true }).click();
    await page.waitForFunction(state => state.commands.length > 0, probe);
    await page.locator('.map-workspace-right[data-exiting]').waitFor({ state: 'detached' });
    result = await probe.evaluate(state => {
      const map = window.__workspaceMap, center = map.getCenter();
      return { commands: state.commands, center: [center.lng ?? center[0], center.lat ?? center[1]], zoom: map.getZoom() };
    });
  } finally {
    await probe.evaluate(state => state.restore());
    await probe.dispose();
  }
  assert.ok(result.commands.every(command => !command.expanded && command.layoutReady === 'true'), 'region close fits only once the map is usable');
  assert.ok(result.commands.length, 'the region actually issued a camera command');
  const keys = result.commands.map(command => JSON.stringify([
    ...command.center.map(value => Number(value.toFixed(6))), Number(command.zoom.toFixed(6)),
    Math.round(command.width), Math.round(command.height),
  ]));
  assert.equal(new Set(keys).size, keys.length, `restarted identical region camera at ${width}: ${JSON.stringify(result.commands)}`);
  assertSingleRegionCamera(result,width);
  return { width, regionCameraHasNoDuplicateTarget: true, ...result };
}
