import assert from 'node:assert/strict';

export async function verifyMetricsDraftNavigation(page, { width, base, userId, projectId }) {
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
  await page.route('https://example.supabase.co/rest/v1/user_roles*', route => route.fulfill({ headers, json: [{ role: 'admin', session_id: userId, is_offboarded: false }] }));
  await page.route('https://example.supabase.co/rest/v1/rpc/resolve_building_id', route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    assert.equal(route.request().postDataJSON().p_id, projectId);
    return route.fulfill({ headers, json: projectId });
  });
  await page.route('https://example.supabase.co/rest/v1/app_settings*', route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    return route.fulfill({
      headers,
      json: [
        { key: 'current_submission_year', value: '2026' },
        { key: 'current_submission_quarter', value: '4' },
      ],
    });
  });
  await page.route('https://example.supabase.co/rest/v1/buildings*', route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    return route.fulfill({ headers, json: { id: projectId, name: 'CBD甲楼', total_area: 10000 } });
  });
  let writes = 0;
  await page.route('https://example.supabase.co/rest/v1/building_metrics*', route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (route.request().method() !== 'GET') { writes++; return route.fulfill({ status: 403, headers, json: { error: 'isolated writes forbidden' } }); }
    return route.fulfill({ headers, json: [] });
  });
  const openModal = async () => {
    const panel = page.getByRole('region', { name: 'CBD甲楼楼宇详情', exact: true });
    await panel.getByRole('tab', { name: '行情', exact: true }).click();
    await panel.getByRole('button', { name: '编辑指标', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '编辑季度指标', exact: true });
    await dialog.waitFor();
    return dialog;
  };
  console.log('metrics redirect', width, 'opening');
  await page.goto(new URL(`/map?building=${projectId}`, base).href);
  const dialog = await openModal();
  const redirectLink = dialog.getByRole('link', { name: '前往季度代改', exact: true });
  await redirectLink.waitFor();
  assert.equal(await dialog.locator('input').count(), 0, 'legacy direct metric inputs must be retired');
  const href = await redirectLink.getAttribute('href');
  assert.ok(href && href.startsWith('/update?'), `unexpected redirect href: ${href}`);
  const params = new URLSearchParams(href.slice('/update?'.length));
  assert.equal(params.get('mode'), 'all');
  assert.equal(params.get('buildingId'), projectId);
  assert.equal(params.get('year'), '2026');
  assert.equal(params.get('quarter'), '4');
  await dialog.getByRole('button', { name: '关闭指标编辑', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  const reopened = await openModal();
  await reopened.getByRole('link', { name: '前往季度代改', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await reopened.waitFor({ state: 'detached' });
  assert.equal(writes, 0);
  console.log('metrics redirect', width, 'verified');
  return { width, metricsDraftNavigation: { retiredDirectInputs: true, redirectHref: href, namedCloseAction: true, escapeClose: true, writes } };
}
