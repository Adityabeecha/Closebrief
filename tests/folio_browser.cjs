// Run against a local server with HOME_TEST_URL and PLAYWRIGHT_MODULE.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||"playwright");
const assert=require("node:assert/strict");
const url=process.env.HOME_TEST_URL||"http://127.0.0.1:8766/";
(async()=>{
  const browser=await chromium.launch({channel:"msedge"});
  try{
    for(const width of [1440,390,320]){
      const p=await browser.newPage({viewport:{width,height:850},reducedMotion:width===390?"reduce":"no-preference",colorScheme:width===320?"dark":"light"});
      const errors=[];
      p.on("pageerror",e=>errors.push(String(e)));
      await p.goto(url);
      await p.click(".lens");
      const details=await p.innerText("#figures");
      for(const value of ["$2,049,154.94","$2,146,154.78","−$96,999.84 / −4.5%"]) assert(details.includes(value));
      await p.keyboard.press("Escape");
      assert.equal(await p.getAttribute(".lens","aria-expanded"),"false");
      await p.click(".slip");
      await p.click("#pane-note button");
      assert.equal(await p.getAttribute("#tab-draft","aria-selected"),"true");
      const range=p.locator(".fold-controls input");
      for(const time of [12,25,35,0]){
        await p.click('[data-second="'+time+'"]');
        assert.equal(+await range.inputValue(),time);
        assert.equal(await p.innerText(".fold-controls output"),"0:"+String(time).padStart(2,"0"));
        await p.locator('[data-model="fold"] img').evaluate(i=>i.decode());
      }
      await range.press("ArrowRight");
      assert.equal(await range.inputValue(),"0.1");
      await p.click(".play-fold");
      await p.waitForFunction(()=>+document.querySelector(".fold-controls input").value>.3);
      await p.click(".play-fold");
      const paused=await range.inputValue();
      await p.waitForTimeout(200);
      assert.equal(await range.inputValue(),paused);
      if(width<769)assert.equal(await p.locator(".rendered").count(),0);
      await p.click(".film summary");
      await p.click('[data-time="10.5"]');
      await p.waitForFunction(()=>document.querySelector("video").currentTime>=10.5&&!document.querySelector("video").paused);
      await p.click(".film summary");
      await p.waitForFunction(()=>document.querySelector("video").paused);
      assert.deepEqual(errors,[]);
      console.log("PASS folio, timeline, film",width);
      await p.close();
    }
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});