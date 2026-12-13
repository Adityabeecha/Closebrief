const fs = require("fs");
const path = require("path");
const assert = require("assert");

const pwPath =
  process.env.PLAYWRIGHT_MODULE ||
  (fs.existsSync("C:/projects/UIcollections/node_modules/playwright-core")
    ? "C:/projects/UIcollections/node_modules/playwright-core"
    : "C:/Users/badit/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/playwright");
const { chromium } = require(pwPath);

const ORIGIN = (process.env.E2E_TEST_URL || "http://127.0.0.1:8775").replace(/\/$/, "");
const OUT_DIR = path.resolve(process.env.E2E_QA_DIR || "design/closebrief-v4/final-qa");
const CSV_DIR = process.env.SEC_CSV_DIR || "C:/Users/badit/Downloads";

fs.mkdirSync(OUT_DIR, { recursive: true });

const COMPANIES = [
  { key: "snowflake", label: "Snowflake", expectRevRegex: /\$1\.\d+B/, expectNonScaled: { metric: "Net Revenue Retention Rate %", regex: /126\.0%/ } },
  { key: "datadog", label: "Datadog", expectRevRegex: /\$\d{3}(?:\.\d+)?M|\$1\.\d+B/, expectNonScaled: { metric: "GAAP Gross Margin %", regex: /\d{2}\.\d%/ } },
  { key: "crowdstrike", label: "CrowdStrike", expectRevRegex: /\$1\.\d+B/, expectNonScaled: { metric: "Ending ARR", regex: /\$\d+\.\d+B/ } },
  { key: "cloudflare", label: "Cloudflare", expectRevRegex: /\$\d{3}(?:\.\d+)?M/, expectNonScaled: { metric: "GAAP Gross Margin %", regex: /\d{2}\.\d%/ } },
  { key: "hubspot", label: "HubSpot", expectRevRegex: /\$\d{3}(?:\.\d+)?M/, expectNonScaled: { metric: "Customers", regex: /[23],?\d{2},\d{3}/ } },
];

