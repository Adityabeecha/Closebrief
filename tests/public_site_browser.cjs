// Closebrief V4 Public Site browser QA (/, /security, /privacy, /terms).
// Supports PLAYWRIGHT_MODULE, PUBLIC_TEST_URL, and PUBLIC_QA_DIR overrides.
// Read-only: never sends mail, triggers real checkout, or mutates data.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_MODULE,
    'C:/projects/UIcollections/node_modules/playwright-core',
    'playwright',
    'playwright-core',
  ].filter(Boolean);
  for (const mod of candidates) {
    try { return require(mod); } catch (_) {}
  }
  throw new Error('Playwright module not found. Set PLAYWRIGHT_MODULE.');
}

const { chromium } = loadPlaywright();
const BASE_URL = (process.env.PUBLIC_TEST_URL || 'http://127.0.0.1:8773').replace(/\/+$/, '');
const OUT_DIR = process.env.PUBLIC_QA_DIR || path.resolve(__dirname, '..', 'design', 'closebrief-v4', 'public-polish');

const ROUTES = [
  { path: '/', name: 'home' },
  { path: '/security', name: 'security' },
  { path: '/privacy', name: 'privacy' },
  { path: '/terms', name: 'terms' },
];
const WIDTHS = [1440, 1280, 1024, 768, 390, 320];

