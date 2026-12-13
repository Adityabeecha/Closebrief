// Run against a disposable server with HOME_TEST_URL and PLAYWRIGHT_MODULE.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const url = process.env.HOME_TEST_URL || "http://127.0.0.1:8766/";

async function header(page) {
  const nav = page.locator(".v4-header");
  assert(await nav.locator(".v4-brand svg .ring").isVisible());
  assert(await nav.locator(".v4-brand svg .check").isVisible());
  assert.equal(await nav.locator('a[href="/app"]').count(), 1);
  assert.equal((await nav.locator("#nav-signin").innerText()).trim(), "Open workspace");
}

async function frontmost(locator) {
  assert(
    await locator.evaluate((el) => {
      const { left, top, width, height } = el.getBoundingClientRect();
      const corners = [
        [0.5, 0.5],
        [0.25, 0.35],
        [0.75, 0.65]
      ];
      return corners.every(([x, y]) =>
        el.contains(document.elementFromPoint(left + width * x, top + height * y))
      );
    }),
    "Paper covered " + locator
  );
}

async function hero(page, moving) {
  const stage = page.locator(".folio-stage");
  const toggle = page.locator("#motion-toggle");
  const lens = page.locator(".lens");
  if (moving) {
    // Exercise actual pointer extremes after the entrance, including the seal.
    const box = await stage.boundingBox();
    await page.waitForFunction(() => document.querySelector(".medal").getBoundingClientRect().width > 0);
    for (const [x, y] of [
      [0.02, 0.02],
      [0.98, 0.02],
      [0.98, 0.98],
      [0.02, 0.98]
    ]) {
      await page.mouse.move(box.x + box.width * x, box.y + box.height * y);
      await page.waitForTimeout(680);
      await frontmost(lens);
      await frontmost(page.locator(".medal"));
      await frontmost(page.locator(".slip"));
    }
    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-label"), "Resume animation");
    await page.waitForFunction(() =>
      document
        .querySelector(".folio-stage")
        .getAnimations({ subtree: true })
        .every((a) => a.playState !== "running")
    );
    await toggle.click();
  } else {
    assert.equal(await page.locator(".model canvas").count(), 0);
    assert(await toggle.isHidden());
  }
  await lens.click();
  const details = await page.innerText("#figures");
  for (const value of ["$2,049,154.94", "$2,146,154.78", "−$96,999.84 / −4.5%"])
    assert(details.includes(value));
  await page.keyboard.press("Escape");
  assert.equal(await lens.getAttribute("aria-expanded"), "false");
  const position = (el) => [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight];
  const plate = await lens.evaluate(position);
  await page.click(".slip");
  assert.deepEqual(await page.locator("#pane-note .glass").evaluate(position), plate);
  await page.click("#pane-note button");
  assert.equal(await page.getAttribute("#tab-draft", "aria-selected"), "true");
  assert.deepEqual(await page.locator("#pane-draft .glass").evaluate(position), plate);
  await page.keyboard.press("Home");
  assert.equal(await page.getAttribute("#tab-variance", "aria-selected"), "true");
}

async function film(page) {
  assert.equal(await page.locator("video").count(), 1);
  assert.equal(await page.locator(".fold-controls,.play-fold").count(), 0);
  const video = page.locator("#tour-video");
  assert(await video.isVisible());
  assert.equal(await video.locator("source").getAttribute("src"), "/media/closebrief-tour.mp4");
  assert.equal(await video.locator("track").getAttribute("src"), "/media/closebrief-tour.vtt");
  assert(await video.evaluate((v) => v.controls && v.paused && v.preload === "none"));
  await video.evaluate((v) => {
    v.muted = true;
    v.textTracks[0].mode = "showing";
  });
  for (const time of [0, 10.5, 15, 23.5, 28]) {
    await page.click('[data-time="' + time + '"]');
    await page.waitForFunction((t) => {
      const v = document.getElementById("tour-video");
      return (
        !v.paused &&
        !v.seeking &&
        v.currentTime >= t &&
        v.currentTime < t + 2.5 &&
        document.querySelector(".tour-jumps [aria-current]")?.dataset.time === String(t)
      );
    }, time);
    await video.evaluate((v) => v.pause());
  }
  assert(await video.evaluate((v) => v.textTracks[0].cues.length > 0 && Math.abs(v.duration - 35) < 0.1));
}

(async () => {
  const browser = await chromium.launch({ channel: "msedge", args: ["--enable-unsafe-swiftshader"] });
  try {
    for (const [width, colorScheme, reducedMotion] of [
      [1440, "light", "no-preference"],
      [1440, "dark", "no-preference"],
      [1024, "dark", "reduce"],
      [390, "light", "reduce"],
      [320, "dark", "no-preference"]
    ]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme, reducedMotion });
      page.setDefaultTimeout(9500);
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      page.on("console", (m) => {
        if (/GL_INVALID|Using the static folio|Shader Error/.test(m.text())) errors.push(m.text());
      });
      await page.goto(url);
      await header(page);
      const moving = width > 768 && reducedMotion !== "reduce";
      await hero(page, moving);
      await film(page);
      if (!moving) assert.equal(await page.locator(".model canvas").count(), 0);
      for (const route of ["security", "privacy", "terms"]) {
        await page.goto(new URL("/" + route, url).href);
        await header(page);
        assert(
          await page.locator(".doc-body h2").evaluateAll(
            (headings) =>
              headings.length > 0 &&
              headings.every((h) => {
                const title = getComputedStyle(h),
                  number = getComputedStyle(h, "::before");
                return (
                  number.fontSize === title.fontSize &&
                  number.fontFamily === title.fontFamily &&
                  number.borderBottomWidth === "0px"
                );
              })
          )
        );
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      assert.deepEqual(errors, []);
      console.log("PASS folio, labels, film and policy headings", width, colorScheme, reducedMotion);
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
