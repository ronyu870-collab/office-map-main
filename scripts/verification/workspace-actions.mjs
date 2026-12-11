// The same command stays reachable in compact action menus and desktop headers.
export async function clickWorkspaceAction(page, name) {
  const action = page.getByRole('button', { name, exact: true });
  if (!await action.isVisible()) await page.locator('.map-workspace-right .workspace-mobile-tools > summary:visible').click();
  await action.click();
}

/** Enter the gallery's open state, regardless of the desktop default or a restored mobile state.
 * Never click an already expanded gallery: that cancels its authorized in-flight read. */
export async function ensureWorkspacePhotoOpen(detail) {
  const trigger = detail.getByRole('button', { name: /看图/ });
  await trigger.waitFor({ state: 'visible' });
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  await detail.locator('[data-building-photo-trigger][aria-expanded="true"]').waitFor({ state: 'visible' });
  await detail.locator('[data-building-photo-gallery]:not([hidden])').waitFor({ state: 'visible' });
  return trigger;
}

export async function openMapDrawingTools(page) {
  if (await page.evaluate(() => window.innerWidth <= 1100)) {
    const toggle = page.getByRole('button', { name: '市场与制图', exact: true });
    await toggle.waitFor({ state: 'visible' });
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  }
  await page.getByRole('region', { name: '市场实时指标', exact: true }).waitFor({ state: 'visible' });
}

export async function expectFullscreenResearch(page, name) {
  const expanded = page.locator('.map-workspace-layout[data-expanded]');
  await expanded.getByRole('region', { name, exact: true }).waitFor();
  await page.locator('.map-workbench-tools > header').waitFor({ state: 'hidden' });
  await page.locator('.map-workspace-toolbar').waitFor({ state: 'hidden' });
  await expanded.locator('main[inert]').waitFor({ state: 'attached' });
}

export async function returnResearchToSplit(page) {
  await clickWorkspaceAction(page, '返回地图分屏');
  await page.locator('.map-workspace-layout:not([data-expanded]) > main:not([inert])').waitFor();
  await page.locator('.map-workbench-tools > header').waitFor();
  await page.locator('.map-workspace-toolbar').waitFor();
  await page.waitForFunction(() => {
    const pane = document.querySelector('.map-workspace-layout[data-map-layout-ready="true"] > .map-workspace-right[data-open]');
    return pane && !pane.getAnimations().some(animation => animation.pending || animation.playState === 'running');
  });
}

export async function openResearchSplit(page, name) {
  await page.evaluate(region => window.dispatchEvent(new CustomEvent('map-submarket-open', { detail: { name: region } })), name);
  await expectFullscreenResearch(page, name);
  await returnResearchToSplit(page);
}
