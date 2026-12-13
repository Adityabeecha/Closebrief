const $=id=>document.getElementById(id);
let currentPeriod=null, currentFacts=[], detailFact=null, activeDatasetId=null, searchQuery="", datasetsCache=[];
// Reopen the dataset this browser was last looking at (the server ignores it if it no longer exists).
try{const v=+localStorage.getItem("cb-ds");if(v)activeDatasetId=v;}catch{}
/* auth state */
// signedIn: this browser has a session cookie (HttpOnly; the page never holds the token).
let sb=null, signedIn=false, authMode="signin", currentUser={email:"local@dev",role:"admin"};

/* ---------- theme (dark mode) ---------- */
const SUN='<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
const MOON='<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
function applyTheme(t){
  document.documentElement.setAttribute("data-theme",t);
  for(const b of [$("theme-btn"),$("bar-theme")]){
    if(!b)continue;
    b.innerHTML=t==="dark"?SUN:MOON;
    const label=t==="dark"?"Switch to light theme":"Switch to dark theme";
    b.title=label+" (D)";
    b.setAttribute("aria-label",label);
  }
}
function initTheme(){
  let saved;try{saved=localStorage.getItem("cb-theme");}catch{}
  const t=(saved==="light"||saved==="dark")?saved:(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches?"dark":"light");
  applyTheme(t);
}
function toggleTheme(){
  const t=document.documentElement.getAttribute("data-theme")==="dark"?"light":"dark";
  try{localStorage.setItem("cb-theme",t);}catch{}
  applyTheme(t);
  if($("ov-trend")&&!$("ov-trend").hidden&&$("v-overview").style.display!=="none")paintCloseTrend();
  // Chart.js bakes colors at build time — rebuild the open charts.
  if(detailFact&&$("v-detail").style.display!=="none"){
    const cd=detailFact.chart_data||{};
    renderTrendChart(cd.trend||[],detailFact.unit);
    renderBvaChart(cd.budget_vs_actual,detailFact.unit);
    renderBridgeChart(cd.variance_bridge,detailFact.deltas.budget_var_abs,detailFact.unit);
  }
  if($("v-costs")&&$("v-costs").style.display!=="none"&&costsData)loadCosts();
}
initTheme();

/* ---------- export (PDF / PPTX) ---------- */
/* Fixed brand colors for standalone exports, which can't read the app's CSS
   tokens at runtime. Keep in sync with --accent / --red in :root. */
const BRAND={green:"#047857",greenDark:"#34d399",red:"#c8281c"};
function toggleExport(e){e.stopPropagation();$("export-menu").classList.toggle("open");}
function toggleBpExport(e){e.stopPropagation();$("bp-export-menu")?.classList.toggle("open");}
function reportDelta(label,v,downGood,text){
  const p=text!==undefined?text:pct(v);if(p===null||v==null)return`<span class="rd flat">${esc(label)} –</span>`;
  const good=downGood?v<0:v>0,col=v===0?"#596579":good?"#067647":BRAND.red,bg=v===0?"#f1f4f8":good?"#e8f8ef":"#fdeeed";
  return`<span class="rd" style="color:${col};background:${bg}">${esc(label)} ${esc(p)}</span>`;
}
function buildReportHTML(facts){
  const withData=facts.filter(f=>f.has_data);
  const anom=withData.filter(f=>f.is_anomaly).length;
  const approvedCount=withData.filter(f=>f.review_status==="approved").length;
  const dsNameStr=typeof activeDatasetObj!=="undefined"&&activeDatasetObj&&activeDatasetObj.name?datasetDisplayName(activeDatasetObj.name):"Closebrief";
  const periodTitle=currentPeriod&&typeof fmtPeriodTitle==="function"?fmtPeriodTitle(currentPeriod):(currentPeriod||"—");
  // Same rule as the board pack: largest % gap to plan, rates (margins) left out.
  const mover=withData.filter(f=>f.deltas&&f.deltas.budget_var_pct!=null&&!["%","percent"].includes(String(f.unit||"").toLowerCase())).sort((a,b)=>Math.abs(b.deltas.budget_var_pct)-Math.abs(a.deltas.budget_var_pct))[0];
  const cards=withData.map(f=>{
    const dg=f.direction_good==="down",col=catColor(f.category)||"#00664b";
    const spark=(f.chart_data&&f.chart_data.trend)?sparkline(f.chart_data.trend,f.direction_good,144,36,f.unit):"";
    const isApproved=f.review_status==="approved";
    const src=isApproved?(f.sources||[]).map(s=>`<span class="src">${esc(s.title||s.id)}</span>`).join(""):"";
    const statusBadge=f.faithfulness==="failed"
      ?'<span class="st warn">Figure check flagged</span>'
      :isApproved?'<span class="st ok">Approved</span>'
      :'<span class="st wait">Pending approval</span>';
    const prose=isApproved&&f.narrative
      ?esc(f.narrative)
      :`<i class="pending-note">Commentary pending approval — unapproved drafts are omitted from board-facing exports.</i>`;
    return`<div class="rcard">
      <div class="rc-top"><span class="rc-dot" style="background:${col}"></span><span class="rc-name">${esc(f.metric)}</span>
        ${statusBadge}</div>
      <div class="rc-vrow"><span class="rc-val">${fmt(f.value,f.unit)}</span>${spark}</div>
      <div class="rc-deltas">${reportDelta(priorPeriodLabel(),f.deltas.mom_pct,dg,deltaText(f,"mom"))}${reportDelta((globalThis.vsPlan?vsPlan():"vs plan"),f.deltas.budget_var_pct,dg,deltaText(f,"budget"))}${f.is_anomaly?'<span class="rd anom">Anomaly</span>':""}</div>
      ${f.faithfulness==="failed"?'<div class="rc-warn">Numbers need review — unverified figure flagged</div>':""}
      <div class="rc-narr">${prose}</div>
      ${src?`<div class="rc-src">${src}</div>`:""}
    </div>`;
  }).join("");
  const today=new Date().toLocaleDateString(undefined,{year:"numeric",month:"long",day:"numeric"});
  return`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(dsNameStr)} · ${esc(periodTitle)} — Closebrief</title>
  <style>
    *{margin:0;padding:0;box-sizing:border-box}
    :root{--pine:#092e2c;--accent:#00664b;--mint:#76f6c3;--paper:#fafbf8;--ink:#102e2a;--sec:#465f58;--line:#dbe4de;--green2:#00664b;--red:#aa4434;--mut2:#5c6f68}
    @font-face{font-family:'Newsreader';font-weight:400;src:url(/vendor/fonts/Newsreader.ttf) format('truetype')}
    @font-face{font-family:'Schibsted Grotesk';font-weight:400 900;src:url(/vendor/fonts/schibsted-grotesk.woff2) format('woff2')}
    @font-face{font-family:'Red Hat Mono';font-weight:400 700;src:url(/vendor/fonts/redhat-mono.woff2) format('woff2')}
    body{font-family:'Schibsted Grotesk',system-ui,-apple-system,sans-serif;background:var(--paper);color:var(--ink);padding:28px 34px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .rhead{display:flex;justify-content:space-between;align-items:flex-end;gap:18px;background:var(--pine);color:#f4faf6;border-radius:12px;padding:22px 26px;margin-bottom:18px;border:1px solid var(--pine)}
    .rhead .kick{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--mint);margin-bottom:6px}
    .rhead h1{font-family:'Newsreader',Georgia,serif;font-size:28px;font-weight:400;letter-spacing:-.025em;line-height:1.1;color:#f4faf6}
    .rhead .sub{font-size:12.5px;color:#c2d5d0;margin-top:5px}
    .rhead .r{text-align:right;font-size:12px;color:#c2d5d0;line-height:1.6}
    .rsummary{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;background:#fff;border:1px solid var(--line);border-radius:10px;padding:14px 18px;margin-bottom:18px}
    .rsummary div{font-size:11.5px;color:var(--sec);font-weight:600}
    .rsummary b{display:block;font-family:'Red Hat Mono',Menlo,monospace;font-size:18px;color:var(--ink);font-weight:600;margin-top:4px}
    .rgrid{display:grid;grid-template-columns:1fr 1fr;gap:14px}
    .rcard{background:#fff;border:1px solid var(--line);border-radius:10px;padding:16px 18px;break-inside:avoid}
    .rc-top{display:flex;align-items:center;gap:8px;margin-bottom:10px}
    .rc-dot{width:8px;height:8px;border-radius:50%;flex:none}
    .rc-name{font-weight:700;font-size:14.5px;color:var(--ink)}
    .st{margin-left:auto;font-size:11px;font-weight:700;padding:2px 8px;border-radius:5px;border:1px solid var(--line)}
    .st.ok{background:#dcefe5;color:#00664b;border-color:#b8decb}
    .st.wait{background:#f3f6f4;color:#465f58}
    .st.warn{background:#fdeeed;color:#aa4434;border-color:#efc2bc}
    .rc-vrow{display:flex;align-items:flex-end;justify-content:space-between;gap:10px;margin-bottom:9px}
    .rc-val{font-family:'Red Hat Mono',Menlo,monospace;font-size:24px;font-weight:600;letter-spacing:-.02em;color:var(--ink)}
    .rc-deltas{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}
    .rd{font-size:11.5px;font-weight:600;padding:3px 7px;border-radius:5px;border:1px solid #dbe4de}
    .rd.flat{color:#465f58;background:#f3f6f4}
    .rd.anom{color:#976012;background:#fef3dc;border-color:#ead29f}
    .rc-warn{margin-bottom:8px;padding:6px 9px;border-radius:6px;background:#fdeeed;color:#aa4434;border:1px solid #efc2bc;font-size:12px;font-weight:600}
    .rc-narr{font-family:'Newsreader',Georgia,serif;font-size:14.5px;line-height:1.58;color:#1b332f}
    .pending-note{font-family:'Schibsted Grotesk',sans-serif;font-size:12.5px;color:var(--sec)}
    .rc-src{margin-top:9px;display:flex;flex-wrap:wrap;gap:5px}
    .src{font-size:10px;font-weight:600;color:#00664b;background:#eaf4ef;border:1px solid #c6ddd1;padding:2px 7px;border-radius:4px}
    .rfoot{margin-top:22px;padding-top:12px;border-top:1px solid var(--line);font-size:11.5px;color:var(--sec);display:flex;justify-content:space-between}
    @page{margin:14mm}
    @media print{
      body{background:#fff;color:#102e2a;padding:0}
      .rhead{border:1.5px solid #092e2c}
      .rcard{break-inside:avoid}
    }
  </style></head><body>
    <div class="rhead">
      <div><div class="kick">Closebrief · Executive KPI Report</div><h1>${esc(dsNameStr)} — ${esc(periodTitle)}</h1><div class="sub">Deterministic close figures and approved variance commentary</div></div>
      <div class="r">Prepared ${today}<br>${approvedCount} of ${withData.length} KPIs approved<br>Confidential</div>
    </div>
    <div class="rsummary">
      <div>KPIs reported<b>${withData.length}</b></div>
      <div>Approved<b>${approvedCount} / ${withData.length}</b></div>
      <div>Anomalies<b>${anom}</b></div>
      <div>Largest variance<b style="font-size:13.5px">${mover?esc(mover.metric)+" ("+(deltaText(mover,"budget")||"–")+")":"—"}</b></div>
    </div>
    <div class="rgrid">${cards||'<p style="color:#465f58">No KPI data for this period.</p>'}</div>
    <div class="rfoot"><span>Closebrief · Deterministic figures, verified commentary</span><span>${today} · Confidential</span></div>
  </body></html>`;
}
function _blockUnconfirmedExport(){
  if(typeof scaleMismatch==="function"&&scaleMismatch(activeDatasetObj)){
    toast("Confirm the dataset's units in the banner before exporting.");
    return true;
  }
  return false;
}
function exportPDF(){
  $("export-menu")?.classList.remove("open");
  $("bp-export-menu")?.classList.remove("open");
  if(_blockUnconfirmedExport())return;
  const facts=currentFacts.length?currentFacts:shownFacts;
  const w=window.open("","_blank");
  if(!w){toast("Allow pop-ups to export the PDF report");return;}
  w.document.open();w.document.write(buildReportHTML(facts));w.document.close();
  // Give the window a beat to lay out fonts/sparklines before invoking print.
  setTimeout(()=>{try{w.focus();w.print();}catch(e){}},450);
}
/* ---- Commentary where analysts actually send it: a pasteable table and a Word memo ---- */
// Board-facing exports include approved commentary only; unapproved KPIs show Pending approval.
function commentaryRows(){
  const withData=(currentFacts||[]).filter(f=>f.has_data);
  const approved=withData.filter(f=>f.review_status==="approved"&&f.narrative);
  const rows=withData.map(f=>{
    const ok=f.review_status==="approved"&&!!f.narrative;
    return {metric:f.metric,actual:fmt(f.value,f.unit),
      plan:f.deltas&&f.deltas.budget_var_pct!=null?deltaText(f,"budget"):"—",
      prior:f.deltas&&f.deltas.mom_pct!=null?deltaText(f,"mom"):"—",
      status:f.faithfulness==="failed"?"Figure check flagged":ok?"Approved":"Pending approval",
      text:ok?f.narrative:"Pending approval — commentary omitted until approved.",
      draft:!ok,flagged:f.faithfulness==="failed"};
  });
  return {rows,approvedCount:approved.length,totalCount:withData.length,approved:approved.length>0};
}
function commentaryHtml(){
  const {rows,approvedCount,totalCount}=commentaryRows(),title=fmtPeriodTitle(currentPeriod);
  const ds=activeDatasetObj&&activeDatasetObj.name?datasetDisplayName(activeDatasetObj.name):"Closebrief";
  const today=new Date().toLocaleDateString(undefined,{year:"numeric",month:"long",day:"numeric"});
  const cell="border:1px solid #dbe4de;padding:8px 10px;vertical-align:top;font-family:'Schibsted Grotesk',Calibri,Arial,sans-serif;font-size:10.5pt;color:#102e2a";
  const numCell=cell+";font-family:'Red Hat Mono',Consolas,monospace;text-align:right;white-space:nowrap";
  const headCell="border:1px solid #092e2c;padding:9px 10px;background:#092e2c;color:#f4faf6;font-family:'Schibsted Grotesk',Calibri,Arial,sans-serif;font-size:10pt;font-weight:700;text-align:left";
  return `<div style="border-bottom:2px solid #00664b;padding-bottom:10px;margin-bottom:14px">
      <div style="font-family:'Schibsted Grotesk',Calibri,Arial,sans-serif;font-size:9pt;font-weight:700;color:#00664b;letter-spacing:0.06em;text-transform:uppercase">Closebrief · Executive Variance Memo</div>
      <h1 style="font-family:Georgia,'Times New Roman',serif;font-size:20pt;font-weight:400;color:#092e2c;margin:4px 0">${esc(ds)} — ${esc(title)}</h1>
      <div style="font-family:'Schibsted Grotesk',Calibri,Arial,sans-serif;font-size:9.5pt;color:#465f58">${approvedCount} of ${totalCount} KPIs approved · Prepared ${esc(today)} · Confidential</div>
    </div>`
    +(approvedCount<totalCount?`<p style="font-family:'Schibsted Grotesk',Calibri,Arial,sans-serif;font-size:10pt;color:#976012;background:#fef3dc;border:1px solid #ead29f;padding:8px 10px;margin-bottom:12px">Unapproved drafts are omitted from this board-facing memo (${totalCount-approvedCount} KPIs pending approval).</p>`:"")
    +`<table style="border-collapse:collapse;width:100%"><tr>${["KPI","Actual",capFirst((globalThis.vsPlan?vsPlan():"vs plan")),capFirst(priorPeriodLabel()),"Status","Approved commentary"].map(h=>`<th style="${headCell}">${esc(h)}</th>`).join("")}</tr>`
    +rows.map(r=>`<tr><td style="${cell}"><b>${esc(r.metric)}</b></td><td style="${numCell}">${esc(r.actual)}</td><td style="${numCell}">${esc(r.plan)}</td><td style="${numCell}">${esc(r.prior)}</td><td style="${cell};color:${r.flagged?"#aa4434":r.draft?"#465f58":"#00664b"};font-weight:600">${esc(r.status)}</td><td style="${cell}${r.draft?";color:#465f58;font-style:italic":""}">${r.flagged?'<b style="color:#aa4434">Figure check flagged. </b>':""}${esc(r.text)}</td></tr>`).join("")+`</table>`;
}
async function copyCommentary(){
  $("export-menu")?.classList.remove("open");
  $("bp-export-menu")?.classList.remove("open");
  if(_blockUnconfirmedExport())return;
  const {rows,approvedCount}=commentaryRows();if(!rows.length){toast("No KPI figures to copy yet");return;}
  const text=rows.map(r=>`${r.metric}\t${r.actual}\t${r.plan}\t${r.prior}\t${r.status}\t${r.text}`).join("\n");
  try{
    if(window.ClipboardItem&&navigator.clipboard&&navigator.clipboard.write){
      await navigator.clipboard.write([new ClipboardItem({"text/html":new Blob([commentaryHtml()],{type:"text/html"}),"text/plain":new Blob([text],{type:"text/plain"})})]);
    }else await navigator.clipboard.writeText(text);
    toast(approvedCount?`Copied ${plural(approvedCount,"approved KPI")} (${rows.length} total) to clipboard`:`Copied ${plural(rows.length,"KPI")} (all pending approval) to clipboard`);
  }catch{toast("Couldn't copy: your browser blocked the clipboard");}
}
// A .doc Word opens and edits (Word reads this HTML natively), named after the close.
function exportWord(){
  $("export-menu")?.classList.remove("open");
  $("bp-export-menu")?.classList.remove("open");
  if(_blockUnconfirmedExport())return;
  const {rows}=commentaryRows();if(!rows.length){toast("No KPI figures to export yet");return;}
  const doc=`<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>${esc(fmtPeriodTitle(currentPeriod))}</title></head><body>${commentaryHtml()}</body></html>`;
  const name=`Closebrief - ${(activeDatasetObj&&datasetDisplayName(activeDatasetObj.name))||"Dataset"} - ${fmtPeriodTitle(currentPeriod)}.doc`.replace(/[\\/:*?"<>|]+/g," ");
  const url=URL.createObjectURL(new Blob(["\ufeff",doc],{type:"application/msword"})),a=document.createElement("a");
  a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  toast("Word file downloaded");
}
// The close as an Excel workbook, built on the server from the same figures as the screen.
function exportFluxExcel(btn){return exportExcel(btn,true);}
async function exportExcel(btn,includeFlux=false){
  $("export-menu")?.classList.remove("open");
  $("bp-export-menu")?.classList.remove("open");
  if(!currentPeriod){toast("Pick a close first");return;}
  if(btn)btn.disabled=true;
  try{
    const r=await api(`/close/export.xlsx?period=${encodeURIComponent(currentPeriod)}&granularity=${granularity}${includeFlux?"&include_flux=true":""}`,{raw:true});
    const cd=r.headers.get("Content-Disposition")||"";
    const star=/filename\*=UTF-8''([^;]+)/i.exec(cd),plain=/filename="([^"]+)"/i.exec(cd);
    const name=star?decodeURIComponent(star[1]):plain?plain[1]:`CloseBrief - ${fmtPeriod(currentPeriod,"long")} close.xlsx`;
    const url=URL.createObjectURL(await r.blob()),a=document.createElement("a");
    a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    toast("Excel file downloaded");
  }catch(e){toast("Couldn't export: "+errMsg(e));}
  finally{if(btn)btn.disabled=false;}
}
let _pptxLoading=null;
function loadPptx(){
  if(window.PptxGenJS)return Promise.resolve();
  if(_pptxLoading)return _pptxLoading;
  _pptxLoading=new Promise((res,rej)=>{const s=document.createElement("script");
    s.src="/vendor/pptxgen.min.js";s.onload=res;s.onerror=()=>rej(new Error("Could not load PPTX library"));
    document.head.appendChild(s);});
  return _pptxLoading;
}
async function exportPPTX(){
  $("export-menu")?.classList.remove("open");
  $("bp-export-menu")?.classList.remove("open");
  if(typeof scaleMismatch==="function"&&scaleMismatch(activeDatasetObj)){
    toast("Confirm the dataset's units in the banner before exporting.");
    return;
  }
  try{
    toast("Building PowerPoint…");
    await loadPptx();
    const facts=(typeof currentFacts!=="undefined"&&currentFacts.length?currentFacts:shownFacts).filter(f=>f.has_data);
    // Closebrief V4 board palette: Pine, Paper, Mint, Accent.
    const PINE="092E2C",PAPER="FAFBF8",MINT="76F6C3",INK="102E2A",TXT="2B443E",MUT="465F58",LINE="DBE4DE",ACC="00664B",RED="AA4434",OK="00664B",AMB="976012";
    const S="Georgia",F="Segoe UI",M="Consolas";
    const title=currentPeriod?fmtPeriodTitle(currentPeriod):"Close";
    const ds=typeof activeDatasetObj!=="undefined"&&activeDatasetObj&&activeDatasetObj.name?datasetDisplayName(activeDatasetObj.name):"Workspace";
    const p=new PptxGenJS();p.layout="LAYOUT_16x9";   // 10 x 5.63in
    const foot=(s,n)=>{s.addShape(p.ShapeType.line,{x:0.6,y:5.15,w:8.8,h:0,line:{color:LINE,width:0.75}});
      s.addText([{text:"close",options:{bold:true,color:PINE}},{text:"brief",options:{color:ACC}}],{x:0.6,y:5.2,w:3,h:0.3,fontSize:10,fontFace:F});
      s.addText(`${ds} · ${title} · Confidential · ${n}`,{x:4.4,y:5.2,w:5,h:0.3,fontSize:9.5,color:MUT,fontFace:F,align:"right"});};
    // Cover slide (Pine V4)
    let s=p.addSlide();s.background={color:PINE};
    s.addText("CLOSEBRIEF · BOARD PACK",{x:0.6,y:0.7,w:8.8,h:0.35,fontSize:11,bold:true,color:MINT,fontFace:F});
    s.addText(title,{x:0.6,y:1.55,w:8.8,h:0.95,fontSize:40,color:"F4FAF6",fontFace:S});
    s.addText("Deterministic close figures and approved variance commentary.",{x:0.6,y:2.55,w:8.8,h:0.5,fontSize:16,color:"C2D5D0",fontFace:F});
    const anom=facts.filter(f=>f.is_anomaly).length,approved=facts.filter(f=>f.review_status==="approved").length;
    s.addText(`${ds} · ${approved} of ${facts.length} KPIs approved · Prepared ${fmtDate(new Date().toISOString())} · Confidential`,{x:0.6,y:4.65,w:8.8,h:0.4,fontSize:11.5,color:"C2D5D0",fontFace:F});
    // At a glance: the movers against plan, largest first
    const movers=facts.slice().sort((a,b)=>Math.abs((b.deltas&&b.deltas.budget_var_pct)||0)-Math.abs((a.deltas&&a.deltas.budget_var_pct)||0)).slice(0,8);
    s=p.addSlide();s.background={color:PAPER};
    s.addText("At a glance",{x:0.6,y:0.38,w:8.8,h:0.6,fontSize:26,color:PINE,fontFace:S});
    s.addText(`${plural(facts.length,"KPI","KPIs")} · ${plural(anom,"anomaly","anomalies")} · ${approved} of ${facts.length} approved`,{x:0.6,y:0.95,w:8.8,h:0.35,fontSize:12.5,color:MUT,fontFace:F});
    const head=["KPI","Actual",capFirst((globalThis.vsPlan?vsPlan():"vs plan")),capFirst(priorPeriodLabel()),"Status"].map(t=>({text:t,options:{bold:true,color:"F4FAF6",fill:{color:PINE},fontSize:10.5,fontFace:F}}));
    const tone=(f,v)=>v==null||v===0?TXT:((f.direction_good==="down"?v<0:v>0)?OK:RED);
    const body=movers.map(f=>[
      {text:f.metric,options:{color:INK,fontSize:11.5,fontFace:F}},
      {text:fmt(f.value,f.unit),options:{color:INK,fontSize:11.5,fontFace:M,align:"right"}},
      {text:deltaText(f,"budget")||"–",options:{color:tone(f,f.deltas.budget_var_pct),fontSize:11.5,fontFace:M,align:"right"}},
      {text:deltaText(f,"mom")||"–",options:{color:tone(f,f.deltas.mom_pct),fontSize:11.5,fontFace:M,align:"right"}},
      {text:f.faithfulness==="failed"?"Needs review":f.review_status==="approved"?"Approved":"Pending approval",options:{color:f.faithfulness==="failed"?RED:f.review_status==="approved"?OK:MUT,fontSize:10.5,fontFace:F}}]);
    s.addTable([head,...body],{x:0.6,y:1.45,w:8.8,colW:[3.4,1.5,1.2,1.2,1.5],border:{type:"solid",color:LINE,pt:0.75},rowH:0.36});
    foot(s,2);
    // One slide per KPI (approved commentary only)
    facts.forEach((f,i)=>{
      const s=p.addSlide();s.background={color:PAPER};
      const isApp=f.review_status==="approved";
      const state=f.faithfulness==="failed"?["Figure check flagged",RED]:isApp?["Approved",OK]:["Pending approval",MUT];
      s.addText(f.metric,{x:0.6,y:0.38,w:6.8,h:0.6,fontSize:24,color:PINE,fontFace:S});
      s.addText(state[0],{x:7.4,y:0.48,w:2.0,h:0.4,fontSize:11.5,bold:true,color:state[1],fontFace:F,align:"right"});
      s.addText(f.category||"",{x:0.6,y:0.95,w:8.8,h:0.35,fontSize:11.5,color:MUT,fontFace:F});
      s.addText(fmt(f.value,f.unit),{x:0.6,y:1.4,w:5,h:0.9,fontSize:38,bold:true,color:INK,fontFace:M});
      const figs=[[capFirst((globalThis.vsPlan?vsPlan():"vs plan")),f.deltas.budget_var_pct,"budget"],[capFirst(priorPeriodLabel()),f.deltas.mom_pct,"mom"]];
      figs.forEach(([l,v,key],k)=>{s.addText(l,{x:6.0,y:1.45+k*0.45,w:1.8,h:0.4,fontSize:11.5,color:MUT,fontFace:F});
        s.addText(deltaText(f,key)||"–",{x:7.8,y:1.45+k*0.45,w:1.6,h:0.4,fontSize:13,bold:true,color:tone(f,v),fontFace:M,align:"right"});});
      const narrText=isApp&&f.narrative?f.narrative:"Commentary pending approval — unapproved drafts are omitted from board-facing exports.";
      s.addText((f.faithfulness==="failed"?"Numbers need review — unverified figure flagged\n\n":"")+narrText,{x:0.6,y:2.55,w:8.8,h:2.1,fontSize:14,color:isApp?TXT:MUT,italic:!isApp,fontFace:isApp?S:F,valign:"top",paraSpaceAfter:6});
      if(isApp&&f.sources&&f.sources.length)s.addText("Sources: "+f.sources.map(x=>x.title||x.id).join(", "),{x:0.6,y:4.75,w:8.8,h:0.35,fontSize:10,italic:true,color:MUT,fontFace:F});
      foot(s,i+3);
    });
    await p.writeFile({fileName:`Closebrief_${(currentPeriod||"report").replace(/[^0-9A-Za-z_-]/g,"")}.pptx`});
    toast("PowerPoint downloaded");
  }catch(e){toast(e.message||"Export failed");}
}

/* ---------- command palette (Ctrl+K) ---------- */
let cmdkSel=0, cmdkItems=[];
const CI={page:'<path d="M4 4h16v16H4z"/><path d="M4 9h16"/>',metric:'<path d="M3 3v18h18"/><path d="m7 14 4-4 3 3 5-5"/>',
  bolt:'<path d="M13 2 3 14h7l-1 8 10-12h-7z"/>',sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  down:'<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/>'};
function paletteActions(){
  const pages=[...MONTH_TABS.filter(t=>t[0]!=="data"||canReview()).map(([k,l])=>[k,currentPeriod?`${l} · ${fmtPeriod(currentPeriod)}`:l]),
    ...PLACES.filter(([k])=>k!=="admin"||currentUser.role==="admin").filter(([k])=>!["costs","notifications"].includes(k)||currentUser.role==="admin").map(([k,,,l])=>[k,l])];
  const acts=[
    {label:"Draft all commentary",icon:CI.bolt,run:()=>generateAll(),group:"Actions"},
    {label:"Export report (PDF)",icon:CI.down,run:()=>exportPDF(),group:"Actions"},
    {label:"Export report (PowerPoint)",icon:CI.down,run:()=>exportPPTX(),group:"Actions"},
    {label:"Toggle dark mode",icon:CI.sun,run:()=>toggleTheme(),group:"Actions"},
  ];
  const pageItems=pages.map(([v,l])=>({label:l,icon:CI.page,run:()=>requestImportView(v),group:"Pages"}));
  const metricItems=(currentFacts||[]).filter(f=>f.has_data).map(f=>({label:f.metric,sub:f.category||"",icon:CI.metric,
    run:()=>requestImportAction(()=>{nav("dashboard");const fresh=currentFacts.find(x=>x.metric===f.metric);if(!fresh)return;const i=shownFacts.indexOf(fresh);(i>=0)?openDetail(i):(searchQuery="",renderCards(),openDetail(shownFacts.indexOf(fresh)));}),group:"Metrics"}));
  const closeItems=[...allPeriods].reverse().slice(0,12).map(p=>({label:fmtPeriodTitle(p),icon:CI.page,run:()=>selectClose(p),group:"Closes"}));
  return[...acts,...pageItems,...closeItems,...metricItems];
}
function openPalette(){
  const bk=$("cmdk-back");bk.classList.add("open");
  const inp=$("cmdk-input");inp.value="";cmdkSel=0;renderPalette();
  setTimeout(()=>inp.focus(),30);
}
function closePalette(){$("cmdk-back").classList.remove("open");}
function renderPalette(){
  const q=($("cmdk-input").value||"").toLowerCase().trim();
  let all=paletteActions();
  if(q)all=all.filter(it=>it.label.toLowerCase().includes(q)||(it.sub||"").toLowerCase().includes(q));
  cmdkItems=all;if(cmdkSel>=all.length)cmdkSel=Math.max(0,all.length-1);
  const list=$("cmdk-list");
  if(!all.length){list.innerHTML=`<div class="cmdk-empty">No matches for “${esc(q)}”</div>`;return;}
  let html="",lastG=null;
  all.forEach((it,i)=>{
    if(it.group!==lastG){html+=`<div class="cmdk-group">${it.group}</div>`;lastG=it.group;}
    html+=`<div class="cmdk-item${i===cmdkSel?" sel":""}" data-i="${i}" onmousemove="cmdkSel=${i};paintPalette()" onclick="runPalette(${i})">
      <span class="ci-ic"><svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${it.icon}</svg></span>
      <span>${esc(it.label)}</span>${it.sub?`<small>${esc(it.sub)}</small>`:""}</div>`;
  });
  list.innerHTML=html;
}
function paintPalette(){document.querySelectorAll(".cmdk-item").forEach(el=>el.classList.toggle("sel",+el.dataset.i===cmdkSel));}
function runPalette(i){const it=cmdkItems[i];if(!it)return;closePalette();setTimeout(()=>it.run(),30);}
function paletteKey(e){
  if(e.key==="Escape"){closePalette();return;}
  if(e.key==="ArrowDown"){e.preventDefault();cmdkSel=Math.min(cmdkSel+1,cmdkItems.length-1);paintPalette();scrollSel();}
  else if(e.key==="ArrowUp"){e.preventDefault();cmdkSel=Math.max(cmdkSel-1,0);paintPalette();scrollSel();}
  else if(e.key==="Enter"){e.preventDefault();runPalette(cmdkSel);}
}
function scrollSel(){document.querySelector(".cmdk-item.sel")?.scrollIntoView({block:"nearest"});}

/* ---------- KPI manager ---------- */
let kpimState={selected:[],available:[]};
async function openKpiManager(){
  try{kpimState=await api("/kpis");}catch(e){toast(e.message);return;}
  renderKpim();$("kpi-back").classList.add("open");
}
function renderKpim(){
  const dirOpt=v=>`<option value="up"${v==="up"?" selected":""}>Up is good</option><option value="down"${v==="down"?" selected":""}>Down is good</option>`;
  const aggOpt=v=>rollupOptions(v||"flow");
  $("kpim-rows").innerHTML=kpimState.selected.length?`
    <div class="kpi-grid hdr" style="grid-template-columns:1.1fr 1.2fr .9fr .8fr .9fr 1.05fr .3fr"><span>Source metric</span><span>Display name</span><span>Category</span><span>Unit</span><span>Direction</span><span title="How to combine values across periods">Rollup</span><span></span></div>`
    +kpimState.selected.map((k,i)=>`<div class="kpi-grid" data-i="${i}" style="grid-template-columns:1.1fr 1.2fr .9fr .8fr .9fr 1.05fr .3fr">
      <span style="font-size:12px;color:var(--mut);overflow:hidden;text-overflow:ellipsis" title="${esc(k.source_metric)}">${esc(k.source_metric)}</span>
      <input value="${esc(k.display_name)}" data-f="display_name">
      <input value="${esc(k.category)}" data-f="category">
      <select data-f="unit" aria-label="Unit for ${esc(k.display_name)}" onchange="onUnitChange(this)">${unitOptions(k.unit)}</select>
      <select data-f="direction_good">${dirOpt(k.direction_good)}</select>
      <select data-f="aggregation_type" class="k-agg" data-suggested="${esc(k.aggregation_type||"flow")}" data-touched="1" aria-label="How ${esc(k.display_name)} rolls up across periods">${aggOpt(k.aggregation_type)}</select>
      <button class="write-only row-del" title="Remove from board" onclick="kpimRemove(${i})">${XICON}</button>
    </div>`).join("")
    :'<div class="empty-state" style="padding:26px">No KPIs selected — add one below.</div>';
  $("kpim-add").innerHTML='<option value="">Add a metric to the board…</option>'
    +kpimState.available.map(m=>`<option>${esc(m)}</option>`).join("");
}
async function kpimRemove(i){
  const k=kpimState.selected[i];
  if(k.id!=null){try{await api(`/kpis/${k.id}`,{method:"DELETE"});}catch(e){toast(e.message);return;}}
  kpimState.selected.splice(i,1);
  if(k.source_metric&&!kpimState.available.includes(k.source_metric))kpimState.available.push(k.source_metric);
  renderKpim();
}
function kpimAdd(){
  const m=$("kpim-add").value;if(!m)return;
  kpimState.available=kpimState.available.filter(x=>x!==m);
  kpimState.selected.push({id:null,source_metric:m,display_name:m,category:"Uncategorized",unit:"USD",direction_good:"up"});
  renderKpim();
}
async function kpimSave(btn){
  // Read current field values out of the DOM into the payload.
  document.querySelectorAll("#kpim-rows .kpi-grid[data-i]").forEach(row=>{
    const k=kpimState.selected[+row.dataset.i];
    row.querySelectorAll("[data-f]").forEach(el=>{k[el.dataset.f]=el.value;});
  });
  btn.disabled=true;btn.textContent="Saving…";
  try{
    await api("/kpis",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({kpis:kpimState.selected.map(k=>({source_metric:k.source_metric,display_name:k.display_name,category:k.category,unit:k.unit,direction_good:k.direction_good,aggregation_type:k.aggregation_type}))})});
    $("kpi-back").classList.remove("open");toast("KPIs updated");await loadFacts();
  }catch(e){toast(e.message);}
  finally{btn.disabled=false;btn.textContent="Save changes";}
}

/* ---------- source doc viewer ---------- */
async function showSourceDoc(chipId){
  // chipId is "ctx_007" (retrieval id) — the numeric part is the context doc id.
  // (id-only: no user strings interpolated into the inline onclick).
  const num=parseInt(String(chipId).replace(/^ctx_/,""),10);
  try{
    const docs=await api("/context");
    const doc=docs.find(d=>d.id===num);
    if(!doc){toast("Source note not found — it may have been deleted");return;}
    $("src-type").textContent=(doc.type||"note").replace(/_/g," ");
    $("src-title").textContent=doc.title;
    $("src-body").textContent=doc.body;
    $("src-meta").textContent=`Effective ${doc.effective_date||"—"}${doc.metric_tags&&doc.metric_tags.length?" · Tags: "+doc.metric_tags.join(", "):""}`;
    $("src-back").classList.add("open");
  }catch(e){toast(e.message||"Could not load source");}
}

/* ---------- category pills ---------- */
let catFilter="", knownCats=[];
function renderCatPills(cats){
  knownCats=cats||knownCats;
  const el=$("cat-pills");if(!el)return;
  if(catFilter&&!knownCats.includes(catFilter))catFilter="";
  const pill=(label,val)=>`<button class="cpill${catFilter===val?" on":""}" data-cat="${esc(val)}">${esc(label)}</button>`;
  const MAX=5;
  let html=pill("All","");
  knownCats.slice(0,MAX).forEach(c=>html+=pill(c,c));
  if(knownCats.length>MAX){
    const rest=knownCats.slice(MAX);
    html+=`<select class="cpill" aria-label="More categories"><option value="">More…</option>${rest.map(c=>`<option${catFilter===c?" selected":""}>${esc(c)}</option>`).join("")}</select>`;
  }
  el.innerHTML=html;
  // listeners (no user strings in inline onclick)
  el.querySelectorAll("button.cpill").forEach(b=>b.onclick=()=>setCat(b.dataset.cat));
  const sel=el.querySelector("select");if(sel)sel.onchange=()=>setCat(sel.value);
}
function setCat(c){catFilter=c||"";renderCatPills();renderCards();}

/* ---------- search / highlight ---------- */
let _searchT=null;
function onSearch(v){clearTimeout(_searchT);_searchT=setTimeout(()=>{searchQuery=v.trim();renderCards();},200);}
function hl(text,q){
  const s=String(text??"");if(!q)return esc(s);
  const i=s.toLowerCase().indexOf(q.toLowerCase());
  if(i<0)return esc(s);
  return esc(s.slice(0,i))+"<mark>"+esc(s.slice(i,i+q.length))+"</mark>"+esc(s.slice(i+q.length));
}
function factMatches(f,q){
  q=q.toLowerCase();
  return (f.metric||"").toLowerCase().includes(q)
    ||(f.category||"").toLowerCase().includes(q)
    ||(f.narrative||"").toLowerCase().includes(q)
    ||(f.sources||[]).some(s=>(s.title||s.id||"").toLowerCase().includes(q));
}

/* Category identity colors — validated 8-slot categorical palette (CVD-safe,
   fixed order, never cycled; >8 categories fall back to neutral). Color always
   appears next to the category NAME, never alone. */
const CAT_PALETTE=["#2a78d6","#1baf7a","#eda100","#008300","#4a3aa7","#e34948","#e87ba4","#eb6834"];
let catSlots={};
function assignCatSlots(cats){catSlots={};cats.forEach((c,i)=>{if(i<CAT_PALETTE.length)catSlots[c]=i;});}
function catColor(c){const i=catSlots[c??"Uncategorized"];return i==null?"":CAT_PALETTE[i];}
function catStyle(c){const col=catColor(c);return col?`--cat:${col}`:"";}

let _toastTimer=null;
function toast(m){const t=$("toast");clearTimeout(_toastTimer);t.classList.remove("has-act");t.textContent=m;t.classList.add("show");_toastTimer=setTimeout(()=>t.classList.remove("show"),2600);}
// A toast with one action button (e.g. Undo). It stays up long enough to reach.
function toastAction(m,label,fn,ms=8000){
  const t=$("toast");clearTimeout(_toastTimer);t.textContent=m;
  const b=document.createElement("button");b.type="button";b.className="toast-act";b.textContent=label;
  b.addEventListener("click",()=>{clearTimeout(_toastTimer);t.classList.remove("show","has-act");fn();});
  t.appendChild(b);t.classList.add("show","has-act");
  _toastTimer=setTimeout(()=>t.classList.remove("show","has-act"),ms);
}
// Map common backend errors to human-friendly copy; falls back to the raw message.
function errMsg(e){
  const m=(e&&e.message)||String(e||"Something went wrong");
  if(/budget/i.test(m))return "Monthly AI budget reached — raise the limit or wait for the next cycle.";
  if(/session expired/i.test(m))return "Your session expired — please sign in again.";
  if(/no active dataset/i.test(m))return "No active dataset — import data first.";
  if(/not enough history/i.test(m))return "Not enough history for this metric yet.";
  return m;
}
let activeWorkspaceId=null;   // v4.0: the tenant scope for every request
async function api(path,opts,_retried){
  opts=opts||{};
  // The session cookie rides along by itself. This header marks the request as
  // ours: the server refuses cookie-signed writes without it (CSRF guard).
  opts.headers={...(opts.headers||{}),"X-Closebrief-Client":"1"};
  if(demoSession)opts.headers["X-Closebrief-Demo"]="1";
  // Tenant scope: the server validates membership, so a spoofed id can't leak data.
  if(activeWorkspaceId!=null)opts.headers={...(opts.headers||{}),"X-Workspace-Id":String(activeWorkspaceId)};
  // The dataset this tab is looking at; the server checks it belongs to the caller.
  if(activeDatasetId!=null)opts.headers={"X-Dataset-Id":String(activeDatasetId),...(opts.headers||{})};
  const r=await fetch(path,opts);
  if(r.status===401){
    // The session cookie expired (12 hours) or was cleared: sign in again.
    signedIn=false;appStarted=false;
    showLogin();throw new Error("Session expired — please sign in");
  }
  if(!r.ok){
    let data=null;try{data=await r.json();}catch{}
    if(r.status===503&&path==="/generate-insight"&&data&&typeof data.metric==="string"&&
      typeof data.period==="string"&&Number.isFinite(data.value)&&data.narrative===null&&data.faithfulness==="unchecked"){
      return {...data,_providerFailed:true,_error:(data.detail||"AI provider unavailable — computed figures are still shown.")};
    }
    const err=new Error((data&&data.detail)||r.statusText||"Request failed");err.status=r.status;throw err;
  }
  if(opts.raw)return r;
  if(r.status===204)return null; return r.json();
}
// unit "USD" means "an amount of money" (the KPI unit predates currencies);
// pass cur to force one, e.g. AI spend, which is always billed in US dollars.
const fmt=(v,unit,cur,compact=false)=>{
  if(v===null||v===undefined)return"–";
  if(unit==="%")return(v<0?"−":"")+Math.abs(v).toFixed(1)+"%";
  if(unit==="count"){const n=Math.round(v);return(n<0?"−":"")+Math.abs(n).toLocaleString();}
  if(unit==="number")return(v<0?"−":"")+Math.abs(v).toLocaleString(undefined,{maximumFractionDigits:2});
  if(unit==="days")return(v<0?"−":"")+Math.abs(v).toLocaleString(undefined,{maximumFractionDigits:1})+(Math.abs(v)===1?" day":" days");
  // Finance-style: sign BEFORE the currency symbol (−$1.20M / −$370K / −$12,346 /
  // −$12.50), with a real minus sign (U+2212) so it lines up with "+" in mono figures.
  // Whole thousands only from 100K up: "$1K" for $1,450 hid a third of the figure.
  const code=cur||displayCurrency,m=CURRENCY_MARK[code]||"$";
  const a=Math.abs(v),sign=v<0?"−":"";let mag;
  if(a>=1e9)mag=m+(a/1e9).toFixed(2)+"B"; else if(a>=1e6)mag=m+(a/1e6).toFixed(2)+"M"; else if(a>=1e5)mag=m+(a/1e3).toFixed(0)+"K";
  else if(a>=1e3)mag=compact?m+(a/1e3).toFixed(1)+"K":m+Math.round(a).toLocaleString();
  else mag=m+(+a.toFixed(code==="JPY"?0:2)).toLocaleString();
  return sign+mag;
};
// Currency marks, matching app/currency.py. Amounts are shown in the active
// dataset's currency; nothing is converted.
const CURRENCIES=[["USD","$","US dollar"],["EUR","€","Euro"],["GBP","£","British pound"],["INR","₹","Indian rupee"],
  ["JPY","¥","Japanese yen"],["CAD","CA$","Canadian dollar"],["AUD","A$","Australian dollar"],["SGD","S$","Singapore dollar"],["CHF","CHF\u00a0","Swiss franc"]];
const CURRENCY_MARK=Object.fromEntries(CURRENCIES.map(([c,m])=>[c,m]));
let displayCurrency="USD";
const pct=v=>v===null||v===undefined?null:(v>0?"+":v<0?"−":"")+Math.abs(v).toFixed(1)+"%";
// A percent KPI (margin, churn rate) moves in points: 38% against a 40% plan is
// −2.0 pts, not −5.0%. Rankings and the "needs a reason" rule still use the
// relative change; this is only how a variance is written.
const DELTA_KEY={budget:"budget_var_pct",forecast:"forecast_var_pct",mom:"mom_pct",yoy:"yoy_pct"};
// Units a KPI can have, and how each rolls up into a quarter or year.
const UNIT_CHOICES=[["USD","Amount"],["%","Percent"],["count","Count"],["number","Number"],["days","Days"]];
const ROLLUP_CHOICES=[["flow","Adds up","Quarter = the months added together (sales, costs)"],
  ["balance","Month-end value","Quarter = its last month (cash, headcount, customers)"],
  ["ratio","Not added up","No quarter figure: rates and days can't be added (use a custom KPI)"]];
function unitOptions(sel){return UNIT_CHOICES.map(([u,l])=>`<option value="${u}"${u===sel?" selected":""}>${l}</option>`).join("");}
function rollupOptions(sel){return ROLLUP_CHOICES.map(([v,l,t])=>`<option value="${v}" title="${esc(t)}"${v===sel?" selected":""}>${l}</option>`).join("");}
// Rates and days never add up; otherwise keep what was suggested for the name.
function rollupForUnit(unit,suggested){return unit==="%"||unit==="days"?"ratio":(suggested&&suggested!=="ratio"?suggested:"flow");}
function onUnitChange(sel){
  const agg=sel.closest(".kpi-grid")&&sel.closest(".kpi-grid").querySelector(".k-agg");
  if(agg&&!agg.dataset.touched)agg.value=rollupForUnit(sel.value,agg.dataset.suggested);
}
// A KPI measured in days (DSO) moves in days: "+3.0 days", like a rate moves in points.
function isDaysKpi(f){return !!f&&f.unit==="days";}
function isPctKpi(f){return !!f&&(f.unit==="%"||f.unit==="percent");}
function deltaPts(f,key){
  const d=f.deltas||{};
  if(key==="budget")return d.budget_var_abs??null;
  if(key==="forecast")return d.forecast_var_abs??null;
  if(key==="mom")return f.prior_value!=null&&f.value!=null?f.value-f.prior_value:null;
  const y=d.yoy_pct;   // the year-ago value isn't sent; recover it from the relative change
  return y==null||f.value==null||y===-100?null:f.value-f.value/(1+y/100);
}
function deltaText(f,key){
  const rel=(f.deltas||{})[DELTA_KEY[key]];
  if(rel==null)return null;
  if(!isPctKpi(f)&&!isDaysKpi(f))return pct(rel);
  const p=deltaPts(f,key);
  return p==null?null:(p>0?"+":p<0?"−":"")+Math.abs(p).toFixed(1)+(isDaysKpi(f)?" days":" pts");
}
function datasetDisplayName(name){
  const stored=String(name||"");
  if(!/\.(csv|xlsx)$/i.test(stored))return stored;
  const words=stored.replace(/\.(csv|xlsx)$/i,"").replace(/[_-]+/g," ").trim().toLowerCase();
  return words.charAt(0).toUpperCase()+words.slice(1);
}
const capFirst=s=>s.charAt(0).toUpperCase()+s.slice(1);
// How often this dataset reports. A file of quarter-end rows is a quarterly close: its
// "previous period" is the last quarter and year to date counts quarters.
let datasetCadence="month";
function cadenceUnit(){return granularity==="month"?datasetCadence:granularity;}
// What the dataset's comparison column is called ("plan", "prior year", "non-GAAP"),
// so a file whose "budget" is last year's actuals never reads as a budget.
function planName(){return (typeof activeDatasetObj!=="undefined"&&activeDatasetObj&&activeDatasetObj.budget_label)||"plan";}
function vsPlan(){return "vs "+planName();}
function priorPeriodLabel(){const u=cadenceUnit();return u==="year"?"vs last year":u==="quarter"?"vs last quarter":"vs last month";}
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const plural=(n,one,many)=>`${n} ${n===1?one:(many||one+"s")}`;
const MONTHS=["January","February","March","April","May","June","July","August","September","October","November","December"];
// The active dataset's fiscal year start (1 = January). Quarters and years are
// named by the fiscal year they END in: with an April start, Apr-Jun 2025 is Q1 FY2026.
function fiscalStart(){return (typeof activeDatasetObj!=="undefined"&&activeDatasetObj&&activeDatasetObj.fiscal_year_start)||1;}
function fyLabel(y){return fiscalStart()===1?y:`FY${y}`;}
// A quarterly file's rows sit on the quarter's last month (2026-09): people call that
// close "Q3 2026" (Jul–Sep), not "September" and not "Q/e September".
function cadenceName(p){
  const y=+p.slice(0,4),m=+p.slice(5,7),fs=fiscalStart(),fy=y+(fs!==1&&m>=fs?1:0);
  if(datasetCadence==="year")return fyLabel(fy);
  const q=Math.floor(((m-fs+12)%12)/3)+1;
  return `Q${q} ${fyLabel(fy)}`;
}
function cadenceSpan(p){   // "Jul–Sep 2026" for a quarter ending in September
  const y=+p.slice(0,4),m=+p.slice(5,7),n=datasetCadence==="year"?12:3,first=(m-n+12)%12;
  const fy=m-n<0?y-1:y;
  return `${MONTHS[first].slice(0,3)}${fy!==y?" "+fy:""}–${MONTHS[m-1].slice(0,3)} ${y}`;
}
function fmtPeriodTitle(p){
  if(!p)return"Dashboard";
  if(/^\d{4}-\d{2}$/.test(p))return datasetCadence==="month"?`${MONTHS[+p.slice(5,7)-1]} ${p.slice(0,4)} close`
    :`${fmtPeriod(p,"long")} close`;
  if(/^\d{4}-Q\d$/.test(p))return `Q${p.slice(6)} ${fyLabel(p.slice(0,4))} overview`;
  if(/^\d{4}$/.test(p)){const m=typeof closeMonths!=="undefined"&&closeMonths[p];
    return `${fyLabel(p)} ${m&&m.partial?"year to date":"overview"}`;}
  return `${p} overview`;
}
// "3 of 4 quarters so far" for a year that isn't over (from the server's roll-up).
function partialNote(m){return m&&m.partial?`${m.month_count} of ${plural(m.expected_count,m.cadence||"month")} so far`:"";}
// People read periods as "Jun 2026"; ISO stays in values, URLs and API calls.
// style: "short" (Jun 2026) | "long" (June 2026) | "axis" (Jun 26).
function fmtPeriod(p,style="short"){
  if(!p)return"—";
  let m=/^(\d{4})-(\d{2})$/.exec(p);
  if(m){
    if(typeof datasetCadence!=="undefined"&&datasetCadence!=="month"&&style!=="date"){
      const aligned=datasetCadence==="year"?(+m[2]-fiscalStart()+1)%12===0:(+m[2]-fiscalStart()+1)%3===0;
      if(!aligned)return style==="axis"?MONTHS[+m[2]-1].slice(0,3)+" "+m[1].slice(2):cadenceSpan(p);
      return style==="axis"?String(cadenceName(p)).replace(/ 20(\d\d)$/," ’$1"):String(cadenceName(p));
    }
    const name=MONTHS[+m[2]-1];
    return style==="long"?`${name} ${m[1]}`:style==="axis"?`${name.slice(0,3)} ${m[1].slice(2)}`:`${name.slice(0,3)} ${m[1]}`;}
  m=/^(\d{4})-Q(\d)$/.exec(p);
  if(m)return style==="axis"?`Q${m[2]} ${fiscalStart()===1?m[1].slice(2):"FY"+m[1].slice(2)}`:`Q${m[2]} ${fyLabel(m[1])}`;
  if(/^\d{4}$/.test(p))return fyLabel(p);
  return String(p);
}
// One date format everywhere: "01 Nov 2026". A bare date ("2026-11-01") is a
// calendar day and is shown as written. A timestamp is a moment: the server
// stores UTC, often without a zone ("2026-11-10 20:00:00"), so read it as UTC
// and show the viewer's local date — late-evening UTC is already tomorrow in Asia.
function fmtDate(iso){
  const s=String(iso||""),m=/^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if(!m)return "—";
  const t=/^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?$/.exec(s);
  if(t){
    const d=new Date(`${m[1]}-${m[2]}-${m[3]}T${t[1]}${t[2]||"Z"}`);
    if(!isNaN(d))return `${String(d.getDate()).padStart(2,"0")} ${MONTHS[d.getMonth()].slice(0,3)} ${d.getFullYear()}`;
  }
  return `${m[3]} ${MONTHS[+m[2]-1].slice(0,3)} ${m[1]}`;
}
function setDocTitle(t){document.title=t?`${t} — Closebrief`:"Closebrief — FP&A intelligence";}

/* ---------- reusable modal (replaces native prompt/confirm) ---------- */
let _modalResolve=null;
function closeModal(val){$("modal-back").classList.remove("open");const r=_modalResolve;_modalResolve=null;if(r)r(val===undefined?null:val);}
function _openModalRaw({title,body,okLabel="Save",danger=false,getValue}){
  return new Promise(res=>{
    _modalResolve=res;
    $("modal-title").textContent=title;$("modal-body").innerHTML=body;
    const ok=$("modal-ok");ok.textContent=okLabel;ok.className="btn sm "+(danger?"danger":"primary");
    ok.onclick=()=>{const v=getValue?getValue():true;if(v===undefined)return;closeModal(v);};
    $("modal-back").classList.add("open");
    setTimeout(()=>{const el=$("modal-body").querySelector("textarea,input");if(el){el.focus();if(el.select)el.select();}},40);
  });
}
// Text input/textarea modal → resolves the entered value, or null on cancel.
function modalInput(title,{label="",value="",textarea=false,placeholder="",okLabel="Save",required=false}={}){
  const field=textarea
    ? `<textarea class="modal-field" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
    : `<input class="modal-field" placeholder="${esc(placeholder)}" value="${esc(value)}">`;
  return _openModalRaw({title,okLabel,
    body:`${label?`<label class="lbl" style="display:block;margin-bottom:6px">${esc(label)}</label>`:""}${field}`,
    getValue:()=>{const el=$("modal-body").querySelector(".modal-field");const v=(el.value||"").trim();return (required&&!v)?undefined:v;}});
}
// Confirm modal → resolves true (confirmed) or null (cancel). `message` is plain text.
function modalConfirm(title,message,{okLabel="Delete",danger=true}={}){
  return _openModalRaw({title,okLabel,danger,
    body:`<div style="font-size:14px;line-height:1.55;color:var(--ink2)">${esc(message)}</div>`,getValue:()=>true});
}

/* tooltip */
const tip=$("tip");
function showTip(h,x,y){tip.innerHTML=h;tip.style.opacity=1;tip.style.left=Math.min(x+14,innerWidth-190)+"px";tip.style.top=(y-10)+"px";}
function hideTip(){tip.style.opacity=0;}

/* ---------- nav ---------- */
const sidebarMedia=window.matchMedia("(max-width: 900px)");
function sidebarFocusable(){
  return [...$("side-nav").querySelectorAll("button,[href],input,select,textarea,summary,[tabindex]:not([tabindex='-1'])")]
    .filter(el=>!el.disabled&&el.getClientRects().length);
}
function syncSidebarA11y(){
  const mobile=sidebarMedia.matches;
  if(!mobile)document.body.classList.remove("sidebar-open");
  const open=mobile&&document.body.classList.contains("sidebar-open");
  const trigger=$("mobile-menu-btn"),side=$("side-nav");
  trigger.setAttribute("aria-expanded",String(open));
  trigger.setAttribute("aria-label",open?"Close menu":"Open menu");
  side.inert=mobile&&!open;
  if(mobile)side.setAttribute("aria-hidden",String(!open));
  else side.removeAttribute("aria-hidden");
}
function toggleSidebar(){
  if(document.body.classList.contains("sidebar-open")){closeSidebar(true);return;}
  document.body.classList.add("sidebar-open");
  syncSidebarA11y();
  (sidebarFocusable()[0]||$("side-nav")).focus();
}
function closeSidebar(restoreFocus=false){
  const mobile=sidebarMedia.matches,side=$("side-nav"),trigger=$("mobile-menu-btn");
  if(mobile&&(restoreFocus||side.contains(document.activeElement)))trigger.focus();
  document.body.classList.remove("sidebar-open");syncSidebarA11y();
}
syncSidebarA11y();
sidebarMedia.addEventListener?.("change",syncSidebarA11y);
function toggleCollapse(){
  const c=document.body.classList.toggle("side-collapsed");
  try{localStorage.setItem("cb-side-collapsed",c?"1":"0");}catch{}
}
// Restore collapsed state on load.
try{if(localStorage.getItem("cb-side-collapsed")==="1")document.body.classList.add("side-collapsed");}catch{}
const VIEWS=["overview","dashboard","digest","context","boardpack","analytics","import","costs","plan","notifications","privacy","admin","activity","portfolio"];
// Each close (a month, quarter or year) is a workspace with tabs: [URL key, label, the view that renders it].
const MONTH_TABS=[["overview","Overview","overview"],["kpis","KPIs","dashboard"],["context","Context","context"],
  ["digest","Digest","digest"],["boardpack","Board pack","boardpack"],["data","Data","import"]];
// Places that span closes: [place, view, hash, title].
const PLACES=[["portfolio","portfolio","#portfolio","Client close portfolio"],["analyze","analytics","#analyze","Analyze"],["library","context","#library","Context library"],
  ["datahub","import","#data","Data and imports"],["costs","costs","#settings=costs","Cost and usage"],["plan","plan","#settings=plan","Plan and usage"],
  ["notifications","notifications","#settings=notifications","Notifications"],["privacy","privacy","#settings=privacy","Workspace and data"],["admin","admin","#settings=users","Users"],
  ["activity","activity","#settings=activity","Activity"]];
// Hashes from before the month workspace (bookmarks, sent emails) and where they live now.
const LEGACY_HASH={dashboard:{tab:"kpis"},digest:{tab:"digest"},context:{tab:"context"},review:{tab:"overview"},
  import:{tab:"data"},analytics:{place:"analyze"},costs:{place:"costs"},notifications:{place:"notifications"},admin:{place:"admin"}};
// "#month=2026-06&tab=kpis&metric=Net%20revenue" → {tab,period,metric}; "#analyze" → {place}; unknown → null.
function parseRoute(hash){
  const h=(hash||"").replace(/^#/,"");if(!h)return null;
  if(LEGACY_HASH[h])return {...LEGACY_HASH[h]};
  const p=new URLSearchParams(h);
  if(p.has("month")||p.has("tab")){
    const tab=MONTH_TABS.some(t=>t[0]===p.get("tab"))?p.get("tab"):(p.get("metric")?"kpis":"overview");
    return {tab,period:p.get("month")||null,metric:p.get("metric")||null};
  }
  if(p.has("metric"))return {tab:"kpis",period:p.get("period")||null,metric:p.get("metric")};
  if(p.has("settings")){const s=p.get("settings")==="users"?"admin":p.get("settings");
    return PLACES.some(x=>x[0]===s)?{place:s}:null;}
  const place=PLACES.find(x=>x[2]==="#"+h);
  return place?{place:place[0]}:null;
}
function routeHash(r){
  if(r.place)return (PLACES.find(x=>x[0]===r.place)||PLACES[0])[2];
  const q=new URLSearchParams();if(r.period)q.set("month",r.period);q.set("tab",r.tab||"overview");if(r.metric)q.set("metric",r.metric);
  return "#"+q.toString();
}
// Where a person lands with no link: executives and viewers read the digest, everyone else works the close.
function landingTab(role){return role==="executive"||(role==="viewer"&&!demoSession)?"digest":"overview";}
// Every view is linkable: navigation pushes a history entry so Back works,
// and popstate (Back/Forward, a pasted link) routes without pushing again.
function pushRoute(h){if(location.hash!==h){history.pushState(null,"",h);_lastRouteHash=h;}}
let currentPlace={tab:"overview"};
async function route(){
  const r=parseRoute(location.hash)||{tab:landingTab(currentUser&&currentUser.role)};
  if(r.place)return nav(r.place,{fromRoute:true});
  // A link to another close switches the close first, then opens the tab.
  const sel=$("period-select");
  const g=/^\d{4}-\d{2}$/.test(r.period||"")?"month":/^\d{4}-Q[1-4]$/.test(r.period||"")?"quarter":/^\d{4}$/.test(r.period||"")?"year":null;
  if(g&&g!==granularity)await setGranularity(g);
  if(r.period&&sel&&sel.value!==r.period&&[...sel.options].some(o=>o.value===r.period)){sel.value=r.period;await loadFacts();}
  if(r.metric){
    if(currentPeriod)history.replaceState(null,"",metricHash(r.metric,currentPeriod));
    return openMetricFromHash(new URLSearchParams({metric:r.metric,period:currentPeriod||""}).toString());
  }
  nav(r.tab,{fromRoute:true});
  // Normalise legacy or partial links to the canonical URL without a new history entry.
  const canon=routeHash({tab:r.tab,period:currentPeriod});
  if(currentPeriod&&location.hash!==canon)history.replaceState(null,"",canon);
}
// Set once the app has loaded its periods (every boot path: auth, demo, local dev);
// cleared when the login gate shows, so a hash reset on sign-out doesn't route.
let routerReady=false,_lastRouteHash=null;
function _onHashNav(){
  if(location.hash===_lastRouteHash)return;
  _lastRouteHash=location.hash;
  importRouteChanged();
}
window.addEventListener("popstate",_onHashNav);
window.addEventListener("hashchange",_onHashNav);
// nav() takes a close tab ("kpis"), a place ("analyze") or an older view name ("dashboard", "import").
function resolveNav(t){
  if(t==="detail")return {tab:"kpis",detail:true};
  if(PLACES.some(p=>p[0]===t))return {place:t};
  if(t==="analytics")return {place:"analyze"};
  if(t==="import"&&!currentPeriod)return {place:"datahub"};
  const tab={dashboard:"kpis",review:"overview",import:"data"}[t]||t;
  return {tab:MONTH_TABS.some(x=>x[0]===tab)?tab:"overview"};
}
const canReview=()=>!!currentUser&&!["viewer","executive"].includes(currentUser.role);
function nav(t,{fromRoute=false}={}){
  closeSidebar();   // dismiss the mobile drawer on navigation
  const r=resolveNav(t),previous=currentPlace;currentPlace=r;
  if(previous&&(previous.tab!==r.tab||previous.place!==r.place||!!previous.detail!==!!r.detail)){
    const main=$("main");if(main?.nodeType)main.scrollTop=0;
    if(typeof window!=="undefined"&&window.scrollY)window.scrollTo({top:0,behavior:"instant"});
  }
  const v=r.place?PLACES.find(p=>p[0]===r.place)[1]:MONTH_TABS.find(x=>x[0]===r.tab)[2];
  const inMonth=!r.place;
  document.body.classList.toggle("in-month",inMonth);
  $("month-head").style.display=inMonth&&currentPeriod?"":"none";
  const inSettings=["costs","plan","notifications","privacy","admin","activity"].includes(r.place);
  document.body.classList.toggle("in-settings",inSettings);
  $("settings-head").style.display=inSettings?"":"none";
  document.querySelectorAll("#settings-head .mtabs a").forEach(a=>{
    if(a.dataset.place===r.place)a.setAttribute("aria-current","page");else a.removeAttribute("aria-current");});
  const jump=$("settings-jump");
  if(inSettings&&jump?.nodeType){
    jump.innerHTML=[...document.querySelectorAll("#settings-head .mtabs a")].filter(a=>!a.classList.contains("admin-only")||currentUser.role==="admin")
      .map(a=>`<option value="${esc(a.dataset.place)}">${esc(a.textContent)}</option>`).join("");
    jump.value=r.place;
  }
  for(const s of VIEWS)$("v-"+s).style.display=s===v?"":"none";
  // The KPIs tab and the open KPI share one workspace: queue + document + inspector.
  $("v-detail").style.display=(r.detail||(v==="dashboard"&&detailFact))?"":"none";
  $("d-empty").style.display=detailFact?"none":"";
  $("ws-split").classList.toggle("has-detail",!!r.detail);
  $("v-dashboard").classList.toggle("detail-open",!!r.detail);
  document.querySelectorAll(".nav-item[data-view]").forEach(item=>{
    const on=item.dataset.view===r.place||(item.dataset.view==="analytics"&&r.place==="analyze")||(item.dataset.group==="settings"&&inSettings);item.classList.toggle("active",on);
    if(on)item.setAttribute("aria-current","page");else item.removeAttribute("aria-current");
  });
  markCloses();renderMonthHead();
  if(!r.detail){
    if(!fromRoute)pushRoute(routeHash(r.place?r:{tab:r.tab,period:currentPeriod}));
    const tabLabel=MONTH_TABS.find(x=>x[0]===r.tab);
    setDocTitle(r.place?PLACES.find(p=>p[0]===r.place)[3]
      :!currentPeriod?"Start your first close":r.tab==="overview"?fmtPeriodTitle(currentPeriod):`${tabLabel[1]} · ${fmtPeriodTitle(currentPeriod)}`);
  }
  if(v==="overview")renderOverview();
  if(v==="context"){ctxScope=r.place?"library":"close";document.body.classList.toggle("ctx-close",!r.place);loadContext();}
  if(v==="analytics")loadAnalytics();
  if(v==="digest")loadDigest(false);
  if(v==="boardpack")loadBoardPack();
  if(v==="import"){renderDataHealth();paintImportLocks();paintImportStep();if(r.place){const rp=$("receipt-pane");if(rp){rp.style.display="none";rp.innerHTML="";}}
    const sp=$("sync-panel");if(sp){sp.hidden=r.place!=="datahub"||importStep!==1;if(!sp.hidden)loadSyncSources();}
    if(typeof loadErpConnectors==="function")loadErpConnectors(r.place==="datahub"&&importStep===1);}
  if(v==="portfolio"&&typeof loadPortfolio==="function")loadPortfolio();
  if(v==="plan"&&typeof loadPlan==="function")loadPlan();
  if(v==="activity")loadActivity();
  if(v==="costs")loadCosts();
  if(v==="notifications")loadNotifications();
  if(v==="privacy")loadPrivacy();
  if(v==="admin"){loadAdmin();if(typeof loadWorkspaceTeam==="function")loadWorkspaceTeam();}
}

/* ---------- month workspace: the closes list, the month header, the overview ---------- */
let closeMonths={};       // period → server status from /close/months, when the server has it
let closeShared=new Set(); // periods with a saved digest
let allPeriods=[], showAllCloses=false;
// One close's state from its computed facts. Weights: data in 20%, drafted 30%, approved 40%, shared 10%.
function closeProgress(facts,shared){
  const withData=(facts||[]).filter(f=>f.has_data),n=withData.length;
  const drafted=withData.filter(f=>f.narrative).length,approved=withData.filter(f=>f.review_status==="approved").length;
  const failed=withData.filter(f=>f.faithfulness==="failed"&&f.review_status!=="approved").length;
  const exceptions=withData.filter(f=>(f.is_anomaly||f.faithfulness==="failed")&&f.review_status!=="approved").length;
  const progress=n?Math.round((0.2+0.3*drafted/n+0.4*approved/n+(shared?0.1:0))*100)/100:0;
  const status=!n?"empty":approved===n&&shared?"shared":approved===n?"ready":drafted||approved?"in_progress":"not_started";
  return {n,drafted,approved,failed,exceptions,checked:withData.filter(f=>f.faithfulness==="passed").length,shared:!!shared,progress,status};
}
const CLOSE_STATUS={loading:["Loading…",""],empty:["No data",""],not_started:["Not started",""],in_progress:["In progress","prog"],ready:["Ready to share","prog"],shared:["Shared","done"],locked:["Locked","locked"]};
// The server's summary wins when it has one, so every close in the list is scored the same way.
function closeStateFor(p){
  const m=closeMonths[p];
  if(!m)return p===currentPeriod&&currentFacts?closeProgress(currentFacts,closeShared.has(p)):null;
  return {n:m.kpis,approved:m.approved,drafted:m.drafted,progress:m.progress,status:m.locked?"locked":m.status,shared:m.status==="shared"};
}
function renderCloses(){
  const el=$("close-list");if(!el)return;
  if(!allPeriods.length){el.innerHTML=`<p class="nav-empty">No closes yet. Import a file to start one.</p>`;return;}
  const newest=[...allPeriods].reverse();
  const shown=showAllCloses?newest:newest.slice(0,6);
  if(currentPeriod&&!shown.includes(currentPeriod))shown.push(currentPeriod);
  el.innerHTML=shown.map(p=>{
    const s=closeStateFor(p),[word,cls]=CLOSE_STATUS[s?s.status:"not_started"]||CLOSE_STATUS.not_started;
    const name=fmtPeriod(p,"long");
    const so=granularity==="month"?(datasetCadence!=="month"&&name!==cadenceSpan(p)?cadenceSpan(p):""):partialNote(closeMonths[p]);
    const sub=[so,s&&s.n?`${s.approved} of ${s.n}${granularity==="month"?"":" commentaries"} approved`:""].filter(Boolean).join(" · ");
    return `<button class="ci" data-p="${esc(p)}" data-act="close" data-arg="${esc(p)}">
      <b>${esc(name)}</b>${s?`<span class="cs ${cls}">${word}</span>`:""}
      ${sub?`<small>${sub}</small>`:""}${s&&s.n&&!["not_started","empty"].includes(s.status)?`<span class="cbar" aria-hidden="true"><i style="width:${Math.round(s.progress*100)}%"></i></span>`:""}</button>`;
  }).join("")+(newest.length>6?`<button class="more" onclick="showAllCloses=!showAllCloses;renderCloses()">${showAllCloses?"Show fewer":`Show all ${newest.length}`}</button>`:"");
  markCloses();
}
function markCloses(){
  const inMonth=!currentPlace.place;
  document.querySelectorAll("#close-list .ci").forEach(b=>{
    const on=inMonth&&b.dataset.p===currentPeriod;b.classList.toggle("on",on);
    if(on)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current");
  });
}
async function selectClose(p){
  if(!await leaveImport()){if($("ov-period"))$("ov-period").value=currentPeriod;return;}
  const sel=$("period-select");
  const tab=currentPlace.place?"overview":(currentPlace.tab||"overview");
  const keepMetric=currentPlace.detail&&detailFact?.metric;
  if(sel.value!==p){sel.value=p;detailFact=null;await loadFacts();}
  if(sel.value!==p)return;
  const i=keepMetric?shownFacts.findIndex(f=>f.metric===keepMetric&&f.has_data):-1;
  if(i>=0)openDetail(i);else nav(tab);
}
async function loadCloseMeta(){
  // Optional server summaries: per-close status (/close/months) and which closes have a digest.
  const dataset=activeDatasetId,unit=granularity;
  const [months,runs]=await Promise.all([
    api(`/close/months?granularity=${unit}`).catch(()=>[]),
    api("/digests/history").catch(()=>[])
  ]);
  if(activeDatasetId!==dataset||granularity!==unit)return;
  closeMonths=Object.fromEntries(months.map(m=>[m.period,m]));
  closeShared=new Set(runs.map(r=>r.period));
  renderCloses();renderMonthHead();
  if(currentPeriod&&!currentPlace.place&&currentPlace.tab==="overview")setDocTitle(fmtPeriodTitle(currentPeriod));   // "2026 year to date" needs these
  if(currentPeriod&&$("ov-checklist"))paintOverview();   // a roll-up's checklist waits for these
}
// This close's state. Months are scored from their facts (fresh after every
// approval); a quarter or year has no commentary of its own, so it uses the
// server's roll-up of its months, scored with the same rules.
function currentCloseState(){
  const local=closeProgress(currentFacts,closeShared.has(currentPeriod));
  const m=granularity==="month"?null:closeMonths[currentPeriod];
  // A quarter or year has no commentary of its own: until the server's roll-up of its
  // months arrives, say so rather than score it from quarter facts ("0 of 5 approved").
  if(!m)return granularity==="month"?local:{...local,drafted:0,approved:0,checked:0,failed:0,loading:true,status:"loading"};
  const checked=m.checked??0,shared=m.status==="shared";
  return {n:m.kpis,drafted:m.drafted,approved:m.approved,checked,failed:Math.max(0,m.drafted-checked),
    exceptions:m.exceptions,needs_reason:m.needs_reason,shared,progress:m.progress,
    status:shared?"shared":m.kpis&&m.approved===m.kpis?"ready":m.status};
}
// In a quarter or year, the next step is "open the first month that still needs work".
// When this dataset's numbers last changed (an import, a budget join, a sync),
// so nobody reviews a close on stale figures without knowing.
function dataAsOf(){
  const d=activeDatasetObj,at=d&&(d.data_changed_at||d.created_at);
  return at?`Data as of ${fmtDate(at)}`:null;
}
function rollupNextStep(){
  const st=overviewStatus&&overviewStatus.period===currentPeriod&&(overviewStatus.steps||[]).find(x=>x.state!=="done");
  const m=st&&/^#month=(\d{4}-\d{2})&tab=[a-z]+$/.exec(st.target);
  return m?{label:`Open ${fmtPeriod(m[1],"long")}`,run:`location.hash='${st.target}'`}:null;
}
// The one next step for this close, said as an action; null when nothing is left.
function closeNextStep(s){
  if(!s||!s.n)return {label:"Import data",run:"nav('data')"};
  if(s.drafted<s.n)return {label:`Draft ${plural(s.n-s.drafted,"commentary","commentaries")}`,run:"generateAll()"};
  if(s.failed)return {label:`Check ${plural(s.failed,"flagged KPI","flagged KPIs")}`,run:"nav('kpis')"};
  if(s.approved<s.n)return {label:`Approve ${plural(s.n-s.approved,"draft","drafts")}`,run:"nav('kpis')"};
  if(!s.shared)return {label:"Send the digest",run:"nav('digest')"};
  return null;
}
function renderMonthHead(){
  const head=$("month-head");if(!head)return;
  if($("ov-bar")?.nodeType){
    document.body.classList.add("v4-shell");
    document.body.classList.toggle("v4-empty",!currentPeriod);
    if(!currentPeriod){
      $("workspace-title").textContent=PLACES.find(p=>p[0]===currentPlace.place)?.[3]||"Getting started";
      $("ov-nav").innerHTML=`<button ${currentPlace.tab==="overview"?'aria-current="page"':""} onclick="requestImportView('overview')">${overviewIcon("M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z")}Getting started</button>`;
      $("ov-pins").replaceChildren();
      document.body.classList.remove("v4-overview");
    }
  }
  if(!currentPeriod){head.style.display="none";return;}
  const s=currentCloseState();
  $("mh-title").textContent=fmtPeriodTitle(currentPeriod);
  const [word,cls]=CLOSE_STATUS[s.loading?"loading":(closeStateFor(currentPeriod)||s).status]||CLOSE_STATUS[s.status];
  const pill=$("mh-pill");pill.textContent=word;pill.className="mh-pill "+cls;
  const upill=$("mh-unit-pill");
  if(upill){const sc=activeDatasetObj&&activeDatasetObj.amount_scale;const scLbl=sc===1000?"$000s":sc===1000000?"$Ms":"Units";
    upill.textContent=activeDatasetObj?`${displayCurrency||"USD"} · ${scLbl}`:"";}
  const ds=activeDatasetObj&&datasetDisplayName(activeDatasetObj.name);
  const roll=granularity!=="month"&&closeMonths[currentPeriod];
  $("mh-sub").textContent=(roll
    ?[ds,`${plural(roll.distinct_kpis??s.n,"KPI","KPIs")} across ${roll.partial?partialNote(roll):plural(roll.month_count||1,roll.cadence||(datasetCadence==="quarter"?"quarter":"month"))}`,s.n?`${s.approved} of ${plural(s.n,datasetCadence==="quarter"?"quarterly commentary":"monthly commentary",datasetCadence==="quarter"?"quarterly commentaries":"monthly commentaries")} approved`:null]
    :s.loading?[ds,"Loading this close…"]
    :[ds,s.n?`${s.approved} of ${plural(s.n,"KPI","KPIs")} approved`:null]).concat(dataAsOf()).filter(Boolean).join(" · ");
  const locked=closeLocked();
  document.body.classList.toggle("close-locked",locked);
  const next=!canReview()||locked||s.loading?null:granularity==="month"?closeNextStep(s):rollupNextStep(),btn=$("mh-next");
  btn.style.display=next?"":"none";
  document.body.classList.toggle("head-drafts",!!next&&next.run==="generateAll()");
  if(next){btn.textContent=next.label;btn.setAttribute("onclick",next.run);}
  $("mt-kpis").textContent=(roll&&roll.distinct_kpis)||s.n||"";
  const note=$("rollup-note");
  if(note){note.hidden=granularity==="month";
    const unit=granularity==="month"?"month":(roll&&roll.cadence)||(datasetCadence==="quarter"?"quarter":"month");
    note.textContent=granularity==="month"?"":`Commentary is written per ${unit}; this ${granularity==="year"?"year":"quarter"} view adds the ${unit}s up (amounts are summed, balances use the last ${unit}, rates aren't added).${roll&&roll.partial?` ${fmtPeriod(currentPeriod)} has ${partialNote(roll)}, so it's a year to date, not a full year.`:""}`;}
  const tab=currentPlace.place?null:currentPlace.tab;
  document.querySelectorAll("#month-tabs a").forEach(a=>{
    a.href=routeHash({tab:a.dataset.tab,period:currentPeriod});
    if(a.dataset.tab===tab)a.setAttribute("aria-current","page");else a.removeAttribute("aria-current");
  });
  paintWorkspaceShell(s);
}
const BOXTICK='<svg viewBox="0 0 24 24" fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>';
// The close checklist: the server's steps when it has them, otherwise derived from the facts.
function overviewSteps(s,server){
  if(server&&server.steps&&server.steps.length&&server.period===currentPeriod)return server.steps;
  if(granularity!=="month")return null;   // a roll-up's steps come only from the server
  const P=currentPeriod,m=closeMonths[P]||{},flagged=s.drafted-s.checked,undrafted=s.n-s.drafted,remaining=s.n-s.approved,pending=s.drafted-s.approved;
  const needs=m.needs_reason??s.needs_reason??(currentFacts||[]).filter(f=>f.has_data&&bigMove(f)&&!f.sources?.length).length;
  const step=(id,title,detail,state,count,tab)=>({id,title,detail,state,count,target:routeHash({tab,period:P})});
  return [
    step("import","Import actuals and budget",s.n?`${plural(s.n,"KPI","KPIs")} imported · open Data to check coverage`:"Import actuals on the Data tab to start this close",s.n?"done":"todo",s.n,"data"),
    step("review","Review the biggest movers",flagged?`${plural(flagged,"draft has","drafts have")} a figure to check · open Review queue`:undrafted?`${plural(undrafted,"KPI is","KPIs are")} not drafted yet · open Review queue`:"Numbers match the data · open Review queue to review movers",flagged||undrafted?"todo":"done",flagged+undrafted,"kpis"),
    step("reasons",needs?`Add reasons for ${plural(needs,"variance")}`:"Every variance has a reason",needs?`${plural(needs,"variance needs","variances need")} a reason · open Close notes`:"Reasons recorded · open Close notes to review notes",needs?"todo":"done",needs,"context"),
    step("approve",pending?`Approve ${plural(pending,"draft")}`:"Approve the drafts",pending?`${plural(pending,"draft needs","drafts need")} approval · open Review queue`:remaining?"Draft commentary in Review queue before approving":"Drafts approved · open Review queue to read commentary",!remaining?"done":pending?"todo":"blocked",pending,"kpis"),
    step("share","Send the digest",s.shared?"Digest sent · open Digest to read it":!remaining?"Open Digest to prepare the leadership summary":"Approve the drafts in Review queue before sharing",s.shared?"done":!remaining?"todo":"blocked",+s.shared,"digest"),
  ];
}
let overviewStatus=null,overviewFor=null,overviewChanges=null,glanceAll=false;
function closeLocked(){
  const m=closeMonths[currentPeriod];
  if(m&&m.locked!=null)return !!m.locked;
  return !!(overviewStatus&&overviewStatus.period===currentPeriod&&overviewStatus.locked);
}
async function renderOverview(){
  const first=!currentPeriod;
  const grid=document.querySelector("#v-overview .ov-grid");
  if($("ov-welcome"))$("ov-welcome").style.display=first?"":"none";
  if($("welcome-demo-row"))$("welcome-demo-row").style.display=(first&&appCfg&&appCfg.demo_enabled&&!document.body.classList.contains("demo"))?"":"none";
  if(grid)grid.style.display=first?"none":"";
  if(!$("v-overview")||!currentPeriod){if($("ov-checklist"))$("ov-checklist").innerHTML=currentPeriod?"":`<li class="cl"><span></span><div><b>No closes yet</b><small>Import a CSV or Excel export to start your first close.</small></div><button class="btn primary write-only" onclick="nav('datahub')">Import data</button></li>`;return;}
  const p=currentPeriod;
  paintOverview();
  if(overviewFor!==p){overviewFor=p;overviewStatus=null;
    const q=encodeURIComponent(p),dataset=activeDatasetId,unit=granularity;
    const [status,changes]=await Promise.all([
      api(`/close/status?period=${q}`).catch(()=>null),
      api(`/close/changes?period=${q}&granularity=${granularity}`).catch(()=>null)]);
    if(currentPeriod!==p||dataset!==activeDatasetId||unit!==granularity)return;
    overviewStatus=status;overviewChanges=changes;
    paintOverview();renderMonthHead();
    if(unit==="month"&&typeof loadReclassifications==="function")loadReclassifications(p);
    else{const rb=$("ov-reclass");if(rb){rb.style.display="none";rb.innerHTML="";}}
  }
}
// Use the facts already scoped to this dataset and close. Never connect missing observations.
function overviewIcon(path){
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
}
function overviewState(f){
  if(granularity!=="month")return "Rollup";
  if(f.review_status==="approved")return "Approved";
  if(needsReason(f))return "Needs a reason";
  if(!f.narrative)return "Awaiting draft";
  if(f.faithfulness==="failed")return "Check draft";
  return "Ready for review";
}
function overviewSpark(f){
  const series=(f.chart_data?.trend||[]).slice(-12).map(t=>t.value);
  const values=series.filter(Number.isFinite);
  if(values.length<2)return "—";
  const min=Math.min(...values),span=Math.max(...values)-min;
  const path=series.map((v,i)=>Number.isFinite(v)?(Number.isFinite(series[i-1])?"L":"M")+
    (i*80/(series.length-1)).toFixed(1)+" "+(span?24-22*(v-min)/span:13).toFixed(1):"").join("");
  return `<svg width="84" height="26" viewBox="-2 0 84 26" aria-hidden="true"><path d="${path}" stroke="var(--accent)" stroke-width="1.6" fill="none"/></svg>`;
}
function paintWorkspaceShell(s){
  const bar=$("ov-bar");
  if(!bar?.nodeType)return;
  const hash=tab=>routeHash({tab,period:currentPeriod});
  const period=$("ov-period");
  const units=["month","quarter","year"].map(unit=>{
    const label=capFirst(unit)+(availableUnit(unit)?"":" · unavailable");
    return `<option value="unit:${unit===datasetCadence?"month":unit}" ${availableUnit(unit)?"":"disabled"}>${label}</option>`;
  }).join("");
  const periods=[...allPeriods].reverse().map(p=>{
    const span=datasetCadence==="quarter"&&granularity==="month"?" · "+cadenceSpan(p):"";
    return `<option value="${esc(p)}">${esc(fmtPeriod(p,"long")+span)}</option>`;
  }).join("");
  period.innerHTML=`<optgroup label="View by">${units}</optgroup><optgroup label="${capFirst(cadenceUnit())}s">${periods}</optgroup>`;
  period.value=currentPeriod;
  $("ov-board").href=hash("boardpack");
  const monthly=granularity==="month"&&datasetCadence==="month";
  $("ov-progress").innerHTML=`<b role="heading" aria-level="1">${esc(monthly?MONTHS[+currentPeriod.slice(5,7)-1]+" close":fmtPeriodTitle(currentPeriod))}</b>
    <span>${s.n?`<i style="--done:${100*s.approved/s.n}%"></i>${s.approved} of ${s.n} approved`:esc($("mh-pill").textContent)}</span>`;
  const nav=[
    ["overview","Overview","M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"],
    ["kpis","Review queue","M3 12l3-8h12l3 8v8H3zM3 12h5l2 3h4l2-3h5"],
    ["boardpack","Board pack","M12 6Q7 3 2 5v15q5-2 10 1 5-3 10-1V5q-5-2-10 1v15"],
    ["data","Source data","M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5"],
    ["context","Close notes","M3 4h18v13H9l-6 4zM7 9h10M7 13h6"],
    ["digest","Digest","M3 4h18v16H3zM7 9h10M7 14h6"]
  ];
  const {tab:active,place}=currentPlace;
  const title=place?PLACES.find(p=>p[0]===place)?.[3]:nav.find(n=>n[0]===active)?.[1];
  $("workspace-title").textContent=currentPlace.detail?"Metric review":document.body.classList.contains("in-settings")?"Settings":title||"Overview";
  document.body.classList.toggle("v4-overview",active==="overview");
  const ordered=["overview","kpis","context","boardpack","digest","data"];
  $("ov-nav").innerHTML=ordered.map(id=>nav.find(v=>v[0]===id)).filter(([tab])=>tab!=="data"||canReview()).map(([tab,label,path])=>
    `<a href="${hash(tab)}" ${tab===active?'aria-current="page"':""} onclick="closeSidebar()">${overviewIcon(path)}${label}${tab==="kpis"&&s.n&&!s.loading?`<small aria-label="${s.n-s.approved} unapproved">${s.n-s.approved}</small>`:""}</a>`).join("");
  paintOverviewPins();
}
function openCloseActivity(){
  requestImportAction(()=>{
    nav("overview");
    requestAnimationFrame(()=>$("ov-activity").scrollIntoView({block:"center"}));
  });
}
function paintReviewPriorities(){
  if(!$("ov-priorities")?.nodeType)return;
  const hash=tab=>routeHash({tab,period:currentPeriod});
  const rows=(currentFacts||[]).filter(f=>f.has_data&&!f.unavailable&&f.review_status!=="approved");
  const priority=f=>f.is_anomaly?2:needsReason(f)?1:0;
  rows.sort((a,b)=>priority(b)-priority(a)||Math.abs(b.deltas?.budget_var_pct||0)-Math.abs(a.deltas?.budget_var_pct||0));
  const panel=$("ov-priorities");
  panel.hidden=!rows.length||granularity!=="month";
  const missing=rows.filter(needsReason).length;
  panel.innerHTML=`<h2>Review priorities<a href="${hash("kpis")}">View queue →</a></h2>`+
    rows.slice(0,3).map(f=>`<button data-act="metric" data-arg="${esc(f.metric)}">
    ${overviewIcon(needsReason(f)?"M5 22V4q4-3 8 0t8 0v10q-4 3-8 0t-8 0":"M3 4h18v13H9l-6 4zM7 9h10M7 13h6")}
    <span>${esc(f.metric)}<small>${overviewState(f)}</small></span><b>${esc(deltaText(f,"budget")||"")}</b> ›</button>`).join("")+
    `<a href="${hash(missing?"context":"kpis")}">${missing?plural(missing,"missing explanation"):plural(rows.length,"metric")+" to review"} →</a>`;
}
function paintOverviewPins(){
  const key=JSON.stringify(["closebrief-pins",currentUser.email,activeWorkspaceId,activeDatasetId]);
  const pinnedFacts=new Map((currentFacts||[]).filter(f=>f.has_data&&!f.unavailable).map(f=>[f.metric,f]));
  const metrics=[...pinnedFacts.keys()];
  let saved;
  try{saved=JSON.parse(localStorage.getItem(key));}catch{}
  const pins=(Array.isArray(saved)?saved:metrics.filter(m=>/^(net revenue|revenue|ebitda|operating expenses)$/i.test(m))).filter(m=>metrics.includes(m));
  const el=$("ov-pins");
  if(!metrics.length){el.replaceChildren();return;}
  el.innerHTML=`<label>Pinned<select aria-label="Pin or unpin metric"><option value="">+</option>${metrics.map((m,i)=>`<option value="${i}">${pins.includes(m)?"Unpin":"Pin"} ${esc(m)}</option>`).join("")}</select></label>`+
    pins.map(m=>`<button data-act="metric" data-arg="${esc(m)}" onclick="closeSidebar()"><span>${esc(m)}</span><strong>${esc(fmt(pinnedFacts.get(m).value,pinnedFacts.get(m).unit))}</strong></button>`).join("");
  el.querySelector("select").onchange=e=>{
    if(!e.target.value)return;
    const m=metrics[+e.target.value];
    try{localStorage.setItem(key,JSON.stringify(pins.includes(m)?pins.filter(x=>x!==m):pins.concat(m)));}
    catch{toast("Pinned metrics need browser storage.");return;}
    paintOverviewPins();
  };
}
function paintCloseTrend(){
  const box=$("ov-trend"),picker=$("ov-metric"),range=$("ov-range");
  if(!box?.nodeType||!picker||!range)return;
  const facts=(currentFacts||[]).filter(f=>f.has_data&&!f.unavailable&&
    f.chart_data?.trend?.filter(t=>t.value!=null).length>=2);
  const scope=JSON.stringify([activeWorkspaceId,activeDatasetId,currentPeriod,granularity]);
  const previous=picker.dataset.scope===scope?picker.value:null;
  const f=facts.find(x=>x.metric===previous)||facts.find(x=>x.is_anomaly&&x.review_status!=="approved")||
    facts.find(x=>x.review_status!=="approved"&&needsReason(x))||facts[0];
  if(!f||!window.Chart){
    box.hidden=true;
    if(chartReg["ov-chart"]){chartReg["ov-chart"].destroy();delete chartReg["ov-chart"];}
    return;
  }
  box.hidden=false;
  picker.dataset.scope=scope;
  picker.innerHTML=facts.map(x=>`<option value="${esc(x.metric)}">${esc(x.metric)}</option>`).join("");
  picker.value=f.metric;
  const history=f.chart_data.trend;
  const trend=history.slice(-Number(range.value));
  range.hidden=history.length<=6;
  for(const opt of range.options)opt.textContent=plural(Math.min(history.length,+opt.value),cadenceUnit());
  const hasPlan=trend.some(t=>t.budget!=null),delta=deltaText(f,"budget");
  const th=chartTheme();
  const switches=$("ov-switches"),mode=switches.dataset.mode||"line",waterfall=mode==="waterfall",bars=mode!=="line";
  switches.innerHTML=(!range.hidden?[6,12].map(n=>`<button aria-pressed="${+range.value===n}" value="${n}" onclick="$('ov-range').value=this.value;paintCloseTrend()">${Math.min(history.length,n)}${cadenceUnit()[0].toUpperCase()}</button>`).join(""):"")+
    ["line","bar","waterfall"].map(kind=>`<button title="${capFirst(kind)} chart" aria-label="${kind} chart" aria-pressed="${mode===kind}" value="${kind}" onclick="$('ov-switches').dataset.mode=this.value;paintCloseTrend()">${overviewIcon(kind==="waterfall"?"M3 20V9m6 0V4m6 0v8m6 0v8M3 9h6m0-5h6m0 8h6":kind==="line"?"M3 18l7-8 4 4 7-10M15 4h6v6":"M5 20V9m7 11V3m7 17v-7")}</button>`).join("");
  $("ov-value").innerHTML=`<strong>${fmt(f.value,f.unit)}</strong>${delta?`<span>${esc(delta)}</span> ${esc(vsPlan())}`:""}`;
  const gap=f.deltas?.budget_var_abs;
  $("ov-foot").innerHTML=`<span>${gap!=null&&gap!==0?fmt(Math.abs(gap),f.unit)+(gap<0?" below ":" above ")+esc(planName()):esc($("mh-unit-pill").textContent)}</span><button class="linkbtn" data-act="metric" data-arg="${esc(f.metric)}">View details →</button>`;
  $("ov-chart").setAttribute("aria-label",f.metric+" actual"+(hasPlan?" versus "+planName():"")+". Values in the table below.");
  const datasets=[{label:"Actual",data:trend.map(t=>t.value),borderColor:th.accent,pointBackgroundColor:th.accent,pointRadius:2,borderWidth:2.5}];
  if(hasPlan)datasets.push({label:capFirst(planName()),data:trend.map(t=>t.budget),borderColor:th.mut,borderDash:[5,4],pointRadius:1,borderWidth:1.8});
  datasets.forEach(d=>Object.assign(d,{backgroundColor:d.borderColor,cubicInterpolationMode:"monotone",pointRadius:trend.map((_,j)=>j===trend.length-1?4:0)}));
  const endLabels={id:"closeEndLabels",afterDatasetsDraw(chart){
    if(bars||box.clientWidth<=550)return;
    const ctx=chart.ctx,points=[];
    ctx.save();
    ctx.font="600 12px sans-serif";ctx.textBaseline="middle";
    datasets.forEach((d,i)=>{
      if(!chart.isDatasetVisible(i)||d.data.at(-1)==null)return;
      const point=chart.getDatasetMeta(i).data.at(-1);
      if(!point)return;
      const y=points.some(v=>Math.abs(v-point.y)<14)?point.y+16:point.y;
      points.push(y);
      ctx.fillStyle=d.borderColor;
      ctx.fillText(fmt(d.data.at(-1),f.unit),point.x+12,y,62);
    });
    ctx.restore();
  }};
  if(waterfall){
    const points=trend.filter(t=>t.value!=null);
    const labels=points.map(t=>fmtPeriod(t.period,"axis"));
    const values=points.map((t,i)=>i?t.value-points[i-1].value:t.value);
    const ranges=points.map((t,i)=>[i?points[i-1].value:0,t.value]);
    labels.push("End");values.push(points.at(-1).value);ranges.push([0,points.at(-1).value]);
    const total=i=>i===0||i===values.length-1;
    const amount=i=>(!total(i)&&values[i]>0?"+":"")+fmt(values[i],f.unit);
    $("ov-chart").setAttribute("aria-label",f.metric+" waterfall. Opening value, changes between reported periods and closing value.");
    const links={id:"waterfallLinks",afterDatasetsDraw(chart){
      const ctx=chart.ctx,bars=chart.getDatasetMeta(0).data;
      ctx.save();ctx.strokeStyle=th.mut;ctx.setLineDash([3,3]);
      points.forEach((point,i)=>{
        const y=chart.scales.y.getPixelForValue(point.value);
        ctx.beginPath();ctx.moveTo(bars[i].x+bars[i].width/2,y);
        ctx.lineTo(bars[i+1].x-bars[i+1].width/2,y);ctx.stroke();
      });
      ctx.restore();
    }};
    mkChart("ov-chart",{type:"bar",plugins:[links],data:{labels,datasets:[{data:ranges,borderRadius:3,
      backgroundColor:values.map((v,i)=>total(i)?th.mut:v>=0?th.accent:"#e49a52")}]},
      options:{animation:false,responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false},
        tooltip:tooltipCfg(f.unit,{label:c=>amount(c.dataIndex)})},
        scales:{y:{grid:{color:th.grid},ticks:{color:th.mut,callback:v=>fmt(v,f.unit)}},
          x:{grid:{display:false},ticks:{color:th.mut,maxRotation:0,maxTicksLimit:7}}}}});
    $("ov-figures").innerHTML=trendTable(trend,f.unit);
    $("ov-foot").querySelector("span").innerHTML=`<span style="color:var(--accent)">●</span> Increase · <span style="color:#e49a52">●</span> Decrease`;
    return;
  }
  const short=trend.length<=12&&cadenceUnit()==="month";
  mkChart("ov-chart",{type:bars?"bar":"line",data:{labels:trend.map(t=>short?fmtPeriod(t.period,"axis").split(" ")[0]:fmtPeriod(t.period,"axis")),datasets},
    plugins:[endLabels],
    options:{layout:{padding:{right:!bars&&box.clientWidth>550?74:0}},animation:false,responsive:true,maintainAspectRatio:false,interaction:{mode:"index",intersect:false},
      plugins:{legend:{position:"top",align:"start",labels:{color:th.ink,boxWidth:20,boxHeight:2,padding:14,font:{size:13}}},tooltip:tooltipCfg(f.unit)},
      scales:{y:{grid:{color:th.grid},ticks:{color:th.mut,maxTicksLimit:5,callback:v=>fmt(v,f.unit)},border:{display:false}},
        x:{grid:{display:false},ticks:{color:th.mut,maxRotation:0,maxTicksLimit:box.clientWidth>550?12:6},border:{display:false}}}}});
  $("ov-figures").innerHTML=trendTable(trend,f.unit);
}
function paintOverview(){
  paintCloseTrend();
  const s=currentCloseState();
  paintReviewPriorities();
  $("ov-check-title").textContent=s.status==="shared"?`${fmtPeriodTitle(currentPeriod)} is shared`:"Close checklist";
  const steps=overviewSteps(s,overviewStatus);
  if(!steps){$("ov-checklist").innerHTML=`<li class="cl"><span class="box"></span><div><b>Loading this close…</b><small>Adding up its months</small></div></li>`;}
  else $("ov-checklist").innerHTML=steps.map(st=>{
    const done=st.state==="done";
    const act=done?`<span class="st done">Done</span>`:st.state==="blocked"?`<span class="st wait">Waiting</span>`
      :`<a class="btn" href="${esc(st.target)}">${esc(st.id==="import"?"Import":st.id==="share"?"Open digest":"Open")}</a>`;
    return `<li class="cl ${esc(st.state)}"><span class="box">${done?BOXTICK:""}</span><div><b>${esc(st.title)}</b><small>${esc(st.detail||"")}</small></div>${act}</li>`;
  }).join("");
  // At a glance: the four biggest movers against plan (or the prior period without a budget).
  const movers=(currentFacts||[]).filter(f=>f.has_data&&!f.unavailable).map(f=>{
    const plan=f.deltas&&f.deltas.budget_var_pct,v=plan!=null?plan:f.deltas&&f.deltas.mom_pct;return {f,v,plan:plan!=null};
  }).filter(x=>x.v!=null).sort((a,b)=>Math.abs(b.v)-Math.abs(a.v));
  const noBudget=movers.length&&!movers.some(x=>x.plan);
  const allMovers=movers.length;if(!glanceAll)movers.splice(4);
  $("ov-glance-title").textContent="Largest variances";
  $("ov-glance").innerHTML=movers.length?`<table class="ov-movers" aria-labelledby="ov-glance-title">
    <thead><tr><th>Metric</th><th>Actual</th><th class="ov-base">${noBudget?"Prior":movers.every(x=>x.plan)?esc(globalThis.planName?capFirst(planName()):"Plan"):"Baseline"}</th><th>Change</th><th class="ov-spark">Trend</th><th>Review status</th></tr></thead>
    <tbody>${movers.map(({f,v,plan})=>{
      const good=v===0?null:(f.direction_good==="down"?v<0:v>0);
      const basis=esc(plan?(globalThis.vsPlan?vsPlan():"vs plan"):"vs prior period");
      return `<tr><th scope="row"><button class="linkbtn" data-act="metric" data-arg="${esc(f.metric)}">${esc(f.metric)}</button></th>
        <td>${fmt(f.value,f.unit)}</td><td class="ov-base">${fmt(plan?f.budget:f.prior_value,f.unit)}${!noBudget&&movers.some(x=>!x.plan)?`<span> ${basis}</span>`:""}</td><td class="${good===null?"":good?"c-ok":"c-exc"}">${deltaText(f,plan?"budget":"mom")||pct(v)}<small>${basis}</small></td>
        <td class="ov-spark">${overviewSpark(f)}</td><td><span class="ov-status${globalThis.needsReason&&granularity==="month"&&needsReason(f)&&f.review_status!=="approved"?" missing":""}">${globalThis.needsReason?overviewState(f):"—"}</span></td></tr>`;}).join("")}</tbody></table>`
    :`<p class="mh-sub">No movements to show for this close.</p>`;
  if(allMovers>4)$("ov-glance").innerHTML+=`<button class="linkbtn glance-more" onclick="glanceAll=!glanceAll;paintOverview()">${glanceAll?"Show the top 4":`Show all ${allMovers}`}</button>`;
  if(noBudget){
    const dataCopy="Add a budget on the Data tab.";
    $("ov-glance").innerHTML+=`<p class="mh-sub">No budget loaded for this close: figures compare with last month. ${canReview()?`<a href="#month=${encodeURIComponent(currentPeriod)}&tab=data">${dataCopy}</a>`:dataCopy}</p>`;
  }
  paintLock();paintChanges();
  const act=overviewStatus&&overviewStatus.activity;
  const fallback=[activeDatasetObj&&activeDatasetObj.created_at?{at:activeDatasetObj.created_at,text:`${datasetDisplayName(activeDatasetObj.name)||"Dataset"} imported`}:null,
    s.drafted?{at:null,text:`${s.drafted} of ${s.n} commentaries drafted`}:null,s.approved?{at:null,text:`${s.approved} approved`}:null].filter(Boolean);
  const rows=act&&act.length?act:fallback;
  const _actIcon=t=>{
    const s=(t||"").toLowerCase();
    if(/approv/.test(s))return `<svg class="act-ico ok" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`;
    if(/import|sync/.test(s))return `<svg class="act-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>`;
    return `<svg class="act-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
  };
  $("ov-activity").innerHTML=rows.length?rows.map(a=>`<p>${_actIcon(a.text)}<span class="act-txt">${esc(a.text)}${a.actor?` · ${esc(a.actor)}`:""}</span>${a.at?`<time>${esc(fmtDate(a.at))}</time>`:""}</p>`).join("")
    :`<p><span class="act-txt">Nothing has happened in this close yet.</span></p>`;
}
// Lock this close: after the digest is sent, freeze its figures and commentary.
function paintLock(){
  const box=$("ov-lock"),st=overviewStatus;
  if(!box)return;
  if(!st||st.period!==currentPeriod||(!st.locked&&st.status!=="shared")){box.style.display="none";box.innerHTML="";return;}
  const changed=st.changes_since_shared||0;
  const warn=changed?`<p class="warn">${plural(changed,"figure")} changed after this close was sent. Check What changed before relying on the digest.</p>`:"";
  box.style.display="";
  box.innerHTML=st.locked
    ?`<p><b>Locked</b> on ${esc(fmtDate(st.locked_at))}${st.locked_by?` by ${esc(st.locked_by)}`:""}. Imports and syncs skip these months, and commentary can't be changed.</p>
      <button class="btn write-only" onclick="setCloseLock(false)">Unlock</button>${warn}`
    :`<p><b>Sent.</b> Lock this close so later imports or syncs can't change its figures or commentary.</p>
      <button class="btn primary write-only" onclick="setCloseLock(true)">Lock this close</button>${warn}`;
}
async function setCloseLock(lock){
  if(!currentPeriod)return;
  if(!lock&&!await modalConfirm("Unlock this close?","Imports, syncs and commentary edits will be able to change it again. The unlock is recorded in Activity.",{okLabel:"Unlock",danger:false}))return;
  try{
    await api(`/close/${lock?"lock":"unlock"}`,{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({period:currentPeriod,granularity})});
    toast(lock?"Close locked":"Close unlocked");
  }catch(e){toast(errMsg(e));}
  overviewFor=null;await loadCloseMeta();renderOverview();
}
// What changed: figures an import, budget, sync or custom KPI changed after they were first loaded.
const CHANGE_SOURCE={import:"Import",budget_join:"Budget added",sync:"Sheet sync",custom_kpi:"Custom KPI"};
function changeLine(c){
  const f=(currentFacts||[]).find(x=>x.metric===c.metric),u=f&&f.unit;
  const what=c.old_value==null?`added ${fmt(c.new_value,u)}`:c.new_value==null?`removed (was ${fmt(c.old_value,u)})`
    :`${fmt(c.old_value,u)} → ${fmt(c.new_value,u)}`;
  return `<p><time>${esc(fmtDate(c.at))}</time><span><b>${esc(c.metric)}</b>${granularity==="month"?"":` · ${esc(fmtPeriod(c.period))}`} · ${c.field==="budget"?"budget ":""}${esc(what)} · ${esc(CHANGE_SOURCE[c.source]||c.source)}${c.actor?` · ${esc(c.actor)}`:""}</span></p>`;
}
function paintChanges(){
  const pane=$("ov-changes-pane"),ch=overviewChanges;
  if(!pane)return;
  const list=ch&&ch.changes||[];
  if(!list.length){pane.style.display="none";return;}
  pane.style.display="";
  const shown=list.slice(0,8),more=(ch.total||list.length)-shown.length;
  $("ov-changes-sub").textContent=`Figures for this close that changed after they were first loaded, newest first.`;
  $("ov-changes").innerHTML=shown.map(changeLine).join("")+(more>0?`<p><span>and ${plural(more,"more change")}</span></p>`:"");
}
function openMetricByName(name){openMetricFromHash(new URLSearchParams({metric:name,period:currentPeriod||""}).toString());}

/* ---------- data tab: what this close's data is missing, as fix items ---------- */
function dataHealth(facts){
  const all=facts||[],withData=all.filter(f=>f.has_data);
  return {total:all.length,withData:withData.length,
    noData:all.filter(f=>!f.has_data).map(f=>f.metric),
    noBudget:withData.filter(f=>!f.aggregated&&(!f.deltas||f.deltas.budget_var_pct==null)).map(f=>f.metric)};
}
// The saved receipt for every import, budget join and sync into this dataset:
// what was done to the file, and per-KPI totals to tie back to its columns.
const RECEIPT_KIND={import:"Import",budget_join:"Budget added",connector_sync:"Linked source synced"};
const plainNum=v=>v==null?"—":(+v).toLocaleString(undefined,{maximumFractionDigits:2});
function receiptHtml(r){
  const rep=importReportHtml(r.report||null,{breakdown:r.mapping?.dimension_cols?.[0]}).html.replace(/^<br>/,"");
  const summary=r.kpi_summary||(r.kpi_totals||[]).map(t=>({...t,basis:"Column sum",value:t.value_total,budget:t.budget_total,forecast:t.forecast_total}));
  const hasForecast=summary.some(t=>t.forecast!=null);
  const amount=(n,u)=>n==null?"—":plainNum(n)+(u==="%"?"%":u==="days"?" days":"");
  const totals=summary.map(t=>`<tr><td>${esc(t.metric)}</td><td class="n" data-label="Periods">${esc(t.periods)}</td>
    <td data-label="Basis">${esc(t.basis)}</td><td class="n" data-label="Actual">${amount(t.value,t.unit)}</td>
    <td class="n" data-label="Budget">${amount(t.budget,t.unit)}</td>
    ${hasForecast?`<td class="n" data-label="Forecast">${amount(t.forecast,t.unit)}</td>`:""}
    <td class="n" data-label="Source rows">${esc(t.rows)}</td></tr>`).join("");
  return `<div class="rc-meta">${esc(RECEIPT_KIND[r.kind]||r.kind)} · ${esc(r.filename||"")} · ${esc(fmtWhen(r.created_at))}</div>${rep}
    ${totals?`<div class="receipt-scroll"><table aria-label="Imported figures"><thead><tr><th>KPI</th><th class="n">Periods</th><th>Basis</th><th class="n">Actual</th><th class="n">Budget</th>${hasForecast?'<th class="n">Forecast</th>':""}<th class="n">Source rows</th></tr></thead><tbody>${totals}</tbody></table></div>`:""}`;
}
async function loadReceipts(){
  const box=$("receipt-pane");if(!box)return;
  if(currentPlace.place||activeDatasetId==null){box.style.display="none";box.innerHTML="";return;}
  const ds=activeDatasetId;let rows=[];
  box.innerHTML="";
  try{rows=await api(`/datasets/${ds}/receipts`);}catch(e){
    if(ds===activeDatasetId&&!currentPlace.place){box.style.display="";box.innerHTML=screenError(e,"loadReceipts()");}
    return;
  }
  if(ds!==activeDatasetId||currentPlace.place)return;
  if(!rows.length){box.style.display="none";return;}
  const [latest,...older]=rows;
  box.style.display="";
  box.innerHTML=`<h2>Import receipt</h2>
    ${receiptHtml(latest)}
    <p class="rc-meta">Figures cover the imported periods. Flows are totaled. Balances and rates show the last available observation when recorded.</p>
    ${older.length?`<details><summary>Earlier receipts (${older.length})</summary>${older.map(r=>`<div style="margin-top:12px">${receiptHtml(r)}</div>`).join("")}</details>`:""}`;
}
function renderDataHealth(){
  if(typeof dropStaleImport==="function")dropStaleImport();
  const el=$("data-health");if(!el)return;
  if(currentPlace.place||!currentPeriod){el.style.display="none";return;}
  const h=dataHealth(currentFacts),P=fmtPeriod(currentPeriod,"long");
  const names=a=>esc(a.slice(0,4).join(", ")+(a.length>4?` and ${a.length-4} more`:""));
  const rows=[
    {done:h.withData>0,title:h.withData?`${plural(h.withData,"KPI","KPIs")} computed for ${P}`:`No figures for ${P} yet`,
      detail:activeDatasetObj?`${esc(datasetDisplayName(activeDatasetObj.name)||"Dataset")}${activeDatasetObj.created_at?` · imported ${esc(fmtDate(activeDatasetObj.created_at))}`:""}`:"",act:""},
    {done:!h.noData.length,title:h.noData.length?`${plural(h.noData.length,"KPI has","KPIs have")} no data for ${P}`:"Every tracked KPI has data",
      detail:h.noData.length?names(h.noData):"",act:h.noData.length?`<button class="write-only btn" onclick="$('imp-mode').value='new';onImportModeChange();$('file-in').click()">Add data</button>`:""},
    {done:!h.noBudget.length,title:h.noBudget.length?`${plural(h.noBudget.length,"KPI has","KPIs have")} no budget`:"Every KPI has a budget",
      detail:h.noBudget.length?names(h.noBudget)+" · commentary can't say how they did against plan":"",
      act:h.noBudget.length?`<button class="write-only btn" onclick="$('imp-mode').value='join';onImportModeChange();$('drop').scrollIntoView({block:'center'})">Add a budget file</button>`:""},
  ];
  loadReceipts();
  el.style.display="";
  el.innerHTML=`<h2>${esc(P)} source data</h2><ol class="checklist">${rows.map(r=>`<li class="cl ${r.done?"done":"todo"}"><span class="box">${r.done?BOXTICK:""}</span>
    <div><b>${r.title}</b>${r.detail?`<small>${r.detail}</small>`:""}</div>${r.done?`<span class="st done">OK</span>`:r.act}</li>`).join("")}</ol>`;
}

/* ---------- board pack tab: the print document, previewed in place ---------- */
let boardPackFor=null;
async function fetchBoardPack(){
  const headers={};
  headers["X-Closebrief-Client"]="1";
  if(demoSession)headers["X-Closebrief-Demo"]="1";
  if(activeWorkspaceId!=null)headers["X-Workspace-Id"]=String(activeWorkspaceId);
  if(activeDatasetId!=null)headers["X-Dataset-Id"]=String(activeDatasetId);
  const r=await fetch(`/board-pack?period=${encodeURIComponent(currentPeriod)}`,{headers});
  if(!r.ok){let d=r.statusText;try{d=(await r.json()).detail||d;}catch{}throw new Error(d);}
  return r.text();
}
function renderBoardPackReadiness(){
  const el=$("bp-readiness");if(!el)return;
  const withData=(currentFacts||[]).filter(f=>f.has_data);
  if(!currentPeriod||!withData.length){el.hidden=true;el.innerHTML="";return;}
  const approved=withData.filter(f=>f.review_status==="approved").length;
  const pending=withData.length-approved;
  const failed=withData.filter(f=>f.faithfulness==="failed").length;
  const ready=pending===0&&failed===0;
  el.hidden=false;
  el.className="bp-readiness "+(ready?"ready":"pending");
  el.innerHTML=`<div class="bp-ready-copy"><b>${approved} of ${plural(withData.length,"KPI","KPIs")} approved</b> `
    +`<span>${ready?"All approved commentary is included in this board pack."
      :`${plural(pending,"KPI still needs","KPIs still need")} approval — unapproved drafts are omitted from board-facing exports.${failed?` ${plural(failed,"figure check","figure checks")} flagged.`:""}`}</span></div>`
    +(ready?"":`<button type="button" class="btn sm" onclick="nav('kpis')">Open Review queue</button>`);
}
async function loadBoardPack(){
  const frame=$("bp-frame");if(!frame)return;
  renderBoardPackReadiness();
  if(!currentPeriod){frame.style.display="none";$("bp-state").innerHTML=screenState("No close to pack yet","Import data to build a board pack.","nav('datahub')","Import data","empty",{writeOnly:true});return;}
  if(boardPackFor===currentPeriod+"|"+activeDatasetId&&frame.srcdoc)return;
  const done=screenLoading("bp-state","Building the board pack…");frame.style.display="none";
  // Say how long it's been: the build takes ~10s and the export buttons wait for it.
  const t0=Date.now(),tick=setInterval(()=>{const el=$("bp-state")&&$("bp-state").querySelector(".loading,.screen-loading,[role=status]")||$("bp-state");
    if(el&&el.textContent.includes("Building"))el.textContent=`Building the board pack… ${Math.round((Date.now()-t0)/1000)}s (usually about 10s; exports are ready when it shows)`;},1000);
  try{
    const html=await fetchBoardPack();clearInterval(tick);if(!done())return;
    frame.srcdoc=html;frame.style.display="";$("bp-state").innerHTML="";boardPackFor=currentPeriod+"|"+activeDatasetId;
    renderBoardPackReadiness();
  }catch(e){clearInterval(tick);if(done())$("bp-state").innerHTML=screenError(e,"loadBoardPack()");}
}
function printBoardPack(){
  $("bp-export-menu")?.classList.remove("open");
  $("export-menu")?.classList.remove("open");
  const frame=$("bp-frame");
  if(frame&&frame.srcdoc&&frame.contentWindow){frame.contentWindow.focus();frame.contentWindow.print();}
  else exportBoardPack();
}
let _bpPresSlides=[], _bpPresIdx=0, _bpPresReturn=null;
function openBoardPresent(){
  const overlay=$("bp-present");if(!overlay)return;
  const facts=(currentFacts||[]).filter(f=>f.has_data);
  if(!currentPeriod||!facts.length){toast("No board pack figures to present yet");return;}
  _bpPresReturn=document.activeElement;
  const title=fmtPeriodTitle(currentPeriod);
  const ds=activeDatasetObj&&activeDatasetObj.name?datasetDisplayName(activeDatasetObj.name):"Workspace";
  const approved=facts.filter(f=>f.review_status==="approved").length;
  const anom=facts.filter(f=>f.is_anomaly).length;
  const movers=facts.slice().sort((a,b)=>Math.abs((b.deltas&&b.deltas.budget_var_pct)||0)-Math.abs((a.deltas&&a.deltas.budget_var_pct)||0)).slice(0,6);
  const tone=(f,v)=>v==null||v===0?"":(f.direction_good==="down"?v<0:v>0)?"c-ok":"c-exc";
  _bpPresSlides=[
    `<div class="bp-slide bp-slide-cover"><p class="bp-sl-kick">${esc(ds)} · Board Pack</p><h2>${esc(title)}</h2><p class="bp-sl-sub">Deterministic close figures and approved variance commentary.</p><div class="bp-sl-stats"><div><span>KPIs reported</span> <b class="nbi-num">${facts.length}</b></div><div><span>Approved</span> <b class="nbi-num">${approved} / ${facts.length}</b></div><div><span>Anomalies</span> <b class="nbi-num">${anom}</b></div></div></div>`,
    `<div class="bp-slide"><p class="bp-sl-kick">Executive summary · Top movers</p><h3>${esc(title)} at a glance</h3><table class="bp-sl-tbl"><thead><tr><th>KPI</th><th>Actual</th><th>${esc(capFirst(vsPlan()))}</th><th>${esc(capFirst(priorPeriodLabel()))}</th><th>Status</th></tr></thead><tbody>${movers.map(f=>`<tr><td>${esc(f.metric)}</td><td class="nbi-num">${esc(fmt(f.value,f.unit))}</td><td class="nbi-num ${tone(f,f.deltas?.budget_var_pct)}">${esc(deltaText(f,"budget")||"—")}</td><td class="nbi-num ${tone(f,f.deltas?.mom_pct)}">${esc(deltaText(f,"mom")||"—")}</td><td>${f.review_status==="approved"?"Approved":"Pending approval"}</td></tr>`).join("")}</tbody></table></div>`,
    ...facts.map(f=>{
      const ok=f.review_status==="approved";
      const body=ok&&f.narrative?esc(f.narrative):`<span class="bp-sl-pending">Commentary pending approval. Computed figures are shown above.</span>`;
      const warn=f.faithfulness==="failed"?`<div class="bp-sl-warn">Figure verification flagged — review before distribution.</div>`:"";
      return `<div class="bp-slide"><p class="bp-sl-kick">${esc(f.category||"KPI")} · ${ok?"Approved":"Pending approval"}</p><h3>${esc(f.metric)}</h3><div class="bp-sl-kpi"><strong class="nbi-num">${esc(fmt(f.value,f.unit))}</strong><span class="nbi-num ${tone(f,f.deltas?.budget_var_pct)}">${esc(deltaText(f,"budget")||"—")} ${esc(vsPlan())}</span><span class="nbi-num ${tone(f,f.deltas?.mom_pct)}">${esc(deltaText(f,"mom")||"—")} ${esc(priorPeriodLabel())}</span></div>${warn}<p class="bp-sl-body">${body}</p></div>`;
    })
  ];
  _bpPresIdx=0;
  $("bp-present-meta").textContent=`${ds} · ${title}`;
  overlay.hidden=false;
  document.body.style.overflow="hidden";
  renderBoardPresentSlide();
  $("bp-pres-close")?.focus();
}
function renderBoardPresentSlide(){
  const stage=$("bp-pres-stage"),count=$("bp-pres-count"),fill=$("bp-pres-fill");
  if(!stage||!_bpPresSlides.length)return;
  stage.innerHTML=_bpPresSlides[_bpPresIdx];
  count.textContent=`${_bpPresIdx+1} / ${_bpPresSlides.length}`;
  fill.style.width=`${((_bpPresIdx+1)/_bpPresSlides.length)*100}%`;
  $("bp-pres-prev").disabled=_bpPresIdx<=0;
  $("bp-pres-next").disabled=_bpPresIdx>=_bpPresSlides.length-1;
}
function stepBoardPresent(dir){
  const next=_bpPresIdx+dir;
  if(next<0||next>=_bpPresSlides.length)return;
  _bpPresIdx=next;renderBoardPresentSlide();
}
function closeBoardPresent(){
  const overlay=$("bp-present");if(!overlay||overlay.hidden)return;
  overlay.hidden=true;document.body.style.overflow="";
  if(_bpPresReturn&&typeof _bpPresReturn.focus==="function")_bpPresReturn.focus();
  _bpPresReturn=null;
}
if(typeof document!=="undefined"&&typeof document.addEventListener==="function")document.addEventListener("keydown",e=>{
  const overlay=$("bp-present");
  if(e.key==="Escape"){e.preventDefault();closeBoardPresent();}
  else if(e.key==="ArrowRight"||e.key===" "||e.key==="PageDown"){e.preventDefault();stepBoardPresent(1);}
  else if(e.key==="ArrowLeft"||e.key==="PageUp"){e.preventDefault();stepBoardPresent(-1);}
});

/* ---------- auth ---------- */
let appStarted=false;
function initSentry(cfg){
  if(!cfg.sentry_dsn||!window.Sentry)return;
  try{Sentry.init({dsn:cfg.sentry_dsn,environment:cfg.environment||"prod",
    tracesSampleRate:0.1,
    // Don't spam Sentry with expected auth failures.
    ignoreErrors:["Session expired","Missing bearer token"]});}catch(e){}
}
let demoSession=false, guestSession=false, appCfg={};
function showReadOnlyBar(text,exitLabel,signupLabel){
  const b=$("demo-bar");if(!b)return;
  b.style.display="flex";$("demo-bar-text").innerHTML=text;
  $("demo-bar-exit").textContent=exitLabel;$("demo-bar-signup").textContent=signupLabel;
}
function enterDemo(){
  demoSession=true;guestSession=false;signedIn=false;appStarted=false;
  document.body.classList.add("demo");
  showReadOnlyBar("You're exploring the <b>demo</b> — sample data, read-only.","Exit demo","Sign up to use your data");
  hideLogin();startApp();
}
// Guests get the server's read-only viewer role (no token, ALLOW_GUEST=true).
function enterGuest(){
  guestSession=true;demoSession=false;signedIn=false;appStarted=false;
  document.body.classList.add("demo");
  showReadOnlyBar("You're browsing as a <b>guest</b>. Read-only.","Sign in","Create an account");
  hideLogin();startApp();
}
function exitDemo(signup){
  demoSession=false;guestSession=false;document.body.classList.remove("demo");
  const b=$("demo-bar");if(b)b.style.display="none";
  appStarted=false;location.hash="";showLogin();
  $("app-root").style.display="none";
  // "Sign up to use your data" lands the gate in signup mode.
  if(signup&&authMode==="signin")toggleAuthMode();
}
async function boot(){
  let cfg;
  const startup=globalThis.closebriefStartup;
  delete globalThis.closebriefStartup;
  try{
    const r=await (startup?.config||fetch("/auth/config"));
    if(r&&r.ok===false)throw new Error(`HTTP ${r.status}`);
    cfg=await r.json();
  }catch{
    // Cold-start retry once after 2s before showing a clean Retry message.
    try{
      await new Promise(res=>setTimeout(res,2000));
      const r2=await fetch("/auth/config");
      if(r2&&r2.ok===false)throw new Error(`HTTP ${r2.status}`);
      cfg=await r2.json();
    }catch{
      if(typeof showLogin==="function")showLogin();
      const err=$("lg-err");
      if(err){
        err.innerHTML='Could not reach the server (it may still be waking up). <button class="linkbtn" onclick="location.reload()">Retry</button>';
        err.style.display="block";
      }
      return;
    }
  }
  appCfg=cfg;
  initSentry(cfg);
  if(cfg.demo_enabled){const b=$("lg-demo");if(b)b.style.display="";const n=$("lg-demo-note");if(n)n.style.display="";}
  // Demo and guest are both read-only looks around: show one door, not two.
  if(cfg.allow_guest&&!cfg.demo_enabled){const g=$("lg-guest");if(g)g.style.display="";const n=$("lg-guest-note");if(n)n.style.display="";}
  // The home page's "Open the demo close" lands on /app?demo=1: go straight in.
  if(cfg.demo_enabled&&new URLSearchParams(location.search).get("demo")==="1"){
    history.replaceState(null,"",location.pathname+location.hash);enterDemo();return;
  }
  // Local-dev bypass. #app-root ships display:none, so reveal it here too.
  if(!cfg.auth_enabled){hideLogin();startApp();return;}
  // Sessions live in an HttpOnly cookie. Older versions kept the token in
  // browser storage: trade it for the cookie once, then delete it.
  const legacy=takeLegacyToken();
  if(legacy)await startSession(legacy).catch(()=>{});
  let status={signed_in:false};
  try{
    const check=(!legacy&&startup?.session)||fetch("/auth/session",{cache:"no-store"});
    status=await check.then(r=>r.json());
  }catch{}
  if(status.signed_in){signedIn=true;hideLogin();appStarted=true;await startApp();return;}
  if(cfg.google_enabled)initGoogleSignIn(cfg.google_client_id);
  if(!window.supabase||!window.supabase.createClient){
    showLogin();
    // Without Supabase, email/password is unavailable — but Google (if enabled)
    // still works, so only hard-fail when there's no other way in.
    if(!cfg.google_enabled){
      const err=$("lg-err");
      if(err){err.textContent="Auth library failed to load (/vendor/supabase.js). Refresh the page.";err.style.display="block";}
    }
    return;
  }
  // Supabase is only used to sign in. It keeps nothing in browser storage; its
  // token is traded for our session cookie straight away (onSession).
  sb=window.supabase.createClient(cfg.supabase_url,cfg.supabase_anon_key,
    {auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:true}});
  sb.auth.onAuthStateChange((event,s)=>{
    if(s&&s.access_token&&(event==="SIGNED_IN"||event==="INITIAL_SESSION"))onSession(s);
  });
  // An email-confirmation link lands here with a session in the URL.
  const {data:{session}}=await sb.auth.getSession();
  if(session&&session.access_token)onSession(session); else showLogin();
}
/* ================= Google Sign-In (v5.6, optional) =================
   Loaded ON DEMAND: a deployment without a client id never contacts Google. */
const GIS_SRC="https://accounts.google.com/gsi/client";
const SESSION_KEY="cb-session-token";   // where versions before cookie sessions kept it
let _gisPromise=null;           // dedupes the script load across callers
// The credential callback lives in a holder (a "ref"), not captured directly by
// Google's init: a stale closure means the credential arrives and nothing happens.
const _gCallback={fn:null};

// A token left in browser storage by an older version (ours or Supabase's).
// Removed as it's read: from now on only the HttpOnly cookie holds a session.
function takeLegacyToken(){
  let token=null;
  try{
    token=localStorage.getItem(SESSION_KEY);localStorage.removeItem(SESSION_KEY);
    for(const k of Object.keys(localStorage)){
      if(!/^sb-.*-auth-token$/.test(k))continue;
      if(!token){try{const v=JSON.parse(localStorage.getItem(k));token=v.access_token||(v.currentSession&&v.currentSession.access_token)||null;}catch{}}
      localStorage.removeItem(k);
    }
  }catch{}
  return token;
}
// Trade a token for the HttpOnly session cookie; the token isn't kept.
async function startSession(token){
  const r=await fetch("/auth/session",{method:"POST",headers:{Authorization:"Bearer "+token,"X-Closebrief-Client":"1"}});
  if(!r.ok){let d="Sign-in failed";try{d=(await r.json()).detail||d;}catch{}throw new Error(d);}
  signedIn=true;
  return r.json();
}

function loadGisScript(){
  if(_gisPromise)return _gisPromise;                 // one fetch, however many callers
  _gisPromise=new Promise((resolve,reject)=>{
    if(window.google&&window.google.accounts&&window.google.accounts.id)return resolve();
    const s=document.createElement("script");
    s.src=GIS_SRC;s.async=true;s.defer=true;
    s.onload=()=>resolve();
    // Ad blockers and privacy extensions block this host. That must degrade to
    // "no button, use email/password" — never a broken screen.
    s.onerror=()=>reject(new Error("blocked"));
    document.head.appendChild(s);
  });
  return _gisPromise;
}

async function initGoogleSignIn(clientId){
  if(!clientId)return;                                // no client id -> never call Google
  const wrap=$("g-wrap");if(wrap)wrap.style.display="";
  _gCallback.fn=onGoogleCredential;
  try{await loadGisScript();}
  catch{ showGoogleFallback(); return; }
  try{
    google.accounts.id.initialize({
      client_id:clientId,
      // Indirect through the holder so the callback is never stale.
      callback:(resp)=>{ if(_gCallback.fn)_gCallback.fn(resp); },
      cancel_on_tap_outside:true,
    });
    renderGoogleButton();
    window.addEventListener("resize",()=>{
      clearTimeout(window._gRedrawT);
      window._gRedrawT=setTimeout(renderGoogleButton,250);
    });
  }catch{ showGoogleFallback(); }
}

let _gLastWidth=0;
function renderGoogleButton(){
  const slot=$("g-btn");
  if(!slot||!window.google||!google.accounts||!google.accounts.id)return;
  const w=Math.max(200,Math.min(400,Math.round(slot.getBoundingClientRect().width||320)));
  if(w===_gLastWidth&&slot.childElementCount)return;
  _gLastWidth=w;
  try{
    slot.innerHTML="";
    google.accounts.id.renderButton(slot,{
      type:"standard",theme:"filled_black",
      size:"large",text:"signin_with",shape:"rectangular",logo_alignment:"left",width:w,
    });
  }catch{ showGoogleFallback(); }
}

function showGoogleFallback(){
  const slot=$("g-btn"),note=$("g-note");
  if(slot)slot.style.display="none";
  if(note)note.style.display="";
}

async function onGoogleCredential(resp){
  const err=$("lg-err");
  if(!resp||!resp.credential){if(err){err.textContent="Google sign-in returned no credential.";err.style.display="block";}return;}
  if(err)err.style.display="none";
  try{
    const r=await fetch("/auth/google",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({credential:resp.credential})});
    const body=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(body.detail||"Google sign-in failed");
    // The server set our HttpOnly session cookie; nothing is stored here.
    signedIn=true;
    hideLogin();
    if(!appStarted){appStarted=true;await startApp();}
  }catch(e){
    if(err){err.textContent=e.message||"Google sign-in failed.";err.style.display="block";}
  }
}


function showLogin(){routerReady=false;$("login-gate").classList.add("show");$("app-root").style.display="none";}
function hideLogin(){
  const field=$("lg-pass");
  if(field){
    field.value="";
    if(field.type==="text")togglePassword();
  }
  $("login-gate").classList.remove("show");$("app-root").style.display="";
}
function togglePassword(){
  const field=$("lg-pass"),button=$("lg-reveal");
  const reveal=field.type==="password";
  field.type=reveal?"text":"password";
  button.setAttribute("aria-pressed",String(reveal));
  button.setAttribute("aria-label",reveal?"Hide password":"Show password");
}
function toggleAuthMode(){
  if($("lg-pass").type==="text")togglePassword();
  authMode=authMode==="signin"?"signup":"signin";
  const up=authMode==="signup";
  $("lg-title").textContent=up?"Create your account":"Welcome back";
  $("lg-psub").textContent=up?"The first account becomes the workspace admin.":"Sign in to your Closebrief workspace.";
  $("lg-btn").textContent=up?"Create account":"Sign in";
  // Password managers offer to generate a password only for new-password.
  $("lg-pass").setAttribute("autocomplete",up?"new-password":"current-password");
  $("lg-toggle").innerHTML=up?'Have an account? <button type="button" onclick="toggleAuthMode()">Sign in</button>'
    :'New to Closebrief? <button type="button" onclick="toggleAuthMode()">Create an account</button>';
  showAuthErrors({});
}
// Field problems, in words that say how to fix them. {} when the form is fine.
function validateAuth(email,pass,mode){
  const errs={};
  if(!email)errs.email="Enter your work email.";
  else if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))errs.email="That email looks incomplete. Check it has an @ and a domain, like you@company.com.";
  if(!pass)errs.pass="Enter your password.";
  else if(mode==="signup"&&pass.length<6)errs.pass="Use at least 6 characters.";
  return errs;
}
// Supabase errors -> what the user can do about them.
function authErrorMessage(e){
  const m=String((e&&e.message)||"");
  if(/invalid login credentials/i.test(m))return "That email and password don't match. Check both and try again.";
  if(/email not confirmed/i.test(m))return "Confirm your email first. Open the link we sent to your inbox, then sign in.";
  if(/already registered|already exists/i.test(m))return "There's already an account for this email. Sign in instead.";
  if(/rate limit|too many/i.test(m))return "Too many attempts. Wait a minute, then try again.";
  if(/network|fetch/i.test(m))return "Couldn't reach the sign-in service. Check your connection and try again.";
  return m||"Sign-in didn't work. Try again.";
}
function showAuthErrors(errs){
  for(const [k,id] of [["email","lg-email"],["pass","lg-pass"]]){
    $(id+"-err").textContent=errs[k]||"";
    if(errs[k])$(id).setAttribute("aria-invalid","true");else $(id).removeAttribute("aria-invalid");
  }
}
function setAuthBusy(busy){
  const b=$("lg-btn");b.disabled=busy;b.setAttribute("aria-busy",String(busy));
  b.textContent=busy?(authMode==="signin"?"Signing in…":"Creating account…"):(authMode==="signin"?"Sign in":"Create account");
}
async function submitAuth(){
  const email=$("lg-email").value.trim(), pass=$("lg-pass").value, err=$("lg-err");
  err.style.display="none";
  if($("lg-btn").disabled)return;   // a second Enter while the first request runs
  const errs=validateAuth(email,pass,authMode);showAuthErrors(errs);
  if(errs.email||errs.pass){$(errs.email?"lg-email":"lg-pass").focus();return;}
  if(!sb){err.textContent="Sign-in isn't available: the auth library didn't load. Refresh the page (Ctrl+Shift+R).";err.style.display="block";return;}
  setAuthBusy(true);
  try{
    const fn=authMode==="signin"?sb.auth.signInWithPassword({email,password:pass}):sb.auth.signUp({email,password:pass});
    const {data,error}=await fn;
    if(error)throw error;
    if(data.session)onSession(data.session);
    else{err.textContent="Check your email to confirm your account, then sign in.";err.style.display="block";setAuthBusy(false);toggleAuthMode();return;}
  }catch(e){err.textContent=authErrorMessage(e);err.style.display="block";}
  setAuthBusy(false);
}
let _sessionFor=null;   // the Supabase token already being traded (sign-in fires twice)
async function onSession(session){
  if(_sessionFor===session.access_token)return;
  _sessionFor=session.access_token;
  try{await startSession(session.access_token);}
  catch(e){const err=$("lg-err");if(err){err.textContent=e.message;err.style.display="block";}showLogin();return;}
  // The Supabase token has done its job; drop it from memory too.
  try{await sb.auth.signOut({scope:"local"});}catch{}
  hideLogin();
  if(appStarted)return;            // don't re-run the full load on token refresh
  appStarted=true;
  await startApp();
}
async function signOut(){
  appStarted=false;
  try{await fetch("/auth/logout",{method:"POST",headers:{"X-Closebrief-Client":"1"}});}catch{}
  takeLegacyToken();                // and anything an older version left behind
  if(window.google&&google.accounts&&google.accounts.id){try{google.accounts.id.disableAutoSelect();}catch{}}
  signedIn=false;
  location.reload();
}
async function startApp(){
  if(signedIn){
    try{activeWorkspaceId=+localStorage.getItem("cb-ws")||null;}catch{}
    // Both reads resolve the same workspace on the server. Keep all data
    // requests behind this barrier and any pending invitation.
    [currentUser]=await Promise.all([
      api("/me").catch(()=>({email:"user",role:"analyst"})),
      loadWorkspaces()
    ]);
    applyRole(currentUser);
    if(typeof maybeAcceptInvite==="function")await maybeAcceptInvite();
  }else if(demoSession){currentUser={email:"demo@closebrief.app",role:"viewer"};applyRole(currentUser);}
  else if(guestSession){currentUser={email:"Guest",role:"viewer"};applyRole(currentUser);}
  else{applyRole({email:"local@dev",role:"admin"});}
  loadPeriods().then(()=>{routerReady=true;route();});
}
function applyRole(u){
  document.documentElement.setAttribute("data-role",u.role);
  $("user-email").textContent=u.email;
  $("user-avatar").textContent=(u.email||"?").slice(0,2).toUpperCase();
  $("user-role").innerHTML=`<span class="role-badge ${u.role}">${u.role}</span>`;
  $("logout-btn").style.display=signedIn?"":"none";

  const su=$("st-users");if(su)su.style.display=u.role==="admin"?"":"none";
}

/* ---------- admin panel ---------- */
/* ---------- notifications ---------- */
function ntChannelFields(){
  const ch=$("nt-channel").value,lbl=$("nt-target-lbl"),inp=$("nt-target");
  if(ch==="email"){lbl.textContent="Recipients (comma-separated)";inp.placeholder="cfo@company.com, fpa@company.com";}
  else if(ch==="slack"){lbl.textContent="Slack webhook URL";inp.placeholder="https://hooks.slack.com/services/…";}
  else{lbl.textContent="Webhook URL";inp.placeholder="https://your-service.com/hook";}
}
/* ---- Deep link from Slack/email: #metric=NAME&period=P ---- */
function openMetricFromHash(h){
  const p=new URLSearchParams(h);            // "metric=NAME&period=P"
  const name=p.get("metric"),period=p.get("period");
  const go=()=>{
    const f=(currentFacts||[]).find(x=>x.metric===name&&x.has_data)||(currentFacts||[]).find(x=>x.has_data);
    if(!f){nav("dashboard",{fromRoute:true});return;}
    nav("dashboard",{fromRoute:true});const i=shownFacts.indexOf(f);
    if(i>=0)openDetail(i,{fromRoute:true});else{searchQuery="";catFilter="";$("search").value="";renderCards();openDetail(shownFacts.indexOf(f),{fromRoute:true});}
  };
  const sel=$("period-select");
  if(period&&sel&&sel.value!==period&&[...sel.options].some(o=>o.value===period)){sel.value=period;loadFacts().then(go);}
  else go();
}

/* ---- Anomaly root-cause drill-down (v5.3) ---- */
async function loadRootCause(){
  if(!detailFact)return;
  const box=$("d-rootcause");box.style.display="";box.innerHTML='<div class="an-empty">Analysing what moved…</div>';
  try{
    const rc=await api(`/insights/root-cause?metric=${encodeURIComponent(detailFact.metric)}&period=${encodeURIComponent(currentPeriod)}`);
    renderRootCause(rc);
  }catch(e){box.innerHTML=`<div class="an-empty">${esc(errMsg(e))}</div>`;}
}
function renderRootCause(rc){
  const box=$("d-rootcause"),unit=rc.unit;
  let z="";
  if(rc.z_score!=null){
    const a=Math.abs(rc.z_score),cls=a>=2?"hi":a>=1?"mid":"lo";
    z=`<span class="rc-z ${cls}">${rc.z_score>0?"+":""}${rc.z_score}σ vs baseline${rc.is_anomaly?" · anomaly":""}</span>`;
  }
  let bars="";
  if(rc.pvm&&rc.pvm.length){
    const max=Math.max(...rc.pvm.map(c=>Math.abs(c.impact)))||1;
    bars=`<div class="rc-sec-label">Price / Volume / Mix of the swing</div>`+rc.pvm.map(c=>{
      const w=Math.round(100*Math.abs(c.impact)/max),cls=c.impact>=0?"pos":"neg";
      return `<div class="rc-bar"><div class="rc-bar-top"><span>${esc(c.component)}</span><span>${fmt(c.impact,unit)} · ${c.share_pct}%</span></div>
        <div class="rc-track"><div class="rc-fill ${cls}" style="width:${w}%"></div></div></div>`;
    }).join("");
  }
  let trend="";
  if(rc.trend)trend=`<div class="rc-drivers" style="margin-top:10px">Trend: <b>${rc.trend.months} consecutive months ${esc(rc.trend.direction)}</b></div>`;
  let drivers="";
  if(rc.drivers&&rc.drivers.length)
    drivers=`<div class="rc-sec-label">Moved with</div><div class="rc-drivers">`+rc.drivers.map(d=>`<b>${esc(d.metric)}</b> (r=${d.r})`).join(" · ")+`</div>`;
  box.innerHTML=`<section class="rc-section">
    <div class="rc-head"><span class="rc-title">What stands out: ${esc(rc.primary_factor||"")}</span>${z}</div>
    ${bars}${trend}${drivers}
    <div style="margin-top:12px"><button class="btn sm write-only" id="d-rc-narr-btn" onclick="rootCauseNarrative()">Explain (AI)</button></div>
    <div id="d-rc-narr" style="margin-top:10px"></div></section>`;
}
async function rootCauseNarrative(){
  if(!detailFact)return;
  const btn=$("d-rc-narr-btn"),t=btn.textContent;btn.disabled=true;btn.textContent="Thinking…";
  try{
    const r=await api("/insights/root-cause/narrative",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({metric:detailFact.metric,period:currentPeriod})});
    $("d-rc-narr").innerHTML=`<div class="narr">${esc(r.narrative)}</div>`;
  }catch(e){toast("Explanation unavailable: "+errMsg(e));}
  finally{btn.disabled=false;btn.textContent=t;}
}

/* ---- Board pack export (v5.1) ---- */
async function exportBoardPack(){
  $("export-menu").classList.remove("open");
  if(!currentPeriod){toast("Import data first");return;}
  const btn=$("export-pack-btn");if(btn)btn.disabled=true;
  try{
    // Fetch with auth headers (a plain new-tab URL wouldn't carry the bearer),
    // then open the returned HTML from a blob so it prints/saves cleanly.
    const headers={};
    headers["X-Closebrief-Client"]="1";
    if(demoSession)headers["X-Closebrief-Demo"]="1";
    if(activeWorkspaceId!=null)headers["X-Workspace-Id"]=String(activeWorkspaceId);
    const r=await fetch(`/board-pack?period=${encodeURIComponent(currentPeriod)}`,{headers});
    if(!r.ok){let d=r.statusText;try{d=(await r.json()).detail||d;}catch{}throw new Error(d);}
    const url=URL.createObjectURL(new Blob([await r.text()],{type:"text/html"}));
    const win=window.open(url,"_blank");
    if(!win)toast("Allow pop-ups to open the board pack");
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  }catch(e){toast("Export failed: "+errMsg(e));}
  finally{if(btn)btn.disabled=false;}
}

/* ---------- secondary screen states ---------- */
const screenLoads=new Map();
// Pass {writeOnly:true} for actions that change data, so read-only people never see them.
function screenState(title,body,action,label,kind="empty",{writeOnly=false}={}){
  return `<div class="screen-state ${esc(kind)}" role="${kind==="error"?"alert":"status"}"><h2>${esc(title)}</h2><p>${esc(body)}</p>${action?`<button class="btn primary${writeOnly?" write-only":""}" onclick="${esc(action)}">${esc(label)}</button>`:""}</div>`;
}
function screenRow(html,cols){return cols?`<tr><td colspan="${esc(cols)}">${html}</td></tr>`:html;}
function screenLoading(id,message,cols=0,retry=""){
  const el=$(id),previous=screenLoads.get(id);if(previous)clearTimeout(previous.timer);
  const state={};screenLoads.set(id,state);
  el.innerHTML=screenRow(`<div class="screen-state" role="status"><div class="sk sk-line" aria-hidden="true"></div><p>${esc(message)}</p><p class="screen-wait" hidden>Still working — this is taking longer than usual.</p></div>`,cols);
  el.setAttribute("aria-busy","true");
  state.timer=setTimeout(()=>{if(screenLoads.get(id)===state){
    if(retry)el.innerHTML=screenRow(screenState("Still loading — the server may be waking up.","",retry,"Retry"),cols);
    else{const line=el.querySelector(".screen-wait");if(line)line.hidden=false;}
  }},retry?15000:4000);
  return ()=>{if(screenLoads.get(id)!==state)return false;clearTimeout(state.timer);el.removeAttribute("aria-busy");return true;};
}
function screenError(e,retry){
  const m=(e&&e.message)||"";
  const reason=/403|forbidden|admin|not allowed|insufficient.*role/i.test(m)?"You need admin access to see this."
    :/401|session expired|unauthori[sz]ed/i.test(m)?"Your session expired. Sign in again, then retry."
    :/fetch|network|offline|connection/i.test(m)?"We couldn't reach Closebrief. Check your connection and try again."
    :/no active dataset/i.test(m)?"There is no active dataset. Import data from the dashboard, then retry."
    :/budget/i.test(m)?"The monthly AI budget has been reached. Ask an admin to raise the limit or wait for the next cycle."
    :"We couldn't load this information. Please try again.";
  return screenState("Couldn't finish loading",reason,retry,"Retry","error");
}

/* ================= ADVANCED ANALYTICS (v5.0) ================= */
let _anMetrics=[], _lastForecast=null, _scnT=null;
function _metricList(){return (currentFacts||[]).filter(f=>f.has_data).slice().sort((a,b)=>Math.abs(b.value??0)-Math.abs(a.value??0)).map(f=>({name:f.metric,unit:f.unit}));}
function _fillMetricSelect(id){
  const sel=$(id);if(!sel)return;const prev=sel.value;
  sel.innerHTML=_anMetrics.length?_anMetrics.map(m=>`<option value="${esc(m.name)}">${esc(m.name)}</option>`).join("")
    :'<option value="">No metrics — import data first</option>';
  if(prev&&_anMetrics.some(m=>m.name===prev))sel.value=prev;
}
// Analyze shows one tool at a time; the list on the left picks it.
let anToolIdx=0;
function anTool(i){
  const tools=[...document.querySelectorAll(".an-tools button")];
  if(tools.length&&!tools.some(b=>+b.dataset.tool===i))i=0;
  anToolIdx=i;
  document.querySelectorAll(".an-tools button").forEach(b=>b.setAttribute("aria-pressed",String(+b.dataset.tool===i)));
  document.querySelectorAll(".an-one>.panel").forEach((p,k)=>p.style.display=k===i?"":"none");
  window.dispatchEvent(new Event("resize"));   // charts in a panel that was hidden size themselves now
}
async function loadAnalytics(){
  anTool(anToolIdx);
  const done=screenLoading("analytics-state","Loading advanced analytics…");$("analytics-tools").style.display="none";
  try{
    // On a deep link, facts may not have arrived from the dashboard yet.
    if(!(currentFacts&&currentFacts.length)&&currentPeriod)currentFacts=await api(`/facts?period=${encodeURIComponent(currentPeriod)}&granularity=${granularity}`);
    if(!done())return;
    _anMetrics=_metricList();_fillMetricSelect("fc-metric");_fillMetricSelect("scn-metric");
    if(!_anMetrics.length){$("analytics-state").innerHTML=currentFacts.length
      ?screenState("No metrics for "+fmtPeriod(currentPeriod),"Choose a period with actual values on the dashboard to forecast results and explore scenarios.","nav('dashboard')","Open the dashboard")
      :screenState("No metrics to analyse yet","Import metrics to forecast results, explore scenarios and compare datasets.","nav('import')","Import data","empty",{writeOnly:true});return;}
    $("analytics-state").innerHTML="";$("analytics-tools").style.display="";
    $("kb-chips").innerHTML=_anMetrics.map((m,i)=>`<span class="fchip" role="button" tabindex="0" onclick="insertMetricToken(${esc(i)})">${esc(m.name)}</span>`).join("");
    if(typeof loadDerivedKpis==="function")loadDerivedKpis();
    onLever();$("scn-out").innerHTML='<div class="an-empty">Pick a metric and move a lever to project.</div>';
  }catch(e){if(done())$("analytics-state").innerHTML=screenError(e,"loadAnalytics()");}
}
/* ---- Forecast ---- */
// Next period plus or minus the backtest's average percentage error.
function fcRange(next,mape,unit){
  if(next==null||mape==null||!isFinite(mape))return "–";
  const d=Math.abs(next)*mape/100;
  return `${fmt(next-d,unit)} – ${fmt(next+d,unit)}`;
}
async function runForecast(){
  const metric=$("fc-metric").value;if(!metric){toast("Pick a metric first");return;}
  const horizon=$("fc-horizon").value||3;
  $("fc-meta").innerHTML="";$("fc-narr").innerHTML="";$("fc-narr-btn").style.display="none";
  const box=$("box-c-forecast");box.innerHTML='<div class="loading">Projecting…</div>';
  try{
    const fc=await api(`/forecast?metric=${encodeURIComponent(metric)}&horizon=${horizon}`);
    _lastForecast=fc;renderForecastChart(fc);
    const thin=(fc.n_history||0)<8;               // too few points for a trustworthy backtest
    const mape=fc.mape==null?"–":(+fc.mape.toFixed(1))+"%";
    const next=fc.projections&&fc.projections[0]?fc.projections[0].value:null;
    $("fc-meta").innerHTML=
      `<div class="stat"><div class="stat-lbl">Next period</div><div class="card-value">${fmt(next,fc.unit)}</div></div>`+
      `<div class="stat" style="--sc:var(--mut)"><div class="stat-lbl" title="Next period plus or minus this method's average error on past months (${esc(mape)})">Likely range</div><div class="card-value">${fcRange(next,fc.mape,fc.unit)}</div>`+
      `${thin?'<div class="psub" style="margin-top:2px">Only '+(fc.n_history||0)+' periods of history, so treat this as a rough guide</div>':""}</div>`;
    $("fc-narr-btn").style.display="";
  }catch(e){if(chartReg["c-forecast"]){chartReg["c-forecast"].destroy();delete chartReg["c-forecast"];}box.innerHTML=`<div class="an-empty">${esc(errMsg(e))}</div>`;}
}
function renderForecastChart(fc){
  ensureCanvas("c-forecast");const box=$("box-c-forecast");
  const hist=fc.history||[],proj=fc.projections||[];
  if(!hist.length&&!proj.length){if(chartReg["c-forecast"]){chartReg["c-forecast"].destroy();delete chartReg["c-forecast"];}box.innerHTML='<div class="an-empty">Not enough history to forecast.</div>';return;}
  const th=chartTheme();
  // Quarterly history projects quarters: "Q4 26", not "26-10".
  const lab=p=>{p=String(p);if(!/^\d{4}-\d{2}$/.test(p))return p.slice(2);
    return fc.cadence==="quarter"?`Q${Math.floor((+p.slice(5,7)-1)/3)+1} ${p.slice(2,4)}`:fmtPeriod(p,"axis");};
  const labels=[...hist.map(h=>h.period),...proj.map(p=>p.period)].map(lab);
  const actual=[...hist.map(h=>h.value),...proj.map(()=>null)];
  const forecast=[...hist.map(()=>null),...proj.map(p=>p.value)];
  if(hist.length&&proj.length)forecast[hist.length-1]=hist[hist.length-1].value;   // connect the dashed line to the last actual
  mkChart("c-forecast",{type:"line",
    data:{labels,datasets:[
      {label:"Actual",data:actual,borderColor:th.accent,borderWidth:2,tension:.3,pointRadius:0,pointHoverRadius:4,spanGaps:false,
        fill:true,backgroundColor:ctx=>{const{chartArea,ctx:c}=ctx.chart;if(!chartArea)return"transparent";
          const g=c.createLinearGradient(0,chartArea.top,0,chartArea.bottom);g.addColorStop(0,th.accent+"33");g.addColorStop(1,th.accent+"03");return g;}},
      {label:"Forecast",data:forecast,borderColor:th.accent,borderWidth:2,borderDash:[5,4],tension:.3,pointRadius:0,pointHoverRadius:4,spanGaps:true}]},
    options:{responsive:true,maintainAspectRatio:false,interaction:{mode:"index",intersect:false},
      plugins:{legend:{display:false},tooltip:tooltipCfg(fc.unit)},
      scales:{y:{grid:{color:th.grid},ticks:{color:th.mut,maxTicksLimit:5,callback:v=>fmt(v,fc.unit)},border:{display:false}},
        x:{grid:{display:false},ticks:{color:th.mut,maxRotation:0,autoSkip:true,maxTicksLimit:8},border:{color:th.grid}}}}});
}
async function forecastNarrative(){
  const metric=$("fc-metric").value;if(!metric)return;
  const horizon=+($("fc-horizon").value||3),btn=$("fc-narr-btn");
  if(btn.disabled)return;
  btn.disabled=true;btn.textContent="Thinking…";
  $("fc-narr").innerHTML='<div class="loading" role="status"><span class="spin"></span> Thinking…</div>';
  try{
    const r=await api("/forecast/narrative",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({metric,horizon})});
    $("fc-narr").innerHTML=`<div class="narr">${esc(r.narrative)}</div>`;
  }catch(e){$("fc-narr").innerHTML=`<div class="an-empty" role="alert">${esc("Narrative unavailable: "+errMsg(e))}</div>`;}
  finally{btn.disabled=false;btn.textContent="Explain this forecast";}
}
/* ---- Scenario (what-if) ---- */
function onLever(){
  for(const k of["price","volume","mix"]){
    const el=$("scn-"+k);if(!el)continue;const v=+el.value,out=$("scn-"+k+"-v");
    out.textContent=(v>0?"+":"")+v+"%";out.className="lever-val"+(v>0?" pos":v<0?" neg":"");
  }
}
function runScenario(){
  const metric=$("scn-metric").value;if(!metric)return;
  clearTimeout(_scnT);
  _scnT=setTimeout(async()=>{
    const body={metric,price_pct:+$("scn-price").value,volume_pct:+$("scn-volume").value,mix_pct:+$("scn-mix").value};
    $("scn-out").innerHTML='<div class="loading" role="status" style="padding:6px 0"><span class="spin"></span> Updating…</div>';
    try{
      const r=await api("/scenario",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const unit=(_anMetrics.find(m=>m.name===metric)||{}).unit;
      const cls=r.impact_abs>0?"pos":r.impact_abs<0?"neg":"",sign=r.impact_abs>0?"+":"";
      $("scn-out").innerHTML=
        `<div class="scn-cell"><span class="k">Base</span><span class="v">${fmt(r.base_value,unit)}</span></div>`+
        `<div class="scn-cell"><span class="k">Projected</span><span class="v ${cls}">${fmt(r.projected_value,unit)}</span></div>`+
        `<div class="scn-cell"><span class="k">Impact</span><span class="v ${cls}">${sign}${fmt(r.impact_abs,unit)}${r.impact_pct!=null?` · ${sign}${(+r.impact_pct.toFixed(1))}%`:""}</span></div>`+
        (r.vs_budget!=null?`<div class="scn-cell"><span class="k">vs Budget</span><span class="v ${r.vs_budget>=0?"pos":"neg"}">${fmt(r.vs_budget,unit)}</span></div>`:"");
    }catch(e){$("scn-out").innerHTML=`<div class="an-empty">${esc(errMsg(e))}</div>`;}
  },120);
}
/* ---- Custom KPI (formula builder) ---- */
function insertMetricToken(i){
  const m=_anMetrics[i];if(!m)return;const inp=$("kb-formula");
  const sep=(inp.value&&!/[\s([+\-*/]$/.test(inp.value))?" ":"";
  inp.value+=sep+"["+m.name+"]";inp.focus();
}
async function createDerivedKpi(){
  const name=$("kb-name").value.trim(),formula=$("kb-formula").value.trim();
  if(!name||!formula){toast("Name and formula are required");return;}
  const btn=$("kb-btn");if(btn.disabled)return;btn.disabled=true;
  try{
    await api("/kpis/derived",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({name,formula,unit:$("kb-unit").value,category:$("kb-cat").value.trim()||"Derived",direction_good:$("kb-dir").value})});
    toast("Created “"+name+"”");
    $("kb-name").value="";$("kb-formula").value="";
    $("kb-unit").value="%";$("kb-cat").value="Derived";$("kb-dir").value="up";
    await loadFacts();                 // recompute pulls the new derived metric onto the board
    _anMetrics=_metricList();_fillMetricSelect("fc-metric");_fillMetricSelect("scn-metric");
    const chips=$("kb-chips");if(chips)chips.innerHTML=_anMetrics.map((m,i)=>`<span class="fchip" role="button" tabindex="0" onclick="insertMetricToken(${i})">${esc(m.name)}</span>`).join("");
    if(typeof loadDerivedKpis==="function")loadDerivedKpis();
  }catch(e){toast("Failed: "+errMsg(e));}
  finally{btn.disabled=false;}
}
/* ---- Collaborative review (detail view) ---- */
// Approval is a separate check from figure verification — see docs/ui-standard.md §3.
const REVIEW_LABELS={none:"Not approved yet",pending:"Not approved yet",approved:"Approved",changes_requested:"Changes requested"};
// Figures check and explanation confidence, as two clearly separate statements.
function narrMeta(f){
  const bits=[];
  if(f.faithfulness==="passed")bits.push("Numbers match the data");
  else if(f.faithfulness==="unchecked"&&f.narrative)bits.push("Figures changed since this was written");
  else if(f.faithfulness==="failed")bits.push("A number doesn't match the data");
  if(f.confidence)bits.push(`Reason: ${{high:"strong",medium:"partial",low:"not given"}[String(f.confidence).toLowerCase()]||"not given"}`);
  if(f.edited)bits.push("edited by analyst");
  return bits.join(" · ");
}
function renderReviewStrip(f){
  const approve=$("d-approve");if(approve)approve.style.display=f&&f.review_status==="approved"?"none":"";
  const readonly=$("d-readonly-approval");
  if(readonly){
    readonly.style.display=canReview()?"none":"";
    readonly.innerHTML=canReview()?"":`<button class="btn sm" disabled>Approve</button><p>${demoSession?`<a href="#signup" onclick="event.preventDefault();exitDemo(true)">Sign up to approve commentary</a>`:"Only analysts and admins can approve"}</p>`;
  }
  const strip=$("d-rev-strip");if(!strip)return;
  if(!f||!f.report_id){strip.style.display="none";$("d-versions").style.display="none";return;}
  strip.style.display="";
  const st=f.review_status||"none",badge=$("d-rev-badge");
  badge.className="rev-badge "+st;
  badge.textContent=REVIEW_LABELS[st]||REVIEW_LABELS.none;
  const cn=$("d-change-note");
  if(cn){const show=st==="changes_requested"&&f.change_note;cn.style.display=show?"":"none";cn.textContent=show?`Requested change: ${f.change_note}`:"";}
  const vb=$("d-versions");vb.style.display="none";vb.innerHTML="";$("d-ver-btn").textContent="History";
}
async function reviewReport(status){
  if(!detailFact||!detailFact.report_id)return;
  let note=null;
  if(status==="changes_requested"){
    note=await modalInput("Request changes",{label:"What should change?",textarea:true,required:true,
      placeholder:"e.g. say the R&D overspend is timing only; drop the last sentence",okLabel:"Request changes"});
    if(note==null)return;
  }else if(status==="approved"&&detailFact.faithfulness==="failed"){
    // A number that doesn't match the data is approved only with a reason, which goes in the log.
    note=await modalInput("Approve with a number that doesn't match?",{label:"A number in this draft doesn't match the computed figures. Why is it right?",textarea:true,required:true,
      placeholder:"e.g. the $2.1M is from the signed contract, not this dataset",okLabel:"Approve with note"});
    if(note==null)return;
  }
  try{
    await api(`/reports/${detailFact.report_id}/review`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({status,note})});
    if(note&&status==="changes_requested")await api("/feedback",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({report_id:detailFact.report_id,action:"rejected",reason:note})}).catch(()=>null);
    detailFact.review_status=status;detailFact.change_note=note||detailFact.change_note;renderReviewStrip(detailFact);
    boardPackFor=null;   // the pack carries approved commentary: rebuild it next time it's opened
    const cf=(currentFacts||[]).find(x=>x.report_id===detailFact.report_id);if(cf)cf.review_status=status;
    toast(status==="approved"?"Commentary approved":"Changes requested");
    if(closeMonths[currentPeriod]){
      const s=closeProgress(currentFacts,closeShared.has(currentPeriod));
      Object.assign(closeMonths[currentPeriod],{approved:s.approved,drafted:s.drafted,progress:s.progress,status:s.status});
    }
    overviewFor=null;renderMonthHead();renderCards();renderCloses();loadCloseMeta();
  }catch(e){toast("Failed: "+errMsg(e));}
}
async function toggleVersions(){
  const box=$("d-versions");
  if(box.style.display!=="none"){box.style.display="none";$("d-ver-btn").textContent="History";return;}
  if(!detailFact||!detailFact.report_id)return;
  const fact=detailFact,reportId=fact.report_id;
  box.style.display="";$("d-ver-btn").textContent="Hide history";box.innerHTML='<div class="an-empty">Loading…</div>';
  try{
    const vers=await api(`/reports/${reportId}/versions`);
    if(detailFact!==fact)return;
    if(!vers.length){box.innerHTML='<div class="an-empty">No prior versions — edits to the narrative create new versions.</div>';return;}
    const latest=Math.max(...vers.map(v=>v.version));
    box.onclick=async e=>{
      const btn=e.target.closest("button[data-version]");
      if(!btn||btn.disabled||!canReview()||closeLocked()||!detailFact||detailFact.report_id!==reportId)return;
      const v=vers.find(v=>v.version===+btn.dataset.version);if(!v)return;
      btn.disabled=true;
      try{await editNarr(reportId,v.narrative);}finally{btn.disabled=false;}
    };
    box.innerHTML=vers.map(v=>{
      // diff is an array of unified-diff lines (never a string).
      const lines=Array.isArray(v.diff)?v.diff:(v.diff?String(v.diff).split("\n"):[]);
      const diff=lines.length?`<div class="ver-diff">${lines.map(l=>{const e=esc(l);
        return /^\+/.test(l)&&!/^\+\+\+/.test(l)?`<span class="add">${e}</span>`:/^-/.test(l)&&!/^---/.test(l)?`<span class="del">${e}</span>`:e;}).join("\n")}</div>`:"";
      const restore=v.version<latest&&canReview()&&!closeLocked()?`<button class="btn sm write-only" data-version="${esc(v.version)}">Restore this version</button>`:"";
      return `<div class="ver-item"><div class="ver-head">v${v.version}${v.editor_email?` · ${esc(v.editor_email)}`:""}<span class="when">${esc(v.created_at||"")}</span></div>${diff}${restore}</div>`;
    }).join("");
  }catch(e){if(detailFact===fact)box.innerHTML=`<div class="an-empty">${esc(errMsg(e))}</div>`;}
}

function paintScaleBanner(id){
    {const sb=$(id),ds=activeDatasetObj;
      if(sb){const bad=scaleMismatch(ds);sb.style.display=bad?"":"none";
        if(bad){const to=/million|\$m/i.test(ds.name)?1000000:1000;
          sb.innerHTML=`${warnIcon()}<span><b>These amounts may be ${to===1000?"1,000":"1,000,000"}× too small.</b> The dataset says "${esc(to===1000?"thousands":"millions")}" but its amounts are stored as entered, so $947,565 thousand reads as $948K. Board packs, exports and approvals are paused until someone confirms the units.</span>`
            +(canReview()?` <button class="btn sm" onclick="setAmountScale(${ds.id},${to})">Set to ${to===1000?"thousands":"millions"}</button> <button class="btn sm ghost" onclick="setAmountScale(${ds.id},1)">They're already real amounts</button>`:"");}}}
}
// A manager approves from a link (no account): it opens this close's drafts only, for 7 days.
async function revokeApprovalLinks(){
  if(!currentPeriod||granularity!=="month")return;
  if(!await modalConfirm("Revoke approval links?",`Every approval link already sent for ${fmtPeriodTitle(currentPeriod)} stops working. You can send a new one afterwards.`,{okLabel:"Revoke",danger:true}))return;
  try{await api("/close/approval-link/revoke",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({period:currentPeriod})});
    toast("Approval links revoked");}catch(e){toast("Couldn't revoke: "+errMsg(e));}
}
async function approvalLink(){
  if(!currentPeriod||granularity!=="month"){toast(`Open a ${cadenceUnit()} close to share it for approval`);return;}
  const btn=$("digest-approval");if(btn.disabled)return;
  const label=btn.textContent;btn.disabled=true;btn.textContent="Working…";
  try{
    const r=await api("/close/approval-link",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({period:currentPeriod})});
    let copied=false;
    try{await navigator.clipboard.writeText(r.url);copied=true;}catch{}
    await _openModalRaw({title:"Approval link",okLabel:"Done",getValue:()=>true,
      body:`<p style="margin:0 0 8px;font-size:14px">Send this to whoever approves ${esc(fmtPeriodTitle(currentPeriod))}. They can read the drafts and approve or request changes, for ${r.days} days, without an account. ${copied?"Copied to your clipboard.":"Select and copy the link below (clipboard access was blocked)."}</p><input class="modal-field" readonly value="${esc(r.url)}" onclick="this.select()">`});
  }catch(e){toast("Couldn't make the link: "+errMsg(e));}
  finally{btn.disabled=false;btn.textContent=label;}
}
// Advanced tools (Analyze, correlations) are hidden until the analyst asks for them.
function setAdvanced(on){
  document.body.classList.toggle("advanced",!!on);
  try{localStorage.setItem("cb_advanced",on?"1":"0");}catch{}
  const t=$("adv-toggle");if(t)t.checked=!!on;
}
(function(){let on=false;try{on=localStorage.getItem("cb_advanced")==="1";}catch{}
  if(document.body)setAdvanced(on);else document.addEventListener("DOMContentLoaded",()=>setAdvanced(on));})();
/* ---------- privacy and data: hidden words, export, delete ---------- */
async function loadPrivacy(){
  try{const r=await api("/workspace/privacy");$("pv-terms").value=(r.hidden_terms||[]).join("\n");}
  catch(e){$("pv-terms").value="";toast("Couldn't load privacy settings: "+errMsg(e));}
  try{const st=await api("/workspace/style");$("hs-fav").checked=!!st.favourable_wording;$("hs-fwd").checked=st.forward_looking!==false;
    $("hs-max").value=String(st.max_sentences||3);$("hs-instr").value=st.instruction||"";
    if($("brand-name"))$("brand-name").value=st.brand_name||"";
    if($("brand-accent"))$("brand-accent").value=st.brand_accent||"";
    if($("brand-logo-url"))$("brand-logo-url").value=st.brand_logo_url||"";
    if($("brand-footer"))$("brand-footer").value=st.brand_footer||"";
    if(typeof paintBrandPreview==="function")paintBrandPreview();}
  catch(e){toast("Couldn't load house style: "+errMsg(e));}
}
async function saveStyle(){
  try{await api("/workspace/style",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({
    favourable_wording:$("hs-fav").checked,forward_looking:$("hs-fwd").checked,max_sentences:+$("hs-max").value,instruction:$("hs-instr").value,
    brand_name:$("brand-name")?$("brand-name").value:"",brand_accent:$("brand-accent")?$("brand-accent").value:"",
    brand_logo_url:$("brand-logo-url")?$("brand-logo-url").value:"",brand_footer:$("brand-footer")?$("brand-footer").value:""})});
    boardPackFor=null;
    toast("House style & branding saved.");}
  catch(e){toast("Couldn't save: "+errMsg(e));}
}
async function requestExplainLink(metric){
  if(!metric||!currentPeriod||granularity!=="month"){toast(`Open a ${cadenceUnit()} close KPI first`);return;}
  const vTxt=detailFact&&(deltaText(detailFact,"budget")||deltaText(detailFact,"mom"))||"";
  const defQ=vTxt?`Why did ${metric} move ${vTxt} in ${fmtPeriod(currentPeriod,"long")}?`:"";
  const q=await modalInput("Ask stakeholder for context",{label:`Question for ${metric} (${fmtPeriodTitle(currentPeriod)}):`,value:defQ,placeholder:"e.g. Why did this jump vs plan?",okLabel:"Create 7-day link"});
  if(q===null)return;
  try{
    const res=await api("/close/explain-link",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({metric,period:currentPeriod,question:q})});
    _openModalRaw({title:"Stakeholder explanation link",okLabel:"Copy link",
      body:`<div style="font-size:14px;line-height:1.6;color:var(--text-2)">
        <p style="margin-bottom:10px">Send this 7-day accountless link to the owner of <b>${esc(metric)}</b>. Their reply saves straight into the Context Library for this close.</p>
        <input class="modal-field" id="explain-url" value="${esc(res.url)}" readonly aria-label="Explanation link" onclick="this.select()">
      </div>`,
      getValue:()=>{const el=$("explain-url");if(el)el.select();if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(res.url).then(()=>toast("7-day explanation link copied")).catch(()=>toast("Couldn't copy automatically — select the link to copy it"));}else{toast("Clipboard unavailable — select the link to copy it");}return true;}});
  }catch(e){toast("Couldn't create link: "+errMsg(e));}
}
async function savePrivacy(){
  const terms=$("pv-terms").value.split(/[\n,]/).map(s=>s.trim()).filter(Boolean);
  try{const r=await api("/workspace/privacy",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({hidden_terms:terms})});
    $("pv-terms").value=r.hidden_terms.join("\n");toast(r.hidden_terms.length?`${plural(r.hidden_terms.length,"word")} hidden from the AI`:"No words hidden");}
  catch(e){toast("Couldn't save: "+errMsg(e));}
}
async function exportWorkspace(){
  try{
    const r=await api("/workspace/export",{raw:true});
    const cd=r.headers.get("Content-Disposition")||"",m=/filename="([^"]+)"/.exec(cd);
    const url=URL.createObjectURL(await r.blob()),a=document.createElement("a");
    a.href=url;a.download=m?m[1]:"closebrief-export.json";document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);toast("Export downloaded");
  }catch(e){toast("Couldn't export: "+errMsg(e));}
}
async function deleteAllData(){
  const typed=await modalInput("Delete all data in this workspace",{label:"Every dataset, figure, commentary, note, linked source and upload is deleted. This can't be undone. Export first if you want a copy. Type DELETE to confirm.",okLabel:"Delete everything",required:true});
  if(typed!=="DELETE"){if(typed!=null)toast("Not deleted: type DELETE in capitals");return;}
  try{const r=await api("/workspace/data",{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({confirm:"DELETE"})});
    toast(`Deleted ${plural(r.datasets_deleted,"dataset")}`);await loadDatasets();await loadPeriods();nav("datahub");}
  catch(e){toast("Couldn't delete: "+errMsg(e));}
}
async function loadNotifications(){
  const done=screenLoading("nt-list","Loading notification channels…");const schedules=loadSchedules();
  try{
    const cfgs=await api("/notifications/configs");if(!done())return;
    const icon={email:ICON_PATHS.mail,slack:ICON_PATHS.chat,webhook:ICON_PATHS.link};
    $("nt-list").innerHTML=cfgs.length?cfgs.map(c=>{
      const cf=c.config||{},target=cf.recipients?cf.recipients.join(", "):(cf.webhook_url||cf.url||"—");
      const events=(cf.events||["all"]).join(", ");
      return`<div class="card" style="margin-top:12px;flex-direction:row;align-items:center;gap:14px">
        <span class="nt-ic"><svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icon[c.channel]||ICON_PATHS.bell}</svg></span>
        <div style="flex:1;min-width:0">
          <b style="text-transform:capitalize">${esc(c.channel)}</b>
          <div style="font-size:12px;color:var(--mut);word-break:break-all">${esc(target)}</div>
          <div style="font-size:12px;color:var(--mut2);margin-top:2px">Events: ${esc(events)}</div>
        </div>
        <label style="font-size:12px;color:var(--ink3);font-weight:600;display:flex;align-items:center;gap:6px">
          <input type="checkbox" ${c.enabled?"checked":""} onchange="ntToggle(${esc(c.id)},this.checked)"> Enabled</label>
        <button class="write-only btn sm" onclick="ntTest(${esc(c.id)},this)">Send test</button>
        <button class="write-only ico" title="Delete channel" aria-label="Delete channel" onclick="ntDelete(${esc(c.id)})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:14px;height:14px">${ICON_PATHS.trash}</svg></button>
      </div>`;
    }).join(""):screenState("No notification channels yet","Send digests and anomaly alerts to email, Slack or a webhook.",$("nt-form").hidden?"$('nt-form').hidden=false;loadNotifications();$('nt-target').focus()":"","Add a channel","empty",{writeOnly:true});
  }catch(e){if(done())$("nt-list").innerHTML=screenError(e,"loadNotifications()");}
  await schedules;
}
/* ---------- schedules (Phase 2+4) ---------- */
function schKindFields(){const k=$("sch-kind").value;$("sch-topn-wrap").style.display=k==="digest"?"":"none";$("sch-recip-wrap").style.display=k==="board_pack"?"":"none";}
const CADENCE_LABEL={daily:"Daily",weekly:"Weekly",monthly:"Monthly"};
async function loadSchedules(){
  const done=screenLoading("sch-list","Loading schedules…");
  let jobs;try{jobs=await api("/schedules");}catch(e){if(done())$("sch-list").innerHTML=screenError(e,"loadSchedules()");return;}
  if(!done())return;
  const kindLabel={digest:"Scheduled digest",anomaly_scan:"Anomaly scan",board_pack:"Board pack email"};
  $("sch-list").innerHTML=jobs.length?jobs.map(j=>`
    <div class="card" style="margin-top:12px;flex-direction:row;align-items:center;gap:14px">
      <span class="nt-ic"><svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${j.kind==="digest"?'<path d="M4 4h16v16H4z"/><path d="M8 9h8M8 13h8M8 17h5"/>':'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>'}</svg></span>
      <div style="flex:1;min-width:0">
        <b>${esc(kindLabel[j.kind]||j.kind)}</b>
        <div style="font-size:12px;color:var(--mut)">${esc(CADENCE_LABEL[j.cadence]||j.cadence)}${j.kind==="digest"&&j.config&&j.config.top_n?` · top ${esc(j.config.top_n)}`:""}${j.next_run_at?` · next ${esc(fmtDate(j.next_run_at))}`:""}</div>
        ${j.last_status?`<div style="font-size:12px;margin-top:2px;color:${j.last_status==="error"?"var(--red)":j.last_status==="ok"?"var(--green)":"var(--mut2)"}">last run: ${esc(j.last_status)}${j.fail_count?` · ${esc(j.fail_count)} consecutive failures`:""}${j.last_status==="error"&&j.last_error?` — ${esc("The scheduled run failed. Check the channel and job configuration before the next run.")}`:""}</div>`:""}
      </div>
      <label style="font-size:12px;color:var(--ink3);font-weight:600;display:flex;align-items:center;gap:6px">
        <input type="checkbox" ${j.enabled?"checked":""} onchange="schToggle(${esc(j.id)},this.checked)"> Enabled</label>
      <button class="write-only ico" title="Delete schedule" aria-label="Delete schedule" onclick="schDelete(${esc(j.id)})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:14px;height:14px">${ICON_PATHS.trash}</svg></button>
    </div>`).join(""):screenState("No schedules yet","Schedule digests, anomaly scans or board pack emails to run automatically.",$("sch-form").hidden?"$('sch-form').hidden=false;loadSchedules();$('sch-kind').focus()":"","Add a schedule","empty",{writeOnly:true});
}
async function schCreate(){
  const kind=$("sch-kind").value,cadence=$("sch-cadence").value;
  const body={kind,cadence};
  if(kind==="digest")body.top_n=Math.max(1,Math.min(20,parseInt($("sch-topn").value)||5));
  if(kind==="board_pack"){
    body.recipients=($("sch-recip").value||"").split(",").map(s=>s.trim()).filter(Boolean);
    if(!body.recipients.length){toast("Add at least one recipient email");return;}
  }
  try{await api("/schedules",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    toast("Schedule added");loadSchedules();
    let seen=false;try{seen=localStorage.getItem("cb-sched-hint")==="1";}catch{}
    if(!seen){try{localStorage.setItem("cb-sched-hint","1");}catch{}
    _openModalRaw({title:"One more step to activate scheduling",okLabel:"Got it",
      body:`<div style="font-size:14px;line-height:1.6;color:var(--ink2)">
        <p style="margin-bottom:10px">Schedules run when an external cron calls Closebrief. Render's free tier has no built-in cron, so:</p>
        <ol style="margin:0 0 4px 18px;display:flex;flex-direction:column;gap:7px">
          <li>Set a <b>SCHEDULER_TOKEN</b> env var in Render (any long random secret).</li>
          <li>At <b>cron-job.org</b> (free), add a job that POSTs to <code>${esc(location.origin)}/internal/scheduler/tick</code> with header <code>X-Scheduler-Token: &lt;your token&gt;</code>, every hour.</li>
        </ol></div>`,getValue:()=>true});}
  }catch(e){toast(e.message);}
}
async function schToggle(id,enabled){try{await api(`/schedules/${id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({enabled})});}catch(e){toast(e.message);loadSchedules();}}
async function schDelete(id){if(!await modalConfirm("Delete schedule","Remove this scheduled job?",{okLabel:"Delete"}))return;try{await api(`/schedules/${id}`,{method:"DELETE"});toast("Deleted");loadSchedules();}catch(e){toast(e.message);}}
async function ntCreate(){
  const channel=$("nt-channel").value,raw=$("nt-target").value.trim();
  if(!raw){toast("Enter a target (recipients or URL)");return;}
  const events=$("nt-events").value.split(",");
  let config={events};
  if(channel==="email")config.recipients=raw.split(",").map(s=>s.trim()).filter(Boolean);
  else if(channel==="slack")config.webhook_url=raw;
  else config.url=raw;
  try{await api("/notifications/configs",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({channel,config})});
    $("nt-target").value="";toast("Channel added");loadNotifications();
  }catch(e){toast(e.message);}
}
async function ntToggle(id,enabled){try{await api(`/notifications/${id}`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({enabled})});}catch(e){toast(e.message);}}
async function ntDelete(id){if(!await modalConfirm("Delete channel","Remove this notification channel?",{okLabel:"Delete"}))return;try{await api(`/notifications/${id}`,{method:"DELETE"});toast("Deleted");loadNotifications();}catch(e){toast(e.message);}}
async function ntTest(id,btn){btn.disabled=true;btn.textContent="Sending…";
  try{await api(`/notifications/test/${id}`,{method:"POST"});toast("Test sent");}
  catch(e){toast(e.message||"Test failed");}
  finally{btn.disabled=false;btn.textContent="Send test";}
}
function inviteUser(){
  const url=location.origin;
  _openModalRaw({title:"Share the sign-in link",okLabel:"Copy link",
    body:`<div style="font-size:14px;line-height:1.6;color:var(--text-2)">
      <p style="margin-bottom:10px">Anyone with this link can sign in and get their own private workspace. They can't see your data, and you can't see theirs.</p>
      <div style="display:flex;gap:8px;margin-bottom:12px"><input class="modal-field" id="invite-url" value="${esc(url)}" readonly aria-label="Sign-in link"></div>
      <p style="color:var(--text-3);font-size:13px">New accounts start as <b>analyst</b>. Once they've signed in they appear in this table, where you can change their role.</p>
    </div>`,
    getValue:()=>{const el=$("invite-url");el.select();try{navigator.clipboard.writeText(el.value);}catch{}toast("Invite link copied");return true;}});
}
async function loadAdmin(){
  const done=screenLoading("admin-rows","Loading user management…",4);
  try{
    const users=await api("/admin/users");if(!done())return;
    $("admin-rows").innerHTML=users.map(u=>`<tr>
      <td><b>${esc(u.email)}</b></td>
      <td style="color:var(--mut2);font-family:ui-monospace,Menlo,monospace;font-size:12px">${esc(u.user_id).slice(0,18)}…</td>
      <td><select class="write-only" aria-label="Role for ${esc(u.email)}" data-uid="${esc(u.user_id)}" onchange="setUserRole(this.dataset.uid,this.value)">
        ${["analyst","executive","admin"].map(r=>`<option ${u.role===r?"selected":""}>${r}</option>`).join("")}</select></td>
      <td style="color:var(--mut);white-space:nowrap">${esc(fmtDate(u.created_at))}</td></tr>`).join("")
      ||screenRow(screenState("No users yet","People who sign in appear here so you can manage their role.","inviteUser()","Share the sign-in link","empty",{writeOnly:true}),4);
  }catch(e){if(done())$("admin-rows").innerHTML=screenRow(screenError(e,"loadAdmin()"),4);}
}
async function setUserRole(uid,role){
  try{await api(`/admin/users/${uid}/role?role=${role}`,{method:"PUT"});toast("Role updated");}
  catch(e){toast(e.message);loadAdmin();}
}

/* ---------- datasets ---------- */
const DOMAIN_LABEL={fpa:"FP&A",marketing:"Marketing",ops:"Ops"};
let activeDatasetObj=null, activeDomain=null;
function datasetCaption(ds){return ds.import_pending?"Import not finished · open Data and imports or delete it":plural(ds.metric_count||0,"KPI")+" · imported "+fmtDate(ds.created_at);}
async function loadDatasets(withCards=false){
  let d;
  if(withCards){
    const requested=activeDatasetId,unit=granularity;
    const route=parseRoute(location.hash);
    const query=new URLSearchParams({granularity});
    if(route?.period)query.set("period",route.period);
    try{d=await api("/dashboard/start?"+query);}
    catch(error){
      // During a rollout an older server may not have this endpoint. Retain
      // the existing failure state for a slow or unavailable facts query.
      if(error.status!==404 && !(error.status>=500))throw error;
    }
    if(requested!==activeDatasetId||unit!==granularity)return null;
  }
  if(!d)d=await api("/datasets");
  activeDatasetId=d.active_id;
  try{localStorage.setItem("cb-ds",String(activeDatasetId??""));}catch{}
  datasetsCache=d.datasets;                       // for id -> name lookups (no strings in onclick)
  const active=d.datasets.find(x=>x.is_active);
  activeDatasetObj=active||null;
  displayCurrency=(active&&active.currency)||d.currency||"USD";
  // The active domain drives funnel rendering (marketing defines an ordered funnel).
  try{activeDomain=d.domain_info??await api("/domain");}catch{activeDomain=null;}
  $("ws-name").textContent=active?datasetDisplayName(active.name):"No dataset";
  const rows=d.datasets.map(ds=>`
    <div class="ws-item${ds.is_active?" is-active":""}">
      <button class="ws-choice" ${ds.is_active?'aria-current="true"':""} onclick="activateDataset(${esc(ds.id)})">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="${ds.is_active?'var(--accent)':'var(--mut2)'}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="m7 14 4-4 3 3 5-5"/></svg>
      <span class="ws-info"><b>${esc(datasetDisplayName(ds.name))}</b><span>${esc(datasetCaption(ds))}</span></span></button>
      <span class="ws-kebab write-only">
        <button aria-label="Options for ${esc(datasetDisplayName(ds.name))}" aria-haspopup="true" aria-expanded="false" aria-controls="kmenu-${ds.id}" onclick="toggleKebab(event,${ds.id})">⋯</button>
        <div class="ws-kmenu" id="kmenu-${ds.id}">
          <button class="write-only" onclick="event.stopPropagation();renameDataset(${ds.id})">Rename</button>
          <button class="write-only" onclick="event.stopPropagation();setDatasetCurrency(${ds.id})">Currency (${esc(ds.currency||"USD")})</button>
          <button class="write-only" onclick="event.stopPropagation();setAmountScale(${ds.id})">Amounts are in (${esc(SCALE_NAMES[ds.amount_scale||1]||"units")})</button>
          <button class="write-only" onclick="event.stopPropagation();setFiscalYear(${ds.id})">Fiscal year starts (${esc(MONTHS[(ds.fiscal_year_start||1)-1].slice(0,3))})</button>
          <button class="write-only" onclick="event.stopPropagation();setReasonThreshold(${ds.id})">Needs a reason above (${esc(String(ds.reason_threshold_pct??10))}%${ds.reason_threshold_abs?` and ${esc(fmt(ds.reason_threshold_abs,"USD",ds.currency))}`:""})</button>
          <button class="write-only danger" onclick="event.stopPropagation();deleteDataset(${ds.id})">Delete</button>
        </div>
      </span>
    </div>`).join("")||'<div class="ws-item">No datasets</div>';
  $("ws-menu").innerHTML=`<div class="ws-heading">Datasets</div>${rows}<button class="ws-newbtn write-only" onclick="closeDatasetMenu();requestImportView('datahub')">+ Import new dataset</button>`;
  return d;
}
function dsName(id){const d=(datasetsCache||[]).find(x=>x.id===id);return d?datasetDisplayName(d.name):"this dataset";}
function toggleKebab(e,id){e.stopPropagation();
  document.querySelectorAll(".ws-kmenu").forEach(m=>{if(m.id!=="kmenu-"+id)m.classList.remove("open");});
  const open=$("kmenu-"+id).classList.toggle("open");
  document.querySelectorAll(".ws-kebab>button").forEach(b=>b.setAttribute("aria-expanded",String(open&&b.getAttribute("aria-controls")==="kmenu-"+id)));
  if(open){
    const menu=$("kmenu-"+id);
    menu.querySelector("button")?.focus({preventScroll:true});
    menu.scrollIntoView({block:"nearest"});
  }
}
const SCALE_NAMES={1:"units",1000:"thousands",1000000:"millions"};
// "$ thousands" in the name but amounts stored as entered: the figures read 1,000x too small.
function scaleMismatch(ds){return !!ds&&(ds.amount_scale||1)===1&&!ds.units_confirmed&&/thousand|\$ ?000|\(000s?\)|\bmillion|\$m\b/i.test(ds.name||"");}
async function setAmountScale(id,preset){
  const ds=(datasetsCache||[]).find(x=>x.id===id)||{};
  const pick=preset||await _openModalRaw({title:"Amounts are in",okLabel:"Apply",
    body:`<p style="margin:0 0 10px;font-size:14px">If the file reported "$ in thousands", choose Thousands: every currency KPI is multiplied so it reads $947.6M, not $948K. Percentages and counts are left alone. Drafts written with the old figures are sent back for review.</p>
      <select class="modal-field">${[1,1000,1000000].map(v=>`<option value="${v}"${(ds.amount_scale||1)===v?" selected":""}>${SCALE_NAMES[v][0].toUpperCase()+SCALE_NAMES[v].slice(1)}</option>`).join("")}</select>`,
    getValue:()=>+$("modal-body").querySelector("select").value});
  if(!pick||(pick===(ds.amount_scale||1)&&!scaleMismatch(ds)))return;   // same answer still confirms a mismatch
  try{await api(`/datasets/${id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({amount_scale:pick})});
    toast(pick===(ds.amount_scale||1)?`Units confirmed: amounts are ${SCALE_NAMES[pick]==="units"?"real amounts":"in "+SCALE_NAMES[pick]}.`:`Amounts now in ${SCALE_NAMES[pick]}. Redraft the commentary to use the new figures.`);await loadDatasets();await loadPeriods();}
  catch(e){toast("Couldn't change it: "+errMsg(e));}
}
async function renameDataset(id){
  const cur=(datasetsCache.find(d=>d.id===id)||{}).name||"";
  const name=await modalInput("Rename dataset",{label:"Dataset name",value:cur,okLabel:"Rename",required:true});
  if(name==null||name===cur)return;
  try{await api(`/datasets/${id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({name})});toast("Renamed");await loadDatasets();}
  catch(e){toast(e.message);}
}
function currencyOptions(selected){
  return CURRENCIES.map(([c,m,name])=>`<option value="${c}" ${c===selected?"selected":""}>${esc(name)} (${esc(m.trim())})</option>`).join("");
}
async function setFiscalYear(id){
  const ds=(datasetsCache||[]).find(d=>d.id===id)||{},cur=ds.fiscal_year_start||1;
  const start=await _openModalRaw({title:"Fiscal year",okLabel:"Save",
    body:`<label class="lbl" for="ds-fiscal">${esc(dsName(id))}'s fiscal year starts in</label>
      <select class="modal-field" id="ds-fiscal">${MONTHS.map((m,i)=>`<option value="${i+1}"${i+1===cur?" selected":""}>${m}</option>`).join("")}</select>
      <p style="margin-top:10px;font-size:13px;color:var(--text-3)">Quarters and years follow it, named by the year they end in: with an April start, April–June 2025 is Q1 FY2026. Monthly figures don't change.</p>`,
    getValue:()=>+$("ds-fiscal").value});
  if(start==null||start===cur)return;
  try{await api(`/datasets/${id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({fiscal_year_start:start})});
    toast(start===1?"Using the calendar year":`Fiscal year now starts in ${MONTHS[start-1]}`);
    await loadDatasets();if(id===activeDatasetId){overviewFor=null;await loadPeriods();}}
  catch(e){toast(errMsg(e));}
}
async function setReasonThreshold(id){
  const ds=(datasetsCache||[]).find(d=>d.id===id)||{},cur=ds.reason_threshold_pct??10,curAbs=ds.reason_threshold_abs||null;
  const v=await _openModalRaw({title:"When a variance needs a reason",okLabel:"Save",
    body:`<label class="lbl" for="ds-threshold">In ${esc(dsName(id))}, ask for a reason when a KPI, or any one part of it (a department, product or region), is more than</label>
      <div style="display:flex;align-items:center;gap:8px"><input class="modal-field" id="ds-threshold" type="number" min="1" max="100" step="0.5" value="${esc(String(cur))}" style="max-width:110px"><span>% from plan</span></div>
      <label class="lbl" for="ds-threshold-abs" style="margin-top:12px">and at least (optional)</label>
      <div style="display:flex;align-items:center;gap:8px"><input class="modal-field" id="ds-threshold-abs" type="number" min="0" step="1000" placeholder="no minimum" value="${curAbs==null?"":esc(String(curAbs))}" style="max-width:150px"><span>${esc(ds.currency||"USD")} from plan</span></div>
      <p style="margin-top:10px;font-size:13px;color:var(--text-3)">With a minimum, a 12% miss on a small line doesn't ask for a reason, and a 4% miss on a big one doesn't either unless it's past the percentage too. Anomalies always need a reason. Figures and approvals don't change.</p>`,
    getValue:()=>{const n=+$("ds-threshold").value,raw=$("ds-threshold-abs").value.trim(),a=raw===""?null:+raw;
      if(!(Number.isFinite(n)&&n>=1&&n<=100)){toast("Enter a percentage from 1 to 100");return undefined;}
      if(a!==null&&!(Number.isFinite(a)&&a>=0)){toast("Enter a minimum of 0 or more, or leave it empty");return undefined;}
      return {pct:n,abs:a&&a>0?a:null};}});
  if(v==null||(v.pct===cur&&v.abs===curAbs))return;
  try{await api(`/datasets/${id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({reason_threshold_pct:v.pct,reason_threshold_abs:v.abs})});
    toast(`Variances over ${v.pct}%${v.abs?` and ${fmt(v.abs,"USD",ds.currency)}`:""} from plan now need a reason`);
    await loadDatasets();if(id===activeDatasetId){overviewFor=null;await loadPeriods();}}
  catch(e){toast(errMsg(e));}
}
async function setDatasetCurrency(id){
  const ds=(datasetsCache||[]).find(d=>d.id===id)||{},cur=ds.currency||"USD";
  const code=await _openModalRaw({title:"Currency",okLabel:"Save",
    body:`<label class="lbl" for="ds-currency">Show amounts in ${esc(dsName(id))} as</label>
      <select class="modal-field" id="ds-currency">${currencyOptions(cur)}</select>
      <p style="margin-top:10px;font-size:13px;color:var(--text-3)">This changes how amounts are labelled. Nothing is converted, and commentary already drafted keeps the symbol it was written with.</p>`,
    getValue:()=>$("ds-currency").value});
  if(code==null||code===cur)return;
  try{await api(`/datasets/${id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({currency:code})});
    toast(`Amounts now shown in ${code}`);await loadDatasets();if(id===activeDatasetId){overviewFor=null;await loadFacts();}}
  catch(e){toast(errMsg(e));}
}
/* ---------- Settings → Activity: the workspace's audit trail ---------- */
const ACT_VERB={approved:"Approved",changes_requested:"Asked for changes on",pending:"Sent for review",reopened:"Reopened",
  assign:"Assigned",generate:"Drafted",create:"Created",delete:"Deleted",sync:"Synced",send:"Sent",login:"Signed in",
  approve:"Approved",edit:"Edited",reject:"Rejected",update:"Updated",import:"Imported"};
const ACT_THING={report:"commentary",dataset:"dataset",connector:"linked source",context:"context note",
  derived_kpi:"custom KPI",digest:"digest",user:"",workspace:"workspace"};
// "Approved commentary · Net Revenue, December 2025" from an audit row.
function describeActivity(a){
  const verb=ACT_VERB[a.action]||(a.action||"").replace(/_/g," ").replace(/^./,c=>c.toUpperCase());
  const thing=a.entity_type in ACT_THING?ACT_THING[a.entity_type]:(a.entity_type||"").replace(/_/g," ");
  const s=a.summary||{},about=a.metric?`${a.metric}, ${fmtPeriod(a.period,"long")}`
    :s.name||(a.entity_type==="digest"&&s.period?fmtPeriod(s.period,"long"):"")
    ||(a.action==="sync"?(s.status==="ok"?plural(s.rows||0,"row"):"Failed"):"");
  return {text:[verb,thing].filter(Boolean).join(" "),about};
}
function fmtWhen(iso){
  if(!iso)return "—";
  const s=String(iso),t=/[T ](\d{2}:\d{2})/.exec(s);if(!t)return fmtDate(s);
  const d=new Date(/Z|[+-]\d{2}:?\d{2}$/.test(s)?s.replace(" ","T"):s.replace(" ","T")+"Z");
  // Local time with its zone ("12:21 GMT+5:30"), so it reads against exports in UTC.
  let tz="";try{tz=" "+new Intl.DateTimeFormat(undefined,{timeZoneName:"short"}).formatToParts(d).find(p=>p.type==="timeZoneName").value;}catch{}
  return isNaN(d)?fmtDate(s):`${fmtDate(s)} ${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}${tz}`;
}
async function loadActivity(){
  const done=screenLoading("act-rows","Loading activity…",3);$("act-check").innerHTML="";
  try{
    const rows=await api("/audit");if(!done())return;
    $("act-rows").innerHTML=rows.length?rows.map(a=>{const d=describeActivity(a);
      return `<tr><td class="when">${esc(fmtWhen(a.created_at))}</td><td>${esc(a.actor_email||(a.actor_id?"A team member":"Closebrief"))}</td><td>${esc(d.text)}${d.about?`<small>${esc(d.about)}</small>`:""}</td></tr>`;}).join("")
      :screenRow(screenState("No activity yet","Approvals, edits, imports and sends appear here as they happen.","","",),3);
  }catch(e){if(done())$("act-rows").innerHTML=screenRow(screenError(e,"loadActivity()"),3);}
}
async function verifyActivity(){
  const btn=$("act-verify"),box=$("act-check");btn.disabled=true;box.innerHTML='<div class="loading"><span class="spin"></span> Checking every entry…</div>';
  try{
    const r=await api("/audit/verify");
    box.innerHTML=r.ok
      ?`<div class="banner ok">All ${plural(r.checked,"entry","entries")} check out: nothing in this log has been edited or removed.</div>`
      :`<div class="banner err">${warnIcon()}Entry #${esc(r.first_bad_id)} doesn't match the chain: it, or an entry before it, was changed or removed outside Closebrief.</div>`;
  }catch(e){box.innerHTML=`<div class="banner err">${warnIcon()}${esc(errMsg(e))}</div>`;}
  finally{btn.disabled=false;}
}

/* ---------- Data and imports → keep a dataset in sync with a link ---------- */
// A Google Sheets URL becomes {kind:"google_sheets",sheet_id,gid}; any other https link is a CSV link.
function syncSourceFrom(link){
  const s=String(link||"").trim();if(!s)return null;
  const g=/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]+)/.exec(s);
  if(g){const gid=/[#&?]gid=(\d+)/.exec(s);return {kind:"google_sheets",config:{sheet_id:g[1],gid:gid?gid[1]:"0"}};}
  if(/^https:\/\//i.test(s))return {kind:"csv_url",config:{url:s}};
  return null;
}
async function loadSyncSources(){
  const box=$("sync-list");if(!box)return;
  try{
    const rows=await api("/connectors");
    box.innerHTML=rows.map(c=>{
      // last_sync_at is the last sync that worked; a failure says so on its own.
      const failed=c.last_status==="error";
      const last=c.last_sync_at?`Last synced ${fmtWhen(c.last_sync_at)}`:failed?"Never synced":"Not synced yet";
      const status=failed?` · <span class="bad">Latest sync failed: ${esc(c.last_error||"unknown error")}</span>`:"";
      return `<div class="sync-row"><div class="grow"><b>${esc(c.name)}</b><small>${c.kind==="google_sheets"?"Google Sheet":"CSV link"} → dataset “${esc(c.dataset_name||c.name)}” · ${esc(last)}${status}</small></div>
        <button class="btn sm" data-act="sync-now" data-arg="${esc(c.id)}">Sync now</button>
        <button class="btn sm ghost" data-act="sync-remove" data-arg="${esc(c.id)}">Remove</button></div>`;}).join("");
  }catch(e){box.innerHTML=`<div class="banner err">${warnIcon()}${esc(errMsg(e))}</div>`;}
}
async function addSyncSource(){
  const src=syncSourceFrom($("sync-url").value),name=$("sync-name").value.trim();
  if(!src){toast("Paste a Google Sheet link or an https link to a CSV file");$("sync-url").focus();return;}
  if(!name){toast("Give the dataset a name");$("sync-name").focus();return;}
  const btn=$("sync-add");btn.disabled=true;
  try{
    const r=await api("/connectors",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...src,name,dataset_name:name})});
    $("sync-url").value="";$("sync-name").value="";await loadSyncSources();await syncSourceNow(r.id);
  }catch(e){toast(errMsg(e));}
  finally{btn.disabled=false;}
}
async function syncSourceNow(id){
  toast("Syncing…");
  try{
    const r=await api(`/connectors/${id}/sync`,{method:"POST"});
    if(r.status==="ok"){
      const rep=r.import_report||{},m=r.mapping||{};
      const read=rep.rows_read!=null?`${rep.rows_read} rows read, ${rep.rows_kept} kept`:plural(r.rows||0,"figure");
      const cols=[m.value_col&&`amount: ${m.value_col}`,m.budget_col&&`budget: ${m.budget_col}`,m.forecast_col&&`forecast: ${m.forecast_col}`,
        (m.dimension_cols||[])[0]&&`breakdown: ${m.dimension_cols[0]}`].filter(Boolean).join(" · ");
      toast(`Synced: ${read}${cols?` (${cols})`:""}`);await loadDatasets();await loadPeriods();}
    else toast(r.error||"Sync failed");
  }catch(e){toast(errMsg(e));}
  await loadSyncSources();
}
async function removeSyncSource(id){
  if(!await modalConfirm("Remove linked source","Stop syncing from this link? The dataset and its data stay; only the link is removed.",{okLabel:"Remove"}))return;
  try{await api(`/connectors/${id}`,{method:"DELETE"});toast("Linked source removed");}catch(e){toast(errMsg(e));}
  await loadSyncSources();
}
function closeDatasetMenu(restore=false){
  $("ws-menu").classList.remove("open");
  $("dataset-switcher").setAttribute("aria-expanded","false");
  document.querySelectorAll(".ws-kmenu.open").forEach(el=>el.classList.remove("open"));
  document.querySelectorAll(".ws-kebab>button").forEach(b=>b.setAttribute("aria-expanded","false"));
  if(restore)$("dataset-switcher").focus();
}
function toggleWs(e){
  e.stopPropagation();
  if($("ws-menu").classList.contains("open"))return closeDatasetMenu();
  $("ws-menu").classList.add("open");
  $("dataset-switcher").setAttribute("aria-expanded","true");
  $("ws-menu").querySelector(".is-active .ws-choice,.ws-newbtn")?.focus();
}
document.addEventListener("click",e=>{
  if(!e.target.closest?.(".ws")||e.target.closest?.(".ws-choice"))closeDatasetMenu();
  $("export-menu")?.classList.remove("open");$("bp-export-menu")?.classList.remove("open");
});
document.addEventListener("focusin",e=>{
  if($("ws-menu").classList.contains("open")&&!e.target.closest?.(".ws"))closeDatasetMenu();
});
document.addEventListener("keydown",e=>{
  if(e.key!=="Escape"||!$("ws-menu").classList.contains("open"))return;
  e.preventDefault();e.stopImmediatePropagation();
  const opt=$("ws-menu").querySelector(".ws-kmenu.open");
  if(opt){
    const trigger=opt.closest(".ws-kebab").querySelector("button");
    opt.classList.remove("open");trigger.setAttribute("aria-expanded","false");trigger.focus();
  }else closeDatasetMenu(true);
},true);
/* ---------- workspaces (v4.0 tenancy) ----------
   Each person has one private workspace, resolved by the server from their
   membership. The client only remembers its id so requests stay scoped. */
async function loadWorkspaces(){
  if(!signedIn)return;
  let d;try{d=await api("/workspaces");}catch{return;}
  const list=d.workspaces||[];
  activeWorkspaceId=d.active_id!=null?d.active_id:((list[0]&&list[0].id)||null);
  try{if(activeWorkspaceId!=null)localStorage.setItem("cb-ws",String(activeWorkspaceId));}catch{}
}
// Keyboard shortcuts. Ignore while typing in a field.
document.addEventListener("keydown",e=>{
  // Overlays (shortcuts help / source viewer): Escape closes.
  if($("sc-back").classList.contains("open")){if(e.key==="Escape")$("sc-back").classList.remove("open");return;}
  if($("src-back").classList.contains("open")){if(e.key==="Escape")$("src-back").classList.remove("open");return;}
  if($("kpi-back").classList.contains("open")){if(e.key==="Escape")$("kpi-back").classList.remove("open");return;}
  if($("help-back").classList.contains("open")){if(e.key==="Escape")$("help-back").classList.remove("open");return;}
  if(e.key==="Escape"){
    const em=document.querySelector(".export-menu.open");
    if(em){em.classList.remove("open");em.previousElementSibling?.focus();return;}
  }
  if($("modal-back").classList.contains("open")){
    if(e.key==="Escape")closeModal();
    else if(e.key==="Enter"&&(e.target.tagName||"").toLowerCase()==="input"){e.preventDefault();$("modal-ok").click();}
    return;
  }
  if(document.body.classList.contains("sidebar-open")&&sidebarMedia.matches){
    if(e.key==="Escape"){e.preventDefault();closeSidebar(true);return;}
    if(e.key==="Tab"){
      const items=sidebarFocusable();if(!items.length)return;
      const first=items[0],last=items[items.length-1];
      if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
      else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
    }
  }
  // While the palette is open, route nav keys to it.
  if($("cmdk-back").classList.contains("open")){paletteKey(e);return;}
  // Ctrl/Cmd+K opens the palette from anywhere (even while typing).
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"){e.preventDefault();if($("app-root").style.display!=="none")openPalette();return;}
  const tag=(e.target.tagName||"").toLowerCase();
  if(tag==="input"||tag==="textarea"||tag==="select"||e.metaKey||e.ctrlKey||e.altKey)return;
  const appOn=$("app-root").style.display!=="none";
  if(e.key==="d"){toggleTheme();}
  else if(e.key==="?"){if(appOn)$("sc-back").classList.toggle("open");}
  else if(!appOn){return;}
  else if(e.key==="/"){e.preventDefault();openPalette();}
  else if((currentUser&&currentUser.role==="viewer")){return;}   // viewer: no write shortcuts
  else if(e.key==="g"){generateAll();}
  else if(e.key==="e"){toggleExport(e);}
  else if((e.key==="j"||e.key==="k")&&$("v-dashboard").style.display!=="none"&&shownFacts.length){
    const dataIdxs=shownFacts.map((f,idx)=>f.has_data?idx:-1).filter(idx=>idx>=0);
    if(!dataIdxs.length)return;
    const cur=detailFact?shownFacts.indexOf(detailFact):-1;
    const pos=dataIdxs.indexOf(cur);
    const nextPos=e.key==="j"?(pos<0?0:(pos+1)%dataIdxs.length):(pos<=0?dataIdxs.length-1:pos-1);
    openDetail(dataIdxs[nextPos]);
  }
  else if(e.key==="a"&&detailFact&&detailFact.report_id&&detailFact.review_status!=="approved"&&$("v-detail").style.display!=="none"&&canReview()&&!closeLocked()){
    reviewReport("approved");
  }
});
async function activateDataset(id){
  if(!await leaveImport())return;
  closeSidebar();
  _factsRequest++;globalThis._genRunId=(globalThis._genRunId||0)+1;generatingSet.clear();skipRise=false;
  if($("gen-all"))$("gen-all").disabled=false;
  $("statrow").innerHTML="";$("cards").innerHTML=skeletonCards();  // brief loading state
  if($("review-list"))$("review-list").innerHTML='<p class="rv-loading" role="status">Loading workspace…</p>';
  if($("q-bulk"))$("q-bulk").innerHTML="";
  if($("anomaly-banner"))$("anomaly-banner").style.display="none";
  if($("conflict-banner"))$("conflict-banner").style.display="none";
  if($("scale-banner"))$("scale-banner").style.display="none";
  if($("import-banner"))$("import-banner").style.display="none";
  if($("bp-frame"))$("bp-frame").srcdoc="";
  const prev=activeDatasetId;activeDatasetId=id;   // later requests carry the new dataset
  detailFact=null;currentFacts=[];shownFacts=[];
  try{
    await api(`/datasets/${id}/activate`,{method:"POST"});
    dropStaleImport();
    closeMonths={};overviewFor=null;boardPackFor=null;digestNow=null;closeMeta=null;
    if(granularity!=="month")await setGranularity("month");else await loadPeriods();
    nav(currentPeriod?(currentPlace.place||currentPlace.tab||"overview"):"overview");
    toast("Opened "+dsName(id));
  }
  catch(e){activeDatasetId=prev;toast("Couldn't switch dataset: "+e.message);}
}
async function deleteDataset(id){
  const ok=await modalConfirm("Delete dataset",`Delete "${dsName(id)}" and all its data? This can't be undone.`,{okLabel:"Delete"});
  if(!ok)return;
  try{
    await api(`/datasets/${id}`,{method:"DELETE"});
    toast("Dataset deleted");
    await loadDatasets();
    await loadPeriods();
    nav(currentPlace.place||currentPlace.tab||"overview",{fromRoute:true});
  }catch(e){toast("Delete failed: "+e.message);}
}

/* ---------- periods & facts ---------- */
let granularity="month";
async function switchPeriodLength(g){
  if(!await leaveImport())return;
  await setGranularity(g);
  nav(currentPlace.place?"overview":currentPlace.tab||"overview");
}
function paintGranularity(){
  const group=$("gran-seg");if(!group?.nodeType)return;
  for(const b of group.querySelectorAll("button")){
    const unit=b.dataset.g;
    b.dataset.target=unit===datasetCadence?"month":unit;
    b.disabled=!availableUnit(unit);
    b.onclick=()=>switchPeriodLength(b.dataset.target);
    b.setAttribute("aria-pressed",String(unit===cadenceUnit()));
    b.classList.toggle("active",unit===cadenceUnit());
  }
  $("period-help").textContent=datasetCadence==="month"?"":datasetCadence==="quarter"
    ?"Quarterly data only. Import monthly figures to see individual months."
    :"Annual data only. Import finer periods for month or quarter views.";
}
function availableUnit(unit){
  return unit==="year"||unit===datasetCadence||datasetCadence==="month";
}
function chooseOverviewPeriod(select){
  const value=select.value;
  if(!value.startsWith("unit:"))return selectClose(value);
  select.value=currentPeriod;
  return switchPeriodLength(value.slice(5));
}
function setGranularity(g){
  if(g===granularity)return Promise.resolve();granularity=g;
  document.body.classList.toggle("rollup",g!=="month");   // commentary is written on the close, not the roll-up
  document.querySelectorAll("#gran-seg button").forEach(b=>{b.classList.toggle("active",!b.disabled&&b.dataset.g===cadenceUnit());b.setAttribute("aria-pressed",String(!b.disabled&&b.dataset.g===cadenceUnit()));});
  $("closes-label").textContent={month:"Closes",quarter:"Quarters",year:"Years"}[g];showAllCloses=false;
  return loadPeriods().then(()=>{
    if(currentPeriod&&currentPlace&&!currentPlace.place)
      history.replaceState(null,"",routeHash({tab:currentPlace.tab||"overview",period:currentPeriod}));
  });
}
function stepPeriod(dir){
  const sel=$("period-select"),i=sel.selectedIndex+dir;
  if(i<0||i>=sel.options.length)return;
  sel.selectedIndex=i;loadFacts();syncStepButtons();
}
function syncStepButtons(){
  const sel=$("period-select");if(!sel)return;
  const btns=document.querySelectorAll(".period-ctl .pnav");if(btns.length<2)return;
  const atStart=sel.selectedIndex<=0,atEnd=sel.selectedIndex>=sel.options.length-1;
  btns[0].style.opacity=atStart?.35:1;btns[0].style.cursor=atStart?"default":"pointer";btns[0].disabled=atStart;
  btns[1].style.opacity=atEnd?.35:1;btns[1].style.cursor=atEnd?"default":"pointer";btns[1].disabled=atEnd;
}
function groupPeriodsByYear(periods){
  // Build <optgroup> by year for quarter/year; flat for month.
  if(granularity==="year")return periods.map(periodOption).join("");
  const byYear={};periods.forEach(p=>{const y=p.slice(0,4);(byYear[y]=byYear[y]||[]).push(p);});
  return Object.keys(byYear).sort().map(y=>`<optgroup label="${y}">${byYear[y].map(periodOption).join("")}</optgroup>`).join("");
}
async function loadPeriods(){
  const initial=await loadDatasets(true);
  if(initial===null)return;
  const periods=initial?.periods??await api(`/periods?granularity=${granularity}`);
  allPeriods=periods;overviewFor=null;boardPackFor=null;
  const sel=$("period-select");
  sel.innerHTML=granularity==="month"?periods.map(periodOption).join(""):groupPeriodsByYear(periods);
  if(periods.length){
    // Keep the open close when it still exists (switching M/Q/Y or dataset), else open the newest.
    const want=parseRoute(location.hash),keep=want&&want.period&&periods.includes(want.period)?want.period:null;
    sel.value=keep||periods[periods.length-1];currentPeriod=sel.value;renderCloses();
    await loadFacts(initial?.period===currentPeriod?initial.facts:null);
    loadCloseMeta();}
  else{
    // Empty workspace: show a centered import CTA on the dashboard, don't jump away.
    currentPeriod=null;currentFacts=[];shownFacts=[];detailFact=null;renderCloses();renderMonthHead();
    if($("review-list"))$("review-list").innerHTML="";
    $("dash-sub").textContent="No data yet";$("statrow").innerHTML="";$("filter-pills").innerHTML="";$("cat-pills").innerHTML="";$("dash-title").textContent="Dashboard";
    $("cards").innerHTML=`<div class="empty-state" style="grid-column:1/-1;padding:70px 20px">
      <svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="width:52px;height:52px"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M17 8l-5-5-5 5"/><path d="M12 3v12"/></svg>
      <div style="font-size:17px;font-weight:800;color:var(--ink);margin:14px 0 6px">Import your financials</div>
      <div style="max-width:34ch;margin:0 auto 18px">Drop in a CSV or Excel export — any layout. We detect your columns and draft variance commentary in minutes.</div>
      <button class="btn primary write-only" onclick="nav('datahub')" style="font-size:14px;padding:11px 20px">Import your first file</button>
    </div>`;
  }
}
// Value stays ISO (used by the API and the URL); the label is what people read.
function periodOption(p){return `<option value="${esc(p)}">${esc(fmtPeriod(p))}</option>`;}
function skeletonCards(n=6){
  const one=`<div class="sk-card"><div class="sk sk-line" style="width:45%"></div>
    <div class="sk" style="height:30px;width:60%"></div>
    <div style="display:flex;gap:8px"><div class="sk" style="height:22px;width:78px"></div><div class="sk" style="height:22px;width:88px"></div></div>
    <div class="sk sk-line" style="width:100%"></div><div class="sk sk-line" style="width:92%"></div><div class="sk sk-line" style="width:70%"></div></div>`;
  return Array(n).fill(one).join("");
}
let _factsSlowT=null,_factsRequest=0;
async function loadFacts(initialFacts=null){
  const loadId=++_factsRequest;
  currentPeriod=$("period-select").value;syncStepButtons();
  if($("review-list"))$("review-list").innerHTML='<p role="status">Loading metrics…</p>';
  $("dash-loading").style.display="none";$("statrow").innerHTML="";$("cards").innerHTML=skeletonCards();
  // Say what is happening; large datasets compute for a while on first load.
  $("dash-title").textContent=fmtPeriodTitle(currentPeriod);
  $("dash-sub").textContent=`Loading KPIs for ${fmtPeriod(currentPeriod,"long")}…`;$("dash-fresh").textContent="";
  clearTimeout(_factsSlowT);
  const slowFor=currentPeriod;
  _factsSlowT=setTimeout(()=>{if(currentPeriod===slowFor&&$("dash-sub").textContent.startsWith("Loading"))
    $("dash-sub").textContent="Still computing KPIs — the first load of a large dataset can take up to a minute.";},4000);
  try{
    const received=Array.isArray(initialFacts)?initialFacts:
      await api(`/facts?period=${encodeURIComponent(currentPeriod)}&granularity=${granularity}`);
    if(loadId!==_factsRequest)return;
    currentFacts=received;
    clearTimeout(_factsSlowT);
    if(granularity==="month"){const c=(currentFacts.find(f=>f.cadence)||{}).cadence||"month";if(c!==datasetCadence){datasetCadence=c;renderCloses();}
      paintGranularity();}
    const cats=[...new Set(currentFacts.map(f=>f.category||"Uncategorized"))].sort();
    assignCatSlots(cats);
    renderCatPills(cats);
    renderCards();
    const anom=currentFacts.filter(f=>f.is_anomaly).map(f=>f.metric);
    $("dash-title").textContent=fmtPeriodTitle(currentPeriod);
    // The period can change under an open tab (the M/Q/Y toggle): keep the tab title in step.
    if($("v-dashboard").style.display!=="none"||(!currentPlace.place&&currentPlace.tab==="overview"))setDocTitle(fmtPeriodTitle(currentPeriod));
    const aggNote=granularity==="month"?"":` · commentary is drafted per ${datasetCadence}`;
    $("dash-sub").innerHTML=`${currentFacts.length} ${currentFacts.length===1?"KPI":"KPIs"} · <b>${anom.length?plural(anom.length,"anomaly","anomalies"):"no anomalies"}</b>${aggNote}`;
    // A "$ thousands" dataset whose amounts were stored as entered reads 1,000x too small:
    // say so above the figures, with the one-click fix.
    paintScaleBanner("scale-banner");paintScaleBanner("ov-scale-banner");
    const anomKey=`anomaly:${currentPeriod}`;
    if(anom.length&&!bannerDismissed(anomKey)){
      $("anomaly-banner").style.display="";
      $("anomaly-banner").innerHTML=warnIcon()+`<span>Anomalous movement: ${anom.map(esc).join(", ")}. Select the metric to investigate.</span>`+dismissX(anomKey,"anomaly-banner");
    }else $("anomaly-banner").style.display="none";
    updateGenButton();maybePromptGenerate();setFreshness();
    renderCloses();renderMonthHead();boardPackFor=null;
    if($("v-overview").style.display!=="none")renderOverview();
    loadConflicts();renderFunnel();
    // A KPI open on screen follows the new close (another month, a quarter, a year) or,
    // when this close doesn't have it, the page drops back to the queue: never the old figures.
    if(detailFact&&$("v-detail").style.display!=="none"){
      const i=shownFacts.findIndex(x=>x.metric===detailFact.metric&&x.has_data);
      if(i>=0)openDetail(i,{fromRoute:true});else{detailFact=null;$("v-detail").style.display="none";}
    }
  }catch(e){
    if(loadId!==_factsRequest)return;
    clearTimeout(_factsSlowT);
    $("statrow").innerHTML="";$("dash-sub").textContent="Couldn't load data";
    $("cards").innerHTML=`<div class="empty-state" style="grid-column:1/-1;padding:56px 20px">
      <svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:40px;height:40px"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
      <div style="margin:12px 0 4px;font-weight:700;color:var(--ink2)">Couldn't load KPIs</div>
      <div style="font-size:13px;margin-bottom:16px">${esc(e.message||"Something went wrong.")}</div>
      <button class="btn primary" onclick="loadFacts()">Retry</button></div>`;
    if($("review-list")){
      currentFacts=[];shownFacts=[];detailFact=null;
      $("review-list").innerHTML=$("cards").innerHTML;
      if(currentPlace.detail)nav("kpis",{fromRoute:true});
      renderMonthHead();
    }
  }finally{if(loadId===_factsRequest)$("dash-loading").style.display="none";}
  if(currentPlace&&!currentPlace.place&&currentPlace.tab==="overview"){overviewFor=null;renderOverview();}
}
function setFreshness(){
  const el=$("dash-fresh");if(!el)return;
  const sel=$("period-select"),latest=sel&&sel.options.length?sel.options[sel.options.length-1].value:currentPeriod;
  const imported=activeDatasetObj&&activeDatasetObj.created_at?fmtDate(activeDatasetObj.created_at):null;
  const narr=currentFacts.filter(f=>f.has_data&&f.narrative).length,tot=currentFacts.filter(f=>f.has_data).length;
  const bits=[`Data through ${fmtPeriod(latest)}`];
  if(imported)bits.push(`imported ${imported}`);
  if(tot)bits.push(narr===tot?"commentary up to date":`${narr} of ${tot} drafted`);
  el.textContent=bits.join(" · ");
}
function maybePromptGenerate(){
  // Offer (never force) generation when a month period has data but no narratives.
  const el=$("import-banner");if(!el||demoSession)return;
  const withData=currentFacts.filter(f=>f.has_data),none=granularity==="month"&&withData.length&&withData.every(f=>!f.narrative);
  if(!none){if(el.classList.contains("info"))el.style.display="none";return;}
  if(el.style.display==="none"){
    el.style.display="";el.className="banner info";
    el.innerHTML=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 3 14h7l-1 8 10-12h-7z"/></svg>
      <span>No narratives for ${esc(fmtPeriod(currentPeriod,"long"))} yet.</span>
      <button class="ico" style="border:none;margin-left:auto" onclick="$('import-banner').style.display='none'" aria-label="Dismiss">${XICON}</button>`;
  }
}
function dismissKey(type){return `cb-dismiss:${(currentUser&&currentUser.email)||"anon"}:${activeDatasetId}:${type}`;}
function bannerDismissed(type){try{return localStorage.getItem(dismissKey(type))==="1";}catch{return false;}}
function dismissX(type,elId){return `<button class="ico" style="border:none;margin-left:auto" aria-label="Dismiss" data-act="dismiss" data-arg="${esc(dismissKey(type))}" data-target="${esc(elId)}">${XICON}</button>`;}
async function loadConflicts(){
  try{
    const cf=await api("/context/conflicts");const el=$("conflict-banner");
    const c=cf[0];const key=c?`conflict:${esc(c.doc_a.title)}|${esc(c.doc_b.title)}`:"";
    if(!cf.length||bannerDismissed(key)){el.style.display="none";return;}
    const f=c.figures[0];el.style.display="";
    el.innerHTML=warnIcon()+`<span>Context conflict: "${esc(c.doc_a.title)}" and "${esc(c.doc_b.title)}" cite different figures`
      +(f?` (${fmt(f.a,"USD")} vs ${fmt(f.b,"USD")})`:"")+`. Narratives use the most recent (${esc(c.most_recent)}).</span>`+dismissX(key,"conflict-banner");
  }catch{$("conflict-banner").style.display="none";}
}
const warnIcon=()=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/></svg>`;

/* ---------- funnel (Phase 1: stage-over-stage acquisition funnel) ---------- */
async function renderFunnel(){
  const el=$("funnel-panel");if(!el)return;
  // Only the marketing (or any funnel-defining) domain shows a funnel.
  if(!activeDomain||!(activeDomain.funnel&&activeDomain.funnel.length)||granularity!=="month"){el.style.display="none";el.innerHTML="";return;}
  let f;
  try{f=await api(`/funnel?period=${encodeURIComponent(currentPeriod)}`);}
  catch{el.style.display="none";return;}
  const stages=(f.stages||[]).filter(s=>s.value!=null);
  if(stages.length<2){el.style.display="none";return;}
  const max=Math.max(...stages.map(s=>s.value))||1;
  const ppChip=v=>v==null?"":`<span class="pp ${v>0?"good":v<0?"bad":""}">${v>0?"+":""}${v}pp</span>`;
  const cards=stages.map(s=>{
    const leak=s.name===f.biggest_dropoff_stage?" leak":"";
    const conv=s.conversion_from_prev!=null
      ? `<span class="fconv">${s.conversion_from_prev}% of prev ${ppChip(s.conversion_mom_pp)}</span>` : `<span class="fconv">entry</span>`;
    return `<div class="fstage${leak}">
      <span class="fs-name">${esc(s.name)}</span>
      <span class="fs-val nbi-num">${(+s.value).toLocaleString()}</span>
      <div class="bar" style="width:${Math.max(8,Math.round(s.value/max*100))}%"></div>
      ${conv}</div>`;
  }).join("");
  const leakLine=f.biggest_dropoff_stage
    ? `Biggest leak into <b>${esc(f.biggest_dropoff_stage)}</b>` : "";
  el.style.display="";
  el.innerHTML=`<div class="funnel">
    <div class="funnel-head">
      <div><h3>Acquisition funnel</h3><div class="fh-sub">${esc(fmtPeriodTitle(currentPeriod).replace(" close","").replace(" overview",""))} · overall ${f.overall_conversion!=null?f.overall_conversion+"% end-to-end":"—"}</div></div>
      <div class="fh-sub">${leakLine} ${activeDomain.narrative_style?'· <button class="write-only txtact acc" onclick="explainFunnel(this)">Explain funnel</button>':""}</div>
    </div>
    <div class="funnel-stages">${cards}</div>
    <div class="funnel-narr" id="funnel-narr" style="display:none"></div>
  </div>`;
}
async function explainFunnel(btn){
  const box=$("funnel-narr");if(!box)return;
  btn.disabled=true;btn.textContent="Explaining…";
  box.style.display="";box.innerHTML='<span class="spin"></span> Writing funnel summary…';
  try{
    const r=await api("/funnel/narrative",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({period:currentPeriod})});
    box.textContent=r.narrative||"No summary available.";
  }catch(e){box.innerHTML=`<span style="color:var(--red)">${esc(e.message)}</span>`;}
  finally{btn.disabled=false;btn.textContent="Explain funnel";}
}

/* The signature mark: the auditor's tick. One seal wherever numbers are verified. */
const XICON='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
// The pencil tick from the home page's legend: figures computed in code.
const TICK='<svg viewBox="0 0 26 22" fill="none" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 12.2c1.9 1.4 3.6 3.3 5.2 5.6C12.4 11 16.8 6.2 22.6 3.4"/></svg>';
const seal=ok=>ok
  ?`<span class="seal" title="Numbers verified: each matches a computed figure or a cited note, and every rise or fall matches the data. The reasons come from your context notes and are not verified.">${TICK}Numbers match the data</span>`
  :`<span class="seal failed" title="A number doesn't match the computed figures, or calls a fall a rise. Review before sharing"><svg viewBox="0 0 24 24" fill="none" stroke-width="2.5" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>A number doesn't match the data</span>`;
const DOCICON='<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>';
/* Icon registry for JS-rendered markup. The bell mirrors the static sidebar-nav
   bell — change both together. */
const ICON_PATHS={
  bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
  mail:'<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 5L2 7"/>',
  chat:'<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  link:'<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  trash:'<path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/>'};

/* ---------- cost & usage ---------- */
let costsData=null;
async function loadCosts(){
  const done=screenLoading("costs-state","Loading cost and usage…");$("costs-content").style.display="none";
  try{
    const c=await api("/costs");if(!done())return;costsData=c;
    if(!(c.total_llm_calls||c.total_cost_usd||(c.by_day||[]).length||Object.keys(c.latency||{}).length||(c.cache||{}).hits||(c.cache||{}).misses||(c.alert_latency||{}).n)){
      $("costs-state").innerHTML=screenState("No usage recorded yet","Track AI spend, request latency and cache efficiency as your team uses Closebrief.","nav('dashboard')","Open the dashboard");return;
    }
    $("costs-state").innerHTML="";$("costs-content").style.display="";
    // Stat tiles
    const cache=c.cache||{},hr=cache.hit_rate;
    const lat=c.latency||{},p95s=Object.values(lat).map(x=>x.p95_ms).filter(v=>v!=null);
    const worstP95=p95s.length?Math.max(...p95s):null;
    const al=c.alert_latency||{};
    const svg=p=>`<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
    const tile=(lbl,path,col,val,hint)=>`<div class="stat rise" style="--sc:${esc(col)}"><span class="stat-lbl">${svg(path)}${esc(lbl)}</span><span class="stat-val nbi-num">${esc(val)}</span><span class="stat-hint">${esc(hint)}</span></div>`;
    $("costs-stats").innerHTML=[
      tile("Total spend",'<path d="M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',"var(--green)",fmt(c.total_cost_usd,"USD","USD"),"across all LLM calls"),
      tile("LLM calls",'<path d="M13 2 3 14h7l-1 8 10-12h-7z"/>',"var(--accent)",c.total_llm_calls||0,"generations + digests"),
      // Drafts are saved, so reading a KPI never calls the model: the cache only catches an
      // identical request repeated without Regenerate. A low rate is normal, not a fault.
      tile("Cache hit rate",'<path d="M21 12a9 9 0 1 1-6.2-8.5"/><path d="M21 3v6h-6"/>',"var(--text-3)",hr==null?"—":Math.round(hr*100)+"%",`${cache.hits||0} of ${(cache.hits||0)+(cache.misses||0)} requests cached`),
      tile("API latency · p95",'<path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/>',worstP95>2000?"var(--red)":"var(--accent)",worstP95==null?"—":Math.round(worstP95)+" ms","slowest endpoint"),
      tile("Alert latency · p95",'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',al.within_30s===false?"var(--red)":"var(--green)",al.p95_ms==null?"—":(al.p95_ms/1000).toFixed(1)+" s",al.n?`${al.n} alerts · target < 30s`:"no alerts yet"),
    ].join("");
    // Spend-by-day chart (aggregate endpoints per day)
    const byDay={};(c.by_day||[]).forEach(r=>{byDay[r.day]=(byDay[r.day]||0)+(+r.cost_usd||0);});
    const days=Object.keys(byDay).sort();
    ensureCanvas("c-spend");const box=$("box-c-spend");
    if(!days.length){if(chartReg["c-spend"]){chartReg["c-spend"].destroy();delete chartReg["c-spend"];}box.innerHTML='<div class="loading">No LLM spend recorded yet.</div>';}
    else{const th=chartTheme();
      mkChart("c-spend",{type:"bar",
        data:{labels:days.map(d=>fmtDate(d)),datasets:[{label:"Spend",data:days.map(d=>byDay[d]),backgroundColor:th.accent,borderRadius:5,borderSkipped:false,maxBarThickness:40}]},
        options:{responsive:true,maintainAspectRatio:false,
          plugins:{legend:{display:false},tooltip:tooltipCfg("USD",{label:c=>" "+fmt(c.parsed.y,"USD")})},
          scales:{y:{grid:{color:th.grid},ticks:{color:th.mut,maxTicksLimit:5,callback:v=>fmt(v,"USD","USD")},border:{display:false}},
            x:{grid:{display:false},ticks:{color:th.mut,maxRotation:0,autoSkip:true,maxTicksLimit:8},border:{color:th.grid}}}}});
    }
    // Latency table
    const lrows=Object.entries(lat);
    $("costs-latency").innerHTML=lrows.length?`<table class="ctx-table" style="margin-top:8px"><thead><tr><th>Endpoint</th><th style="text-align:right">p50</th><th style="text-align:right">p95</th><th style="text-align:right">n</th></tr></thead><tbody>${lrows.map(([k,v])=>`<tr><td style="font-family:ui-monospace,monospace;font-size:12px">${esc(k)}</td><td style="text-align:right" class="nbi-num">${esc(Math.round(v.p50_ms))} ms</td><td style="text-align:right" class="nbi-num">${esc(Math.round(v.p95_ms))} ms</td><td style="text-align:right" class="nbi-num">${esc(v.n)}</td></tr>`).join("")}</tbody></table>`:'<div class="loading">No latency samples yet this session.</div>';
    // Endpoint spend table
    const rows=c.by_day||[];
    $("costs-table").innerHTML=rows.length?`<table class="ctx-table"><thead><tr><th>Day</th><th>Endpoint</th><th style="text-align:right">Calls</th><th style="text-align:right">Prompt tok</th><th style="text-align:right">Completion tok</th><th style="text-align:right">Cost</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(fmtDate(r.day))}</td><td style="font-family:ui-monospace,monospace;font-size:12px">${esc(r.endpoint)}</td><td style="text-align:right" class="nbi-num">${esc(r.calls)}</td><td style="text-align:right" class="nbi-num">${esc(r.prompt_tokens||0)}</td><td style="text-align:right" class="nbi-num">${esc(r.completion_tokens||0)}</td><td style="text-align:right" class="nbi-num">${esc(fmt(r.cost_usd,"USD","USD"))}</td></tr>`).join("")}</tbody></table>`:'<div class="loading">No spend recorded yet.</div>';
  }catch(e){if(done())$("costs-state").innerHTML=screenError(e,"loadCosts()");}
}

function deltaChip(label,v,downGood,text){
  const p=text!==undefined?text:pct(v);if(p===null||v==null)return`<span class="delta flat">${esc(label)} –</span>`;
  const good=downGood?v<0:v>0,cls=v===0?"flat":good?"good":"bad";
  return`<span class="delta ${cls}">${esc(label)} ${esc(p)}</span>`;
}
function narrativeBlock(f,q,i){
  if(generatingSet.has(f.metric))
    return `<div class="narr"><div class="sk sk-line" style="width:100%;margin-bottom:5px"></div><div class="sk sk-line" style="width:94%;margin-bottom:5px"></div><div class="sk sk-line" style="width:72%"></div></div>`;
  if(f.aggregated)return "";   // one note in the page sub-line, not repeated per card
  const narrState=!f.narrative?"muted":f.review_status==="approved"?"approved":"draft";
  let html=`<div class="narr ${narrState}">${f.narrative?hl(f.narrative,q):"No narrative yet — generate one to explain this movement."}</div>`;
  if(f.faithfulness==="failed")
    // The guard caught an unverifiable number. Surface it — do NOT hide it.
    html+=`<div class="banner err" style="margin:8px 0 0;font-size:12px;padding:8px 10px">${warnIcon()}<span>A number doesn't match the computed figures. Review it before approving.</span><button class="btn sm write-only" style="margin-left:auto;padding:3px 9px" onclick="event.stopPropagation();retryCard(${i})">Retry</button></div>`;
  return html;
}
// Index-based wrappers so no user string is interpolated into inline onclick.
function genCard(i,btn){const f=shownFacts[i];if(f)genOne(f.metric,btn);}
function retryCard(i){const f=shownFacts[i];if(f)retryGen(f.metric);}
async function retryGen(metric){
  const gp=currentPeriod,gd=activeDatasetId,runId=(globalThis._genRunId||0);
  generatingSet.add(metric);renderCards();
  try{
    const r=await api("/generate-insight",{method:"POST",headers:{"Content-Type":"application/json","X-Dataset-Id":String(gd)},body:JSON.stringify({metric,period:gp,force:true})});
    if(runId!==(globalThis._genRunId||0)||currentPeriod!==gp||activeDatasetId!==gd)return;
    if(!r||r._providerFailed||!r.narrative){toast(r&&r._error?r._error:`AI drafting unavailable for ${metric}`);}
    else{applyGenerated(r);toast(r.faithfulness==="failed"?`${metric}: numbers need review`:`Commentary drafted for ${metric}`);}
  }
  catch(e){if(runId===(globalThis._genRunId||0)&&currentPeriod===gp&&activeDatasetId===gd)toast("Retry failed: "+e.message);}
  if(runId===(globalThis._genRunId||0)){generatingSet.delete(metric);renderCards();}
}
function streakBadge(s){
  if(!s)return"";
  const up=s.direction==="growing";
  return`<span class="delta ${up?"good":"bad"}" title="${esc(s.start_period)} → ${esc(s.end_period)}">${s.months}-month ${up?"rise":"decline"}</span>`;
}

// The review order of the queue, and the words each group goes by.
const QUEUE_GROUPS=[["exception","Exceptions"],["review","Needs review"],["approved","Approved"],["nodata","No data this period"]];
function queueGroup(f){
  if(!f.has_data)return "nodata";
  // An approved anomaly is dealt with: it moves to Approved, so the tiles agree with
  // "5 of 5 approved" in the header. A figure that failed the check stays an exception.
  if(f.faithfulness==="failed")return "exception";
  if(f.review_status==="approved")return "approved";
  if(f.is_anomaly)return "exception";
  return "review";
}
function renderStatrow(facts){
  const el=$("statrow");if(!el)return;
  const withData=facts.filter(f=>f.has_data);
  if(!withData.length){el.innerHTML="";return;}
  const n=g=>withData.filter(f=>queueGroup(f)===g).length;
  const drafted=withData.filter(f=>f.narrative).length;
  el.innerHTML=`<span class="qs exc"><b class="nbi-num">${n("exception")}</b> ${n("exception")===1?"exception":"exceptions"}</span>`
    +`<span class="qs rev"><b class="nbi-num">${n("review")}</b> to review</span>`
    +`<span class="qs ok"><b class="nbi-num">${n("approved")}</b> approved</span>`
    +`<span class="qs drafted">${drafted}/${withData.length} drafted</span>`;
}
let shownFacts=[];
function renderPills(){
  const cat=catFilter,pills=[];
  if(cat)pills.push(`Category: ${esc(cat)}<button onclick="clearCatFilter()" aria-label="Clear category filter">${XICON}</button>`);
  if(searchQuery)pills.push(`Search: “${esc(searchQuery)}”<button onclick="clearSearch()" aria-label="Clear search">${XICON}</button>`);
  $("filter-pills").innerHTML=pills.map(p=>`<span class="fpill">${p}</span>`).join("");
}
// Enter/Space activates non-native controls marked role="button" (queue rows,
// source and metric chips, grounded sentences), the same way a <button> would.
document.addEventListener("keydown",e=>{
  const t=e.target;
  if((e.key==="Enter"||e.key===" ")&&t&&t.getAttribute&&t.getAttribute("role")==="button"&&!/^(BUTTON|A|INPUT|SELECT|TEXTAREA)$/.test(t.tagName)){e.preventDefault();t.click();}
});
// Cards act as links: Enter/Space opens, but only when the card itself has focus
// (not one of its inner Accept/Edit/Generate buttons).
function cardKey(e,i){if(e.target===e.currentTarget&&(e.key==="Enter"||e.key===" ")){e.preventDefault();openDetail(i);}}
function clearCatFilter(){setCat("");}
function clearSearch(){searchQuery="";const s=$("search");if(s)s.value="";renderCards();}
/* ---- Statement view: KPIs as a management report, grouped by category ---- */
// Report order for common categories; anything else follows alphabetically, Uncategorized last.
const STMT_ORDER=["revenue","growth","sales","gross profit","profitability","margin","cost","costs","expenses","opex",
  "operating expenses","ebitda","cash","balance sheet","customers","people","headcount","operations"];
let kpiView=(()=>{try{return localStorage.getItem("cb_kpi_view")==="statement"?"statement":"queue";}catch{return "queue";}})();
function setKpiView(v){
  kpiView=v==="statement"?"statement":"queue";
  try{localStorage.setItem("cb_kpi_view",kpiView);}catch{}
  syncKpiView();renderCards();
}
function syncKpiView(){
  const on=kpiView==="statement";
  document.body.classList.toggle("stmt-view",on);
  const q=$("kv-queue"),s=$("kv-statement");
  if(q)q.setAttribute("aria-pressed",String(!on));
  if(s)s.setAttribute("aria-pressed",String(on));
}
function stmtCatRank(c){
  const i=STMT_ORDER.indexOf(String(c||"").toLowerCase());
  return c==="Uncategorized"?1e4:i<0?1e3:i;
}
function planOf(f){
  const a=f.deltas&&f.deltas.budget_var_abs;
  return a==null||f.value==null||f.unavailable?null:f.value-a;
}
function statementHtml(facts){
  const groups={};
  facts.forEach(f=>{(groups[f.category||"Uncategorized"]??=[]).push(f);});
  const cats=Object.keys(groups).sort((a,b)=>stmtCatRank(a)-stmtCatRank(b)||a.localeCompare(b));
  const cell=(t,muted)=>`<td class="nbi-num${muted?" muted":""}">${t}</td>`;
  const delta=(f,key,raw)=>{
    if(raw==null)return cell("–",true);
    const good=raw===0?null:(f.direction_good==="down"?raw<0:raw>0);
    return `<td class="nbi-num ${good===null?"":good?"c-ok":"c-exc"}">${deltaText(f,key)||pct(raw)}</td>`;
  };
  const hasFc=facts.some(f=>f.forecast!=null),hasYtd=facts.some(f=>f.ytd&&f.ytd.value!=null);
  const span=5+(hasFc?1:0)+(hasYtd?2:0),dashes=n=>Array.from({length:n},()=>cell("–",true)).join("");
  const extra=f=>{
    let h=hasFc?delta(f,"forecast",(f.deltas||{}).forecast_var_pct):"";
    if(hasYtd){const y=f.ytd;h+=y&&y.value!=null?cell(fmt(y.value,f.unit))+(y.var_pct==null?cell("–",true):`<td class="nbi-num ${y.var_pct===0?"":(f.direction_good==="down"?y.var_pct<0:y.var_pct>0)?"c-ok":"c-exc"}">${pct(y.var_pct)}</td>`):dashes(2);}
    return h;
  };
  let body="";
  cats.forEach(c=>{
    body+=`<tr class="cat"><td colspan="${span}">${esc(c)}</td></tr>`;
    groups[c].forEach(f=>{
      const i=shownFacts.indexOf(f);
      if(!f.has_data||f.unavailable){
        body+=`<tr class="kpi" data-i="${i}" onclick="openFromStatement(${i})"><td>${esc(f.metric)}</td>${cell("—",true)}${dashes(span-2)}</tr>`;
        return;
      }
      const plan=planOf(f),d=f.deltas||{};
      body+=`<tr class="kpi" data-i="${i}" tabindex="0" role="link" onclick="openFromStatement(${i})" onkeydown="if(event.key==='Enter')openFromStatement(${i})">
        <td>${esc(f.metric)}</td>${cell(fmt(f.value,f.unit))}${cell(plan==null?"–":fmt(plan,f.unit),plan==null)}
        ${delta(f,"budget",d.budget_var_pct)}${delta(f,"mom",d.mom_pct)}${extra(f)}</tr>`;
    });
  });
  return `<div class="stmt-wrap"><table class="stmt"><thead><tr><th>KPI</th><th>Actual</th><th>${esc((globalThis.planName?planName():"plan").replace(/^./,c=>c.toUpperCase()))}</th><th>${esc((globalThis.vsPlan?vsPlan():"vs plan"))}</th><th>${esc(priorPeriodLabel())}</th>${hasFc?"<th>vs forecast</th>":""}${hasYtd?`<th>${esc(ytdLabel())}</th><th>YTD ${esc((globalThis.vsPlan?vsPlan():"vs plan"))}</th>`:""}</tr></thead><tbody>${body}</tbody></table></div>
    <p class="stmt-note">Grouped by category in report order. Categories aren't added up: a category can mix amounts, counts and rates. Pick a KPI to read its commentary.</p>`;
}
function openFromStatement(i){
  const f=shownFacts[i];if(!f)return;
  setKpiView("queue");
  const j=shownFacts.indexOf(f);if(j>=0)openDetail(j);
}
// The table and the detail rail share shownFacts. Preserve each original index when sorting.
const reviewList={filter:"all",sort:null,ascending:true,scope:null};
function paintReviewList(){
  const table=$("review-list");
  if(!table?.nodeType)return;
  if(!currentFacts.length){table.innerHTML='<p role="status">No metrics are available for this close. Check the dataset or period.</p>';return;}
  const scope=JSON.stringify([activeWorkspaceId,activeDatasetId,currentPeriod]);
  if(reviewList.scope!==scope)Object.assign(reviewList,{filter:"all",scope});
  const month=granularity==="month";
  const filters=[
    ["all","All metrics",()=>true],
    ["review","To review",f=>f.has_data&&queueGroup(f)!=="approved"],
    ["reason","Needs a reason",f=>queueGroup(f)!=="approved"&&needsReason(f)],
    ["approved","Approved",f=>queueGroup(f)==="approved"]
  ];
  if(!month)filters.splice(1);
  const rows=shownFacts.map((f,i)=>({f,i}));
  const matches=filters.find(([key])=>key===reviewList.filter)||filters[0];
  const visible=rows.filter(({f})=>matches[2](f));
  const change=f=>f.deltas?.budget_var_pct??f.deltas?.mom_pct;
  const allPlanned=rows.every(({f})=>change(f)==null||f.deltas?.budget_var_pct!=null);
  const fields={metric:f=>f.metric,value:f=>f.value,plan:f=>f.budget,change};
  const get=fields[reviewList.sort];
  if(get)visible.sort(({f:a},{f:b})=>{
    const x=get(a),y=get(b);
    if(x==null||y==null)return (x==null)-(y==null);
    return (reviewList.ascending?1:-1)*(typeof x==="string"?x.localeCompare(y):x-y);
  });
  reviewList.indices=visible.filter(({f})=>f.has_data).map(({i})=>i);
  const header=(key,title)=>`<th scope="col" class="rv-${key}" aria-sort="${reviewList.sort!==key?"none":reviewList.ascending?"ascending":"descending"}"><button type="button" data-sort="${key}">${esc(title)} <span class="rv-sort-ico" aria-hidden="true">${reviewList.sort!==key?"↕":reviewList.ascending?"↑":"↓"}</span></button></th>`;
  table.innerHTML=`<div class="rv-tools" role="group" aria-label="Review status">${filters.map(([key,title,test])=>`<button type="button" data-filter="${key}" aria-pressed="${matches[0]===key}">${title} <small class="nbi-num">${rows.filter(({f})=>test(f)).length}</small></button>`).join("")}</div>
    <div class="rv-table-wrap"><table aria-label="Metric review queue"><thead><tr>${header("metric","Metric")}${header("value","Actual")}${header("plan",capFirst(planName()))}${header("change",allPlanned?vsPlan():"Change")}<th class="rv-trend" scope="col">Trend</th><th scope="col">Review status</th></tr></thead>
    <tbody>${visible.map(({f,i})=>{
      const v=change(f),plan=f.deltas?.budget_var_pct!=null;
      const tone=!v?"":(f.direction_good==="down"?v<0:v>0)?"c-ok":"c-exc";
      const status=!f.has_data?"No data":generatingSet.has(f.metric)?"Drafting…":f.faithfulness==="failed"?"Check figures":overviewState(f);
      const statusCls=status==="Approved"?"c-ok":status==="Check figures"?"failed":status==="Needs a reason"?"missing":status==="Drafting…"?"drafting":"";
      return `<tr ${f.has_data?`data-row="${i}"`:""}><th scope="row">${f.has_data?`<button type="button">${esc(f.metric)}</button>`:esc(f.metric)}${f.is_anomaly&&queueGroup(f)==="exception"?"<small class='rv-flag'>Anomaly</small>":f.faithfulness==="failed"?"<small class='rv-flag err'>Figure check failed</small>":""}</th>
        <td class="nbi-num">${f.has_data?fmt(f.value,f.unit):"—"}</td><td class="rv-plan nbi-num">${fmt(f.budget,f.unit)}</td>
        <td class="rv-change nbi-num ${tone}">${v==null?"—":esc(deltaText(f,plan?"budget":"mom")||pct(v))}${v==null||allPlanned?"":`<small>${esc(plan?vsPlan():priorPeriodLabel())}</small>`}</td>
        <td class="rv-trend">${overviewSpark(f)}</td><td><span class="ov-status ${statusCls}">${status}</span></td></tr>`;
    }).join("")}</tbody></table></div>${visible.length?"":'<div class="rv-empty" role="status"><p>No metrics match these filters.</p><button type="button" class="btn sm" data-clear>Clear filters</button></div>'}`;
  table.onclick=e=>{
    const el=e.target.closest("[data-row],button[data-filter],button[data-sort],button[data-clear]");
    if(!el)return;
    const d=el.dataset;
    if(d.row!=null){openDetail(+d.row);$("main").scrollTop=0;return;}
    if(d.clear!=null){reviewList.filter="all";clearSearch();clearCatFilter();return;}
    if(d.filter)reviewList.filter=d.filter;
    if(d.sort){reviewList.ascending=reviewList.sort===d.sort?!reviewList.ascending:d.sort==="metric";reviewList.sort=d.sort;}
    paintReviewList();
    table.querySelector(d.filter?`[data-filter="${d.filter}"]`:`[data-sort="${d.sort}"]`)?.focus({preventScroll:true});
  };
}
function renderCards(){
  const cat=catFilter;
  let facts=cat?currentFacts.filter(f=>(f.category||"Uncategorized")===cat):currentFacts;
  if(searchQuery)facts=facts.filter(f=>factMatches(f,searchQuery));
  // Review order: exceptions first, approved and empty KPIs last; stable within a group.
  const order=Object.fromEntries(QUEUE_GROUPS.map(([g],i)=>[g,i]));
  facts=facts.map((f,i)=>[f,i]).sort((x,y)=>order[queueGroup(x[0])]-order[queueGroup(y[0])]||x[1]-y[1]).map(x=>x[0]);
  shownFacts=facts;
  paintReviewList();
  renderStatrow(facts);renderPills();renderBulkApprove();
  if(!currentFacts.length){$("cards").innerHTML=`<div class="empty-state">No KPIs to show. Select KPIs during import, or switch dataset.</div>`;return;}
  if(!facts.length){$("cards").innerHTML=`<div class="empty-state">No KPIs match ${searchQuery?`“${esc(searchQuery)}”`:"these filters"}. <button class="linkbtn" onclick="clearSearch();clearCatFilter()">Clear filters</button></div>`;return;}
  syncKpiView();
  if(kpiView==="statement"){$("cards").innerHTML=statementHtml(facts);return;}
  const q=searchQuery;let html="",last=null;
  facts.forEach((f,i)=>{
    const g=queueGroup(f);
    if(g!==last){
      html+=`<div class="q-grp">${QUEUE_GROUPS.find(x=>x[0]===g)[1]}<span class="nbi-num">${facts.filter(x=>queueGroup(x)===g).length}</span></div>`;
      last=g;
    }
    html+=queueRow(f,i,q);
  });
  $("cards").innerHTML=html;
  autoSelect();
}
// One queue row: status dot, name, the variance that matters, and the state in words.
function queueRow(f,i,q){
  const g=queueGroup(f);
  if(!f.has_data)return `<div class="qi nodata"><i class="dot" aria-hidden="true"></i><span class="qn">${hl(f.metric,q)}</span><span class="qsub">${f.unavailable_reason?esc(f.unavailable_reason):`No data for ${esc(fmtPeriod(currentPeriod))}`}</span></div>`;
  const plan=f.deltas.budget_var_pct,v=plan!=null?plan:f.deltas.mom_pct;
  const vLabel=plan!=null?(globalThis.vsPlan?vsPlan():"vs plan"):priorPeriodLabel();
  const good=v==null||v===0?null:(f.direction_good==="down"?v<0:v>0);
  const tone=good===null?"":good?"c-ok":"c-exc";
  const state=generatingSet.has(f.metric)?"Drafting…"
    :g==="exception"?(f.is_anomaly?"Anomaly":"A number doesn't match the data")
    :g==="approved"?(f.is_anomaly?"Approved · anomaly":"Approved"):f.narrative?"Draft ready":"Not drafted";
  const sel=!!(detailFact&&detailFact.metric===f.metric);
  const tip=anomalyWhy(f);
  return `<div class="qi ${g}${sel?" on":""}" data-i="${i}"${tip?` title="${esc(tip)}"`:""} onclick="openDetail(${i})" onkeydown="cardKey(event,${i})" tabindex="0" role="link"${sel?' aria-current="true"':""} aria-label="${esc(f.metric)}, ${esc(f.unavailable?"no value":fmt(f.value,f.unit))}, ${esc(state)}">
    <i class="dot" aria-hidden="true"></i><span class="qn">${hl(f.metric,q)}</span>
    <span class="qv nbi-num ${tone}">${v==null?"–":deltaText(f,plan!=null?"budget":"mom")||pct(v)}</span>
    <span class="qsub"><span class="nbi-num">${f.unavailable?"—":fmt(f.value,f.unit)}</span> · ${esc(vLabel)} · ${esc(state)}</span></div>`;
}
function markQueueSelection(){
  document.querySelectorAll("#cards .qi[data-i]").forEach(el=>{
    const f=shownFacts[+el.dataset.i],on=!!(f&&detailFact&&f.metric===detailFact.metric);
    el.classList.toggle("on",on);
    if(on)el.setAttribute("aria-current","true");else el.removeAttribute("aria-current");
  });
}
// Wide screens always show a document: keep the open KPI (refreshed to this
// period's figures) or open the first one in review order.
const wideWorkspace=window.matchMedia?window.matchMedia("(min-width: 901px)"):{matches:true};
function autoSelect(){
  if($("review-list")?.nodeType&&!currentPlace.detail)return;
  if(!wideWorkspace.matches||$("v-dashboard").style.display==="none")return;
  const cur=detailFact?shownFacts.findIndex(f=>f.metric===detailFact.metric&&f.has_data):-1;
  if(cur>=0){if(shownFacts[cur]!==detailFact)openDetail(cur,{fromRoute:true});return;}
  const first=shownFacts.findIndex(f=>f.has_data);
  if(first>=0)openDetail(first,{fromRoute:true});
}

/* ---------- charts ---------- */
function sparkline(trend,dir,w=110,h=34,unit=""){
  const vals=trend.map(t=>t.value).filter(v=>v!=null);if(vals.length<2)return"";
  const bvals=trend.map(t=>t.budget).filter(v=>v!=null);
  const all=vals.concat(bvals),min=Math.min(...all),max=Math.max(...all),sp=(max-min)||1;
  const X=i=>2+i*(w-6)/(trend.length-1),Y=v=>h-3-((v-min)/sp)*(h-8);
  const monthsApart=(a,b)=>{const[ay,am]=a.split("-").map(Number),[by,bm]=b.split("-").map(Number);return by*12+bm-(ay*12+am);};
  const line=key=>trend.map((t,i)=>{if(t[key]==null)return"";const cont=i&&trend[i-1][key]!=null&&monthsApart(trend[i-1].period,t.period)===1;return`${cont?"L":"M"}${X(i).toFixed(1)},${Y(t[key]).toFixed(1)}`;}).join(" ");
  const areaPts=trend.map((t,i)=>t.value!=null?`${X(i).toFixed(1)},${Y(t.value).toFixed(1)}`:"").filter(Boolean);
  const area=`M${areaPts[0]} `+trend.map((t,i)=>t.value!=null?`L${X(i).toFixed(1)},${Y(t.value).toFixed(1)}`:"").join(" ")+` L${X(trend.length-1).toFixed(1)},${h} L${X(0).toFixed(1)},${h} Z`;
  const stroke=trendColor(trend,dir);const li=trend.length-1;
  const first=trend.find(t=>t.value!=null),last=trend[li];
  const tip=`Actual — solid · Plan — dashed\n${first?first.period+": "+fmt(first.value,unit)+" → ":""}${last.period}: ${fmt(last.value,unit)}`;
  return`<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="flex:none"><title>${esc(tip)}</title>
    <path d="${area}" fill="${stroke}" opacity="0.08"/>
    <path d="${line("budget")}" stroke="var(--mut2)" stroke-width="1.6" stroke-dasharray="3 3" stroke-linecap="round" fill="none" opacity="0.7"/>
    <path d="${line("value")}" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    <circle cx="${X(li).toFixed(1)}" cy="${Y(trend[li].value).toFixed(1)}" r="2.6" fill="${stroke}"/></svg>`;
}
function trendColor(trend,dir){
  const v=trend.map(t=>t.value).filter(x=>x!=null);if(v.length<2)return"var(--mut2)";
  const up=v[v.length-1]>=v[0],good=dir==="down"?!up:up;return good?"var(--green2)":"var(--red)";
}

/* ---- Chart.js: interactive, theme-aware detail charts ---- */
const chartReg={};                       // canvasId -> Chart instance
function cssv(name){return getComputedStyle(document.documentElement).getPropertyValue(name).trim();}
function chartTheme(){
  return {ink:cssv("--ink2")||"#33413a",mut:cssv("--mut2")||"#8a948c",
    grid:cssv("--b08")||"rgba(22,33,27,.09)",accent:cssv("--accent")||"#1e6e50",
    green:cssv("--green2")||"#25835f",red:cssv("--red")||"#b42e2c",card:cssv("--card")||"#fff"};
}
if(window.Chart){
  Chart.defaults.font.family="'Schibsted Grotesk',system-ui,-apple-system,sans-serif";
  Chart.defaults.font.size=11;
  Chart.defaults.animation.duration=matchMedia("(prefers-reduced-motion: reduce)").matches?0:600;
  Chart.defaults.animation.easing="easeOutQuart";
}
function ensureCanvas(id){
  // A prior "no data" state may have replaced the canvas with text; recreate it.
  if($(id))return;
  const box=$("box-"+id);if(!box)return;
  box.innerHTML=`<canvas id="${id}"></canvas>`;
}
function mkChart(id,cfg){
  if(chartReg[id]){chartReg[id].destroy();delete chartReg[id];}
  const cv=$(id);if(!cv||!window.Chart)return;
  chartReg[id]=new Chart(cv.getContext("2d"),cfg);
}
function tooltipCfg(unit,labeler){
  const th=chartTheme();
  return {enabled:true,backgroundColor:th.card,titleColor:th.ink,bodyColor:th.ink,
    borderColor:th.grid,borderWidth:1,padding:9,cornerRadius:8,displayColors:true,boxPadding:4,
    titleFont:{weight:"700"},bodyFont:{weight:"600"},
    callbacks:labeler||{label:c=>` ${c.dataset.label||""}: ${fmt(c.parsed.y,unit)}`}};
}
function renderTrendChart(trend,unit){
  ensureCanvas("c-trend");const box=$("box-c-trend"),note=$("d-trend-axis");if(note)note.textContent="";
  const has=trend.some(t=>t.value!=null||t.budget!=null);
  const months=trend.filter(t=>t.value!=null).length;
  const per=cadenceUnit();$("d-trend-title").textContent=months>1?`${months}-${per} trend`:"Trend";
  {const sub=$("d-trend-title").nextElementSibling;if(sub)sub.textContent=`Actual ${(globalThis.vsPlan?vsPlan():"vs plan")}, by ${per}`;}
  if(!has){if(chartReg["c-trend"]){chartReg["c-trend"].destroy();delete chartReg["c-trend"];}box.innerHTML='<div class="loading">No trend data.</div>';return;}
  const th=chartTheme();
  // Straight segments, no area fill: smoothing invents values between months and
  // a fill implies a zero baseline the axis may not have (docs/ui-standard.md §6).
  mkChart("c-trend",{type:"line",
    data:{labels:trend.map(t=>fmtPeriod(t.period,"axis")),datasets:[
      {label:"Actual",data:trend.map(t=>t.value),borderColor:th.accent,borderWidth:2,tension:0,
        pointRadius:2,pointHoverRadius:4,pointBackgroundColor:th.accent,spanGaps:true,fill:false},
      {label:"Budget",data:trend.map(t=>t.budget),borderColor:th.mut,borderWidth:2,borderDash:[5,4],
        tension:0,pointRadius:0,pointHoverRadius:3,fill:false,spanGaps:true}]},
    options:{responsive:true,maintainAspectRatio:false,interaction:{mode:"index",intersect:false},
      plugins:{legend:{display:false},tooltip:tooltipCfg(unit)},
      scales:{y:{grid:{color:th.grid},ticks:{color:th.mut,maxTicksLimit:5,callback:v=>fmt(v,unit)},border:{display:false}},
        x:{grid:{display:false},ticks:{color:th.mut,maxRotation:0,autoSkip:true,maxTicksLimit:7},border:{color:th.grid}}}}});
  const y=chartReg["c-trend"]&&chartReg["c-trend"].scales&&chartReg["c-trend"].scales.y;
  if(note&&y&&y.min>0)note.textContent=`Axis starts at ${fmt(y.min,unit)}, not zero.`;
}
function renderBvaChart(bva,unit){
  ensureCanvas("c-bva");const box=$("box-c-bva");
  const drop=msg=>{if(chartReg["c-bva"]){chartReg["c-bva"].destroy();delete chartReg["c-bva"];}box.innerHTML=`<div class="loading">${msg}</div>`;};
  if(!bva||bva.actual==null){drop("No data.");return;}
  // Half a comparison reads as a broken chart — say what's missing instead.
  if(bva.budget==null){drop(`No budget loaded for this metric. Actual: <b class="nbi-num">${fmt(bva.actual,unit)}</b>. Attach one from Import → Budget.`);return;}
  const th=chartTheme();
  mkChart("c-bva",{type:"bar",
    data:{labels:[`Actual ${fmt(bva.actual,unit)}`,`Budget ${fmt(bva.budget,unit)}`],datasets:[{label:"",data:[bva.actual,bva.budget],
      backgroundColor:[th.accent,th.mut],borderRadius:5,borderSkipped:false,barThickness:22}]},
    options:{indexAxis:"y",responsive:true,maintainAspectRatio:false,
      plugins:{legend:{display:false},tooltip:tooltipCfg(unit,{label:c=>` ${fmt(c.parsed.x,unit)}`})},
      scales:{x:{beginAtZero:true,grid:{color:th.grid},ticks:{color:th.mut,maxTicksLimit:5,callback:v=>fmt(v,unit)},border:{display:false}},
        y:{grid:{display:false},ticks:{color:th.ink,font:{weight:"600"}},border:{display:false}}}}});
}
function renderBridgeChart(bridge,total,unit){
  ensureCanvas("c-bridge");const box=$("box-c-bridge");
  const sec=$("bridge-sec"),hint=$("bridge-hint");
  if(!bridge||!bridge.length){
    if(chartReg["c-bridge"]){chartReg["c-bridge"].destroy();delete chartReg["c-bridge"];}
    if(sec)sec.style.display="none";if(hint)hint.style.display="";   // hide, don't look broken
    return;
  }
  if(sec)sec.style.display="";if(hint)hint.style.display="none";
  const th=chartTheme();
  let run=0;const steps=bridge.map(b=>{const s={label:b.component,range:[run,run+b.impact],val:b.impact};run+=b.impact;return s;});
  steps.push({label:"Total",range:[0,total],val:total,isTotal:true});
  mkChart("c-bridge",{type:"bar",
    data:{labels:steps.map(s=>s.label),datasets:[{label:"",data:steps.map(s=>s.range),
      backgroundColor:steps.map(s=>s.isTotal?th.ink:s.val>=0?th.green:th.red),
      borderRadius:4,borderSkipped:false}]},
    options:{responsive:true,maintainAspectRatio:false,
      plugins:{legend:{display:false},tooltip:tooltipCfg(unit,{label:c=>` ${c.label}: ${fmt(steps[c.dataIndex].val,unit)}`})},
      scales:{y:{grid:{color:th.grid},ticks:{color:th.mut,maxTicksLimit:5,callback:v=>fmt(v,unit)},border:{display:false}},
        x:{grid:{display:false},ticks:{color:th.ink,font:{weight:"600"}},border:{color:th.grid}}}}});
}
function trendTable(trend,unit){if(!trend.length)return"";return`<details class="tbl"><summary>Show data table</summary><table><thead><tr><th>Period</th><th>Actual</th><th>Budget</th></tr></thead><tbody>${trend.map(t=>`<tr><td>${esc(fmtPeriod(t.period))}</td><td class="nbi-num">${fmt(t.value,unit)}</td><td class="nbi-num">${fmt(t.budget,unit)}</td></tr>`).join("")}</tbody></table></details>`;}

/* ---------- metric detail ---------- */
/* ---- Year to date (F8) ---- */
function ytdLabel(){return fiscalStart()!==1?"Fiscal year to date":"Year to date";}
function ytdUnit(y){return y&&y.step===3?"quarter":y&&y.step===12?"year":"month";}
function ytdFigs(f){
  const y=f.ytd;if(!y||y.value==null)return [];
  const plan=y.budget==null
    ?(y.budget_months?`— (budget for ${y.budget_months} of ${plural(y.months,ytdUnit(y))})`:"—")
    :fmt(y.budget,f.unit);
  return [[`${ytdLabel()} (${plural(y.months,ytdUnit(y))})`,fmt(y.value,f.unit)],[`YTD ${(globalThis.planName?planName():"plan")}`,plan],
    [`YTD ${(globalThis.vsPlan?vsPlan():"vs plan")}`,y.var_pct==null?"—":pct(y.var_pct)],["YTD vs last year",y.yoy_pct==null?"—":pct(y.yoy_pct)]];
}
/* ---- Contributors: one breakdown level under a KPI (F5) ---- */
let contribFor=null;
async function loadContributors(f){
  const panel=$("d-contrib-panel");if(!panel)return;
  const key=`${f.metric}|${currentPeriod}|${granularity}`;contribFor=key;
  if(!f.has_breakdown){panel.style.display="none";$("d-contrib").innerHTML="";return;}
  panel.style.display="";$("d-contrib-title").textContent="Contributors";$("d-contrib-sub").textContent="";
  $("d-contrib").innerHTML='<div class="an-empty">Loading…</div>';
  let r;
  try{r=await api(`/kpis/contributors?metric=${encodeURIComponent(f.metric)}&period=${encodeURIComponent(currentPeriod)}&granularity=${granularity}`);}
  catch(e){if(contribFor===key)$("d-contrib").innerHTML=`<div class="an-empty">${esc(errMsg(e))}</div>`;return;}
  if(contribFor!==key)return;
  $("d-contrib").innerHTML=contributorsHtml(r,f);
  if(r.available){
    $("d-contrib-title").textContent=`By ${String(r.dimension).toLowerCase()}`;
    $("d-contrib-sub").textContent=r.total.var_abs!=null?`Which parts drove the variance ${(globalThis.vsPlan?vsPlan():"vs plan").replace(/^vs /,"to ")}, biggest first.`:"Each part of this KPI, biggest first.";
  }
}
function contributorsHtml(r,f){
  if(!r||!r.available)return `<div class="an-empty">${esc((r&&r.reason)||"No breakdown for this KPI.")}</div>`;
  const u=r.unit||f.unit,hasPlan=r.members.some(m=>m.budget!=null),dim=capFirst(r.dimension);
  // Share of all the movement (0-100%). A share of the net variance runs past 100% when parts offset.
  const gross=r.members.reduce((n,m)=>n+Math.abs(m.var_abs||0),0);
  const share=m=>m.var_abs==null||!gross?"–":Math.round(Math.abs(m.var_abs)/gross*100)+"%";
  const tone=v=>v==null||v===0?"":(f.direction_good==="down"?v<0:v>0)?"c-ok":"c-exc";
  const amount=v=>fmt(v,u,undefined,true);
  // Compare the displayed parts in base units, including each amount's K/M/B precision.
  const rounded=v=>{
    if(u==="count")return Math.round(v)*100;
    const a=Math.abs(v),money=!["number","days","%"].includes(u);
    const scale=money?(a>=1e9?1e9:a>=1e6?1e6:a>=1e3?1e3:1):1;
    const places=money?(scale>=1e6?2:scale===1e3?(a>=1e5?0:1):displayCurrency==="JPY"?0:2):u==="number"?2:1;
    const n=money||u==="%"?Number((a/scale).toFixed(places))
      :Number(new Intl.NumberFormat("en-US",{useGrouping:false,maximumFractionDigits:places}).format(a));
    return Math.sign(v)*Math.round(n*scale*100);
  };
  const rounding=["value",...(hasPlan?["budget","var_abs"]:[])].some(key=>r.total[key]!=null
    &&r.members.every(m=>m[key]!=null)&&r.members.reduce((sum,m)=>sum+rounded(m[key]),0)!==rounded(r.total[key]));
  const rows=r.members.map(m=>`<tr><td>${esc(m.member)}</td><td class="nbi-num">${amount(m.value)}</td>${hasPlan
    ?`<td class="nbi-num">${m.budget==null?"–":amount(m.budget)}</td><td class="nbi-num ${tone(m.var_abs)}">${m.var_abs==null?"–":(m.var_abs>0?"+":"")+amount(m.var_abs)}</td>
      <td class="nbi-num">${share(m)}</td>`:""}</tr>`).join("");
  const t=r.total;
  return `<table class="stmt contrib"><thead><tr><th>${esc(dim)}</th><th>Actual</th>${hasPlan?"<th>Plan</th><th>Variance</th><th>Share of movement</th>":""}</tr></thead>
    <tbody>${rows}<tr class="cat"><td>Total</td><td class="nbi-num">${amount(t.value)}</td>${hasPlan
      ?`<td class="nbi-num">${t.budget==null?"–":amount(t.budget)}</td><td class="nbi-num">${t.var_abs==null?"–":(t.var_abs>0?"+":"")+amount(t.var_abs)}</td><td></td>`:""}</tr></tbody></table>`
    +(rounding?'<p class="stmt-note">Parts may not add to the total exactly because of rounding.</p>':"")
    +(hasPlan?`<p class="stmt-note">Share of movement is each part's slice of all the variance, whichever way it went; the variance column shows the direction.</p>`:"");
}
function metricHash(metric,period){return routeHash({tab:"kpis",period,metric});}
function reviewOrder(){
  const index=shownFacts.indexOf(detailFact);
  return reviewList.indices?.includes(index)?reviewList.indices:shownFacts.map((f,i)=>f.has_data?i:-1).filter(i=>i>=0);
}
function stepReview(step){
  const order=reviewOrder(),i=order[order.indexOf(shownFacts.indexOf(detailFact))+step];
  if(i!=null){openDetail(i);$("main").scrollTop=0;}
}
function openDetail(i,{fromRoute=false}={}){
  const f=shownFacts[i];if(!f||!f.has_data)return;detailFact=f;nav("detail");
  if($("metric-position")?.nodeType){
    const order=reviewOrder(),position=order.indexOf(i);
    $("metric-position").textContent=`${position+1} of ${order.length}`;
    $("metric-prev").disabled=position<=0;
    $("metric-next").disabled=position>=order.length-1;
  }
  loadContributors(f);
  if(!fromRoute)pushRoute(metricHash(f.metric,currentPeriod));
  setDocTitle(`${f.metric} · ${fmtPeriod(currentPeriod)}`);
  // Phones show one pane at a time, so start the document at its top.
  if(!wideWorkspace.matches){$("main").scrollTop=0;window.scrollTo(0,0);}
  markQueueSelection();
  $("d-title").textContent=f.metric;const dg=f.direction_good==="down";
  $("d-sub").innerHTML=`<span class="cat-dot" style="${catStyle(f.category)}"></span>${esc(f.category||"")} · ${esc(fmtPeriod(currentPeriod,"long"))} · <span class="dir-note">${dg?"Lower is better":"Higher is better"}</span>`
    +(f.is_anomaly?' <span class="anom">Anomaly</span>':"");
  const cd=f.chart_data||{};
  const bva=cd.budget_vs_actual||{};
  const d=f.deltas||{};
  const toneOf=v=>v==null||v===0?"":(dg?v<0:v>0)?"c-ok":"c-exc";
  if($("d-kpis")){
    const items=[
      {l:"Actual",v:f.unavailable?"—":fmt(f.value,f.unit),sub:fmtPeriod(currentPeriod,"short"),primary:true},
      {l:capFirst((globalThis.planName?planName():"plan")),v:bva.budget!=null?fmt(bva.budget,f.unit):"—",sub:bva.budget!=null?(globalThis.vsPlan?vsPlan():"vs plan"):"No plan"},
      {l:capFirst((globalThis.vsPlan?vsPlan():"vs plan")),v:deltaText(f,"budget")||"—",sub:d.budget_var_abs!=null&&!isPctKpi(f)?((d.budget_var_abs>0?"+":"")+fmt(d.budget_var_abs,f.unit)):"",tone:toneOf(d.budget_var_pct)},
      ...(f.forecast!=null?[{l:"Forecast",v:fmt(f.forecast,f.unit),sub:deltaText(f,"forecast")?deltaText(f,"forecast")+" vs fcst":"",tone:toneOf(d.forecast_var_pct)}]:[]),
      {l:capFirst(priorPeriodLabel()),v:deltaText(f,"mom")||"—",sub:f.prior_value!=null?fmt(f.prior_value,f.unit):"",tone:toneOf(d.mom_pct)}
    ];
    $("d-kpis").innerHTML=items.map(it=>`<div class="d-kpi${it.primary?" primary":""}"><span class="d-kpi-l">${esc(it.l)}</span><strong class="d-kpi-v nbi-num ${it.tone||""}">${esc(it.v)}</strong>${it.sub?`<span class="d-kpi-s nbi-num">${esc(it.sub)}</span>`:""}</div>`).join("");
  }
  $("d-figs").innerHTML=[["Actual",f.unavailable?"—":fmt(f.value,f.unit)],[capFirst((globalThis.planName?planName():"plan")),bva.budget!=null?fmt(bva.budget,f.unit):"—"],
    [capFirst((globalThis.vsPlan?vsPlan():"vs plan")),deltaText(f,"budget")||"—"],
    ...(f.forecast!=null?[["Forecast",fmt(f.forecast,f.unit)],["Vs forecast",deltaText(f,"forecast")||"—"]]:[]),
    [capFirst(priorPeriodLabel()),deltaText(f,"mom")||"—"],["Vs last year",deltaText(f,"yoy")||"—"],...ytdFigs(f)]
    .map(([k,val])=>`<div><dt>${esc(k)}</dt><dd class="nbi-num">${esc(val)}</dd></div>`).join("");
  $("d-regen").textContent=f.narrative?"Regenerate":"Draft commentary";
  // Restore canvases (an earlier "no data" state may have replaced them with text).
  $("d-trend").innerHTML=trendTable(cd.trend||[],f.unit);
  ensureCanvas("c-trend");ensureCanvas("c-bva");ensureCanvas("c-bridge");
  renderTrendChart(cd.trend||[],f.unit);
  $("d-bva-sub").textContent=f.deltas.budget_var_abs==null?""
    :isPctKpi(f)?`${deltaText(f,"budget")||"–"} ${(globalThis.vsPlan?vsPlan():"vs plan")}`
    :`${fmt(f.deltas.budget_var_abs,f.unit)} ${(globalThis.vsPlan?vsPlan():"vs plan")} (${pct(f.deltas.budget_var_pct)||"–"})`;
  renderBvaChart(cd.budget_vs_actual,f.unit);
  renderBridgeChart(cd.variance_bridge,f.deltas.budget_var_abs,f.unit);
  $("d-narr").className="narr"+(f.narrative?"":" muted");
  renderReviewStrip(f);
  {const rc=$("d-rootcause");if(rc){rc.style.display="none";rc.innerHTML="";}}
  $("d-grounding").style.display="none";groundingData=null;
  if(f.narrative&&f.report_id&&!f.edited){
    // Show the text at once; per-sentence grounding replaces it when it arrives.
    $("d-narr").textContent=f.narrative;
    renderGroundedNarrative(f.report_id);
  }else{
    $("d-narr").innerHTML=f.narrative?esc(f.narrative)+(f.edited&&f.original_narrative?`<details class="tbl" style="margin-top:8px"><summary>Show original (pre-edit)</summary><p style="margin-top:6px;color:var(--mut)">${esc(f.original_narrative)}</p></details>`:""):"No commentary yet. Use Draft commentary above to write it for this KPI.";
  }
  $("d-narr-meta").textContent=narrMeta(f);
  $("d-chips").innerHTML=(f.sources||[]).map(s=>`<span class="chip" role="button" tabindex="0" title="Open source note" data-act="source" data-arg="${esc(s.id)}">${DOCICON}${esc(s.title||s.id)}</span>`).join("");
  renderWhyNone(f);
  // Month two: what last period's approved commentary said, to update rather than rewrite.
  {const pv=$("d-prev"),pc=f.previous_commentary;
    if(pv){pv.style.display=pc?"":"none";if(pc){pv.querySelector("summary").textContent=`What ${fmtPeriod(pc.period,"long")}'s approved commentary said`;pv.querySelector("p").textContent=pc.narrative||"";}}}
  $("d-qa-answer").innerHTML="";$("d-qa").value="";qaThread=[];   // fresh conversation per metric
  if(typeof setDetailMode==="function")setDetailMode("current");
  loadCorrelations(f.metric);
}
/* ---------- narrative drill-down (v3.0) ---------- */
let groundingData=null;
const G_FIELD={
  "current value":"current value","prior-period value":"prior-period value",
  "budget variance (abs)":"budget variance","month-over-month %":"month-over-month",
  "year-over-year %":"year-over-year","budget variance %":"vs plan"};
async function renderGroundedNarrative(reportId){
  const el=$("d-narr");
  let g;
  try{g=await api(`/reports/${reportId}/grounding`);}
  catch{if(detailFact&&detailFact.report_id===reportId)el.textContent=detailFact.narrative||"";return;}
  // The analyst may have opened another KPI while this loaded: never paint its text there.
  if(!detailFact||detailFact.report_id!==reportId)return;
  groundingData=g;
  const sents=(groundingData.sentences||[]);
  if(!sents.length){el.textContent=(detailFact&&detailFact.narrative)||"";return;}
  // Hover shows where each number comes from without a click; a click opens the full panel.
  const traced=s=>[...(s.facts||[]).map(f=>`${G_FIELD[f.field]||f.field} = ${gFmtVal(f.value,f.is_percent)} (computed)`),
    ...(s.context_ids||[]).map(id=>`cited note ${id}`),...(s.kind==="numeric-unverified"?["a figure not traced to the computed facts: check it"]:[])];
  const markFigs=(text,kind)=>kind==="verified"
    ?esc(text).replace(/([+\-\u2212]?(?:(?:CA|AU|NZ|HK|US|SG|A|C|S)\$|[$€£₹¥])?\d[\d,]*(?:\.\d+)?(?:\s*(?:million|billion|thousand|[MBK])\b)?%?)/gi,'<mark class="fig-mark">$1</mark>')
    :esc(text);
  el.innerHTML=(detailFact&&detailFact.faithfulness==="failed"?`<div class="banner err" style="margin:0 0 14px;font-size:13px">${warnIcon()}<span>A figure in this draft did not match the computed data. Check the highlighted sentence before approving.</span></div>`:"")
    +sents.map(s=>{const t=traced(s);return `<span class="gsent ${s.kind}" data-i="${s.idx}" role="button" tabindex="0" title="${esc(t.length?"From: "+t.join("; "):"General statement")}" onclick="showSentenceGrounding(${s.idx})">${markFigs(s.text,s.kind)}</span>`;}).join(" ")
    +`<div class="g-legend">
        ${sents.some(x=>x.kind==="verified")?'<span><i style="border-color:var(--green2)"></i>Verified figure</span>':""}
        ${sents.some(x=>x.kind==="context")?'<span><i style="border-color:var(--accent)"></i>Cited note</span>':""}
        ${sents.some(x=>x.kind==="numeric-unverified")?'<span><i style="border-color:var(--amber);border-top-style:dashed"></i>Unverified figure</span>':""}
      </div>`;
}
function gFmtVal(v,isPct){return isPct?((v>0?"+":"")+v+"%"):fmt(v,"USD");}
function showSentenceGrounding(idx){
  if(!groundingData)return;
  const s=groundingData.sentences[idx];if(!s)return;
  document.querySelectorAll("#d-narr .gsent").forEach(e=>e.classList.toggle("sel",+e.dataset.i===idx));
  const box=$("d-grounding");let html="";
  const gCheck='<svg viewBox="0 0 24 24" fill="none" stroke="var(--green)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" style="width:12px;height:12px;flex:none"><path d="M20 6 9 17l-5-5"/></svg>';
  if(s.facts&&s.facts.length){
    html+=`<div class="g-lbl">Grounded in computed facts</div>`
      +s.facts.map(f=>`<div class="g-fact">${gCheck}<span>${esc(G_FIELD[f.field]||f.field)}</span> = <b>${gFmtVal(f.value,f.is_percent)}</b></div>`).join("");
  }
  if(s.context_ids&&s.context_ids.length){
    const chips=s.context_ids.map(id=>`<span class="chip" role="button" tabindex="0" data-act="source" data-arg="${esc(id)}">${DOCICON}${esc(id)}</span>`).join("");
    html+=`<div class="g-lbl" style="margin-top:${s.facts&&s.facts.length?"11px":"0"}">Cited context</div><div class="chips">${chips}</div>`;
  }
  if(s.kind==="numeric-unverified")
    html+=`<div class="g-warn" style="margin-top:8px">⚠ Contains a figure not traced to a computed fact — flagged for review, never hidden.</div>`;
  if(!html)html=`<div class="g-none">General statement — no specific figure or source grounds this sentence.</div>`;
  box.innerHTML=html;box.style.display="";
}
async function loadCorrelations(metric){
  const el=$("d-correlations");el.innerHTML="";
  try{
    const pairs=await api(`/correlations?metric=${encodeURIComponent(metric)}`);
    if(!pairs.length)return;
    el.innerHTML=`<div class="psub" style="margin:0 0 6px">Correlated metrics (historical)</div>`
      +`<div class="chips">`+pairs.slice(0,4).map(p=>{
        const pos=p.direction==="positive";
        return`<span class="chip" style="color:${pos?"var(--green)":"var(--red)"};background:${pos?"var(--green-bg)":"var(--red-bg)"};border-color:currentColor" title="Pearson r=${p.r}, ${p.months} months">${pos?"↑":"↓"} ${esc(p.metric_b)} (r=${p.r})</span>`;
      }).join("")+`</div>`;
  }catch{}
}
async function regenDetail(){
  if(!detailFact)return;
  await genOne(detailFact.metric,$("d-regen"));
  // openDetail indexes the FILTERED list (shownFacts), not currentFacts.
  const f=currentFacts.find(x=>x.metric===detailFact.metric);
  const i=f?shownFacts.indexOf(f):-1;
  if(i>=0)openDetail(i);
}
// Conversation memory (Phase 3): a per-metric thread of {question, answer} turns.
// openDetail resets it; askQA sends the recent turns so follow-ups ("why?",
// "vs last year?") resolve against the conversation.
let qaThread=[];
function renderQAThread(pending){
  const el=$("d-qa-answer");if(!el)return;
  if(!qaThread.length&&!pending){el.innerHTML="";return;}
  const turns=qaThread.map(t=>{
    const srcs=(t.sources||[]).map(s=>`<span class="chip" role="button" tabindex="0" data-act="source" data-arg="${esc(s.id)}">${DOCICON}${esc(s.title||s.id)}</span>`).join("");
    return `<div class="qa-turn">
      <div class="qa-q">${esc(t.question)}</div>
      <div class="qa-a"><div class="narr" style="font-size:15px">${esc(t.answer)}</div>
        ${(srcs||t.grounded)?`<div class="chips" style="margin-top:8px">${srcs}${t.grounded?seal(true):""}</div>`:""}</div>
    </div>`;
  }).join("");
  const wait=pending?`<div class="qa-turn"><div class="qa-q">${esc(pending)}</div>
    <div class="qa-a"><div class="loading" style="padding:6px 0"><span class="spin"></span> Thinking…</div></div></div>`:"";
  el.innerHTML=`<div class="qa-thread">${turns}${wait}</div>`;
  el.scrollTop=el.scrollHeight;
}
async function askQA(){
  const q=$("d-qa").value.trim();if(!q||!detailFact)return;
  if(detailFact.aggregated){$("d-qa-answer").innerHTML='<div class="banner info" style="margin:0">Follow-up Q&A works at the monthly level — switch the dashboard to Month, open this metric, and ask again.</div>';return;}
  $("d-qa").value="";
  renderQAThread(q);   // show the question immediately with a thinking indicator
  try{
    const history=qaThread.map(t=>({question:t.question,answer:t.answer}));
    const r=await api("/ask",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({metric:detailFact.metric,period:detailFact.period||currentPeriod,question:q,history})});
    qaThread.push({question:q,answer:r.answer||"No grounded answer available.",sources:r.sources||[],grounded:r.grounded});
    renderQAThread();
  }catch(e){
    renderQAThread();
    $("d-qa-answer").insertAdjacentHTML("beforeend",`<div class="banner err" style="margin:8px 0 0">${esc(e.message)}</div>`);
  }
}

/* ---------- generation & feedback ---------- */
async function genOne(metric,btn){
  const regen=btn&&/regenerat/i.test(btn.textContent),gp=currentPeriod,gd=activeDatasetId,runId=(globalThis._genRunId||0);
  generatingSet.add(metric);renderCards();
  try{
    const r=await api("/generate-insight",{method:"POST",headers:{"Content-Type":"application/json","X-Dataset-Id":String(gd)},
      body:JSON.stringify({metric,period:gp,force:regen})});
    if(runId!==(globalThis._genRunId||0)||currentPeriod!==gp||activeDatasetId!==gd){generatingSet.delete(metric);return;}   // user moved on — drop result
    generatingSet.delete(metric);
    if(!r||r._providerFailed||!r.narrative){
      renderCards();updateGenButton();
      toast(r&&r._error?r._error:`AI drafting unavailable for ${metric}`);
      return;
    }
    applyGenerated(r);renderCards();updateGenButton();
    toast(r.faithfulness==="failed"?`${metric}: numbers need review`:(r.cached?"Served from cache — no LLM cost":`Commentary drafted for ${metric}`));
  }catch(e){
    if(runId===(globalThis._genRunId||0)&&currentPeriod===gp&&activeDatasetId===gd){generatingSet.delete(metric);renderCards();toast("Failed: "+errMsg(e));}
  }
}
// Rough per-narrative cost estimate (gpt-4o-class: ~1.5k prompt + ~180 completion tokens).
const EST_COST_PER_NARR=0.006;
let generatingSet=new Set(), skipRise=false, _genRunId=0;
// Simple concurrency pool: run `worker` over `items`, at most `n` in flight.
/* ---------- a big movement with no recorded reason asks for one, right where it's read ---------- */
// One sentence is enough: the KPI, month and note type are filled in for the analyst.
async function saveQuickReason(){
  const f=detailFact,body=($("rb-text")&&$("rb-text").value||"").trim();
  if(!f||!body){toast("Write the reason first");return;}
  try{
    await api("/context",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
      type:"event_note",title:`Why ${f.metric} moved in ${fmtPeriod(currentPeriod,"long")}`,body,metric_tags:[f.metric],
      effective_date:currentPeriod,scope:"dataset",effective_until:$("rb-rec")&&$("rb-rec").checked?"ongoing":null})});
    const metric=f.metric,had=!!f.narrative;
    await loadFacts();
    const i=shownFacts.findIndex(x=>x.metric===metric);if(i>=0)openDetail(i,{fromRoute:true});
    toast(had?"Reason saved. Regenerate to use it in the commentary.":"Reason saved. Draft the commentary to use it.");
  }catch(e){toast("Couldn't save the reason: "+errMsg(e));}
}
// "Big" is the same rule the close checklist uses: an anomaly, or further from plan than
// the dataset's threshold (10% unless changed in the dataset menu).
function reasonThreshold(){return (typeof activeDatasetObj!=="undefined"&&activeDatasetObj&&activeDatasetObj.reason_threshold_pct)||10;}
function bigMove(f){
  if(f.needs_reason_flag!=null)return !!f.needs_reason_flag;
  const plan=f.deltas&&f.deltas.budget_var_pct;
  return !!f.is_anomaly||(plan!=null&&Math.abs(plan)>reasonThreshold());
}
function needsReason(f){
  if(!f||!f.has_data)return false;
  // Same rule as the close checklist: a note tagged with this KPI for this month.
  if(f.reason_note!==undefined){if(f.reason_note)return false;}
  else if(f.sources&&f.sources.length)return false;
  return bigMove(f);
}
// Why a month was flagged, in words: the rule, the comparison and how far out it is.
function anomalyWhy(f){
  const a=f&&f.anomaly;if(!f||!f.is_anomaly||!a)return "";
  const z=Math.abs(a.z).toFixed(1),t=a.threshold,u=typeof cadenceUnit==="function"?cadenceUnit():"month";
  return a.basis==="seasonal"
    ?`Anomaly: this ${u}'s change differs from the same ${u} last year by ${z}× the usual spread (flagged above ${t}×), so a normal seasonal swing isn't flagged.`
    :`Anomaly: this ${u}'s change is ${z}× the usual ${u}-to-${u} spread (flagged above ${t}×). Once a few ${u}s each have a year-earlier comparison, it is judged against the same ${u} last year instead.`;
}
function renderWhyNone(f){
  const el=$("d-why");if(!el)return;
  const why=anomalyWhy(f);
  if(!needsReason(f)){el.innerHTML=why?`<p class="anom-why">${esc(why)}</p>`:"";return;}
  const t=f.reason_trigger,lim=reasonThreshold();
  const what=t&&t.kind==="part"&&t.unplanned
    ?`${esc(t.part)} had no plan and came in at ${esc(fmt(t.var_abs,f.unit))}, ${esc(pct(t.var_pct)||"")} of the plan for ${esc(f.metric)}, past the ${esc(String(lim))}% threshold. `
    :t&&t.kind==="part"
    ?`${esc(t.part)} is ${esc(pct(t.var_pct)||"")} ${esc((globalThis.vsPlan?vsPlan():"vs plan"))} (${esc((t.var_abs>0?"+":"")+fmt(t.var_abs,f.unit))}), past the ${esc(String(lim))}% threshold, even though the total is ${esc(deltaText(f,"budget")||"within it")}. `
    :t&&t.kind==="total"?`It's ${esc(deltaText(f,"budget")||"")} ${esc((globalThis.vsPlan?vsPlan():"vs plan"))}, past the ${esc(String(lim))}% threshold. `:"";
  const unit=cadenceUnit();
  if(canReview()&&granularity==="month"){
    el.innerHTML=(why?`<p class="anom-why">${esc(why)}</p>`:"")
      +`<div class="reason-box"><div class="reason-head"><label class="lbl" for="rb-text">Why did ${esc(f.metric)} move?</label>${what?`<p class="reason-sub">${what}</p>`:""}</div>
        <textarea id="rb-text" rows="2" placeholder="Record the operational driver for this variance…"></textarea>
        <div class="reason-row"><label class="rb-rec"><input type="checkbox" id="rb-rec"> Applies every ${esc(unit)} until turned off</label>
          <span style="flex:1"></span><button type="button" class="linkbtn" data-act="reason" data-arg="${esc(f.metric)}">More options</button>
          <button type="button" class="btn sm primary" onclick="saveQuickReason()">Save reason</button></div></div>`;
    return;
  }
  el.innerHTML=(why?`<p class="anom-why">${esc(why)}</p>`:"")+`<div class="why-none" role="note"><span><b>No reason recorded.</b> ${what}${canReview()
    ?`Open a ${esc(unit)} close to record its reason.`
    :"An analyst can add the reason as a context note."}</span></div>`;
}
// The note's first line: the movement it explains, so the reason is written against the numbers.
function reasonStarter(f){
  if(!f||!f.has_data||f.unavailable)return "";
  const d=f.deltas||{},when=fmtPeriod(currentPeriod,"long");
  const vs=d.budget_var_abs!=null
    ?`${deltaText(f,"budget")||"–"} ${(globalThis.vsPlan?vsPlan():"vs plan")} (${d.budget_var_abs>0?"+":""}${fmt(d.budget_var_abs,f.unit)})`
    :d.mom_pct!=null?`${deltaText(f,"mom")||"–"} ${priorPeriodLabel()}`:"";
  return `${f.metric} was ${fmt(f.value,f.unit)} in ${when}${vs?`, ${vs}`:""}. Reason: `;
}
// Opens the close's Context tab with a new note already pointed at this KPI and month.
function addReasonFor(metric){
  nav("context");
  setTimeout(()=>{
    ctxNew();
    $("c-type").value="event_note";
    // Always this KPI's prefill: an unsaved note for another KPI must not be filed under this one.
    $("c-title").value=`Why ${metric} moved in ${fmtPeriod(currentPeriod,"long")}`;
    $("c-tags").value=metric;
    if($("c-scope"))$("c-scope").value="dataset";
    if(granularity==="month")$("c-date").value=currentPeriod;
    const body=$("c-body");
    body.value=reasonStarter((currentFacts||[]).find(f=>f.metric===metric))||"";
    body.focus();body.setSelectionRange&&body.setSelectionRange(body.value.length,body.value.length);
  },60);
}

/* ---------- bulk approve: only drafts a person doesn't need to read one by one ---------- */
// A draft qualifies when every figure passed the check and nothing about the KPI is unusual.
// Anomalies and flagged drafts stay out on purpose: those are the ones worth reading.
function bulkApprovable(facts){
  return (facts||[]).filter(f=>f.has_data&&f.report_id&&f.narrative&&f.faithfulness==="passed"
    &&!f.is_anomaly&&f.review_status!=="approved");
}
function renderBulkApprove(){
  const el=$("q-bulk");if(!el)return;
  const ok=granularity==="month"?bulkApprovable(currentFacts):[];
  const held=(currentFacts||[]).filter(f=>f.has_data&&f.narrative&&f.review_status!=="approved").length-ok.length;
  el.innerHTML=ok.length>1?`<button class="btn" onclick="bulkApprove()">Approve ${plural(ok.length,"checked draft","checked drafts")}</button>
    <small>Every figure in these passed the check.${held?` ${plural(held,"anomaly or flagged draft stays","anomalies and flagged drafts stay")} for you to read.`:""}</small>`:"";
}
async function bulkApprove(){
  const ok=bulkApprovable(currentFacts);if(!ok.length)return;
  const names=ok.slice(0,5).map(f=>f.metric).join(", ")+(ok.length>5?` and ${ok.length-5} more`:"");
  if(!await modalConfirm(`Approve ${plural(ok.length,"draft")}?`,`${names}. Every figure in these drafts passed the check against the computed facts. You can still edit or request changes on any of them later.`,{okLabel:"Approve",danger:false}))return;
  let failed=0;const approved=[];
  await runPool(ok,4,async f=>{
    const before=f.review_status||null;
    try{await api(`/reports/${f.report_id}/review`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({status:"approved"})});
      f.review_status="approved";approved.push({f,before});}
    catch{failed++;}
  });
  afterBulkReview();
  const msg=failed?`Approved ${approved.length}; ${plural(failed,"draft")} failed, try again`:`Approved ${plural(approved.length,"draft")}`;
  if(approved.length)toastAction(msg,"Undo",()=>undoBulkApprove(approved));else toast(msg);
}
function afterBulkReview(){overviewFor=null;boardPackFor=null;renderCards();renderMonthHead();loadCloseMeta();}
// Put each draft back to the review state it had before the bulk approval.
async function undoBulkApprove(approved){
  let failed=0;
  await runPool(approved,4,async({f,before})=>{
    try{await api(`/reports/${f.report_id}/review`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({status:before||"draft"})});
      f.review_status=before;}
    catch{failed++;}
  });
  afterBulkReview();
  toast(failed?`Undid ${approved.length-failed}; ${plural(failed,"approval")} couldn't be undone`:`Undid ${plural(approved.length,"approval")}`);
}

async function runPool(items,n,worker){
  let i=0;
  await Promise.all(Array(Math.min(n,items.length)).fill(0).map(async()=>{
    while(i<items.length){const it=items[i++];await worker(it);}
  }));
}
function ungeneratedFacts(){return currentFacts.filter(f=>f.has_data&&!f.narrative&&!f.aggregated);}
function updateGenButton(){
  const btn=$("gen-all");if(!btn||btn.disabled)return;
  if(granularity!=="month"){btn.style.display="none";return;}
  btn.style.display="";
  const n=ungeneratedFacts().length;
  if(!n){btn.innerHTML=`Redraft all<small>commentary is up to date</small>`;return;}
  btn.innerHTML=`Draft ${plural(n,"commentary","commentaries")}<small>≈ $${(n*EST_COST_PER_NARR).toFixed(2)} · ~${n*7}s</small>`;
}
function applyGenerated(r){
  if(!r||r._providerFailed||!r.narrative)return;
  const f=currentFacts.find(x=>x.metric===r.metric);
  // A new draft is a new report: it starts unreviewed, unedited, with no change request.
  if(f)Object.assign(f,{narrative:r.narrative,sources:r.sources||[],confidence:r.confidence,
    faithfulness:r.faithfulness,report_id:r.report_id,cost_usd:r.cost_usd,
    trend_streak:r.trend_streak||f.trend_streak,generated_by:r.generated_by,
    review_status:r.report_id!==f.report_id?null:f.review_status,
    edited:r.report_id!==f.report_id?false:f.edited,original_narrative:r.report_id!==f.report_id?null:f.original_narrative,
    change_note:r.report_id!==f.report_id?null:f.change_note});
  // The KPI open on screen shows its new draft straight away (only when Metric Review is actually open).
  if(f&&detailFact&&detailFact.metric===f.metric&&$("v-dashboard")?.classList.contains("detail-open")){
    const i=shownFacts.findIndex(x=>x.metric===f.metric);if(i>=0)openDetail(i,{fromRoute:true});
  }
}
async function generateAll(){
  if(currentUser&&currentUser.role==="viewer")return;
  const targets=(granularity==="month"?ungeneratedFacts():[]);
  const all=currentFacts.filter(f=>f.has_data&&!f.aggregated);
  const list=targets.length?targets:all;   // if all done, regenerate all
  if(!list.length){toast("Nothing to generate at this granularity");return;}
  const btn=$("gen-all");btn.disabled=true;
  const gp=currentPeriod,gg=granularity,gd=activeDatasetId,force=!targets.length,total=list.length,runId=(globalThis._genRunId=(globalThis._genRunId||0)+1);
  generatingSet=new Set(list.map(f=>f.metric));skipRise=true;renderCards();
  {const b=$("import-banner");if(b&&b.classList.contains("info"))b.style.display="none";}
  let done=0,errors=0,stopMsg=null;
  const stale=()=>runId!==(globalThis._genRunId||0)||currentPeriod!==gp||granularity!==gg||activeDatasetId!==gd;
  await runPool(list,3,async(f)=>{
    if(stopMsg||stale()){generatingSet.delete(f.metric);return;}   // workspace/period changed or limit hit — stop immediately
    try{
      const r=await api("/generate-insight",{method:"POST",headers:{"Content-Type":"application/json","X-Dataset-Id":String(gd)},
        body:JSON.stringify({metric:f.metric,period:gp,force})});
      if(stale())return;   // user moved on — drop the result
      if(!r||r._providerFailed||!r.narrative){errors++;if(r&&r._error&&!stopMsg)stopMsg=r._error;}
      else applyGenerated(r);
    }catch(e){if(stale())return;errors++;if(e.status===429||e.status===402)stopMsg=e.message;}   // leave the card un-drafted; user can retry
    if(stale())return;
    generatingSet.delete(f.metric);done++;
    btn.innerHTML=`<span class="spin"></span> ${done} of ${total}`;
    renderCards();
  });
  if(runId!==(globalThis._genRunId||0))return;
  skipRise=false;btn.disabled=false;generatingSet.clear();updateGenButton();
  if(currentPeriod!==gp||granularity!==gg||activeDatasetId!==gd)return;
  // Head, tiles, banner and cards must agree once generation finishes (QA #8).
  setFreshness();maybePromptGenerate();renderCards();
  if(stopMsg&&errors===total){toast(stopMsg);return;}
  if(errors){toast(stopMsg||`${plural(errors,"KPI wasn't","KPIs weren't")} drafted. Try again in a moment.`);return;}
  const failed=currentFacts.filter(f=>f.faithfulness==="failed").length;
  toast(failed?`Done: ${plural(failed,"draft needs","drafts need")} review`:"All commentary drafted");
}
async function feedback(id,action,btn,extra){
  try{
    await api("/feedback",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({report_id:id,action,...extra})});
    if(btn)btn.classList.add(action==="accepted"?"on":"on-bad");
    toast(action==="accepted"?"Accepted":action==="rejected"?"Rejected":"Edit saved");
  }catch(e){toast("Couldn't save feedback: "+e.message);}
}
async function rejectNarr(id,btn){
  const r=await modalInput("Reject commentary",{label:"Why is this wrong? (optional)",textarea:true,placeholder:"e.g. attributes the drop to the wrong cause",okLabel:"Reject"});
  if(r===null)return;   // cancelled
  feedback(id,"rejected",btn,{reason:r||null});
}
async function editNarr(id,restoredText){
  const f=currentFacts.find(x=>x.report_id===id);
  const cur=(f&&f.narrative)||"";
  const t=restoredText??await modalInput(`Edit commentary${f?": "+f.metric:""}`,{label:"Commentary",value:cur,textarea:true,okLabel:"Save edit"});
  if(t==null||!t.trim()||t===cur)return;
  try{
    const r=await api("/feedback",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({report_id:id,action:"edited",edited_text:t})});
    const bad=(r&&r.unverified)||[],wrong=(r&&r.direction)||[];
    toast(wrong.length?`Edit saved, but flagged: ${wrong[0]}.`
      :bad.length?`Edit saved. ${plural(bad.length,"figure isn't","figures aren't")} in the checked draft or its notes, so it's flagged for review.`
      :f&&f.review_status==="approved"?"Edit saved. It needs approving again.":"Edit saved");
    const metric=f&&f.metric;await loadFacts();overviewFor=null;loadCloseMeta();
    if(metric){const i=shownFacts.findIndex(x=>x.metric===metric);if(i>=0)openDetail(i,{fromRoute:true});}
  }catch(e){toast("Couldn't save the edit: "+errMsg(e));}
}

/* ---------- digest ---------- */
let digestGenerating=false;
let digestRevision=0;
let digestNow=null;   // this close's digest as leadership would receive it
// The digest reads as one document: a title, then each mover as a numbered section.
function renderDigest(d){
  const items=(d&&d.items)||[];
  const judged=items.filter(it=>it.faithfulness).length,checked=items.filter(it=>it.faithfulness==="passed").length;
  const sentAt=d&&(d.sent_at||d.created_at);
  const meta=[d&&d.total_kpis?`${d.approved_kpis} of ${plural(d.total_kpis,"KPI","KPIs")} approved`:null,
    sentAt?`Sent ${esc(fmtDate(sentAt))}`:"Not sent yet",
    judged?`${checked} of ${judged} figure checks passed`:null].filter(Boolean).join(" · ");
  const heading=`<header class="dg-head"><p class="dg-kick">Executive digest · ${esc(fmtPeriod(d.period))}</p>
    <h2>${esc(fmtPeriod(d.period,"long"))}: the largest movements against plan</h2><p class="dg-meta">${meta}</p></header>`;
  return heading+(items.map((it,i)=>{
    const v=it.budget_var_abs,f={unit:it.unit,deltas:{budget_var_abs:it.budget_var_abs,budget_var_pct:it.budget_var_pct}};
    const good=v==null||v===0?null:(it.direction_good==="down"?v<0:v>0);
    return `<section class="dg-sec"><span class="dg-n nbi-num" aria-hidden="true">${esc(i+1)}</span><div>
      <p class="dg-metric">${esc(it.metric)}</p><h3>${esc(it.headline)}</h3>
      ${it.detail?`<p class="dg-body">${esc(it.detail)}</p>`:""}
      <div class="dg-figs">
        ${v!=null?`<span class="nbi-num ${good===null?"":good?"c-ok":"c-exc"}">${isPctKpi(f)?esc(deltaText(f,"budget")||"–")+" "+esc((globalThis.vsPlan?vsPlan():"vs plan"))
          :`${esc(fmt(v,it.unit||"USD"))} ${esc((globalThis.vsPlan?vsPlan():"vs plan"))} (${esc(pct(it.budget_var_pct)||"–")})`}</span>`:""}
        ${it.faithfulness==="passed"?seal(true):it.faithfulness==="failed"?seal(false):""}
      </div></div></section>`;}).join(""));
}
// Where the close's digest stands: sent, ready to send, or waiting on approvals.
function digestStateBar(d){
  const locked=typeof closeLocked==="function"&&closeLocked();
  if(d.sent_at)return `<div class="dg-state ready" role="status"><b>Sent ${esc(fmtDate(d.sent_at))}.</b> This is the approved commentary it carried.${locked?" Close is locked.":""}</div>`;
  if(d.ready)return `<div class="dg-state ready" role="status"><b>Every KPI is approved.</b> ${locked?"This close is locked — unlock it on Overview to send or resend.":"Before it goes, you'll see exactly who receives it."}</div>`;
  const n=(d.pending||[]).length,names=(d.pending||[]).slice(0,3).join(", ")+(n>3?` and ${n-3} more`:"");
  return `<div class="dg-state wait" role="status"><span><b>${plural(n,"KPI still needs","KPIs still need")} approval</b> before this can be sent: ${esc(names)}.</span>
    <button type="button" class="btn sm" onclick="nav('kpis')">Open Review queue</button></div>`;
}
async function loadDigest(){return loadDigestHistory();}
// In a close, the digest tab shows that close's digest; earlier sent ones sit beside it.
async function loadDigestHistory(){
  const revision=++digestRevision;
  const done=screenLoading("digest-list","Loading the digest…",0,"loadDigest()");
  $("digest-history").innerHTML="";$("digest-status").innerHTML="";$("digest-generate").style.display="none";
  try{
    const monthly=granularity==="month"&&currentPeriod;
    const [d,runs]=await Promise.all([
      monthly?api(`/digest?period=${encodeURIComponent(currentPeriod)}&top_n=5`):Promise.resolve(null),
      api("/digests/history")]);
    if(!done()||revision!==digestRevision)return;
    digestNow=d&&d.items?d:null;
    const unit=typeof datasetCadence!=="undefined"&&datasetCadence?datasetCadence:"month";
    const locked=typeof closeLocked==="function"&&closeLocked();
    if(!monthly){
      $("digest-list").innerHTML=screenState(`Digests are prepared per ${unit}`,`Switch to ${unit} closes to read or send a close digest.`,"setGranularity('month')",`Show ${unit}s`);
    }else if(!digestNow||!digestNow.items.length){
      const n=digestNow?digestNow.total_kpis:0,a=digestNow?digestNow.approved_kpis:0;
      $("digest-list").innerHTML=screenState(`Nothing approved yet for ${fmtPeriod(currentPeriod,"long")}`,
        n?`The digest is built from approved commentary only. ${a} of ${plural(n,"KPI","KPIs")} are approved so far.`
         :"The digest is built from approved commentary only. Import data and approve drafts to build it.",
        "nav('kpis')","Open Review queue");
    }else{
      $("digest-list").innerHTML=digestStateBar(digestNow)+renderDigest(digestNow);
      $("digest-generate").style.display=digestNow.ready&&!digestNow.sent_at&&!locked?"":"none";
    }
    const past=(Array.isArray(runs)?runs:[]).filter(r=>r.period!==currentPeriod);
    $("digest-history").innerHTML=past.length?'<h2 class="digest-history-title">Earlier digests</h2>'+past.map(r=>`<button class="dg-past" data-act="close" data-arg="${esc(r.period)}">
      <b>${esc(fmtPeriod(r.period))}</b><small>Sent ${esc(fmtDate(r.created_at))}${r.trigger==="scheduled"?" on schedule":""}</small>
      <small>${esc((r.items||[]).slice(0,3).map(it=>it.metric).join(", "))}</small></button>`).join(""):"";
  }catch(e){if(done()&&revision===digestRevision)$("digest-list").innerHTML=screenError(e,"loadDigest()");}
}
// Who a send reaches, in words. Webhook addresses never come back from the server.
function recipientsText(list){
  if(list==null)return "It goes to every channel set up in Settings → Notifications.";
  if(!list.length)return "No channel is set up for digests in Settings → Notifications, so nothing is delivered: this only marks the close as sent.";
  const CH={email:"Email",slack:"Slack",teams:"Teams",webhook:"Webhook"};
  return "It goes to: "+list.map(r=>r.channel==="email"?`${CH.email}: ${r.label}`:r.label||CH[r.channel]||r.channel).join("; ")+".";
}
// Sending is the one step that reaches leadership; the server refuses it until every KPI is approved.
async function sendDigest(){
  if(!canReview()||digestGenerating||!digestNow||!digestNow.ready)return;
  const n=digestNow.items.length,period=currentPeriod;
  digestGenerating=true;const btn=$("digest-generate"),label=btn.textContent;btn.disabled=true;btn.textContent="Working…";
  try{
    let to=null;try{to=await api("/digest/recipients");}catch{to=null;}
    if(!await modalConfirm(`Send the ${fmtPeriod(period,"long")} digest?`,
      `${plural(n,"item","items")} of approved commentary. ${recipientsText(to)}`,
      {okLabel:to&&!to.length?"Mark as sent":"Send digest",danger:false}))return;
    await api(`/digest/send?period=${encodeURIComponent(period)}&top_n=5`,{method:"POST"});
    toast("Digest sent");closeShared.add(period);
    await loadDigestHistory();loadCloseMeta();
  }catch(e){toast("Couldn't send the digest: "+errMsg(e));}
  finally{digestGenerating=false;btn.disabled=false;btn.textContent=label;}
}


/* ---------- context ---------- */
// Locked closes keep their figures through any import: say so before the upload.
function paintImportLocks(){
  const el=$("imp-locked");if(!el)return;
  const locked=Object.values(typeof closeMonths!=="undefined"?closeMonths:{}).filter(m=>m&&m.locked).map(m=>m.label||m.period);
  el.hidden=!locked.length;
  el.textContent=locked.length?`${locked.slice(0,4).join(", ")}${locked.length>4?` and ${locked.length-4} more`:""} ${locked.length===1?"is":"are"} locked: an import won't change ${locked.length===1?"its":"their"} figures. Unlock on Overview first to update them.`:"";
}
async function loadContext(){
  const done=screenLoading("ctx-rows","Loading the context library…",0,"loadContext()");
  let docs;try{docs=await api("/context");}catch(e){if(done())$("ctx-rows").innerHTML=screenError(e,"loadContext()");return;}
  if(!done())return;
  ctxDocs=docs;
  if(!docs.length){
    renderContextList();$("ctx-view").style.display="none";
    if(currentPeriod&&granularity==="month"&&!$("c-date").value)$("c-date").value=currentPeriod;
    $("ctx-rows").innerHTML=currentUser&&["executive","viewer"].includes(currentUser.role)
      ?screenState("No context notes yet","Business events, definitions and policies help explain metric movements. Ask an analyst to add a note.","nav('kpis')","Open Review queue")
      :screenState("No context notes yet","Add business events, definitions and policies with the form, and commentary will cite them when it explains a movement.","","");
    return;
  }
  renderContextList();
}
// A close's notes: dated in its period, or undated (definitions and policies apply to every close).
function ctxInClose(d){return !d.effective_date||!currentPeriod||String(d.effective_date).startsWith(currentPeriod.slice(0,granularity==="year"?4:7));}
const ctxWhen=(d,style)=>d.effective_date?(/^\d{4}-\d{2}$/.test(d.effective_date)?fmtPeriod(d.effective_date,style):fmtDate(d.effective_date)):"Every close";
let ctxScope="all",ctxDocs=[],ctxSel=null,ctxComposing=false,ctxEditingId=null;
function renderContextList(){
  const scoped=ctxScope==="close"&&!!currentPeriod;
  $("ctx-scope").innerHTML=currentPeriod
    ?`<button aria-pressed="${scoped}" onclick="ctxScope='close';renderContextList()">This close · ${ctxDocs.filter(ctxInClose).length}</button><button aria-pressed="${!scoped}" onclick="ctxScope='all';renderContextList()">All notes · ${ctxDocs.length}</button>`:"";
  const query=($("ctx-search")?.value||"").trim().toLowerCase();
  const docs=(scoped?ctxDocs.filter(ctxInClose):ctxDocs).filter(d=>!query||
    [d.title,d.body,...(d.metric_tags||[])].filter(Boolean).join(" ").toLowerCase().includes(query));
  if(ctxSel!=null&&!docs.some(d=>d.id===ctxSel))ctxSel=null;
  if(ctxSel==null&&docs.length&&!ctxComposing)ctxSel=docs[0].id;
  $("ctx-rows").innerHTML=docs.map(d=>{
    const on=d.id===ctxSel;
    return `<div class="ctx-item${on?" on":""}">
      <button class="ctx-open" onclick="ctxOpen(${esc(d.id)})"${on?' aria-current="true"':""}><b>${esc(d.title)}</b><small>${esc(d.type.replace("_"," "))} · ${esc(ctxWhen(d))}${d.effective_until==="ongoing"?" onwards":d.effective_until?` to ${esc(fmtPeriod(d.effective_until))}`:""}${d.dataset_id==null?" · every dataset":""}</small></button>
      <button class="row-del write-only ctx-lockable" aria-label="Delete ${esc(d.title)}" onclick="delContext(${esc(d.id)})">${XICON}</button></div>`;
  }).join("")||(query?'<p class="ctx-none">No notes match your search.</p>':`<p class="ctx-none">No notes dated in ${esc(fmtPeriod(currentPeriod))}. <button class="linkbtn" onclick="ctxScope='all';renderContextList()">Show all notes</button></p>`);
  paintContextDetail();
}
function paintContextDetail(){
  const d=ctxDocs.find(x=>x.id===ctxSel),view=$("ctx-view"),form=$("ctx-form");
  const showForm=(!d||ctxEditingId!=null)&&canReview();
  form.style.display=showForm?"":"none";
  if(!d||ctxEditingId!=null){view.style.display="none";return;}
  view.style.display="";
  view.innerHTML=`<div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><span class="ctx-type">${esc(d.type.replace("_"," "))}</span>`
    +(canReview()?`<button class="btn sm write-only ctx-lockable" onclick="ctxEdit(${esc(d.id)})">Edit note</button>`:"")
    +`</div><h2>${esc(d.title)}</h2><p class="ctx-body">${esc(d.body)}</p>
    <dl><dt>Feeds</dt><dd>${d.metric_tags.length?d.metric_tags.map(t=>`<span class="ctx-tag">${esc(t)}</span>`).join(" "):"Every KPI"}</dd>
    <dt>Applies to</dt><dd>${esc(ctxWhen(d,"long"))}${d.effective_until==="ongoing"?" (ongoing)":d.effective_until?` to ${esc(fmtPeriod(d.effective_until))}`:""}</dd>
    <dt>Dataset</dt><dd>${d.dataset_id==null?"Every dataset":esc(datasetDisplayName((activeDatasetObj&&activeDatasetObj.name)||"This dataset"))}</dd></dl>`;
}
function ctxOpen(id){ctxSel=id;ctxComposing=false;ctxEditingId=null;renderContextList();}
function ctxNew(){
  ctxSel=null;ctxComposing=true;ctxEditingId=null;
  ["c-title","c-body","c-tags","c-date","c-until"].forEach(id=>{if($(id))$(id).value="";});
  renderContextList();$("ctx-form").style.display="";$("c-title").focus();
  if(currentPeriod&&granularity==="month"&&!$("c-date").value)$("c-date").value=currentPeriod;
}
function ctxEdit(id){
  const d=ctxDocs.find(x=>x.id===id);if(!d)return;
  ctxEditingId=d.id;ctxComposing=true;
  if($("c-type"))$("c-type").value=d.type||"event_note";
  if($("c-title"))$("c-title").value=d.title||"";
  if($("c-body"))$("c-body").value=d.body||"";
  if($("c-tags"))$("c-tags").value=(d.metric_tags||[]).join(", ");
  if($("c-date"))$("c-date").value=d.effective_date||"";
  if($("c-scope"))$("c-scope").value=d.dataset_id==null?"workspace":"dataset";
  if($("c-until"))$("c-until").value=d.effective_until||"";
  paintContextDetail();$("c-title").focus();
}
async function addContext(e){
  e.preventDefault();
  const tags=$("c-tags").value.split(",").map(s=>s.trim()).filter(Boolean);
  const body={type:$("c-type").value,title:$("c-title").value,body:$("c-body").value,metric_tags:tags,effective_date:$("c-date").value||null,scope:($("c-scope")&&$("c-scope").value)||"dataset",effective_until:($("c-until")&&$("c-until").value)||null};
  const isEdit=ctxEditingId!=null;
  try{
    const saved=await api(isEdit?`/context/${ctxEditingId}`:"/context",{method:isEdit?"PUT":"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    toast(isEdit?"Context note updated":"Added to the context library");
    ["c-title","c-body","c-tags","c-date","c-until"].forEach(id=>{if($(id))$(id).value="";});
    ctxComposing=false;ctxEditingId=null;ctxSel=saved&&saved.id?saved.id:null;loadContext();
  }catch(err){toast("Couldn't save note: "+errMsg(err));}
}
// Paste an earnings release, MD&A or variance memo: the app proposes one note per KPI it
// explains (tagged and dated), and the analyst keeps the ones they want.
async function pasteSource(){
  const text=await modalInput("Paste a document",{label:"Earnings release, MD&A, variance memo or an email: the notes are taken from this text, never invented.",textarea:true,required:true,okLabel:"Find reasons",placeholder:"Paste the text here"});
  if(!text)return;
  toast("Reading the document…");
  let res;
  try{res=await api("/context/extract",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text,period:granularity==="month"?currentPeriod:null})});}
  catch(e){toast(errMsg(e));return;}
  const props=res.proposals||[];
  if(!props.length){toast("No reasons for this dataset's KPIs were found in that text.");return;}
  const body=`<p class="mh-sub" style="margin:0 0 10px">${plural(props.length,"note")} found. Untick any you don't want.</p>`+props.map((p,i)=>
    `<label class="extract-item"><input type="checkbox" data-i="${i}" checked><span><b>${esc(p.kpi)}</b> · ${esc(fmtPeriod(p.period))}${p.recurring?" · every period":""}<br><small>${esc(p.title)}</small><br>${esc(p.body.slice(0,280))}${p.body.length>280?"…":""}</span></label>`).join("");
  const keep=await _openModalRaw({title:"Add these notes?",body:`<div class="extract-list">${body}</div>`,okLabel:"Add notes",
    getValue:()=>[...$("modal-body").querySelectorAll("input[type=checkbox]:checked")].map(x=>props[+x.dataset.i])});
  if(!keep||!keep.length)return;
  let added=0;
  for(const p of keep){
    try{await api("/context",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({type:"event_note",title:p.title,body:p.body,
      metric_tags:[p.kpi],effective_date:p.period,scope:"dataset",effective_until:p.recurring?"ongoing":null})});added++;}catch{}
  }
  toast(`${plural(added,"note")} added.`);loadContext();if(currentPeriod)loadFacts();
}
async function delContext(id){
  if(!await modalConfirm("Delete context note","Delete this context note? Commentary will no longer cite it.",{okLabel:"Delete"}))return;
  try{await api(`/context/${id}`,{method:"DELETE"});toast("Deleted");loadContext();}catch(e){toast(e.message);}
}

/* ---------- import ---------- */
let upload=null,profile=null,lastImport=null,importMode="new";
// Attaching a budget or a forecast to an existing dataset share one flow.
function isJoinMode(){return importMode==="join"||importMode==="forecast";}
function joinWord(){return importMode==="forecast"?"forecast":"budget";}
let importStep=1,kpiLoading=false,kpiSaving=false,importLeaving=false;
// The dataset that was open when the current import started. Steps 1-2 save
// nothing, so an import started elsewhere is cleared rather than shown in
// another dataset's Data tab.
let importStartedFor;
function dropStaleImport(){
  if(importStep!==1&&!hasUnfinishedImport()&&importStartedFor!==activeDatasetId)resetImport();
}
function paintImportStep(focus=false){
  const view=$("v-import");
  if(!view?.nodeType)return;
  view.dataset.step=String(importStep);
  const title=$("import-title"),sub=$("import-sub");
  title.textContent=importStep===2?"Map columns":importStep===3?"Select KPIs":currentPlace.place?"Import financial data":"Import a file";
  sub.textContent=importStep===1?"Choose a file, check the columns and select the metrics to track.":(upload?.filename||"");
  $("imp-restart").hidden=importStep!==2;
  $("source-options").hidden=importStep!==1||currentPlace.place!=="datahub";
  if(focus&&view.offsetWidth){
    title.focus({preventScroll:true});
    title.scrollIntoView({block:"start",behavior:"instant"});
  }
}
function setStep(n){importStep=n;for(let i=1;i<=3;i++){const el=$("st-"+i),done=i<n;
    el.className="step"+(done?" done":i===n?" active":"");
    if(i===n)el.setAttribute("aria-current","step");else el.removeAttribute("aria-current");
    el.innerHTML=(done?'<svg class="step-tick" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg><span class="visually-hidden">done · </span>':esc(i)+" · ")+esc(["Upload","Map columns","Select KPIs"][i-1]);}
  $("imp-upload").style.display=n===1?"":"none";
  const sync=$("sync-panel");if(sync&&n!==1)sync.hidden=true;
  else if(sync&&n===1&&typeof currentPlace!=="undefined"&&currentPlace.place==="datahub")sync.hidden=false;$("imp-map").style.display=n===2?"":"none";$("imp-kpis").style.display=n===3?"":"none";
  if(n!==2)$("imp-join-result").style.display="none";
  if(typeof paintImportStep==="function")paintImportStep(true);
}
function hasUnfinishedImport(){return importStep===3&&lastImport?.datasetId!=null;}
async function leaveImport(){
  if(kpiSaving||importLeaving)return false;
  if(!hasUnfinishedImport())return true;
  importLeaving=true;updateKpiSelection();
  try{
    closeSidebar();
    const answer=modalConfirm("Leave import?","This dataset is unfinished. Delete it and leave, or cancel to keep choosing your KPIs.",{okLabel:"Delete and leave"});
    $("modal-ok").focus?.();
    if(!await answer)return false;
    await api(`/datasets/${lastImport.datasetId}`,{method:"DELETE"});
    resetImport();
    try{await loadPeriods();}catch(e){$("import-banner").style.display="";$("import-banner").className="banner err";$("import-banner").innerHTML=`Unfinished import deleted, but the dataset list could not refresh: ${esc(e.message)} <button class="btn sm" onclick="loadPeriods()">Retry</button>`;}
    toast("Unfinished import deleted");return true;
  }catch(e){$("imp-result").innerHTML=`<div class="banner err">${esc(e.message)}. Your import is still open; try leaving again to retry.</div>`;return false;}
  finally{importLeaving=false;updateKpiSelection();if(hasUnfinishedImport())$("imp-name").focus?.();}
}
async function requestImportAction(action){if(await leaveImport())return action();}
function requestImportView(view){if(["import","data","datahub"].includes(view)||(!hasUnfinishedImport()&&!kpiSaving))return nav(view);return requestImportAction(()=>nav(view));}
async function importRouteChanged(){
  if(!routerReady)return;
  if(!hasUnfinishedImport())return route();
  const target=location.hash,here=routeHash(currentPlace.place?currentPlace:{tab:currentPlace.tab,period:currentPeriod});
  if(target===here)return;
  history.pushState(null,"",here);
  if(await leaveImport()){history.replaceState(null,"",target);route();}
}
function dropFile(e){e.preventDefault();$("drop").classList.remove("drag");const f=e.dataTransfer.files[0];if(f)uploadFile(f);}
// What the import did to the file, line by line, so totals can be tied back to it.
// Rows a locked close kept out of an import, budget or sync.
function lockedSkippedText(list){
  if(!list||!list.length)return "";
  const rows=list.reduce((n,x)=>n+(x.rows||0),0);
  return `<b>${plural(rows,"row")} not applied</b> because ${list.length===1?"this close is":"these closes are"} locked: ${list.map(x=>esc(fmtPeriod(x.period,"long"))).join(", ")}. Unlock on the close's Overview to apply them.`;
}
function importReportHtml(r,{breakdown=null}={}){
  if(!r)return {html:"",attention:false};
  const items=[],ex=list=>(list||[]).slice(0,3).map(e=>`${esc(e.metric)} ${esc(fmtPeriod(e.period))} (row ${esc(e.row)})`).join(", ");
  const dup=r.duplicates_dropped||{},same=r.identical_kept||{},tot=r.totals_dropped||[],comb=r.combined||[];
  if(dup.count)items.push(`<b>${plural(dup.count,"duplicate line")} removed</b>: same row ID as another line. <small>${ex(dup.examples)}</small>`);
  if(same.count)items.push(`<b>${plural(same.count,"identical row")} kept and added</b>. If the file was exported twice, remove them and import again. <small>${ex(same.examples)}</small>`);
  const totLabels=[...new Set(tot.map(t=>t.label||"(blank)"))];
  if(tot.length)items.push(`<b>${plural(tot.length,"total row")} left out</b>: ${totLabels.slice(0,4).map(esc).join(", ")}${totLabels.length>4?"…":""}`);
  if(comb.length&&breakdown)items.push(`${plural(comb.length,"figure")} combined from ${esc(breakdown)} rows. Open a metric to see its contributors.`);
  else if(comb.length)items.push(`<b>${plural(comb.length,"figure")} made by adding several rows</b> (e.g. ${comb.slice(0,2).map(c=>`${esc(c.metric)} ${esc(fmtPeriod(c.period))}: ${c.rows} rows`).join("; ")}). A percentage KPI made this way has no value.`);
  const locked=lockedSkippedText(r.locked_skipped);
  if(locked)items.push(locked);
  const head=r.rows_read!=null?`<br><small>${plural(r.rows_read,"row")} read, ${r.rows_kept} kept.</small>`:"";
  return {html:head+(items.length?`<ul>${items.map(i=>`<li>${i}</li>`).join("")}</ul>`:""),attention:!!(dup.count||same.count||tot.length||locked)};
}
function resetImport(){
  // Lets the user land back on step 1 and pick a DIFFERENT file. A bare file
  // input never re-fires 'change' for the same filename, and stale upload/
  // profile state would otherwise carry into the next attempt.
  upload=null;profile=null;lastImport=null;kpiLoading=false;
  const input=$("file-in");if(input)input.value="";
  const month=$("map-month");if(month)month.value="";
  $("imp-result").innerHTML="";$("map-warnings").style.display="none";$("map-hint").style.display="none";
  const mt=$("map-totals");if(mt){mt.style.display="none";mt.innerHTML="";}
  $("sheet-pick").style.display="none";$("tpl-banner").style.display="none";
  $("imp-join-result").style.display="none";
  setStep(1);
}
async function onImportModeChange(){
  importMode=$("imp-mode").value;
  $("imp-target-wrap").style.display=isJoinMode()?"":"none";
  $("imp-suffix-wrap").style.display=isJoinMode()?"":"none";
  $("imp-confirm-btn").textContent=isJoinMode()?`Match & attach ${joinWord()}`:"Confirm columns";
  renderMapWarnings();
  if(isJoinMode()){
    try{
      const d=await api("/datasets");
      $("imp-target").innerHTML=(d.datasets||[]).map(x=>`<option value="${esc(x.id)}">${esc(datasetDisplayName(x.name))} · ${esc(datasetCaption(x))}</option>`).join("")
        ||'<option value="">No datasets yet — import actuals first</option>';
    }catch{}
  }
}
// "Try it with sample data": the repo's synthetic export, run through the real import steps.
async function importSample(btn){
  if(btn)btn.disabled=true;
  try{
    const r=await fetch("/samples/fpa.csv");if(!r.ok)throw new Error(r.statusText||"Sample unavailable");
    const file=new File([await r.text()],"Sample FP&A export.csv",{type:"text/csv"});
    nav("datahub");await uploadFile(file);
  }catch(e){toast("Couldn't load the sample: "+errMsg(e));}
  finally{if(btn)btn.disabled=false;}
}
async function uploadFile(file){
  const fd=new FormData();fd.append("file",file);
  $("imp-result").innerHTML='<div class="loading"><span class="spin"></span> Uploading &amp; profiling…</div>';
  // A new file starts clean: the last import's summary isn't this one's.
  const ns=$("norm-summary");if(ns){ns.innerHTML="";ns.className="";}
  try{
    upload=await api("/ingest/upload",{method:"POST",body:fd});$("imp-result").innerHTML="";importStartedFor=activeDatasetId;
    if(upload)upload.filename=file.name;   // for the dataset-name default
    if(upload.sheets&&upload.sheets.length>1){$("sheet-pick").style.display="";$("sheet-sel").innerHTML=upload.sheets.map(s=>`<option>${esc(s)}</option>`).join("");}
    else $("sheet-pick").style.display="none";
    if(upload.suggested_template_id){$("tpl-banner").style.display="";$("tpl-banner").innerHTML=`Recognized format — <button class="btn sm" style="margin-left:8px" onclick="applyTpl(${upload.suggested_template_id})">Apply saved mapping</button>`;}
    else $("tpl-banner").style.display="none";
    setStep(2);await loadSchema();
  }catch(e){$("imp-result").innerHTML=`<div class="banner err">${warnIcon()}${esc(e.message)}</div>`;}
}
async function loadSchema(){
  const sheet=$("sheet-pick").style.display!=="none"?$("sheet-sel").value:null;
  // Confirm waits for the columns: a quick click before they were drawn read "no date column".
  const cb=$("imp-confirm-btn");if(cb){cb.disabled=true;cb.dataset.label=cb.dataset.label||cb.textContent;cb.textContent="Reading columns…";}
  const source=upload;
  const info=$("import-profile");
  if(info)info.textContent="Reading file…";
  $("map-holder").innerHTML="";
  profile=null;
  try{
    const result=await api(`/ingest/${source.upload_id}/schema${sheet?`?sheet=${encodeURIComponent(sheet)}`:""}`);
    if(source!==upload||(sheet&&sheet!==$("sheet-sel").value))return;
    profile=result;
  }catch(e){
    if(source===upload&&info)info.innerHTML=`<span role="alert">${esc(e.message)}</span><button class="btn" onclick="loadSchema()">Try again</button>`;
    return;
  }finally{if(cb&&source===upload&&profile){cb.disabled=false;cb.textContent=isJoinMode()?`Match & attach ${joinWord()}`:"Confirm columns";}}
  const preview=profile.preview||{};
  if(info){
    const items=[[preview.source_rows,"Source rows"],[profile.columns.length,"Columns"],[preview.metrics,"KPIs"],[preview.periods,({month:"Months",quarter:"Quarters",year:"Years"})[preview.cadence]||"Periods"]];
    info.innerHTML=items.filter(([n])=>n!=null).map(([n,label])=>`<span>${label}<b>${esc(n)}</b></span>`).join("")+
      (preview.first_period?`<span>Period ends<b>${esc(preview.first_period)}${preview.first_period!==preview.last_period?" – "+esc(preview.last_period):""}</b></span>`:"");
  }
  $("layout-sel").value=profile.layout_guess;
  if($("amount-scale"))$("amount-scale").value=String(detectAmountScale());
  if($("tb-mode")){$("tb-mode").checked=looksLikeTrialBalance(profile.columns);if(tbMode())$("layout-sel").value="long";}
  if($("tb-holder")){$("tb-holder").style.display="none";$("tb-holder").innerHTML="";}
  renderMapWarnings();
  renderTotalRows();
  renderMap();
}
// Warnings about a new import. A file that will be refused shows only why; a budget
// or forecast being attached skips the checks meant for actuals.
function renderMapWarnings(){
  const wb=$("map-warnings");if(!wb||!profile)return;
  let list=isJoinMode()?[]:(profile.mapping_warnings||[]);
  const refusal=list.find(w=>/CloseBrief works month by month/.test(w));
  if(refusal)list=[refusal];
  const dimension=profile.suggested_mapping?.dimension_cols?.[0];
  if(dimension&&list.some(x=>x.includes("could be grouped by"))&&list.some(x=>x.includes("at most per"))){
    list=list.filter(x=>!x.includes("could be grouped by")).map(x=>x.includes("at most per")?
      `We’ll group the ${dimension} rows by KPI and period. Choose “KPI name” instead if each ${dimension} should be a separate metric.`:x);
  }
  if(list.length){
    wb.style.display="";
    wb.innerHTML=refusal?`<b>This file can't be imported:</b> ${esc(refusal)}`
      :`<b>Check the mapping</b><div>${list.map(w=>`<p>${esc(w)}</p>`).join("")}</div>`;
  }else{wb.style.display="none";}
}
// Rows the import would leave out as totals ("Total Opex", or a blank ID on a
// summary line). A real KPI can start with "Total": tick it to keep it.
function renderTotalRows(){
  const box=$("map-totals"),rows=(profile&&profile.likely_total_rows)||[];
  if(!box)return;
  if(!rows.length){box.style.display="none";box.innerHTML="";return;}
  const first=new Map();rows.forEach(r=>{if(!first.has(r.label))first.set(r.label,r);});   // the first row a label appears on
  const labels=[...first.values()];
  box.style.display="";
  box.innerHTML=`<b>${plural(rows.length,"row looks","rows look")} like a total and won't be imported, so nothing is counted twice.</b>
    <small> If one is a real KPI (say "Total Revenue" is the only revenue line), tick Keep.</small>
    <ul>${labels.slice(0,30).map(r=>`<li><label><input type="checkbox" class="keep-total" value="${esc(r.label)}"> Keep</label>
      <b>${esc(r.label||"(blank)")}</b> <small>row ${esc(r.row)} · ${esc(r.reason)}</small></li>`).join("")}</ul>
    ${labels.length>30?`<small>and ${labels.length-30} more</small>`:""}`;
}
function keptTotalLabels(){return [...document.querySelectorAll(".keep-total:checked")].map(c=>c.value);}
// Initial role for a profiled column. A measure the profiler found to be the
// same figure as another (amount_local vs amount_usd) starts as "ignore" —
// the mapping warning already says only one is kept, and keeping both
// doubles every metric and sums mixed currencies.
function roleFor(c){
  // A text column of reasons ("Comment", "Variance explanation") becomes context notes.
  if(c.dtype&&c.dtype!=="numeric"&&/\b(comments?|commentary|reasons?|explanations?|notes?|remarks?|why)\b/i.test(String(c.column_name||"").replace(/[_\-]+/g," ")))return "comment";
  const n=String(c.column_name||"").toLowerCase(),tb=typeof tbMode==="function"&&tbMode();
  if(/\bdebits?\b|^dr$/.test(n))return "debit";
  if(/\bcredits?\b|^cr$/.test(n))return "credit";
  if(tb&&/\b(code|no|number|#)\b|account ?id|^(gl |ledger )?account$|^gl\b/.test(n)&&!/name|desc|title/.test(n))return "id";
  if(tb&&/\b(account|description|name)\b/.test(n)&&c.dtype!=="numeric")return "metric_label";
  return c.redundant_with&&c.guessed_role==="measure"?"ignore":c.guessed_role;
}
const ROLES=["period","metric_label","measure","debit","credit","budget","forecast","id","quantity","price","dimension","comment","ignore"];
// A trial balance or GL export: accounts, not KPIs. Debit/credit columns or an "account"
// column with a code next to it say so; the analyst can switch it either way.
function tbMode(){return !!($("tb-mode")&&$("tb-mode").checked);}
function looksLikeTrialBalance(cols){
  const names=(cols||[]).map(c=>String(c.column_name||"").toLowerCase());
  return names.some(n=>/\bdebits?\b|^dr$/.test(n))&&names.some(n=>/\bcredits?\b|^cr$/.test(n))
    ||names.some(n=>/\b(gl|ledger) ?(account|code)|account ?(code|no|number|#)/.test(n));
}
function roleLabel(r){return tbMode()&&r==="metric_label"?"Account name":tbMode()&&r==="id"?"Account code":ROLE_LABELS[r]||r;}
// What each role means to someone closing the books; the internal names stay in the API.
const ROLE_LABELS={period:"Period or date",metric_label:"KPI name",measure:"Actual amount",budget:"Budget or plan",forecast:"Latest forecast",
  debit:"Debit",credit:"Credit",id:"Row ID (not imported)",quantity:"Units sold",price:"Unit price",dimension:"Breakdown (region, product…)",comment:"Reason / comment (becomes a note)",ignore:"Don't import"};
function renderMap(){
  if(!profile)return;const layout=$("layout-sel").value;
  $("map-holder").innerHTML=`<table class="map"><thead><tr><th>Source column</th><th>Type</th><th>Sample values</th><th>Import as</th></tr></thead><tbody>`+
    profile.columns.map(c=>{const wp=profile.wide_period_cols.includes(c.column_name);
      const role=roleFor(c);
      return`<tr><td><b>${esc(c.column_name)}</b>${layout==="wide"&&wp?' <span class="suggest">a period</span>':""}${c.redundant_with&&role==="ignore"&&layout!=="wide"?` <span class="suggest">duplicate of ${esc(c.redundant_with)}</span>`:""}</td>
        <td>${esc(c.dtype)}</td><td class="samp">${[...new Set(c.sample_values)].slice(0,3).map(esc).join(" · ")}</td>
        <td>${layout==="wide"&&wp?'<span class="samp">One period of values</span>':`<select data-col="${esc(c.column_name)}" class="role" aria-label="What column ${esc(c.column_name)} holds" onchange="updateMapHint()">${ROLES.map(r=>`<option value="${r}" ${role===r?"selected":""}>${roleLabel(r)}</option>`).join("")}</select>`}</td></tr>`;
    }).join("")+`</tbody></table>`;
  updateMapHint();
}
// The month a dateless file covers: from the sheet itself (an as-of date), or
// picked here when no column holds each row's month.
function sheetPeriod(){return (profile&&profile.suggested_mapping&&profile.suggested_mapping.period_literal)||null;}
function needsMonthPick(){
  return $("layout-sel").value==="long"&&!sheetPeriod()&&![...document.querySelectorAll(".role")].some(s=>s.value==="period");
}
// What's still missing before these columns can be imported, said plainly; null when ready.
function mappingProblem(){
  if($("layout-sel").value!=="long")return null;
  const roles=[...document.querySelectorAll(".role")].map(s=>s.value);
  if(needsMonthPick()&&!$("map-month").value)return "This file has no date column. Set one column to “Period or date”, or choose the month the whole file covers.";
  if(isJoinMode()){
    if(!roles.some(r=>r==="measure"||r==="budget"||r==="forecast"))return `Set the column with the ${joinWord()} amounts to “${joinWord()==="forecast"?"Latest forecast":"Budget or plan"}”.`;
    return null;
  }
  if(tbMode()){
    if(!roles.includes("metric_label")&&!roles.includes("id"))return "Set the account name column to “Account name” (or the code column to “Account code”).";
    if(!roles.includes("measure")&&!roles.includes("debit")&&!roles.includes("credit"))return "Set the amount column to “Actual amount”, or the debit and credit columns to “Debit” and “Credit”.";
    return null;
  }
  if(!roles.includes("measure"))return "Set the column with the amounts to track to “Actual amount”.";
  return null;
}
function updateMapHint(){
  const wrap=$("map-month-wrap");if(wrap)wrap.hidden=!needsMonthPick();
  const el=$("map-hint");if(!el||$("layout-sel").value!=="long")return el&&(el.style.display="none");
  const measures=[...document.querySelectorAll(".role")].filter(s=>s.value==="measure").map(s=>s.dataset.col);
  const metricCol=[...document.querySelectorAll(".role")].find(s=>s.value==="metric_label");
  const periodLiteral=sheetPeriod();
  const parts=[];
  if(needsMonthPick())parts.push($("map-month").value
    ?`<b>Every row will be filed under ${esc(fmtPeriod($("map-month").value,"long"))}</b>, since no column holds a date.`
    :`<b>No column holds a date.</b> If the whole file covers one month, choose it under “Month these figures are for”. Otherwise set the right column to “Period or date”.`);
  if(periodLiteral)parts.push(`<b>Period ${esc(periodLiteral)} comes from this sheet</b> — it reports one as-of date, so every row is filed under it and no period column is needed.`);
  if(measures.length>1){
    const names=metricCol?`"${metricCol.dataset.col} ${measures[0]}"`:`"${measures[0]}"`;
    parts.push(`<b>${measures.length} amount columns selected</b> — each becomes its own metric${metricCol?`, crossed with <b>${esc(metricCol.dataset.col)}</b>`:""} (e.g. ${esc(names)}, …) instead of only the first being kept.`);
  }
  const scaleSel=$("amount-scale"),fname=((upload&&upload.filename)||"").replace(/[_\-.]+/g," ");
  if(scaleSel&&Number(scaleSel.value)===1&&/\b(sec|10q|10k|filing)\b/i.test(fname)){
    parts.push(`<b>Check currency scale:</b> SEC filings are often reported in thousands ($000s). Set <b>Currency amounts</b> above to <b>Thousands (×1,000)</b> if these figures are in $000s.`);
  }
  if(parts.length){el.style.display="";el.innerHTML=parts.join("<br>");}
  else{el.style.display="none";el.innerHTML="";}
}
// "$ in thousands": the file says so in its name or headers, or the analyst picks it.
function detectAmountScale(){
  const text=" "+[(upload&&upload.filename)||"",...((profile&&profile.columns)||[]).map(c=>c.column_name||"")].join(" ").toLowerCase().replace(/[_\-.]+/g," ")+" ";
  if(/\bin millions\b|\bmillions\b|\(\$?m\)|\$ ?m\b|\(\$?mm\)|\busd ?mm?\b/.test(text))return 1000000;
  if(/\bin thousands\b|\bthousands\b|\$ ?000s?\b|\(000s?\)|\b000s\b|\(\$?k\)|\busd ?k\b/.test(text))return 1000;
  return 1;
}
function buildMapping(){
  const m=buildMappingCore(),sel=$("amount-scale");
  if(m&&sel)m.amount_scale=Number(sel.value)||1;
  return m;
}
function buildMappingCore(){
  const layout=$("layout-sel").value,roleOf={};
  document.querySelectorAll(".role").forEach(s=>roleOf[s.dataset.col]=s.value);
  const by=r=>Object.keys(roleOf).filter(c=>roleOf[c]===r);
  const keep_labels=keptTotalLabels();
  if(layout==="wide")return{layout:"wide",wide_period_cols:profile.wide_period_cols,wide_metric_col:by("metric_label")[0]||null,wide_value_label:by("metric_label").length?null:"Value",id_col:by("id")[0]||null,dimension_cols:by("dimension"),keep_labels};
  const measures=by("measure");
  const periodLiteral=sheetPeriod()||(needsMonthPick()&&$("map-month").value)||null;
  const base={layout:"long",period_col:periodLiteral?null:(by("period")[0]||null),period_literal:periodLiteral,metric_col:by("metric_label")[0]||null,budget_col:by("budget")[0]||null,forecast_col:by("forecast")[0]||null,id_col:by("id")[0]||null,dimension_cols:by("dimension"),comment_col:by("comment")[0]||null,keep_labels};
  if(tbMode())return{...base,metric_col:base.metric_col||base.id_col,value_col:measures[0]||null,debit_col:by("debit")[0]||null,credit_col:by("credit")[0]||null};
  if(isJoinMode()&&!measures.length){
    // Adding a budget or forecast to a dataset: that column is the amount being attached.
    const amount=by(joinWord())[0]||by("budget")[0]||by("forecast")[0];
    if(amount)return{...base,value_col:amount,budget_col:null,forecast_col:null};
  }
  if(measures.length>1)return{...base,value_cols:measures};
  return{...base,value_col:measures[0]||null,quantity_col:by("quantity")[0]||null,price_col:by("price")[0]||null};
}
async function confirmMapping(m){
  if(isJoinMode())return confirmJoinBudget();
  if(!m&&(!profile||!document.querySelector(".role")))return;   // columns not drawn yet
  const problem=m?null:mappingProblem();
  if(problem){$("imp-result").innerHTML=`<div class="banner err">${warnIcon()}${esc(problem)}</div>`;updateMapHint();return;}
  const mapping=m||buildMapping();
  if(!m&&tbMode())return showAccountMap(mapping);   // accounts → P&L lines before anything is imported
  $("imp-result").innerHTML='<div class="loading"><span class="spin"></span> Normalizing &amp; computing…</div>';
  try{
    const res=await api(`/ingest/${upload.upload_id}/mapping?save_template=${$("save-tpl").checked}`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(mapping)});
    $("imp-result").innerHTML="";
    const rep=importReportHtml(res.import_report,{breakdown:mapping.account_map?"Account":(mapping.dimension_cols||[])[0]||null});
    const led=res.import_report&&res.import_report.ledger;
    const ledTxt=led?` ${plural(Object.keys(mapping.account_map).length,"account")} rolled into P&amp;L lines${led.accounts_excluded?`, ${plural(led.accounts_excluded,"balance-sheet or excluded account")} left out`:""}${led.accounts_unmapped?`, <b>${plural(led.accounts_unmapped,"account")} not mapped and not counted</b>`:""}. Next month's file maps its accounts by itself.`:"";
    const sourceRows=res.import_report?.rows_read??profile?.preview?.source_rows??res.rows_normalized;
    const cadence=profile?.preview?.cadence||"period";
    $("norm-summary").className="banner imp-report "+(rep.attention?"warn":"ok");
    $("norm-summary").innerHTML=`<b>${plural(sourceRows,"source row")} → ${plural(res.rows_normalized,"figure")}</b>
      <span>${plural(res.metrics.length,led?"P&amp;L line":"KPI",led?"P&amp;L lines":"KPIs")} across ${plural(res.periods.length,cadence)}.${ledTxt}${res.notes_added?` ${plural(res.notes_added,"note")} saved.`:""}</span>
      ${rep.html?`<details ${rep.attention?"open":""}><summary>Import details</summary>${rep.html.replace(/^<br>/,"")}</details>`:""}`;
    // dataset_id is the dataset THIS import created; activeDatasetId is still
    // whatever was selected before (or null) until loadDatasets() runs.
    lastImport={sourceRows,cadence,rows:res.rows_normalized,metrics:res.metrics.length,periods:res.periods.length,datasetId:res.dataset_id??null};
    // The import made the new dataset active on the server; point this tab at it too,
    // so picking KPIs (POST /kpis) configures the new dataset, not the previous one.
    if(res.dataset_id!=null){activeDatasetId=res.dataset_id;importStartedFor=res.dataset_id;}
    // Default the dataset name to the uploaded filename without its extension.
    const fn=(upload&&upload.filename)||"";
    $("imp-name").value=fn.replace(/\.[^.]+$/,"").replace(/[_]+/g," ").trim()||"Imported dataset";
    setStep(3);await loadKpiPicker();
  }catch(e){$("imp-result").innerHTML=`<div class="banner err">${warnIcon()}${esc(e.message)}</div>`;}
}
// Step between columns and import for a trial balance: each account → a P&L line.
// Saved lines come back by themselves next month; only new accounts need a look.
let tbAccounts=null,tbMapping=null,tbLines=[];
const TB_INCOME=new Set(["Revenue","Other income"]);
async function showAccountMap(mapping){
  const box=$("tb-holder");tbMapping=mapping;
  $("imp-result").innerHTML='<div class="loading"><span class="spin"></span> Reading the accounts…</div>';
  try{
    const sheet=$("sheet-pick").style.display!=="none"?$("sheet-sel").value:null;
    const r=await api(`/ingest/${upload.upload_id}/accounts`,{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({name_col:mapping.metric_col===mapping.id_col?null:mapping.metric_col,code_col:mapping.id_col,value_col:mapping.value_col,
        debit_col:mapping.debit_col,credit_col:mapping.credit_col,sheet})});
    $("imp-result").innerHTML="";
    tbAccounts=r.accounts;tbLines=[...new Set([...r.lines,...r.accounts.map(a=>a.line).filter(Boolean)])];
    box.style.display="";
    box.innerHTML=`<h3 style="margin:0 0 4px;font-size:16px">Map ${plural(r.accounts.length,"account")} to P&amp;L lines</h3>
      <p class="imp-say" style="margin:0">${r.saved?`${plural(r.saved,"account")} already mapped from an earlier month. `:""}Suggestions come from each account's code and name; check them, then import. Balance-sheet accounts are set to Exclude.</p>
      <div class="tb-lines" id="tb-lines"></div>
      <label style="font-size:13px;display:inline-flex;gap:6px;align-items:center;margin-bottom:8px"><input type="checkbox" id="tb-check-only" onchange="paintAccountRows()"${r.saved?" checked":""}> Only accounts to check (${r.accounts.filter(a=>a.source!=="saved").length})</label>
      <div class="tb-scroll"><table class="tb-table"><thead><tr><th>Account</th><th class="num">Net, whole file</th><th>P&amp;L line</th></tr></thead><tbody id="tb-rows"></tbody></table></div>
      <div style="display:flex;gap:8px;margin-top:12px;align-items:center"><button class="btn primary" id="tb-import" onclick="importTrialBalance()">Import</button>
        <button class="btn" onclick="$('tb-holder').style.display='none'">Back to columns</button><small id="tb-left" style="color:var(--text-3)"></small></div>`;
    paintAccountRows();
    box.scrollIntoView({behavior:"smooth",block:"start"});
  }catch(e){$("imp-result").innerHTML=`<div class="banner err">${warnIcon()}${esc(errMsg(e))}</div>`;}
}
function paintAccountRows(){
  const only=$("tb-check-only")&&$("tb-check-only").checked;
  const opts=line=>`<option value="">Choose…</option>`+tbLines.map(l=>`<option ${l===line?"selected":""}>${esc(l)}</option>`).join("")+`<option value="__new">New line…</option>`;
  $("tb-rows").innerHTML=tbAccounts.map((a,i)=>only&&a.source==="saved"?"":`<tr><td>${esc(a.label)} <span class="tb-src ${a.line?"":"none"}">${a.source==="saved"?"saved":a.line?"suggested":"choose a line"}</span></td>
    <td class="num">${esc(fmt(a.total,"USD"))}</td><td><select class="pill-btn" aria-label="P&amp;L line for ${esc(a.label)}" onchange="setAccountLine(${i},this)">${opts(a.line)}</select></td></tr>`).join("");
  paintLineTotals();
}
async function setAccountLine(i,sel){
  let line=sel.value;
  if(line==="__new"){line=(await modalInput("New P&L line",{label:"Name of the line",placeholder:"e.g. Facilities",okLabel:"Add"})||"").trim();
    if(!line){sel.value=tbAccounts[i].line||"";return;}
    if(!tbLines.includes(line))tbLines.splice(tbLines.length-1,0,line);}
  tbAccounts[i].line=line||null;tbAccounts[i].source=line?"chosen":"none";paintAccountRows();
}
function paintLineTotals(){
  const sums={};tbAccounts.forEach(a=>{if(a.line&&a.line!=="Exclude")sums[a.line]=(sums[a.line]||0)+(TB_INCOME.has(a.line)?-a.total:a.total);});
  $("tb-lines").innerHTML=Object.entries(sums).map(([l,v])=>`<span>${esc(l)} <b>${esc(fmt(v,"USD"))}</b></span>`).join("")||"<span>No lines yet</span>";
  const left=tbAccounts.filter(a=>!a.line).length,lines=Object.keys(sums).length;
  $("tb-left").textContent=left?`${plural(left,"account")} not mapped yet; they'll be left out.`:"Every account is mapped.";
  $("tb-import").textContent=`Import ${plural(lines,"P&L line")}`;$("tb-import").disabled=!lines;
}
async function importTrialBalance(){
  const account_map=Object.fromEntries(tbAccounts.filter(a=>a.line).map(a=>[a.key,a.line]));
  $("tb-holder").style.display="none";
  await confirmMapping({...tbMapping,account_map});
}
async function confirmJoinBudget(){
  const targetId=$("imp-target").value;
  if(!targetId){$("imp-result").innerHTML=`<div class="banner err">${warnIcon()}Pick a target dataset first.</div>`;return;}
  const mapping=buildMapping();
  $("imp-result").innerHTML=`<div class="loading"><span class="spin"></span> Matching &amp; attaching ${joinWord()}…</div>`;
  try{
    const res=await api(`/ingest/${upload.upload_id}/join-budget`,{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({target_dataset_id:Number(targetId),mapping,field:joinWord(),metric_suffix:$("imp-suffix").value.trim()})});
    $("imp-result").innerHTML="";
    const nm=res.near_misses||[],um=res.unmatched_metrics||[],up_=res.unmatched_periods||[];
    let html=`<div class="banner ${nm.length||um.length||up_.length||(res.locked_skipped||[]).length?"warn":"ok"}">
      <b>${plural(res.matched,joinWord()+" value")} attached.</b></div>`;
    if(nm.length)html+=`<div class="banner info" style="margin-top:10px"><b>Matched by spelling, not an exact name</b> — confirm these are right:
      <ul style="margin:6px 0 0 18px">${nm.map(x=>`<li>"${esc(x.upload_label)}" → <b>${esc(x.matched_metric)}</b></li>`).join("")}</ul></div>`;
    if(um.length)html+=`<div class="banner warn" style="margin-top:10px"><b>No matching metric found</b> for: ${um.map(esc).join(", ")}</div>`;
    const lockedTxt=lockedSkippedText(res.locked_skipped);
    if(lockedTxt)html+=`<div class="banner warn" style="margin-top:10px">${lockedTxt}</div>`;
    if(up_.length)html+=`<div class="banner warn" style="margin-top:10px"><b>${plural(up_.length,"period")} had no actuals to attach a budget to</b> — the metric exists, but not for that month yet.</div>`;
    $("imp-join-result").style.display="";$("imp-join-result").innerHTML=html
      +`<div style="margin-top:16px"><button class="btn primary" onclick="finishBudgetJoin(${Number(targetId)})">Done — view dashboard</button>
         <button class="btn" style="margin-left:8px" onclick="resetImport()">Import another file</button></div>`;
    // The open dataset's figures changed: refresh them now, so a close opened from the
    // sidebar (not only "Done") compares with the new budget.
    if(Number(targetId)===activeDatasetId)loadPeriods().catch(()=>{});
  }catch(e){$("imp-result").innerHTML=`<div class="banner err">${warnIcon()}${esc(e.message)}</div>`;}
}
// QA #9: the dashboard showed pre-join facts ("vs plan –") until a full reload.
async function finishBudgetJoin(targetId){
  resetImport();
  if(targetId&&targetId!==activeDatasetId)await activateDataset(targetId);
  else await loadPeriods();
  nav("dashboard");
}
async function applyTpl(id){const t=await api(`/templates/${id}`),m=t.mapping||{};
  // A trial balance still stops at its accounts: saved lines fill in, new accounts get a look.
  if(m.debit_col||m.credit_col||(m.account_map&&Object.keys(m.account_map).length)){
    if($("tb-mode"))$("tb-mode").checked=true;const{account_map:_drop,...cols}=m;await showAccountMap(cols);return;}
  await confirmMapping(m);toast("Saved mapping applied");}
function humanizeKpiName(source){
  const raw=String(source||"").trim(),acronyms={arr:"ARR",mrr:"MRR",mql:"MQL",mqls:"MQLs",sql:"SQL",sqls:"SQLs",cogs:"COGS",cac:"CAC",ltv:"LTV",ebitda:"EBITDA",roi:"ROI",roas:"ROAS",nps:"NPS",usd:"USD",eur:"EUR",gbp:"GBP"};
  if(!raw.includes("_")&&raw!==raw.toLowerCase())return raw;
  const words=raw.toLowerCase().replace(/_(usd|eur|gbp)$/," ").trim().replace(/closed_won/g,"closed-won").split(/[_\s]+/);
  return words.map((w,i)=>acronyms[w]||(i===0?w.charAt(0).toUpperCase()+w.slice(1):w)).join(" ");
}
function kpiRows(){return [...document.querySelectorAll(".kpi-grid[data-src]")];}
function selectKpis(include){kpiRows().forEach(r=>r.querySelector(".k-include").checked=include);updateKpiSelection();}
function selectKpiEdits(select){kpiRows().forEach(r=>r.querySelector(".k-select").checked=select);updateKpiSelection();}
function updateKpiSelection(){
  const rows=kpiRows(),included=rows.filter(r=>r.querySelector(".k-include").checked).length,selected=rows.filter(r=>r.querySelector(".k-select").checked).length;
  // A tracked KPI with no direction yet: its variances can't be coloured good or bad.
  const undecided=rows.filter(r=>{const d=r.querySelector(".k-dir");return r.querySelector(".k-include").checked&&d&&!d.value;}).length;
  $("imp-finish").disabled=kpiLoading||kpiSaving||importLeaving||!included||!!undecided;
  $("kpi-selection").textContent=kpiSaving?"Finishing import…":kpiLoading?"Loading KPI choices…":!included?"Pick at least one KPI to finish."
    :undecided?`Choose which way is good for ${plural(undecided,"KPI")} (a rise in a cost is bad news).`:plural(included,"KPI")+" to track";
  $("kpi-bulk-apply").disabled=kpiLoading||kpiSaving||importLeaving||!selected;
  $("kpi-bulk-selection").textContent=selected?`Set category, unit or direction for ${plural(selected,"KPI")} at once`:"";
  // The shared editor only shows once rows are picked to edit together.
  const bulk=$("kpi-bulk");if(bulk)bulk.hidden=!selected;
}
function applyKpiBulk(){
  const selected=kpiRows().filter(r=>r.querySelector(".k-select").checked);
  if(!selected.length)return;
  const fields=[["kpi-bulk-category",".k-cat"],["kpi-bulk-unit",".k-unit"],["kpi-bulk-direction",".k-dir"]],changes=fields.filter(([id])=>$(id).value.trim());
  if(!changes.length){toast("Choose a category, unit or direction to apply");return;}
  selected.forEach(r=>changes.forEach(([id,field])=>{const el=r.querySelector(field);el.value=$(id).value.trim();el.classList?.remove("ask");}));
  updateKpiSelection();
  toast("Updated "+plural(selected.length,"KPI"));
}
async function loadKpiPicker(){
  const current=lastImport;kpiLoading=true;updateKpiSelection();
  $("kpi-rows").innerHTML='<div class="loading"><span class="spin"></span> Loading KPI choices…</div><div class="kpi-skeleton" aria-hidden="true"></div>';
  const slow=setTimeout(()=>{if(kpiLoading&&lastImport===current)$("kpi-selection").textContent="Still loading KPI choices…";},4000);
  try{
    const metrics=await api(`/ingest/${upload.upload_id}/metrics`);if(lastImport!==current)return;
    $("kpi-rows").innerHTML=metrics.length?`<div class="kpi-grid hdr"><span>Track · edit</span><span>Name</span><span>Category</span><span>Unit</span><span>Good direction</span><span title="How to combine values across periods">Rollup</span></div>`+
      metrics.map(m=>{const s=m.suggestion||{},row=esc(m.source_metric);return`<div class="kpi-grid" data-src="${row}">
        <div class="kpi-checks"><label><input type="checkbox" class="k-include" checked aria-label="Include ${row}" onchange="updateKpiSelection()"> Track</label><label><input type="checkbox" class="k-select" aria-label="Select ${row} for bulk edit" onchange="updateKpiSelection()"> Edit together</label></div>
        <label class="kpi-field"><span class="kpi-field-label">Name</span><input class="k-name" aria-label="Display name for ${row}" value="${esc(humanizeKpiName(m.source_metric))}"><small class="kpi-source">Source: ${row}</small></label>
        <label class="kpi-field"><span class="kpi-field-label">Category</span><input class="k-cat" aria-label="Category for ${row}" value="${esc(s.category||"Uncategorized")}"></label>
        <label class="kpi-field"><span class="kpi-field-label">Unit</span><select class="k-unit" aria-label="Unit for ${row}" onchange="onUnitChange(this)">${unitOptions(s.unit||"USD")}</select></label>
        <label class="kpi-field"><span class="kpi-field-label">Good direction</span><select class="k-dir${s.direction_known===false?" ask":""}" aria-label="Direction for ${row}" onchange="this.classList.remove('ask');updateKpiSelection()">${s.direction_known===false?'<option value="" selected disabled>Which way is good?</option>':""}<option value="up" ${s.direction_known!==false&&(s.direction_good||"up")==="up"?"selected":""}>Up is good</option><option value="down" ${s.direction_known!==false&&s.direction_good==="down"?"selected":""}>Down is good</option></select></label>
        <label class="kpi-field"><span class="kpi-field-label">Rollup</span><select class="k-agg" aria-label="How ${row} rolls up across periods" data-suggested="${esc(s.aggregation_type||"flow")}" onchange="this.dataset.touched='1'">${rollupOptions(rollupForUnit(s.unit||"USD",s.aggregation_type))}</select></label></div>`;}).join(""):
      '<div class="banner info">No KPIs were found. Leave this import to delete the unfinished dataset, then upload a file with metric values.</div>';
    // Everything recognised: one line and Finish, with the table a click away.
    try{
      const unsure=metrics.filter(m=>(m.suggestion||{}).direction_known===false).length;
      const auto=$("kpi-auto"),detail=$("kpi-detail");
      if(auto&&detail){
        auto.hidden=!(metrics.length&&!unsure);detail.hidden=!auto.hidden;
        auto.innerHTML=`<div><h2 class="form-title">Metrics to track</h2><button type="button" class="btn sm" onclick="$('kpi-detail').hidden=false;$('kpi-auto').hidden=true;$('kpi-detail').querySelector('button')?.focus()">Edit metrics</button></div>
          <ul>${metrics.map(m=>{
            const c=m.suggestion||{},u=c.unit||"USD",roll=rollupForUnit(u,c.aggregation_type);
            return `<li><b>${esc(humanizeKpiName(m.source_metric))}</b>
              <span>${esc(({USD:"Currency",count:"Count","%":"Percent",number:"Number",days:"Days"})[u]||u)}</span>
              <span>${c.direction_good==="down"?"Lower":"Higher"} is better</span>
              <span>${({flow:"Sum",balance:"Last value",ratio:"Average"})[roll]||esc(roll)}</span></li>`;
          }).join("")}</ul>`;
      }
    }catch{}   // a summary line must never turn the picker into an error
  }catch(e){if(lastImport===current)$("kpi-rows").innerHTML=`<div class="banner err">${esc(e.message)} <button class="btn sm" onclick="loadKpiPicker()">Retry</button></div>`;}
  finally{clearTimeout(slow);if(lastImport===current){kpiLoading=false;updateKpiSelection();}}
}
async function confirmKpis(){
  if(kpiSaving||importLeaving)return;
  const kpis=[...document.querySelectorAll(".kpi-grid[data-src]")].filter(r=>r.querySelector(".k-include").checked).map(r=>({source_metric:r.dataset.src,display_name:r.querySelector(".k-name").value,category:r.querySelector(".k-cat").value,unit:r.querySelector(".k-unit").value,direction_good:r.querySelector(".k-dir").value,aggregation_type:(r.querySelector(".k-agg")||{}).value||undefined}));
  if(!kpis.length){updateKpiSelection();return;}
  kpiSaving=true;updateKpiSelection();
  try{
  await api("/kpis",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({kpis})});
  // Apply the chosen display name + domain to the freshly-created dataset —
  // by the id the import returned, never activeDatasetId (that would rename
  // the previously selected dataset).
  const name=($("imp-name").value||"").trim(),domain=$("imp-domain").value;
  const newId=lastImport&&lastImport.datasetId;
  if(newId!=null&&(name||domain)){
    try{await api(`/datasets/${newId}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:name||undefined,domain,currency:$("imp-currency")?.value||undefined})});}
    catch(e){toast("Imported, but couldn't save the dataset name: "+e.message);}
  }
  // Variance threshold and dollar floor, asked here instead of hidden in the dataset menu.
  const thr=parseFloat($("imp-threshold")&&$("imp-threshold").value),floor=parseFloat($("imp-floor")&&$("imp-floor").value);
  const planLabel=(($("imp-plan-label")&&$("imp-plan-label").value)||"").trim();
  if(newId!=null&&planLabel&&planLabel!=="plan"){
    try{await api(`/datasets/${newId}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({budget_label:planLabel.slice(0,40)})});}catch{}
  }
  if(newId!=null&&(Number.isFinite(thr)||Number.isFinite(floor))){
    try{await api(`/datasets/${newId}`,{method:"PATCH",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({...(Number.isFinite(thr)&&thr>0?{reason_threshold_pct:thr}:{}),...(Number.isFinite(floor)&&floor>0?{reason_threshold_abs:floor}:{})})});}catch{}
  }
  const draft=$("auto-draft")&&$("auto-draft").checked;
  const li=lastImport||{};resetImport();await loadPeriods();nav(draft?"kpis":"dashboard");
  // Straight to commentary: the latest close drafts itself, and the analyst reviews.
  if(draft&&currentPeriod&&granularity==="month"&&canReview())generateAll();
  // Show a success banner on the dashboard with a one-click Generate action.
  const el=$("import-banner");
  if(el){el.style.display="";el.className="banner ok";
    el.innerHTML=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
      <span>${plural(li.sourceRows??li.rows??0,"source row")} imported as ${plural(li.rows||0,"figure")}. Tracking ${plural(kpis.length,"KPI","KPIs")} across ${plural(li.periods||0,li.cadence||"period")}.</span>
      <button class="ico" style="border:none;margin-left:auto" onclick="$('import-banner').style.display='none'" aria-label="Dismiss">${XICON}</button>`;
  }
  }catch(e){$("imp-result").innerHTML=`<div class="banner err">Import failed to finalize: ${esc(e.message)} <button class="write-only btn sm" onclick="confirmKpis()">Retry</button></div>`;}
  finally{kpiSaving=false;updateKpiSelection();}
}

// Entry point: boot() handles auth (creates the Supabase client, checks the
// session) and then calls startApp(), which loads periods and applies the hash.
console.log("Closebrief UI build: v5.0.0 (ledger identity: green ink, serif brief, mono figures, verified seal)");
boot();

/* ---------- dialog focus ----------
   While an overlay (.cmdk-back.open) is showing, Tab and Shift+Tab cycle inside
   its dialog, focus starts inside it, and closing it returns focus to whatever
   opened it. One observer covers every overlay, however it is opened or closed. */
const FOCUSABLE='a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
function openOverlay(){return [...document.querySelectorAll(".cmdk-back.open")].pop()||null;}
function dialogFocusables(back){
  return [...back.querySelectorAll(FOCUSABLE)].filter(el=>el.offsetParent!==null||el===document.activeElement);
}
function trapDialogTab(e){
  if(e.key!=="Tab")return false;
  const back=openOverlay();if(!back)return false;
  const items=dialogFocusables(back);
  if(!items.length){e.preventDefault();return true;}
  const first=items[0],last=items[items.length-1],inside=back.contains(document.activeElement);
  if(e.shiftKey&&(document.activeElement===first||!inside)){e.preventDefault();last.focus();return true;}
  if(!e.shiftKey&&(document.activeElement===last||!inside)){e.preventDefault();first.focus();return true;}
  return false;
}
const _dialogReturn=new Map();
function watchDialogs(){
  if(typeof MutationObserver==="undefined")return;
  document.querySelectorAll(".cmdk-back").forEach(back=>{
    new MutationObserver(()=>{
      const open=back.classList.contains("open");
      if(open&&!_dialogReturn.has(back)){
        _dialogReturn.set(back,document.activeElement);
        setTimeout(()=>{if(!back.contains(document.activeElement)){const f=dialogFocusables(back)[0];if(f)f.focus();}},60);
      }else if(!open&&_dialogReturn.has(back)){
        const el=_dialogReturn.get(back);_dialogReturn.delete(back);
        if(el&&el.isConnected&&typeof el.focus==="function")el.focus();
      }
    }).observe(back,{attributes:true,attributeFilter:["class"]});
  });
}
document.addEventListener("keydown",e=>{trapDialogTab(e);},true);
watchDialogs();

/* ---------- delegated actions ----------
   Buttons built from user text (KPI names, note titles, periods) carry it in
   data-arg instead of an inline onclick string, so a quote or tag in a name can
   never break out into code. */
const DATA_ACTIONS={
  close:a=>selectClose(a),
  metric:a=>openMetricByName(a),
  reason:a=>addReasonFor(a),
  source:a=>showSourceDoc(a),
  "sync-now":a=>syncSourceNow(Number(a)),
  "sync-remove":a=>removeSyncSource(Number(a)),
  "ws-open":a=>switchWorkspace(Number(a)),
  "reclass-log":a=>logReclassNote(Number(a)),
  "member-remove":a=>removeWorkspaceMember(a),
  "derived-edit":a=>editDerivedKpi(Number(a)),
  "derived-del":a=>deleteDerivedKpi(Number(a)),
  "plan-contact":(a,el)=>openPlanContactModal(el.dataset.plan||a,el.dataset.price||"",planCadence),
  "copy-url":a=>{try{navigator.clipboard.writeText(a);}catch{}toast("Invite link copied");},
  dismiss:(a,el)=>{try{localStorage.setItem(a,"1");}catch{} const t=$(el.dataset.target);if(t)t.style.display="none";},
};
document.addEventListener("click",e=>{
  const el=e.target.closest&&e.target.closest("[data-act]");if(!el)return;
  const fn=DATA_ACTIONS[el.dataset.act];if(fn){e.preventDefault();fn(el.dataset.arg||"",el,e);}
});
/* ---------- end delegated actions ---------- */

/* ================= PHASE 9: PORTFOLIO, RECLASS, DIFF, ERP, BRANDING, PLAN & TEAM ================= */
let portfolioItems=[], portfolioFilter="all";
async function loadPortfolio(){
  const state=$("pf-state"),wrap=$("pf-table-wrap");
  if(!state||!wrap)return;
  state.innerHTML='<div class="loading"><span class="spin"></span> Loading client workspaces…</div>';
  wrap.style.display="none";
  try{
    portfolioItems=await api("/workspaces/portfolio");
    state.innerHTML="";
    renderPortfolio();
  }catch(e){
    state.innerHTML=screenError(e,"loadPortfolio()");
  }
}
function setPortfolioFilter(f){
  portfolioFilter=f;
  document.querySelectorAll("#pf-filters .pf-pill").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.pf===f)));
  renderPortfolio();
}
function renderPortfolio(){
  const wrap=$("pf-table-wrap"),rowsEl=$("pf-rows"),state=$("pf-state");
  if(!wrap||!rowsEl)return;
  const items=(portfolioItems||[]).filter(w=>{
    if(portfolioFilter==="all")return true;
    const st=w.locked?"locked":w.status;
    return st===portfolioFilter;
  });
  if(!items.length){
    wrap.style.display="none";
    state.innerHTML=screenState("No matching client workspaces",portfolioFilter==="all"?"Your workspaces and client closes will appear here once created.":"No client workspaces match this status filter.");
    return;
  }
  state.innerHTML="";
  wrap.style.display="";
  const stMap={locked:["Locked","ok"],shared:["Shared","ok"],ready:["Ready to share","rev"],in_progress:["In progress","rev"],not_started:["Not started","neu"]};
  rowsEl.innerHTML=items.map(w=>{
    const key=w.locked?"locked":(w.status||"not_started");
    const [lbl,cls]=stMap[key]||["In progress","rev"];
    const activeTag=w.workspace_id===activeWorkspaceId?` <span class="st-pill ok"><i></i>Active</span>`:"";
    return `<tr>
      <td><b>${esc(w.workspace_name||"Workspace")}</b>${activeTag}<small style="display:block;color:var(--text-3)">${esc(w.dataset_name||"No dataset yet")}</small></td>
      <td class="nbi-num">${w.latest_period?esc(fmtPeriod(w.latest_period)):"—"}</td>
      <td class="nbi-num">${esc(w.total_kpis||0)}</td>
      <td class="nbi-num">${esc(w.approved||0)} / ${esc(w.total_kpis||0)}</td>
      <td><span class="st-pill ${cls}"><i></i>${esc(lbl)}</span></td>
      <td style="text-align:right"><button class="btn sm" data-act="ws-open" data-arg="${esc(w.workspace_id)}">Open close</button></td>
    </tr>`;
  }).join("");
}
async function switchWorkspace(wsId){
  if(!wsId)return;
  activeWorkspaceId=wsId;
  try{localStorage.setItem("cb-ws",String(wsId));}catch{}
  overviewFor=null;boardPackFor=null;detailFact=null;
  toast("Switched workspace");
  await loadPeriods();
  nav("overview");
}

/* ---- GL Reclassification Alerts (Overview) ---- */
let reclassItems=[], reclassDismissed=new Set();
async function loadReclassifications(period){
  const box=$("ov-reclass");if(!box||!period)return;
  const key=`${activeDatasetId||0}:${period}`;
  if(reclassDismissed.has(key)){box.style.display="none";return;}
  const items=await api(`/insights/reclassifications?period=${encodeURIComponent(period)}`).catch(()=>[]);
  if(key!==`${activeDatasetId||0}:${currentPeriod}`||granularity!=="month")return;
  reclassItems=items;
  renderReclassifications(period);
}
function renderReclassifications(period){
  const box=$("ov-reclass");if(!box)return;
  if(!reclassItems||!reclassItems.length){box.style.display="none";box.innerHTML="";return;}
  box.style.display="";
  box.innerHTML=`<div class="reclass-head">
      <b>${plural(reclassItems.length,"potential GL reclassification")} detected in ${esc(fmtPeriod(period,"long"))}</b>
      <button class="btn sm" onclick="dismissReclass()">Dismiss</button>
    </div>
    <div>${reclassItems.map((r,i)=>`<div class="reclass-row">
      <div><span class="mono">${esc(r.ended_metric)}</span> (${fmt(r.prior_value,"USD")} in ${esc(fmtPeriod(r.prior_period))}) ended as <span class="mono">${esc(r.started_metric)}</span> (${fmt(r.new_value,"USD")}) started · ${esc(r.diff_pct)}% diff</div>
      <button class="btn sm write-only" data-act="reclass-log" data-arg="${i}">Log as Context Note</button>
    </div>`).join("")}</div>`;
}
async function logReclassNote(i){
  const r=reclassItems[i];if(!r)return;
  try{
    await api("/context",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
      type:"event_note",
      title:`GL Reclass: ${r.ended_metric} to ${r.started_metric}`,
      body:r.message||`Account reclassification from ${r.ended_metric} to ${r.started_metric} in ${r.period}.`,
      metric_tags:[r.ended_metric,r.started_metric],
      effective_date:r.period,
      scope:"dataset"
    })});
    toast("Reclassification saved to Context Library");
    reclassItems.splice(i,1);
    renderReclassifications(currentPeriod);
  }catch(e){toast("Couldn't save note: "+errMsg(e));}
}
function dismissReclass(){
  reclassDismissed.add(`${activeDatasetId||0}:${currentPeriod||""}`);
  const box=$("ov-reclass");if(box){box.style.display="none";box.innerHTML="";}
}

/* ---- Prior-Month Commentary Diff (KPI Detail) ---- */
function setDetailMode(mode){
  const isDiff=mode==="diff";
  const tC=$("d-tab-curr"),tD=$("d-tab-diff"),pC=$("d-curr-pane"),pD=$("d-diff-pane");
  if(tC)tC.setAttribute("aria-pressed",String(!isDiff));
  if(tD)tD.setAttribute("aria-pressed",String(isDiff));
  if(pC)pC.style.display=isDiff?"none":"";
  if(pD)pD.style.display=isDiff?"":"none";
  if(isDiff)loadMetricDiff();
}
async function loadMetricDiff(){
  const pane=$("d-diff-pane");if(!pane||!detailFact||!currentPeriod)return;
  pane.innerHTML='<div class="loading"><span class="spin"></span> Comparing with prior close…</div>';
  try{
    const d=await api(`/facts/diff?metric=${encodeURIComponent(detailFact.metric)}&period=${encodeURIComponent(currentPeriod)}`);
    const u=detailFact.unit||"USD";
    const notes=(d.ongoing_notes||[]).length?`<div class="diff-notes"><div class="lbl">Carried-forward ongoing context</div>${d.ongoing_notes.map(n=>`<div class="diff-note-item"><b>${esc(n.title)}</b> <span class="st-pill ok"><i></i>Carried forward</span><p style="margin-top:4px">${esc(n.body)}</p></div>`).join("")}</div>`:"";
    pane.innerHTML=`<div class="diff-grid">
      <div class="diff-col">
        <h4>Prior close · ${d.prior_period?esc(fmtPeriod(d.prior_period,"long")):"None"}</h4>
        <div class="diff-val">${d.prior_value!=null?fmt(d.prior_value,u):"—"}</div>
        <div class="diff-body">${d.prior_narrative?esc(d.prior_narrative):"No commentary recorded for the prior close."}</div>
      </div>
      <div class="diff-col">
        <h4>This close · ${esc(fmtPeriod(d.period,"long"))}</h4>
        <div class="diff-val">${d.current_value!=null?fmt(d.current_value,u):"—"} ${d.delta_pct!=null?`<span style="font-size:14px;color:var(--text-3)">(${d.delta_pct>0?"+":""}${esc(d.delta_pct)}%)</span>`:""}</div>
        <div class="diff-body">${d.current_narrative?esc(d.current_narrative):"No commentary drafted for this close yet."}</div>
      </div>
    </div>${notes}`;
  }catch(e){
    pane.innerHTML=`<div class="an-empty">Could not compare closes: ${esc(errMsg(e))}</div>`;
  }
}

/* ---- Read-Only QBO & Xero Connect Cards (Data & Imports) ---- */
async function loadErpConnectors(show){
  const box=$("erp-panel");if(!box)return;
  if(!show||!canReview()){box.hidden=true;return;}
  try{
    const items=await api("/connectors/erp/status");
    if(!Array.isArray(items)||!items.length){box.hidden=true;return;}
    box.hidden=false;
    box.innerHTML=`<h2>Accounting connections</h2>
      <p class="psub">Read-only access to reports. Your general ledger stays unchanged.</p>
      <div class="erp-grid">${items.map(p=>`<div class="erp-card">
        <b>${esc(p.name)}</b>
        ${p.configured&&p.authorize_url
          ?`<a class="btn sm" href="${esc(p.authorize_url)}" target="_blank" rel="noopener">Connect ${esc(p.name)}</a>`
          :`<button type="button" class="linkbtn" onclick="requestImportView('plan')">View paid plans</button>`}
      </div>`).join("")}</div>`;
  }catch{box.hidden=true;}
}

/* ---- White-Label Branding Live Preview ---- */
function syncBrandColor(val,src){
  const txt=$("brand-accent"),pick=$("brand-accent-picker");
  if(src==="picker"&&txt)txt.value=val;
  if(src==="text"&&pick&&/^#[0-9a-fA-F]{6}$/.test(val.trim()))pick.value=val.trim();
  paintBrandPreview();
}
function paintBrandPreview(){
  const name=($("brand-name")?.value||"").trim()||"Closebrief";
  const accent=($("brand-accent")?.value||"").trim();
  const logo=($("brand-logo-url")?.value||"").trim();
  const footer=($("brand-footer")?.value||"").trim()||"Prepared for Leadership";
  const validHex=/^#[0-9a-fA-F]{6}$/.test(accent);
  const col=validHex?accent:"var(--accent)";
  if(validHex&&$("brand-accent-picker"))$("brand-accent-picker").value=accent;
  const bar=$("bp-prev-bar"),firm=$("bp-prev-firm"),slot=$("bp-prev-logo-slot"),ft=$("bp-prev-foot-txt");
  if(bar)bar.style.background=col;
  if(firm){firm.textContent=name;firm.style.color=col;}
  if(ft)ft.textContent=footer;
  if(slot){
    slot.innerHTML=/^https:\/\//i.test(logo)?`<img class="bp-prev-logo" src="${esc(logo)}" alt="${esc(name)} logo">`:"";
  }
}

/* ---- Plan & Usage + Concierge Activation Modal (b.aditya.741@gmail.com, No Stripe) ---- */
let planData=null, planCadence="annual";
async function loadPlan(){
  const sum=$("plan-summary"),grid=$("plan-grid");
  if(!sum||!grid)return;
  sum.innerHTML='<div class="loading"><span class="spin"></span> Loading plan and usage…</div>';
  grid.innerHTML="";
  try{
    planData=await api("/workspace/plan");
    const spend=Number(planData.month_to_date_usd||0);
    const budget=planData.monthly_budget_usd;
    const pctUsed=budget?Math.min(100,Math.round(spend/budget*100)):0;
    sum.innerHTML=`<div class="plan-usage">
      <div>
        <div class="lbl">Current plan</div>
        <div style="display:flex;align-items:center;gap:10px;margin-top:4px">
          <b style="font-size:22px;text-transform:capitalize">${esc(planData.plan||"free")}</b>
          <span class="st-pill ${planData.over_budget?"exc":"ok"}"><i></i>${planData.over_budget?"Over monthly budget":"Active"}</span>
        </div>
      </div>
      <div class="plan-bar-wrap">
        <div style="display:flex;justify-content:space-between;font-size:13px;color:var(--text-2)">
          <span>Month-to-date AI usage</span>
          <span class="nbi-num">$${spend.toFixed(4)} / ${budget!=null?"$"+Number(budget).toFixed(2):"Unlimited"}</span>
        </div>
        <div class="plan-bar"><i style="width:${pctUsed}%"></i></div>
      </div>
    </div>`;
    renderPlanGrid();
  }catch(e){
    sum.innerHTML=screenError(e,"loadPlan()");
  }
}
function setPlanCadence(c){
  planCadence=c;
  const a=$("pl-annual"),m=$("pl-monthly");
  if(a)a.setAttribute("aria-pressed",String(c==="annual"));
  if(m)m.setAttribute("aria-pressed",String(c==="monthly"));
  renderPlanGrid();
}
function renderPlanGrid(){
  const grid=$("plan-grid");if(!grid||!planData)return;
  const cur=(planData.plan||"free").toLowerCase();
  grid.innerHTML=(planData.catalog||[]).map(p=>{
    const isCur=p.id===cur;
    const isPartner=p.id==="partner";
    const priceNum=planCadence==="annual"?(p.price_annual_monthly_usd??p.price_monthly_usd):p.price_monthly_usd;
    const priceLabel=priceNum===0?"$0":`$${priceNum}/mo`;
    const btn=isCur?`<button class="btn sm" disabled>Current plan</button>`
      :priceNum===0?`<button class="btn sm" disabled>Free tier</button>`
      :`<button class="btn sm ${isPartner?"primary":""}" data-act="plan-contact" data-plan="${esc(p.name)}" data-price="${esc(priceLabel)}">${esc(p.cta||"Upgrade")}</button>`;
    return `<article class="plan-tier ${isPartner?"featured":""}">
      ${p.badge?`<span class="st-pill ok" style="align-self:flex-start"><i></i>${esc(p.badge)}</span>`:""}
      <h3>${esc(p.name)}</h3>
      <div style="font-size:12px;color:var(--text-3)">${esc(p.scope||"")}</div>
      <div class="plan-price">${priceNum===0?"$0":`$${priceNum}`}<small>${priceNum===0?" forever":"/mo"}</small></div>
      <ul>${(p.highlights||[]).map(h=>`<li>${esc(h)}</li>`).join("")}</ul>
      ${btn}
    </article>`;
  }).join("");
}
function openPlanContactModal(planName,priceLabel,cadence){
  const cadLabel=cadence==="annual"?"Annual (15% off)":"Monthly";
  const subject=`Closebrief ${planName} Activation (${cadLabel})`;
  const body=`Hi Aditya,\n\nI'd like to activate the Closebrief ${planName} plan (${cadLabel} — ${priceLabel}).\n\n- Firm / Company name:\n- Number of entities / client closes per month:\n- Accounting system (QBO / Xero / Excel / NetSuite):\n- Closebrief account email: ${currentUser&&currentUser.email?currentUser.email:""}\n\nBest,\n`;
  const mailto=`mailto:b.aditya.741@gmail.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  _openModalRaw({
    title:`Activate ${planName} (${priceLabel})`,
    okLabel:"Done",
    body:`<div style="font-size:14px;line-height:1.6;color:var(--text-2);display:flex;flex-direction:column;gap:12px">
      <p>We activate paid workspaces directly via invoice within 12 hours and help configure your QBO/Xero sync and white-labeled Board Pack template.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><span class="st-pill ok"><i></i>No credit card today</span><span class="st-pill neu">Invoice or wire</span><span class="st-pill neu">Cancel anytime</span></div>
      <div style="display:flex;gap:8px;align-items:center">
        <input class="modal-field" id="plan-contact-email" value="b.aditya.741@gmail.com" readonly aria-label="Contact email" style="font-family:var(--font-mono)">
        <button type="button" class="btn sm" data-act="copy-url" data-arg="b.aditya.741@gmail.com">Copy email</button>
      </div>
      <a class="btn primary" style="justify-content:center;text-decoration:none" href="${esc(mailto)}">Open pre-filled email</a>
    </div>`,
    getValue:()=>true
  });
}

/* ---- Workspace Team Members & Invites (Settings -> Users) ---- */
async function loadWorkspaceTeam(){
  const mWrap=$("ws-members-wrap"),iWrap=$("ws-invites-wrap");
  if(!mWrap||!iWrap||activeWorkspaceId==null)return;
  try{
    const [members,invites]=await Promise.all([
      api(`/workspaces/${activeWorkspaceId}/members`).catch(()=>[]),
      api("/workspaces/invites").catch(()=>[])
    ]);
    mWrap.innerHTML=members.length?`<div class="lbl" style="margin-bottom:6px">Workspace members</div>
      <table class="kb-table"><thead><tr><th>Email</th><th>Role</th><th>Joined</th><th></th></tr></thead><tbody>${members.map(m=>`<tr>
        <td><b>${esc(m.email||m.user_id)}</b></td>
        <td><span class="role-badge ${esc(m.role)}">${esc(m.role)}</span></td>
        <td style="color:var(--text-3)">${esc(fmtDate(m.created_at))}</td>
        <td style="text-align:right">${m.user_id!==currentUser.id?`<button class="btn sm write-only" data-act="member-remove" data-arg="${esc(m.user_id)}">Remove</button>`:""}</td>
      </tr>`).join("")}</tbody></table>`:`<p class="sub">No workspace members listed yet.</p>`;
    iWrap.innerHTML=invites.length?`<div class="lbl" style="margin-bottom:6px">Pending invites</div>
      <table class="kb-table"><thead><tr><th>Email</th><th>Role</th><th>Created</th></tr></thead><tbody>${invites.map(v=>`<tr>
        <td>${esc(v.email||"Any email with link")}</td>
        <td><span class="role-badge ${esc(v.role)}">${esc(v.role)}</span></td>
        <td style="color:var(--text-3)">${esc(fmtDate(v.created_at))}</td>
      </tr>`).join("")}</tbody></table>`:"";
  }catch{}
}
async function createWorkspaceInvite(){
  const email=($("ws-inv-email")?.value||"").trim()||null;
  const role=$("ws-inv-role")?.value||"analyst";
  try{
    const res=await api("/workspaces/invites",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,role})});
    const box=$("ws-inv-created");
    if(box){
      box.style.display="";
      box.innerHTML=`<div class="banner ok" style="margin-bottom:0;justify-content:space-between;align-items:center;flex-wrap:wrap">
        <span>Invite link ready: <code style="font-family:var(--font-mono)">${esc(res.invite_url)}</code></span>
        <button class="btn sm" data-act="copy-url" data-arg="${esc(res.invite_url)}">Copy link</button>
      </div>`;
    }
    if($("ws-inv-email"))$("ws-inv-email").value="";
    loadWorkspaceTeam();
  }catch(e){toast("Couldn't create invite: "+errMsg(e));}
}
async function removeWorkspaceMember(uid){
  if(!uid||activeWorkspaceId==null)return;
  if(!await modalConfirm("Remove member","Remove this person from the current workspace?",{okLabel:"Remove"}))return;
  try{
    await api(`/workspaces/${activeWorkspaceId}/members/${encodeURIComponent(uid)}`,{method:"DELETE"});
    toast("Member removed");
    loadWorkspaceTeam();
  }catch(e){toast("Couldn't remove member: "+errMsg(e));}
}
async function maybeAcceptInvite(){
  const m=/^#invite=([A-Za-z0-9_-]+)$/.exec(location.hash||"");
  if(!m)return;
  try{
    const res=await api("/workspaces/invites/accept",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token:m[1]})});
    if(res&&res.workspace_id){
      activeWorkspaceId=res.workspace_id;
      try{localStorage.setItem("cb-ws",String(res.workspace_id));}catch{}
      history.replaceState(null,"","#overview");
      toast("Joined workspace");
    }
  }catch(e){toast("Invite could not be accepted: "+errMsg(e));}
}

/* ---- Derived KPI List / Edit / Delete (Analyze) ---- */
let derivedKpisCache=[];
async function loadDerivedKpis(){
  const box=$("kb-list");if(!box)return;
  try{
    derivedKpisCache=await api("/kpis/derived");
    if(!derivedKpisCache.length){box.innerHTML="";return;}
    box.innerHTML=`<div class="lbl" style="margin-bottom:6px">Existing custom KPIs</div>
      <table class="kb-table"><thead><tr><th>Name</th><th>Formula</th><th>Unit</th><th>Category</th><th></th></tr></thead><tbody>${derivedKpisCache.map(k=>`<tr>
        <td><b>${esc(k.name)}</b></td>
        <td class="mono">${esc(k.formula)}</td>
        <td>${esc(k.unit)}</td>
        <td>${esc(k.category)}</td>
        <td style="text-align:right;white-space:nowrap">
          <button class="btn sm write-only" data-act="derived-edit" data-arg="${esc(k.id)}">Edit</button>
          <button class="btn sm write-only" data-act="derived-del" data-arg="${esc(k.id)}">Delete</button>
        </td>
      </tr>`).join("")}</tbody></table>`;
  }catch{box.innerHTML="";}
}
async function editDerivedKpi(id){
  const k=derivedKpisCache.find(x=>x.id===id);if(!k)return;
  const formula=await modalInput(`Edit formula for ${k.name}`,{label:"Formula",value:k.formula,okLabel:"Save formula",required:true});
  if(formula==null)return;
  try{
    await api(`/kpis/derived/${id}`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({formula})});
    toast("Custom KPI updated");
    await loadFacts();
    loadDerivedKpis();
  }catch(e){toast("Update failed: "+errMsg(e));}
}
async function deleteDerivedKpi(id){
  const k=derivedKpisCache.find(x=>x.id===id);if(!k)return;
  if(!await modalConfirm("Delete custom KPI",`Delete "${k.name}" from this dataset?`,{okLabel:"Delete"}))return;
  try{
    await api(`/kpis/derived/${id}`,{method:"DELETE"});
    toast("Custom KPI deleted");
    await loadFacts();
    loadDerivedKpis();
  }catch(e){toast("Delete failed: "+errMsg(e));}
}
