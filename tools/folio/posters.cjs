const {chromium}=require(process.env.PLAYWRIGHT_MODULE||"playwright"),fs=require("fs");(async()=>{const browser=await chromium.launch({channel:"msedge",args:["--enable-unsafe-swiftshader"]});try{const p=await browser.newPage({viewport:{width:1440,height:900},colorScheme:"light"});p.on("pageerror",e=>console.error(e));p.on("console",m=>{if(m.type()==="error"||m.text().includes("folio"))console.log(m.text())});const base=process.env.HOME_TEST_URL||"http://127.0.0.1:8766/";await p.emulateMedia({reducedMotion:"reduce"});await p.goto(base);for(const kind of ["hero","binder","fold","security","privacy","terms","signin","signup"]){
const frames=await p.evaluate(async kind=>{
await Promise.all(["Newsreader","Schibsted Grotesk","Red Hat Mono"].map(font=>document.fonts.load('36px "'+font+'"')));
const c=document.createElement("canvas");c.width=kind==="fold"?1600:kind==="hero"?1024:kind==="binder"||kind==="signin"?1280:800;
const draw=await (await import("/vendor/folio.js")).stage(c,kind,true);
return (kind==="fold"?[0,12,25,35]:[1]).map(t=>{draw(t);return c.toDataURL("image/webp",kind==="hero"?.84:.93).split(",")[1]})
},kind);frames.forEach((s,i)=>fs.writeFileSync("ui/web/vendor/"+kind+(i||"")+".webp",Buffer.from(s,"base64")));console.log(kind)}
}finally{await browser.close()}})()