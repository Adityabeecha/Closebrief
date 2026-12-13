// Closebrief V4 Account, Onboarding, Settings, Notifications & Activity browser QA.
// Supports PLAYWRIGHT_MODULE, ACCOUNT_TEST_URL, and ACCOUNT_QA_DIR overrides.
// Read-only: uses local fixtures / route mocks; never submits forms or sends notifications.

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
    try {
      return require(mod);
    } catch (_) {}
  }
  throw new Error('Playwright module not found. Set PLAYWRIGHT_MODULE.');
}

const { chromium } = loadPlaywright();
const TEST_URL = process.env.ACCOUNT_TEST_URL || 'http://127.0.0.1:8772/app';
const OUT_DIR = process.env.ACCOUNT_QA_DIR || path.resolve(__dirname, '..', 'design', 'closebrief-v4', 'account-polish');

const WIDTHS = [1440, 1280, 1024, 768, 390, 320];

const FIXTURE_PLAN = {
  plan: 'team',
  month_to_date_usd: 14.2854,
  monthly_budget_usd: 50.0,
  over_budget: false,
  catalog: [
    { id: 'free', name: 'Free Sandbox', scope: '1 workspace · CSV/Excel', price_monthly_usd: 0, price_annual_monthly_usd: 0, highlights: ['Deterministic KPI compute', 'Verified commentary'], cta: 'Free tier' },
    { id: 'pro', name: 'Pro', scope: 'In-house controller · 1 workspace', price_monthly_usd: 79, price_annual_monthly_usd: 67, highlights: ['Read-only QBO & Xero sync', 'Accountless /approve links'], cta: 'Activate Pro' },
    { id: 'team', name: 'Team', scope: '3 entities · 5 seats', price_monthly_usd: 199, price_annual_monthly_usd: 169, highlights: ['Auditor Flux Workpaper (.xlsx)', 'Board Pack (.pptx / PDF)'], cta: 'Activate Team' },
    { id: 'partner', name: 'Fractional CFO', badge: 'Advisory firms', scope: '10 client workspaces', price_monthly_usd: 249, price_annual_monthly_usd: 212, highlights: ['Portfolio command center', 'White-label Board Packs'], cta: 'Activate CAS' },
  ],
};

const FIXTURE_COSTS = {
  total_cost_usd: 14.2854,
  total_llm_calls: 184,
  cache: { hits: 42, misses: 142, hit_rate: 0.228 },
  latency: {
    '/generate/commentary': { p50_ms: 820, p95_ms: 1740, n: 128 },
    '/digest/generate': { p50_ms: 1120, p95_ms: 2180, n: 16 },
  },
  alert_latency: { p95_ms: 4200, n: 9, within_30s: true },
  by_day: [
    { day: '2026-06-01', endpoint: '/generate/commentary', calls: 44, prompt_tokens: 58200, completion_tokens: 14900, cost_usd: 3.42 },
    { day: '2026-06-02', endpoint: '/digest/generate', calls: 12, prompt_tokens: 24100, completion_tokens: 6800, cost_usd: 1.85 },
  ],
};

const FIXTURE_COSTS_EMPTY = {
  total_cost_usd: 0,
  total_llm_calls: 0,
  cache: { hits: 0, misses: 0, hit_rate: null },
  latency: {},
  alert_latency: {},
  by_day: [],
};

const FIXTURE_NOTIFS = [
  { id: 1, channel: 'email', enabled: true, config: { recipients: ['finance.operations.longaddress@northstar-advisory-group.example.com', 'cfo@northstar.example.com'], events: ['anomaly_detected', 'digest_generated'] } },
  { id: 2, channel: 'slack', enabled: false, config: { webhook_url: 'https://hooks.slack.com/services/T00000000/B00000000/XXXXXXXXXXXXXXXX', events: ['anomaly_detected'] } },
];