let passed = 0;
async function check(name, fn) {
  await fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const errors = [];
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 920 },
    colorScheme: "light",
    acceptDownloads: true,
  });
  await ctx.route("**/*", (route) => {
    const u = route.request().url();
    if (u.startsWith(ORIGIN) || u.startsWith("data:") || u.startsWith("blob:") || u.startsWith("about:")) {
      return route.continue();
    }
    return route.abort();
  });

  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) console.log(`    HTTP ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  });

  const profileOut = {};

  try {
    console.log(`\nRunning Closebrief V4 Pure-UI 5-Dataset E2E & Race-Condition QA against ${ORIGIN}\n`);

    await check("Import all 5 SEC datasets via UI with amount_scale = 1000 ($000s -> real USD)", async () => {
      for (const [idx, co] of COMPANIES.entries()) {
        await page.goto(`${ORIGIN}/app#data`, { waitUntil: "load" });
        await page.locator("#file-in").waitFor({ state: "attached" });
        await page.locator("#file-in").setInputFiles(path.join(CSV_DIR, `${co.key}_sec_real_close_dataset.csv`));
        await page.locator("#imp-map").waitFor({ state: "visible" });
        await page.locator("#amount-scale").waitFor({ state: "visible" });
        await page.waitForTimeout(220);

        // Verify SEC currency scale reminder appears while amount_scale is 1
        if (idx === 0) {
          await page.locator("#map-hint").waitFor({ state: "visible" });
          const mapHint = await page.locator("#map-hint").innerText();
          assert(/SEC filings are often reported in thousands/i.test(mapHint), `Expected SEC scale reminder, got: ${mapHint}`);
        }

        // Select Thousands (x1,000) via the real UI dropdown
        await page.locator("#amount-scale").selectOption("1000");
        await page.waitForTimeout(120);
        if (idx === 0) {
          const mapHintAfter = (await page.locator("#map-hint").textContent()) || "";
          assert(!/Check currency scale/i.test(mapHintAfter), "SEC scale hint should clear once Thousands is selected");
        }

        await page.locator("#imp-confirm-btn").click();
        await page.locator("#imp-kpis").waitFor({ state: "visible" });
        await page.locator(".kpi-grid[data-src]").first().waitFor({ state: "attached" });
        if (await page.locator("#auto-draft").isChecked()) await page.locator("#auto-draft").uncheck();
        await page.locator("#imp-name").fill(co.label);
        for (const row of await page.locator(".kpi-grid[data-src]").all()) {
          if (!(await row.locator(".k-dir").inputValue())) {
            const src = (await row.getAttribute("data-src")) || "";
            await row.locator(".k-dir").selectOption(/cost|expense/i.test(src) ? "down" : "up");
          }
        }
        await page.locator("#imp-finish").click();
        await page.locator("#imp-kpis").waitFor({ state: "hidden", timeout: 20000 });
        await page.waitForTimeout(600);

        const info = await page.evaluate(() => ({
          activeDatasetId,
          amountScale: activeDatasetObj && activeDatasetObj.amount_scale,
          currentPeriod,
          datasetCadence,
          metrics: (currentFacts || []).map((f) => ({ metric: f.metric, unit: f.unit, value: f.value })),
        }));
        assert.equal(info.amountScale, 1000, `${co.label} expected amount_scale=1000, got ${info.amountScale}`);

        // Verify Review Queue UI displays real scaled USD (e.g. $1.55B, not $1.55M) and leaves %/count unscaled
        await page.locator("#ov-nav a[href*='kpis']").click();
        await page.locator("#review-list tbody tr").first().waitFor({ state: "visible" });
        const queueText = await page.locator("#review-list").innerText();
        assert(co.expectRevRegex.test(queueText), `${co.label} queue did not show expected scaled revenue (${co.expectRevRegex}): ${queueText.slice(0, 300)}`);
        assert(co.expectNonScaled.regex.test(queueText), `${co.label} non-scaled metric ${co.expectNonScaled.metric} mismatch: ${queueText.slice(0, 300)}`);

        profileOut[co.key] = { label: co.label, info };
        console.log(`    imported ${co.label} (id=${info.activeDatasetId}, scale=${info.amountScale}, kpis=${info.metrics.length})`);
      }
      fs.writeFileSync(path.join(OUT_DIR, "scaled-profile.json"), JSON.stringify(profileOut, null, 2));
    });

    await check("Race condition 1: Workspace switch mid-drafting stops stale requests & leaks zero data", async () => {
      // Switch to Snowflake via real workspace switcher UI
      await page.locator(".ws-btn").click();
      await page.locator(".ws-item", { hasText: "Snowflake" }).click();
      await page.waitForTimeout(600);
      await page.locator("#ov-nav a[href*='kpis']").click();
      await page.locator("#review-list tbody tr").first().waitFor({ state: "visible" });

      const snowId = String(profileOut.snowflake.info.activeDatasetId);
      const ddId = String(profileOut.datadog.info.activeDatasetId);
      const crossDatasetCalls = [];
      let firstReqSeen = false;

      await page.route("**/generate-insight", async (route) => {
        const req = route.request();
        const hdrDs = req.headers()["x-dataset-id"];
        const body = JSON.parse(req.postData() || "{}");
        if (hdrDs === ddId && /Customers >\$1M Product Revenue|Net Revenue Retention Rate %/.test(body.metric || "")) {
          crossDatasetCalls.push({ hdrDs, metric: body.metric });
        }
        if (!firstReqSeen) {
          firstReqSeen = true;
          await new Promise((r) => setTimeout(r, 450));
        }
        return route.continue();
      });

      // Kick off drafting on Snowflake, then immediately switch to Datadog via UI
      await page.locator("#gen-all").click();
      await page.waitForTimeout(80);
      await page.locator(".ws-btn").click();
      await page.locator(".ws-item", { hasText: "Datadog" }).click();
      await page.waitForTimeout(900);
      await page.unroute("**/generate-insight");

      const ddState = await page.evaluate(() => ({
        dsId: String(activeDatasetId),
        generatingSize: generatingSet.size,
        genDisabled: $("gen-all") ? $("gen-all").disabled : false,
        hasSnowMetric: (currentFacts || []).some((f) => /Customers >\$1M Product Revenue/.test(f.metric)),
        draftedCount: (currentFacts || []).filter((f) => f.has_data && f.narrative).length,
      }));
      assert.equal(ddState.dsId, ddId, "Active dataset should be Datadog");
      assert.equal(crossDatasetCalls.length, 0, `Stale Snowflake drafting hit Datadog: ${JSON.stringify(crossDatasetCalls)}`);
      assert.equal(ddState.generatingSize, 0, "generatingSet was not cleared on workspace switch");
      assert.equal(ddState.genDisabled, false, "#gen-all stayed disabled after workspace switch");
      assert.equal(ddState.hasSnowMetric, false, "Snowflake metrics leaked into Datadog");
      assert.equal(ddState.draftedCount, 0, "Stale Snowflake drafts leaked into Datadog");
    });

    await check("Race condition 2: Rapid period switch drops slow stale /facts response", async () => {
      const periods = await page.evaluate(() => allPeriods.slice());
      assert(periods.length >= 2, "Need at least 2 periods for race test");
      const oldest = periods[0];
      const newest = periods[periods.length - 1];

      await page.route("**/facts*", async (route) => {
        if (route.request().url().includes(`period=${encodeURIComponent(oldest)}`)) {
          await new Promise((r) => setTimeout(r, 550));
        }
        return route.continue();
      });

      await page.locator("#ov-nav a[href*='kpis']").click();
      await page.locator("#ov-period").selectOption(oldest);
      await page.waitForTimeout(60);
      await page.locator("#ov-period").selectOption(newest);
      await page.waitForTimeout(800);
      await page.unroute("**/facts*");

      const periodAfter = await page.evaluate(() => ({
        currentPeriod,
        factsPeriods: [...new Set((currentFacts || []).map((f) => f.period))],
      }));
      assert.equal(periodAfter.currentPeriod, newest, "Current period should remain newest");
      assert.deepEqual(periodAfter.factsPeriods, [newest], `Stale period facts overwrote screen: ${JSON.stringify(periodAfter.factsPeriods)}`);
    });

    for (const co of COMPANIES) {
      await check(`Pure-UI full lifecycle on ${co.label} (Draft -> Reason -> Edit -> Request changes -> Approve all -> Board Pack -> Present -> Send Digest -> Lock -> Unlock)`, async () => {
        // Switch workspace via real UI and wait for the switched dataset's facts to load
        const targetId = profileOut[co.key].info.activeDatasetId;
        await page.locator(".ws-btn").click();
        await page.locator(".ws-item", { hasText: co.label }).click();
        await page.waitForFunction(
          (id) => Number(activeDatasetId) === Number(id) && Array.isArray(currentFacts) && currentFacts.length > 0,
          targetId,
          { timeout: 15000 }
        );
        await page.locator("#ov-nav a[href*='kpis']").click();
        await page.locator("#review-list tbody tr").first().waitFor({ state: "visible" });

        // Verify scaled display figures on screen
        const queueText = await page.locator("#review-list").innerText();
        assert(co.expectRevRegex.test(queueText), `${co.label} queue missing scaled revenue: ${queueText.slice(0, 260)}`);
        assert(co.expectNonScaled.regex.test(queueText), `${co.label} queue missing unscaled ${co.expectNonScaled.metric}`);

        const totalKpis = await page.evaluate(() => (currentFacts || []).filter((f) => f.has_data).length);

        // 1. Draft all via UI click (if any remain undrafted)
        const undrafted = await page.evaluate(() => (currentFacts || []).filter((f) => f.has_data && !f.narrative).length);
        if (undrafted > 0) {
          await page.locator("#gen-all").click();
          await page.waitForFunction(
            () => (currentFacts || []).filter((f) => f.has_data && f.narrative).length === (currentFacts || []).filter((f) => f.has_data).length,
            { timeout: 25000 }
          );
        }

        // 2. Open first metric via UI click, add reason if prompted, edit, request changes, approve
        await page.locator("#review-list tbody button").first().click();
        await page.locator("#v-detail").waitFor({ state: "visible" });
        if (await page.locator("#rb-text").isVisible()) {
          await page.locator("#rb-text").fill(`${co.label} quarterly variance driver verified against close.`);
          await page.locator("#d-why button", { hasText: "Save reason" }).click();
          await page.waitForTimeout(450);
        }

        // Edit via UI
        await page.locator("#d-edit-btn").click();
        await page.locator("#modal-back.open textarea").waitFor({ state: "visible" });
        const orig = await page.locator("#modal-back.open textarea").inputValue();
        await page.locator("#modal-back.open textarea").fill(orig + ` Confirmed for ${co.label} close.`);
        await page.locator("#modal-ok").click();
        await page.waitForTimeout(450);

        // Request changes via UI
        await page.locator("#d-rev-strip button", { hasText: "Request changes" }).click();
        await page.locator("#modal-back.open textarea").fill(`Confirm ${co.label} driver before sign-off.`);
        await page.locator("#modal-ok").click();
        await page.waitForTimeout(450);

        // Approve via UI
        await page.locator("#d-approve").click();
        await page.waitForTimeout(450);
        assert.equal(await page.evaluate(() => detailFact && detailFact.review_status), "approved");

        // 3. Return to queue via UI, bulk approve checked drafts via UI
        await page.locator("#v-detail .back").click();
        await page.locator("#review-list tbody tr").first().waitFor({ state: "visible" });
        if (await page.locator("#q-bulk button").isVisible()) {
          await page.locator("#q-bulk button").click();
          await page.locator("#modal-ok").click();
          await page.waitForTimeout(600);
        }

        // 4. Approve every remaining unapproved/anomaly/flagged KPI via pure UI clicks (ZERO API shortcuts)
        for (let guard = 0; guard < 12; guard++) {
          await page.locator("#review-list [data-filter='review']").click();
          await page.waitForTimeout(200);
          const remaining = await page.locator("#review-list tbody button").count();
          if (remaining === 0) break;
          await page.locator("#review-list tbody button").first().click();
          await page.locator("#d-approve").waitFor({ state: "visible" });
          await page.locator("#d-approve").click();
          await page.waitForTimeout(220);
          if (await page.locator("#modal-back.open").isVisible()) {
            await page.locator("#modal-back.open textarea").fill(`${co.label} figure verified against source filing.`);
            await page.locator("#modal-ok").click();
          }
          await page.waitForFunction(() => detailFact && detailFact.review_status === "approved", { timeout: 10000 });
          await page.locator("#v-detail .back").click();
          await page.locator("#review-list").waitFor({ state: "visible" });
        }
        await page.locator("#review-list [data-filter='all']").click();
        const unapprovedLeft = await page.evaluate(() => (currentFacts || []).filter((f) => f.has_data && f.review_status !== "approved").length);
        assert.equal(unapprovedLeft, 0, `${co.label}: expected 0 unapproved KPIs after pure-UI approval loop`);

        // 5. Board Pack readiness & Present mode via UI
        await page.locator("#ov-nav a[href*='boardpack']").click();
        await page.locator("#bp-readiness").waitFor({ state: "visible" });
        assert.match(await page.locator("#bp-readiness").innerText(), new RegExp(`${totalKpis} of ${totalKpis} KPIs approved`, "i"));
        await page.locator("#bp-present-btn").click();
        await page.locator("#bp-present").waitFor({ state: "visible" });
        await page.keyboard.press("ArrowRight");
        assert.match(await page.locator("#bp-pres-count").textContent(), /^2 \/ \d+/);
        await page.keyboard.press("Escape");
        await page.locator("#bp-present").waitFor({ state: "hidden" });

        // 6. Send Digest via pure UI click (#digest-generate -> #modal-ok)
        await page.locator("#ov-nav a[href*='digest']").click();
        await page.locator("#digest-generate").waitFor({ state: "visible" });
        await page.locator("#digest-generate").click();
        await page.locator("#modal-back.open").waitFor({ state: "visible" });
        await page.locator("#modal-ok").click();
        await page.waitForFunction(() => /Sent /i.test(document.querySelector("#digest-list")?.innerText || ""), { timeout: 10000 });

        // 7. Lock & Unlock close via pure UI clicks on Overview (#ov-lock button)
        await page.locator("#ov-nav a[href*='overview']").click();
        await page.locator("#ov-lock button", { hasText: "Lock this close" }).waitFor({ state: "visible" });
        await page.locator("#ov-lock button", { hasText: "Lock this close" }).click();
        await page.locator("#ov-lock button", { hasText: "Unlock" }).waitFor({ state: "visible" });
        assert.equal(await page.evaluate(() => closeLocked()), true, `${co.label}: close should be locked after UI click`);

        await page.locator("#ov-lock button", { hasText: "Unlock" }).click();
        await page.locator("#modal-back.open").waitFor({ state: "visible" });
        await page.locator("#modal-ok").click();
        await page.locator("#ov-lock button", { hasText: "Lock this close" }).waitFor({ state: "visible" });
        assert.equal(await page.evaluate(() => closeLocked()), false, `${co.label}: close should be reopened after UI unlock`);
      });
    }

    assert.deepEqual(errors, [], `Uncaught page errors: ${errors.join("; ")}`);
    console.log(`\nSUMMARY: ${passed} passed, 0 failed.\n`);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error("FAILED:", e);
  process.exit(1);
});
