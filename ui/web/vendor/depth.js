(() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const mobile = matchMedia("(max-width: 768px)");
  const gs = window.gsap;
  const lens = document.querySelector(".lens");
  lens?.addEventListener("click", () => {
    const opened = lens.getAttribute("aria-expanded") !== "true";
    lens.setAttribute("aria-expanded", String(opened));
    document.getElementById("figures").hidden = !opened;
    lens.setAttribute("aria-label",opened ? "Actual $2,049,154.94. Plan $2,146,154.78. Gap minus $96,999.84 or minus 4.5%. Close figures" : "Operating expenses, $97k below plan. Inspect exact figures");
  });
  document.querySelector("#example")?.addEventListener("keydown", e => {
    if(e.key==="Escape" && lens.getAttribute("aria-expanded")==="true") lens.click();
  });

  // Lazy initialization keeps the signed-in workspace and small devices free
  // of WebGL work. A scene only draws in response to a visible change.
  // Let the poster paint before the GPU driver compiles its first shader.
  // Reuse the actual canvas context instead of allocating a probe context.
  const painted=new Promise(resolve=>{
    if(!window.PerformanceObserver?.supportedEntryTypes?.includes("paint")){
      setTimeout(resolve,1000);
      return;
    }
    const observer=new PerformanceObserver(list=>{
      if(list.getEntriesByName("first-contentful-paint").length)finish();
    });
    const timeout=setTimeout(finish,2500);
    function finish(){
      clearTimeout(timeout);
      observer.disconnect();
      if(window.requestIdleCallback)requestIdleCallback(resolve,{timeout:700});
      else setTimeout(resolve,50);
    }
    observer.observe({type:"paint",buffered:true});
  });
  let supported;
  function hardwareContext(canvas){
    if(supported===false)return null;
    const gl=canvas.getContext("webgl2",{alpha:true,antialias:true,failIfMajorPerformanceCaveat:true});
    const info=gl?.getExtension("WEBGL_debug_renderer_info");
    supported=!!gl && !(info && /swiftshader|llvmpipe|software/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)));
    if(!supported)gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return supported ? gl : null;
  }
  const models = new Map();
  for (const el of document.querySelectorAll("[data-model]")) {
    const kind = el.dataset.model;
    const state = {p:kind==="fold"?0:1,x:0,y:0};
    let visible=false,draw,loading=false,frame=0;
    function render(){
      if(!visible||frame||!draw||mobile.matches||reduced.matches)return;
      frame=requestAnimationFrame(()=>{
        frame=0;
        if(!visible || reduced.matches || mobile.matches)return;
        draw(state.p,state.x,state.y);
        el.classList.add("rendered");
      });
    }
    async function activate(){
      if(reduced.matches||mobile.matches||navigator.connection?.saveData){
        el.classList.remove("rendered");return;
      }
      if(!visible)return;
      if(draw)return render();
      if(loading)return;
      loading=true;
      try{
        await painted;
        await el.querySelector("img").decode().catch(()=>{});
        if(!visible||mobile.matches||reduced.matches){loading=false;return;}
        const canvas=el.querySelector("canvas");
        const context=hardwareContext(canvas);
        if(!context)return;
        const lib=await import("./folio.js?v=2");
        await Promise.all(["Newsreader","Schibsted Grotesk","Red Hat Mono"].map(f=>document.fonts.load('32px "'+f+'"')));
        canvas.addEventListener("webglcontextlost",()=>el.classList.remove("rendered"));
        canvas.addEventListener("webglcontextrestored",render);
        draw=await lib.stage(canvas,kind,false,context);
        render();
      }catch(error){console.warn("Using still folio",error);}
    }
    const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;activate()});
    observer.observe(el);
    reduced.addEventListener("change",activate);
    mobile.addEventListener("change",activate);
    models.set(kind,{state,render});
    if(kind==="hero" && gs){
      const surface=document.querySelector(".scene");
      const tilt=(x,y)=>gs.to(state,{x,y,duration:.5,ease:"power3.out",overwrite:true,onUpdate:render});
      surface.addEventListener("pointermove",e=>{
        if(reduced.matches||mobile.matches||e.pointerType==="touch")return;
        const rect=surface.getBoundingClientRect();
        tilt((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2);
      });
      surface.addEventListener("pointerleave",()=>tilt(0,0));
    }
    if(el.closest(".doc-object")){
      addEventListener("scroll",()=>{
        if(!visible || reduced.matches)return;
        state.x=Math.min(1,scrollY/420);
        render();
      },{passive:true});
    }
  }
  if(gs && window.ScrollTrigger){
    gs.registerPlugin(ScrollTrigger);
    const binder=models.get("binder");
    gs.matchMedia().add("(min-width:769px) and (prefers-reduced-motion:no-preference)",()=>{
      gs.timeline({scrollTrigger:{trigger:".open-pack",start:"top 95%",end:"center 53%",scrub:.8}})
        .fromTo(binder.state,{p:0},{p:1,ease:"none",onUpdate:binder.render},0)
        .fromTo(".ribbon",{"--draw":"0%"},{"--draw":"100%",ease:"none"},0);
    });
    for(const item of document.querySelectorAll(".v4-faq-list details")){
      item.addEventListener("toggle",()=>{
        if(item.open&&!reduced.matches)gs.fromTo(item.querySelector("p"),{height:0,opacity:0,overflow:"hidden"},{height:"auto",opacity:1,duration:.35,ease:"back.out(1.1)",overwrite:true,clearProps:"height,overflow,opacity"});
      });
    }
  }
  const sections=document.getElementById("section-links");
  if(sections){
    const updateIndicator=()=>{
      const current=sections.querySelector("[aria-current]");
      if(!current)return;
      sections.style.setProperty("--offset",current.offsetTop+"px");
      sections.style.setProperty("--height",current.offsetHeight+"px");
    };
    new MutationObserver(updateIndicator).observe(sections,{attributes:true,subtree:true,attributeFilter:["aria-current"]});
    new ResizeObserver(updateIndicator).observe(sections);
    updateIndicator();
  }
  const range=document.querySelector(".fold-controls input");
  if(!range)return;
  const play=document.querySelector(".play-fold"),output=document.querySelector(".fold-controls output");
  const stops=[...document.querySelectorAll("[data-second]")];
  const image=document.querySelector('[data-model="fold"] img');
  const fold=models.get("fold");
  let tick=0,start=0,still=0,displayed=-1;
  function seek(t){
    const index=stops.findLastIndex(button=>t>=Number(button.dataset.second));
    if(still!==index){
      still=index;
      image.src="/vendor/fold"+(index||"")+".webp";
    }
    range.value=t;
    fold.state.p=t;
    fold.render();
    if(displayed===Math.floor(t))return;
    displayed=Math.floor(t);
    stops.forEach((button,i)=>{
      if(i===index)button.setAttribute("aria-current","step");
      else button.removeAttribute("aria-current");
    });
    output.textContent="0:"+String(Math.floor(t)).padStart(2,"0");
    range.setAttribute("aria-valuetext",Math.floor(t)+" seconds, "+stops[index].querySelector("span").textContent);
  }
  function pause(){
    cancelAnimationFrame(tick);tick=0;
    play.textContent="▶";play.setAttribute("aria-label","Play paper animation");
  }
  function advance(now){
    const t=Math.min(35,Math.max(0,(now-start)/1000));
    seek(t);
    if(t===35)pause();else tick=requestAnimationFrame(advance);
  }
  play.addEventListener("click",()=>{
    if(tick)return pause();
    start=performance.now()-(+range.value===35?0:+range.value*1000);
    play.textContent="Ⅱ";play.setAttribute("aria-label","Pause paper animation");
    tick=requestAnimationFrame(advance);
  });
  range.addEventListener("input",()=>{pause();seek(+range.value)});
  stops.forEach(btn=>btn.addEventListener("click",()=>{pause();seek(+btn.dataset.second)}));
  new IntersectionObserver(([e])=>{if(!e.isIntersecting)pause()}).observe(range);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)pause()});
  document.querySelector(".film").addEventListener("toggle",e=>{
    if(!e.target.open)e.target.querySelector("video").pause();else pause();
  });
  seek(0);
})();