const FIXTURE_SCHEDULES = [
  { id: 1, kind: 'digest', cadence: 'weekly', enabled: true, config: { top_n: 5 }, next_run_at: '2026-06-15T09:00:00Z', last_status: 'ok', fail_count: 0 },
  { id: 2, kind: 'anomaly_scan', cadence: 'daily', enabled: true, config: {}, next_run_at: '2026-06-12T06:00:00Z', last_status: 'error', fail_count: 2, last_error: 'HTTP 429' },
];

const FIXTURE_AUDIT = [
  { id: 101, created_at: '2026-06-11T14:22:00Z', actor_email: 'alex.morgan.controller@northstar-advisory.example.com', action: 'approved', entity_type: 'report', metric: 'Operating expenses', period: '2025-12', summary: {} },
  { id: 100, created_at: '2026-06-11T13:05:00Z', actor_email: 'maya.chen@northstar-advisory.example.com', action: 'import', entity_type: 'dataset', summary: { name: 'Northstar Consolidated FY2025 Trial Balance.xlsx' } },
];

const FIXTURE_USERS = [
  { user_id: 'usr_01J9XK2N4P8Q7R6S5T4V', email: 'alex.morgan.controller@northstar-advisory.example.com', role: 'admin', created_at: '2025-09-14T10:00:00Z' },
  { user_id: 'usr_01J9YM8W3Z1A2B3C4D5E', email: 'priya.nair.fpa@northstar-advisory.example.com', role: 'analyst', created_at: '2025-11-02T15:30:00Z' },
  { user_id: 'usr_01J9ZN9X4Y5W6V7U8T9S', email: 'daniel.ortiz.ceo@northstar-advisory.example.com', role: 'executive', created_at: '2026-01-18T08:45:00Z' },
];

async function installReadOnlyFixtures(page, modeRef) {
  await page.route('**/auth/config', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ auth_enabled: false, allow_guest: true, demo_enabled: true }) }));
  await page.route('**/workspace/plan', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FIXTURE_PLAN) }));
  await page.route('**/costs', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(modeRef.empty ? FIXTURE_COSTS_EMPTY : FIXTURE_COSTS) }));
  await page.route('**/notifications/configs', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(modeRef.empty ? [] : FIXTURE_NOTIFS) }));
  await page.route('**/schedules', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(modeRef.empty ? [] : FIXTURE_SCHEDULES) }));
  await page.route('**/audit', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(modeRef.empty ? [] : FIXTURE_AUDIT) }));
  await page.route('**/admin/users', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(modeRef.empty ? [] : FIXTURE_USERS) }));
  await page.route('**/workspaces/*/members', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }));
  await page.route('**/workspaces/invites', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }));
}

