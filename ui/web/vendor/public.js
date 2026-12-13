(()=>{
  /* ---- Theme Toggle (V4 light <-> dark) ---- */
  var themeBtn=document.getElementById("site-theme-btn");
  function syncThemeLabel(){
    if(!themeBtn)return;
    var isDark=document.documentElement.getAttribute("data-theme")==="dark";
    themeBtn.setAttribute("aria-label",isDark?"Switch to light theme":"Switch to dark theme");
  }
  syncThemeLabel();
  if(themeBtn){
    themeBtn.addEventListener("click",function(){
      var next=document.documentElement.getAttribute("data-theme")==="dark"?"light":"dark";
      document.documentElement.setAttribute("data-theme",next);
      try{localStorage.setItem("cb-theme",next);}catch(e){}
      syncThemeLabel();
    });
  }

  const toggle=document.querySelector('.nav-toggle');
  const menu=document.getElementById('product-nav');
  function setMenu(open){
    menu.classList.toggle('open',open);
    toggle.setAttribute('aria-expanded',String(open));
    toggle.setAttribute('aria-label',open?'Close navigation':'Open navigation');
  }
  if(toggle&&menu){
    toggle.addEventListener('click',()=>{
      const open=!menu.classList.contains('open');
      setMenu(open);
      if(open)menu.querySelector('a').focus({preventScroll:true});
    });
    document.addEventListener('click',e=>{
      if(!toggle.contains(e.target)&&(!menu.contains(e.target)||e.target.closest('a')))setMenu(false);
    });
    document.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&menu.classList.contains('open')){
        setMenu(false);
        toggle.focus();
      }
    });
    document.addEventListener('focusin',e=>{
      if(!menu.contains(e.target)&&!toggle.contains(e.target))setMenu(false);
    });
    matchMedia('(max-width:1070px)').addEventListener('change',()=>setMenu(false));
  }

  // The same outline works as a sticky index and a phone disclosure.
  const index=document.getElementById('sections-btn');
  if(index){
    const links=Array.from(document.querySelectorAll('#section-links a'));
    const headings=links.map(a=>document.getElementById(a.hash.slice(1)));
    const top=document.getElementById('site-nav');
    let pinnedIndex=null;
    const setCurrent=idx=>{
      links.forEach((a,i)=>{
        if(i===idx)a.setAttribute('aria-current','location');
        else a.removeAttribute('aria-current');
      });
    };
    const update=()=>{
      if(!links.length)return;
      if(pinnedIndex!==null){setCurrent(pinnedIndex);return;}
      const line=(top?top.getBoundingClientRect().bottom:0)+36;
      const canScroll=document.documentElement.scrollHeight>innerHeight+24;
      let current=0;
      if(location.hash){
        const hashIdx=links.findIndex(a=>a.hash===location.hash);
        if(hashIdx>=0&&(!canScroll||scrollY<24)){setCurrent(hashIdx);return;}
      }
      headings.forEach((h,i)=>{if(h&&h.getBoundingClientRect().top<=line)current=i;});
      if(canScroll&&scrollY>24&&scrollY+innerHeight>=document.documentElement.scrollHeight-2)current=links.length-1;
      setCurrent(current);
    };
    index.addEventListener('click',()=>index.setAttribute('aria-expanded',String(index.getAttribute('aria-expanded')!=='true')));
    links.forEach((a,i)=>a.addEventListener('click',()=>{
      index.setAttribute('aria-expanded','false');
      pinnedIndex=i;
      setCurrent(i);
      setTimeout(()=>{pinnedIndex=null;},450);
      if(headings[i]){
        headings[i].tabIndex=-1;
        headings[i].focus({preventScroll:true});
      }
    }));
    index.parentElement.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&index.getAttribute('aria-expanded')==='true'){
        index.setAttribute('aria-expanded','false');index.focus();
      }
    });
    update();
    addEventListener('scroll',()=>{pinnedIndex=null;update();},{passive:true});
    addEventListener('resize',update);
    addEventListener('hashchange',update);
  }

  /* ---- Live auth check (keeps Open workspace label accurate) ---- */
  fetch("/auth/session").then(function(r){return r.ok?r.json():null;}).then(function(d){
    var el=document.getElementById("nav-signin");
    if(!el||!d||!d.signed_in)return;
    var headers={"X-Closebrief-Client":"1"};
    try{
      var workspace=localStorage.getItem("cb-ws");
      if(/^\d+$/.test(workspace))headers["X-Workspace-Id"]=workspace;
    }catch(e){}
    return fetch("/close/months",{headers:headers}).then(function(r){return r.ok?r.json():null;}).then(function(rows){
      if(!Array.isArray(rows))return;
      var next=rows.filter(function(row){
        return row&&row.status==="in_progress"&&/^\d{4}-(0[1-9]|1[0-2])$/.test(row.period);
      }).sort(function(a,b){return b.period.localeCompare(a.period);})[0];
      if(!next)return;
      var month=new Date(next.period+"-01T00:00:00Z").toLocaleString("en",{month:"long",timeZone:"UTC"});
      el.firstChild.nodeValue="Continue "+month+" close ";
      el.href="/app#month="+next.period+"&tab=overview";
    });
  }).catch(function(){});
})();
