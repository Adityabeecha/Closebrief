// Run against a local server with the December 2025 sample close loaded.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({channel:'msedge', headless:true});
  try {
    const page = await browser.newPage({colorScheme:'dark', viewport:{width:1440,height:900}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(process.env.OVERVIEW_TEST_URL || 'http://127.0.0.1:8766/app?demo=1#month=2025-12&tab=overview');
    await page.locator('#ov-priorities button').first().waitFor();
    assert(await page.locator('#ov-nav').isVisible());
    assert(await page.locator('#month-tabs').isHidden());
    assert(await page.locator('#close-list').isHidden());
    assert.equal(await page.locator('.ov-movers thead th').count(),6);
    for (const width of [320,390,768,1024,1280,1440]) {
      await page.setViewportSize({width,height:900});
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const overflow = await page.locator('#ov-bar,#v-overview,.ov-grid,#ov-trend,.ov-movers').evaluateAll(
        nodes => nodes.filter(n => n.scrollWidth > n.clientWidth+1).map(n => n.id || n.className));
      assert.deepEqual(overflow,[],`Overflow at ${width}px`);
    }
    await page.locator('#ov-switches button[value="6"]').click();
    await page.locator('#ov-switches button[value="bar"]').click();
    assert.equal(await page.locator('#ov-switches button[value="bar"]').getAttribute('aria-pressed'),'true');
    await page.locator('#ov-switches button[value="waterfall"]').click();
    const steps = await page.evaluate(() => Chart.getChart('ov-chart').data.datasets[0].data);
    assert.equal(steps.length,7);
    assert.equal(steps[0][0],0);
    for(let i=1;i<6;i++) assert.equal(steps[i][0],steps[i-1][1]);
    assert.deepEqual(steps.at(-1),[0,steps[5][1]]);
    await page.locator('#ov-figures summary').click();
    assert.equal(await page.locator('#ov-figures tbody tr').count(),6);
    await page.locator('#ov-figures summary').click();
    for (const [period,title] of [['2025-11','November close'],['2025-12','December close']]) {
      await page.selectOption('#ov-period',period);
      await page.locator('#ov-progress').filter({hasText:title}).waitFor();
    }
    await page.locator('#ov-nav a[href*="kpis"]').click();
    await page.locator('#ov-nav a[href*="kpis"][aria-current=page]').waitFor();
    const queue = page.locator('#review-list');
    await queue.locator('[data-filter="reason"]').click();
    await queue.locator('[data-sort="metric"]').click();
    const names = await queue.locator('tbody button').allTextContents();
    assert(names.length >= 2);
    assert.deepEqual(names,[...names].sort((a,b)=>a.localeCompare(b)));
    await queue.locator('tbody button').first().click();
    assert.equal(await page.locator('#d-title').textContent(),names[0]);
    await page.locator('#metric-next').click();
    assert.equal(await page.locator('#d-title').textContent(),names[1]);
    await page.locator('#metric-prev').click();
    assert.equal(await page.locator('#d-title').textContent(),names[0]);
    await page.locator('#v-detail .back').click();
    assert.equal(await queue.locator('[data-filter="reason"]').getAttribute('aria-pressed'),'true');
    await queue.locator('[data-filter="all"]').click();
    await page.locator('#search').fill('EBITDA');
    await page.waitForFunction(()=>document.querySelectorAll('#review-list tbody button').length===1);
    await page.locator('#search').fill('');
    await page.waitForFunction(()=>document.querySelectorAll('#review-list tbody button').length>1);
    await page.locator('#ov-nav a[href*="overview"]').click();
    await page.locator('#ov-priorities button').first().click();
    await page.locator('#v-detail').waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS V4 overview, chart, period switch and review navigation');
  } finally {
    await browser.close();
  }
})().catch(error => {console.error(error); process.exitCode=1;});
