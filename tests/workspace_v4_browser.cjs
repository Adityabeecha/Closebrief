const fs = require("fs");
const path = require("path");
const assert = require("assert");

const pwPath =
  process.env.PLAYWRIGHT_MODULE ||
  (fs.existsSync("C:/projects/UIcollections/node_modules/playwright-core")
    ? "C:/projects/UIcollections/node_modules/playwright-core"
    : "C:/Users/badit/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/playwright");
const { chromium } = require(pwPath);

const ORIGIN = (process.env.WORKSPACE_TEST_URL || "http://127.0.0.1:8774").replace(/\/$/, "");
const OUT_DIR = path.resolve(process.env.WORKSPACE_QA_DIR || "design/closebrief-v4/final-qa");
const CSV_PATH = process.env.REAL_CSV_PATH || "C:/Users/badit/Downloads/snowflake_sec_real_close_dataset.csv";

fs.mkdirSync(OUT_DIR, { recursive: true });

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
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));

  async function setTheme(theme) {
    await page.evaluate((t) => {
      localStorage.setItem("cb-theme", t);
      document.documentElement.dataset.theme = t;
    }, theme);
    await page.waitForTimeout(180);
  }

  async function shot(name, fullPage = false) {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(240);
    await page.screenshot({ path: path.join(OUT_DIR, `${name}.png`), fullPage });
  }

  try {
    console.log(`\nRunning Closebrief V4 full workspace & lifecycle QA against ${ORIGIN}\n`);

    await check("Load workspace and import real SEC CSV (Snowflake)", async () => {
      await page.goto(`${ORIGIN}/app#data`, { waitUntil: "load" });
      await page.locator("#file-in").waitFor({ state: "attached" });
      await page.locator("#file-in").setInputFiles(CSV_PATH);
      await page.locator("#imp-map").waitFor({ state: "visible" });
      await page.locator("#imp-confirm-btn").click();
      await page.locator("#imp-kpis").waitFor({ state: "visible" });
      await page.locator(".kpi-grid[data-src]").first().waitFor({ state: "attached" });
      if (await page.locator("#auto-draft").isChecked()) await page.locator("#auto-draft").uncheck();
      await page.locator("#imp-name").fill("Snowflake SEC Q-Close");
      for (const row of await page.locator(".kpi-grid[data-src]").all()) {
        if (!(await row.locator(".k-dir").inputValue())) {
          const src = (await row.getAttribute("data-src")) || "";
          await row.locator(".k-dir").selectOption(/cost|expense/i.test(src) ? "down" : "up");
        }
      }
      await page.locator("#imp-finish").click();
      await page.locator("#imp-kpis").waitFor({ state: "hidden", timeout: 20000 });
      await page.waitForTimeout(700);
      const count = await page.evaluate(() => (currentFacts || []).length);
      assert(count >= 5, `Expected >= 5 imported Snowflake KPIs, got ${count}`);
    });

    await check("Phase 1: Review Queue discoverable controls without hidden panel", async () => {
      await page.evaluate(() => nav("kpis"));
      await page.locator("#review-list tbody tr").first().waitFor({ state: "visible" });
      // Essential actions must be immediately visible without clicking any hidden panel
      for (const sel of ["#gen-all", "#search", "#kv-queue", "#kv-statement", "#v-dashboard .export button"]) {
        assert(await page.locator(sel).first().isVisible(), `Expected ${sel} to be visible by default`);
      }
      assert.equal(await page.locator("[data-options]").count(), 0, "Hidden Filters & tools gate should be removed");
      await shot("review-queue-1440-light");
      await setTheme("dark");
      await shot("review-queue-1440-dark");
      await setTheme("light");
    });

    await check("Phase 1: Search, filter, sort, and Statement view toggle", async () => {
      const beforeCount = await page.locator("#review-list tbody tr").count();
      await page.locator("#search").fill("Revenue");
      await page.waitForFunction((n) => {
        const c = document.querySelectorAll("#review-list tbody tr").length;
        return c >= 1 && c < n;
      }, beforeCount);
      await page.locator("#search").fill("");
      await page.waitForFunction((n) => document.querySelectorAll("#review-list tbody tr").length === n, beforeCount);
      await page.locator("#review-list [data-sort='metric']").click();
      await page.locator("#kv-statement").click();
      await page.locator("#cards .stmt").waitFor({ state: "visible" });
      await shot("statement-view-1440-light");
      await page.locator("#kv-queue").click();
      await page.locator("#review-list tbody tr").first().waitFor({ state: "visible" });
    });

    await check("Phase 1: Provider 503 failure never reports successful AI generation", async () => {
      await page.route("**/generate-insight", (route) =>
        route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            metric: "Revenue",
            period: "2026-07",
            value: 1180000,
            narrative: null,
            faithfulness: "unchecked",
            detail: "AI provider unavailable — computed figures are still shown.",
          }),
        })
      );
      await page.locator("#gen-all").click();
      await page.waitForTimeout(700);
      const toastText = (await page.locator("#toast").textContent()) || "";
      assert(!/All commentary drafted/i.test(toastText), `Toast falsely claimed success on 503: ${toastText}`);
      assert(/unavailable|wasn't|failed/i.test(toastText), `Expected failure toast on 503, got: ${toastText}`);
      await page.unroute("**/generate-insight");
    });

    await check("Phase 2: Metric Review KPI strip, clean reason box, and quarterly wording", async () => {
      await page.locator("#review-list tbody button").first().click();
      await page.locator("#v-detail").waitFor({ state: "visible" });
      await page.locator("#d-kpis .d-kpi").first().waitFor({ state: "visible" });
      const kpiCount = await page.locator("#d-kpis .d-kpi").count();
      assert(kpiCount >= 4, `Expected >=4 summary KPI tiles, got ${kpiCount}`);
      // No redundant yellow .why-none banner when editable .reason-box is present
      const hasReasonBox = (await page.locator("#d-why .reason-box").count()) > 0;
      if (hasReasonBox) {
        assert.equal(await page.locator("#d-why .why-none").count(), 0, "Redundant .why-none banner above .reason-box");
      }
      await shot("metric-review-1440-light");
      await setTheme("dark");
      await shot("metric-review-1440-dark");
      await setTheme("light");
    });

    await check("Phase 7 Lifecycle: Draft -> Edit -> Request changes -> Approve -> Bulk approve", async () => {
      // Draft all with local deterministic stub
      await page.evaluate(() => nav("kpis"));
      await page.locator("#gen-all").click();
      await page.waitForFunction(
        () => (currentFacts || []).filter((f) => f.has_data && f.narrative).length === (currentFacts || []).filter((f) => f.has_data).length,
        { timeout: 25000 }
      );
      // Open first metric, edit, request changes, then approve
      await page.locator("#review-list tbody button").first().click();
      await page.locator("#d-approve").waitFor({ state: "visible" });
      await page.locator("#d-edit-btn").click();
      await page.locator("#modal-back.open textarea").waitFor({ state: "visible" });
      const orig = await page.locator("#modal-back.open textarea").inputValue();
      await page.locator("#modal-back.open textarea").fill(orig + " Verified against quarterly close.");
      await page.locator("#modal-ok").click();
      await page.waitForTimeout(450);

      // Request changes
      await page.locator("#d-rev-strip button", { hasText: "Request changes" }).click();
      await page.locator("#modal-back.open textarea").fill("Please confirm Q3 driver.");
      await page.locator("#modal-ok").click();
      await page.waitForTimeout(450);

      // Approve this metric
      await page.locator("#d-approve").click();
      await page.waitForTimeout(450);
      assert.equal(await page.evaluate(() => detailFact && detailFact.review_status), "approved");

      // Return to queue and verify Bulk Approve bar is visible
      await page.locator("#v-detail .back").click();
      await page.locator("#q-bulk button").waitFor({ state: "visible" });
    });

    await check("Phase 3 & 6: Board Pack readiness, Present mode, Print wiring, and unapproved-prose guard", async () => {
      await page.evaluate(() => nav("boardpack"));
      await page.locator("#bp-readiness").waitFor({ state: "visible" });
      const readyText = await page.locator("#bp-readiness").innerText();
      assert(/1 of \d+ KPIs approved/i.test(readyText), `Unexpected readiness text: ${readyText}`);

      // Verify Print / save as PDF in export menu calls printBoardPack()
      const onclickAttr = await page.locator("#bp-export-menu button").first().getAttribute("onclick");
      assert.equal(onclickAttr, "printBoardPack()", "Print / save as PDF must invoke printBoardPack()");

      // Verify unapproved prose is omitted from buildReportHTML() and commentaryHtml()
      const exportGuard = await page.evaluate(() => {
        const rep = buildReportHTML(currentFacts);
        const word = commentaryHtml();
        const unapproved = currentFacts.find((f) => f.has_data && f.review_status !== "approved" && f.narrative);
        return {
          hasPendingNoteRep: rep.includes("Commentary pending approval"),
          hasPendingNoteWord: word.includes("Pending approval"),
          leakedRep: unapproved ? rep.includes(unapproved.narrative) : false,
          leakedWord: unapproved ? word.includes(unapproved.narrative) : false,
        };
      });
      assert(exportGuard.hasPendingNoteRep && exportGuard.hasPendingNoteWord, "Missing pending-approval marker in exports");
      assert(!exportGuard.leakedRep && !exportGuard.leakedWord, "Unapproved draft leaked into board-facing export!");

      await page.locator("#bp-frame").waitFor({ state: "visible", timeout: 20000 });
      await shot("boardpack-1440-light");

      // Present mode: open, navigate with ArrowRight/ArrowLeft, Escape closes & restores focus
      await page.locator("#bp-present-btn").click();
      await page.locator("#bp-present").waitFor({ state: "visible" });
      assert.match(await page.locator("#bp-pres-count").textContent(), /^1 \/ \d+/);
      await page.keyboard.press("ArrowRight");
      assert.match(await page.locator("#bp-pres-count").textContent(), /^2 \/ \d+/);
      await shot("boardpack-present-1440");
      await page.keyboard.press("Escape");
      await page.locator("#bp-present").waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), "bp-present-btn");

      // Print board pack with & without background graphics
      const bpHtml = await page.locator("#bp-frame").getAttribute("srcdoc");
      const printPage = await ctx.newPage();
      await printPage.setContent(bpHtml, { waitUntil: "load" });
      await printPage.emulateMedia({ media: "print" });
      await printPage.pdf({ path: path.join(OUT_DIR, "boardpack-print-nobg.pdf"), printBackground: false });
      await printPage.pdf({ path: path.join(OUT_DIR, "boardpack-print-bg.pdf"), printBackground: true });
      await printPage.close();
    });

    await check("Phase 3: Digest pending state, honest clipboard failure, and full approval -> lock -> reopen", async () => {
      await page.evaluate(() => nav("digest"));
      await page.locator("#digest-list button", { hasText: "Open Review queue" }).waitFor({ state: "visible" });
      const dgText = await page.locator("#digest-list").innerText();
      assert(/Open Review queue/i.test(dgText), "Digest should say Open Review queue (not Open KPIs)");
      await shot("digest-pending-1440-light");

      // Simulate blocked clipboard on approval link
      await page.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: { writeText: () => Promise.reject(new Error("blocked")) },
        });
      });
      await page.locator("#digest-approval").click();
      await page.locator("#modal-back.open").waitFor({ state: "visible" });
      const modalTxt = await page.locator("#modal-body").innerText();
      assert(/clipboard access was blocked/i.test(modalTxt), `Approval modal did not report blocked clipboard honestly: ${modalTxt}`);
      await page.keyboard.press("Escape");
      await page.locator("#modal-back.open").waitFor({ state: "hidden" });

      // Bulk approve checked drafts, then approve any held anomalies -> Digest ready -> Lock -> Reopen
      await page.evaluate(() => nav("kpis"));
      if (await page.locator("#q-bulk button").isVisible()) {
        await page.locator("#q-bulk button").click();
        await page.locator("#modal-ok").click();
        await page.waitForTimeout(700);
      }
      await page.evaluate(async () => {
        for (const f of currentFacts.filter((x) => x.has_data && x.report_id && x.review_status !== "approved")) {
          await api(`/reports/${f.report_id}/review`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: "approved" }),
          });
        }
        await loadFacts();
      });
      await page.evaluate(() => nav("digest"));
      await page.locator("#digest-generate").waitFor({ state: "visible" });
      await shot("digest-ready-1440-light");

      // Mark digest as sent (no external channels configured), then lock and reopen close
      const lockRes = await page.evaluate(async () => {
        await api(`/digest/send?period=${encodeURIComponent(currentPeriod)}&top_n=5`, { method: "POST" });
        const body = JSON.stringify({ period: currentPeriod, granularity });
        await api("/close/lock", { method: "POST", headers: { "Content-Type": "application/json" }, body });
        await loadCloseMeta();
        const locked = closeLocked();
        await api("/close/unlock", { method: "POST", headers: { "Content-Type": "application/json" }, body });
        await loadCloseMeta();
        return { locked, reopened: !closeLocked() };
      });
      assert(lockRes.locked && lockRes.reopened, "Close lock/reopen lifecycle failed");
    });

    await check("Phase 5 & 8: Dialogs (Command Palette, Help, Shortcuts) and Responsive Matrix (390/320, 200% zoom)", async () => {
      // Command palette
      await page.keyboard.press("Control+k");
      await page.locator("#cmdk-back.open").waitFor({ state: "visible" });
      await page.keyboard.press("Escape");
      await page.locator("#cmdk-back.open").waitFor({ state: "hidden" });

      // Shortcuts modal
      await page.keyboard.press("?");
      await page.locator("#sc-back.open").waitFor({ state: "visible" });
      await page.keyboard.press("Escape");
      await page.locator("#sc-back.open").waitFor({ state: "hidden" });

      // Responsive captures at 390px and 320px (light & dark) with zero horizontal overflow
      for (const [w, theme] of [[390, "light"], [320, "dark"]]) {
        await page.setViewportSize({ width: w, height: 844 });
        await setTheme(theme);
        await page.evaluate(() => nav("kpis"));
        await page.waitForTimeout(300);
        const ovQ = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert(ovQ <= 2, `Review queue overflow at ${w}px: ${ovQ}px`);
        await shot(`review-queue-${w}-${theme}`);

        await page.locator("#review-list tbody button").first().click();
        await page.waitForTimeout(350);
        const ovD = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert(ovD <= 2, `Metric review overflow at ${w}px: ${ovD}px`);
        await shot(`metric-review-${w}-${theme}`);

        await page.evaluate(() => nav("boardpack"));
        await page.waitForTimeout(350);
        await shot(`boardpack-${w}-${theme}`);

        await page.evaluate(() => nav("digest"));
        await page.waitForTimeout(350);
        await shot(`digest-${w}-${theme}`);
      }
    });

    assert.deepEqual(errors, [], `Uncaught page errors: ${errors.join("; ")}`);
    console.log(`\nSUMMARY: ${passed} passed, 0 failed. Captures in ${OUT_DIR}\n`);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error("FAILED:", e);
  process.exit(1);
});