async function launchBrowser() {
  for (const channel of ['msedge', 'chrome']) {
    try { return await chromium.launch({ channel, headless: true }); } catch (_) {}
  }
  return await chromium.launch({ headless: true });
}

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await launchBrowser();
  const summary = { passed: 0, failed: 0, checks: [], screenshots: [], pdfs: [] };

  function pass(name, detail) {
    summary.passed++;
    summary.checks.push({ status: 'PASS', name, detail });
  }

  try {
    // 1. All 4 routes across light & dark and all 6 widths (overflow, theme, 320px header, zero errors)
    for (const theme of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(String(e)));

      for (const r of ROUTES) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(BASE_URL + r.path, { waitUntil: 'load' });
        await page.evaluate(() => document.fonts.ready);

        // Verify /security has no duplicate active Security nav item
        if (r.path === '/security') {
          const activeCount = await page.locator('a[aria-current="page"]').count();
          assert.equal(activeCount, 1, `Expected 1 aria-current="page" on /security, got ${activeCount}`);
          const trustLinks = await page.locator('.trust-nav a').count();
          assert.equal(trustLinks, 3, 'Trust nav must retain direct links to Security, Privacy, Terms');
          pass(`security-single-active-nav-${theme}`, { activeCount, trustLinks });
        }

        // Verify short documents highlight first TOC item at top (not last)
        if (r.path === '/privacy' || r.path === '/terms' || r.path === '/security') {
          const firstActive = await page.locator('#section-links a').first().getAttribute('aria-current');
          assert.equal(firstActive, 'location', `${r.path} must highlight first section at scrollY=0`);
          pass(`${r.name}-toc-top-active-${theme}`, { firstActive });
        }

        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 900 });
          await page.waitForTimeout(50);
          const metrics = await page.evaluate(() => {
            const brand = document.querySelector('.v4-brand').getBoundingClientRect();
            const signin = document.getElementById('nav-signin').getBoundingClientRect();
            const themeBtn = document.getElementById('site-theme-btn').getBoundingClientRect();
            const menuBtn = document.querySelector('.nav-toggle').getBoundingClientRect();
            return {
              theme: document.documentElement.getAttribute('data-theme'),
              scrollWidth: document.documentElement.scrollWidth,
              innerWidth: window.innerWidth,
              headerOverlap: brand.right > themeBtn.left - 1 || themeBtn.right > signin.left - 1,
              signinRight: Math.round(signin.right),
              menuRight: Math.round(menuBtn.right),
            };
          });
          assert.equal(metrics.theme, theme, `${r.path} expected theme ${theme}`);
          assert(metrics.scrollWidth <= width, `${r.path} overflow at ${width}px ${theme}: ${metrics.scrollWidth} > ${width}`);
          assert(!metrics.headerOverlap, `${r.path} header overlap at ${width}px ${theme}`);
          assert(metrics.signinRight <= width + 1, `${r.path} Open workspace clipped at ${width}px`);
          if (width <= 1070) assert(metrics.menuRight <= width + 1, `${r.path} menu button clipped at ${width}px`);

          if (width === 1440 || width === 390 || width === 320) {
            const p = path.join(OUT_DIR, `${r.name}-${width}-${theme}.png`);
            await page.screenshot({ path: p });
            summary.screenshots.push(p);
          }
          pass(`${r.name}-${width}-${theme}`, { scrollWidth: metrics.scrollWidth, innerWidth: metrics.innerWidth });
        }
      }

      assert.deepEqual(errors, [], `Page errors in ${theme}: ${errors.join('; ')}`);
      await ctx.close();
    }

    // 2. Interactive checks: theme persistence, mobile menu, modal focus trap/inert/scroll lock/copy, chart tabs, pricing, 200% zoom, reduced motion
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
      const page = await ctx.newPage();
      await page.goto(BASE_URL + '/', { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);

      // Theme toggle persists across all 4 routes
      await page.click('#site-theme-btn');
      assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark');
      for (const r of ['/security', '/privacy', '/terms', '/']) {
        await page.goto(BASE_URL + r, { waitUntil: 'load' });
        assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark', `Theme did not persist on ${r}`);
      }
      await page.click('#site-theme-btn'); // back to light
      pass('theme-persistence-all-routes', { persisted: true });

      // Chart tab height stability at 1440px and 320px
      for (const width of [1440, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(50);
        const h0 = Math.round((await page.locator('#example').boundingBox()).height);
        await page.click('#tab-note');
        const h1 = Math.round((await page.locator('#example').boundingBox()).height);
        await page.click('#tab-draft');
        const h2 = Math.round((await page.locator('#example').boundingBox()).height);
        await page.click('#tab-variance');
        assert(Math.abs(h0 - h1) <= 2 && Math.abs(h0 - h2) <= 2, `Chart panel height shifted at ${width}px: ${h0}, ${h1}, ${h2}`);
        pass(`chart-tab-stability-${width}`, { heights: [h0, h1, h2] });
      }

      // Pricing cadence toggle
      await page.setViewportSize({ width: 1440, height: 900 });
      assert.equal(await page.locator('.p-val').first().textContent(), '$67');
      await page.click('[data-cadence="monthly"]');
      assert.equal(await page.locator('.p-val').first().textContent(), '$79');
      await page.click('[data-cadence="annual"]');
      pass('pricing-cadence-toggle', { verified: true });

      // Closed modal is inert & unreachable by Tab; open modal locks scroll, traps Tab, closes on Escape & restores focus
      const closedInert = await page.locator('#plan-modal').evaluate(el => el.hasAttribute('inert') && getComputedStyle(el).visibility === 'hidden');
      assert(closedInert, 'Closed modal must be inert and visibility:hidden');

      await page.locator('.open-plan').first().click();
      assert.equal(await page.evaluate(() => document.body.style.overflow), 'hidden', 'Open modal must lock body scroll');
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'pm-close', 'Open modal must focus close button');
      // Shift+Tab from first focusable wraps to last focusable inside modal
      await page.keyboard.press('Shift+Tab');
      const wrappedInModal = await page.evaluate(() => document.getElementById('plan-modal').contains(document.activeElement));
      assert(wrappedInModal, 'Shift+Tab must stay trapped inside modal');

      // Test email copy success & failure paths
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.resolve() } });
      });
      await page.click('#pm-copy');
      await page.waitForFunction(() => document.getElementById('pm-copy').textContent === 'Copied');
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('denied')) } });
      });
      await page.click('#pm-copy');
      await page.waitForFunction(() => document.getElementById('pm-copy').textContent === 'Copy failed');

      await page.keyboard.press('Escape');
      assert.equal(await page.evaluate(() => document.body.style.overflow), '', 'Closing modal must unlock scroll');
      assert(await page.locator('#plan-modal').evaluate(el => el.hasAttribute('inert')), 'Closed modal must restore inert');
      const returnedToTrigger = await page.evaluate(() => document.activeElement?.classList.contains('open-plan'));
      assert(returnedToTrigger, 'Escape must return focus to trigger');
      pass('modal-a11y-trap-scroll-copy', { closedInert, wrappedInModal, returnedToTrigger });

      // Mobile menu open/Escape/return focus at 390px
      await page.setViewportSize({ width: 390, height: 900 });
      assert.equal(await page.locator('#product-nav').evaluate(el => getComputedStyle(el).display), 'none');
      await page.click('.nav-toggle');
      assert(await page.locator('#product-nav').evaluate(el => el.classList.contains('open')));
      await page.keyboard.press('Escape');
      assert(await page.locator('#product-nav').evaluate(el => !el.classList.contains('open')));
      assert(await page.evaluate(() => document.activeElement?.classList.contains('nav-toggle')), 'Menu Escape must restore focus to toggle');
      pass('mobile-menu-a11y', { verified: true });

      // 200% zoom (720px) + reduced motion
      await page.setViewportSize({ width: 720, height: 450 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Overflow at 200% zoom');
      assert.equal(await page.locator('.v4-btn.primary').first().evaluate(el => getComputedStyle(el).transitionDuration), '0s');
      pass('zoom-200-and-reduced-motion', { verified: true });

      // Print layout omits site chrome + generate print PDFs (with & without background)
      await page.emulateMedia({ media: 'print', reducedMotion: 'no-preference' });
      for (const r of [
        { path: '/', name: 'home' },
        { path: '/security', name: 'security' },
      ]) {
        await page.goto(BASE_URL + r.path, { waitUntil: 'load' });
        await page.evaluate(() => document.fonts.ready);
        const chromeHidden = await page.evaluate(() => {
          const h = document.querySelector('.v4-header');
          const f = document.querySelector('.v4-footer');
          return getComputedStyle(h).display === 'none' && getComputedStyle(f).display === 'none';
        });
        assert(chromeHidden, `Print layout on ${r.path} must omit site chrome`);
        const pdfNoBg = path.join(OUT_DIR, `${r.name}-print-nobg.pdf`);
        const pdfBg = path.join(OUT_DIR, `${r.name}-print-bg.pdf`);
        await page.pdf({ path: pdfNoBg, format: 'A4', printBackground: false });
        await page.pdf({ path: pdfBg, format: 'A4', printBackground: true });
        summary.pdfs.push(pdfNoBg, pdfBg);
        pass(`print-chrome-hidden-${r.name}`, { chromeHidden });
      }

      await ctx.close();
    }

    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e);
  process.exit(1);
});