async function launchBrowser() {
  for (const channel of ['msedge', 'chrome']) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (_) {}
  }
  return await chromium.launch({ headless: true });
}

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await launchBrowser();
  const summary = { passed: 0, failed: 0, checks: [], screenshots: [] };

  function pass(name, detail) {
    summary.passed++;
    summary.checks.push({ status: 'PASS', name, detail });
  }

  try {
    const views = [
      { id: 'v-privacy', navKey: 'privacy', loader: null, name: 'privacy', hasEmpty: false },
      { id: 'v-plan', navKey: 'plan', loader: 'loadPlan', name: 'plan', hasEmpty: false },
      { id: 'v-costs', navKey: 'costs', loader: 'loadCosts', name: 'costs', hasEmpty: true },
      { id: 'v-notifications', navKey: 'notifications', loader: 'loadNotifications', name: 'notifications', hasEmpty: true },
      { id: 'v-activity', navKey: 'activity', loader: 'loadActivity', name: 'activity', hasEmpty: true },
      { id: 'v-admin', navKey: 'admin', loader: 'loadAdmin', name: 'admin', hasEmpty: true },
    ];

    for (const theme of ['light', 'dark']) {
      const modeRef = { empty: false };
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme });
      await ctx.addInitScript(t => { localStorage.setItem('cb-theme', t); }, theme);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(String(e)));
      await installReadOnlyFixtures(page, modeRef);

      await page.goto(TEST_URL, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => typeof showLogin === 'function' && typeof hideLogin === 'function', { timeout: 15000 });
      await page.evaluate(() => document.fonts.ready);

      // 1a. Login gate across all 6 widths
      await page.evaluate(() => {
        showLogin();
        const demo = document.getElementById('lg-demo');
        const demoNote = document.getElementById('lg-demo-note');
        if (demo) demo.style.display = '';
        if (demoNote) demoNote.style.display = '';
      });

      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(70);
        const layout = await page.evaluate(() => {
          const left = document.querySelector('#login-gate .lg-left').getBoundingClientRect();
          const right = document.querySelector('#login-gate .lg-right').getBoundingClientRect();
          return {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            introBesideForm: left.right <= right.left + 2,
            introAboveForm: left.bottom <= right.top + 2,
          };
        });
        assert(layout.scrollWidth <= width, `Login overflow ${width}px ${theme}: ${layout.scrollWidth} > ${width}`);
        if (width >= 1024) assert(layout.introBesideForm, `Expected desktop split at ${width}px`);
        else assert(layout.introAboveForm, `Expected stacked login at ${width}px`);

        if (width === 1440 || width === 390 || width === 320) {
          const p = path.join(OUT_DIR, `login-${width}-${theme}.png`);
          await page.screenshot({ path: p });
          summary.screenshots.push(p);
        }
        pass(`login-${width}-${theme}`, layout);
      }

      // 1b. First-close welcome (#ov-welcome) at 1440, 390, 320
      await page.evaluate(() => {
        hideLogin();
        document.documentElement.setAttribute('data-role', 'admin');
        document.body.classList.remove('in-settings');
        const mh = document.getElementById('month-head');
        const sh = document.getElementById('settings-head');
        if (mh) mh.style.display = 'none';
        if (sh) sh.style.display = 'none';
        document.querySelectorAll('main .wrap').forEach(el => { el.style.display = el.id === 'v-overview' ? 'block' : 'none'; });
        document.getElementById('ov-welcome').style.display = '';
        const demoRow = document.getElementById('welcome-demo-row');
        if (demoRow) demoRow.style.display = '';
      });

      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(70);
        const check = await page.evaluate(() => {
          const btns = [...document.querySelectorAll('#ov-welcome .welcome-actions button')]
            .filter(b => b.getClientRects().length > 0)
            .map(b => {
              const r = b.getBoundingClientRect();
              return { text: b.textContent.trim(), width: Math.round(r.width), height: Math.round(r.height), right: Math.round(r.right) };
            });
          return { scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, btns };
        });
        assert(check.scrollWidth <= width, `Welcome overflow ${width}px ${theme}`);
        assert(check.btns.length >= 2, `Welcome actions missing at ${width}px ${theme}`);
        for (const b of check.btns) {
          assert(b.height >= 40 && b.right <= width + 1, `Welcome button clipped at ${width}px: ${JSON.stringify(b)}`);
        }
        if (width === 1440 || width === 320) {
          const p = path.join(OUT_DIR, `welcome-${width}-${theme}.png`);
          await page.screenshot({ path: p });
          summary.screenshots.push(p);
        }
        pass(`welcome-${width}-${theme}`, check);
      }

      // 1c. Settings views in real body.in-settings mode (populated states across 1440, 1024, 768, 390, 320)
      await page.evaluate(() => {
        document.body.classList.add('in-settings');
        const mh = document.getElementById('month-head');
        const sh = document.getElementById('settings-head');
        if (mh) mh.style.display = 'none';
        if (sh) sh.style.display = '';
      });

      for (const v of views) {
        modeRef.empty = false;
        await page.evaluate(async ({ id, loader }) => {
          document.querySelectorAll('main .wrap').forEach(el => { el.style.display = el.id === id ? 'block' : 'none'; });
          if (loader && typeof window[loader] === 'function') await window[loader]();
        }, v);
        await page.waitForTimeout(150);

        for (const width of [1440, 1024, 768, 390, 320]) {
          await page.setViewportSize({ width, height: 900 });
          await page.waitForTimeout(70);
          const res = await page.evaluate(id => {
            const sec = document.getElementById(id);
            const h1 = sec.querySelector('.head h1');
            const h1Visible = h1 ? h1.getClientRects().length > 0 : null;
            return {
              scrollWidth: document.documentElement.scrollWidth,
              innerWidth: window.innerWidth,
              h1Visible,
            };
          }, v.id);
          assert(res.scrollWidth <= width, `${v.name} populated overflow at ${width}px ${theme}: ${res.scrollWidth} > ${width}`);
          if (['v-costs', 'v-notifications', 'v-privacy', 'v-admin'].includes(v.id)) {
            assert.equal(res.h1Visible, true, `${v.name} heading hidden under body.in-settings at ${width}px`);
          }
          if (width === 1440 || width === 390) {
            const p = path.join(OUT_DIR, `${v.name}-${width}-${theme}.png`);
            await page.screenshot({ path: p });
            summary.screenshots.push(p);
          }
          pass(`${v.name}-populated-${width}-${theme}`, res);
        }

        // 1d. Empty state verification for views with empty fixtures (especially Users & Activity on 390px and 320px!)
        if (v.hasEmpty) {
          modeRef.empty = true;
          await page.evaluate(async ({ loader }) => {
            if (loader && typeof window[loader] === 'function') await window[loader]();
          }, v);
          await page.waitForTimeout(150);

          for (const width of [1440, 390, 320]) {
            await page.setViewportSize({ width, height: 900 });
            await page.waitForTimeout(70);
            const emptyRes = await page.evaluate(id => {
              const sec = document.getElementById(id);
              const states = [...sec.querySelectorAll('.screen-state')].map(el => {
                const r = el.getBoundingClientRect();
                return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) };
              });
              return {
                scrollWidth: document.documentElement.scrollWidth,
                innerWidth: window.innerWidth,
                states,
              };
            }, v.id);
            assert(emptyRes.scrollWidth <= width, `${v.name} empty overflow at ${width}px ${theme}: ${emptyRes.scrollWidth} > ${width}`);
            assert(emptyRes.states.length > 0, `${v.name} empty state not rendered`);
            for (const st of emptyRes.states) {
              assert(st.right <= width + 1 && st.width > 120, `${v.name} empty state clipped at ${width}px: ${JSON.stringify(st)}`);
            }
            if ((width === 390 || width === 320) && theme === 'light' && ['admin', 'activity', 'notifications', 'costs'].includes(v.name)) {
              const p = path.join(OUT_DIR, `${v.name}-empty-${width}-${theme}.png`);
              await page.screenshot({ path: p });
              summary.screenshots.push(p);
            }
            pass(`${v.name}-empty-${width}-${theme}`, emptyRes);
          }
        }
      }

      // 1e. Restricted viewer check, keyboard-only focus, 200% zoom & reduced motion (light theme pass)
      if (theme === 'light') {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.evaluate(() => {
          document.documentElement.setAttribute('data-role', 'viewer');
          document.querySelectorAll('main .wrap').forEach(el => { el.style.display = el.id === 'v-privacy' ? 'block' : 'none'; });
        });
        const writeOnlyVisible = await page.evaluate(() =>
          [...document.querySelectorAll('#v-privacy .write-only')].filter(el => getComputedStyle(el).display !== 'none').length
        );
        assert.equal(writeOnlyVisible, 0, 'CSS must never override viewer role .write-only hiding');

        await page.evaluate(() => showLogin());
        await page.focus('#lg-email');
        const focusedId = await page.evaluate(() => document.activeElement?.id);
        assert.equal(focusedId, 'lg-email');

        await page.setViewportSize({ width: 720, height: 450 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        const zoomOk = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
        const reducedDur = await page.locator('#lg-btn').evaluate(el => getComputedStyle(el).transitionDuration);
        assert(zoomOk, 'Login overflow at 200% zoom (720px)');
        assert.equal(reducedDur, '0s', `Expected 0s transition under reduced motion, got ${reducedDur}`);

        pass('restricted-keyboard-zoom-reduced-motion', { writeOnlyVisible, focusedId, zoomOk, reducedDur });
      }

      assert.deepEqual(errors, [], `Page errors in ${theme}: ${errors.join('; ')}`);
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
