import * as T from "./three.module.min.js";
import {artwork} from "./folio-art.js";

// Named parts share a single decode per file across stages.
const decoded=new Map();
let worker, pending=0;
function read(file){
  if(!decoded.has(file)) decoded.set(file,new Promise((resolve,reject)=>{
    const w=worker??=new Worker("/vendor/folio-worker.js");
    pending++;
    const finish=()=>{
      w.removeEventListener("message",receive);
      w.removeEventListener("error",failed);
      if(!--pending){w.terminate();worker=null;}
    };
    function failed(e){finish();reject(e);}
    function receive({data}){
      if(data.id!==file)return;
      finish();
      if(data.error)reject(Error(data.error));else resolve(data.parts);
    }
    w.addEventListener("message",receive);w.addEventListener("error",failed);
    w.postMessage({file,id:file});
  }));
  return decoded.get(file);
}

function map(canvas){
  const texture=new T.CanvasTexture(canvas);
  texture.colorSpace=T.SRGBColorSpace;
  texture.anisotropy=4;
  return texture;
}
// Studio strip lights reflected in brushed metal.
function brass(){
  const c=document.createElement("canvas");c.width=c.height=512;
  const ctx=c.getContext("2d"),g=ctx.createLinearGradient(0,180,512,330);
  ["#583119","#fff5bd","#9c642b","#4f2b0e","#c48b42","#ffecb0","#fff7d7","#92602b","#63431b","#ffe4a1","#784019"].forEach((s,i)=>g.addColorStop(i/10,s));
  ctx.fillStyle=g;ctx.fillRect(0,0,512,512);
  return new T.MeshMatcapMaterial({matcap:map(c)});
}
function printed(parent,kind,w,h,z){
  const mesh=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({map:map(artwork(kind)),side:T.DoubleSide}));
  mesh.position.z=z;parent.add(mesh);return mesh;
}
const clamp=t=>Math.max(0,Math.min(1,t));
const smooth=t=>clamp(t)**2*(3-2*clamp(t));
const pi=Math.PI;
// Solve a damped torsion spring along each crease at a fixed time step.
// Storing the angles makes direct seeking and reverse scrubbing deterministic.
function simulatePaper(start){
  const angle=new Float32Array(43), velocity=new Float32Array(43);
  const frames=[];
  for(let i=-60;i<=780;i++){
    const u=start+(1-start)*smooth(Math.max(i,0)/780);
    const lift=Math.sin(u*pi);
    for(let k=0;k<=42;k++){
      const target=lift*2.55*smooth((k/42-.78+.42*lift)/.52);
      const bend=(angle[k-1]??angle[k])+(angle[k+1]??angle[k])-2*angle[k];
      const torque=54*(target-angle[k])+32*bend-8*velocity[k];
      velocity[k]+=torque/30;
      angle[k]+=velocity[k]/30;
    }
    if(i>=0)frames.push(angle.slice());
  }
  return frames;
}
function folding(root,strap){
  const path=new T.CubicBezierCurve3(new T.Vector3(-4.2,.15,.5),new T.Vector3(-2,3.15,1),new T.Vector3(.6,-2.2,2),new T.Vector3(3.2,0,.42));
  root.parent.add(new T.Mesh(new T.TubeGeometry(path,90,.036,10,false),brass()));
  const sheet=new T.MeshLambertMaterial({map:map(artwork("sheet")),side:T.DoubleSide});
  const offsets=[0,.095,.145,.38], angles=offsets.map(simulatePaper);
  const papers=Array.from({length:4},()=>{
    const geo=new T.PlaneGeometry(3.26,4.42,42,1);
    const paper=new T.Mesh(geo,sheet);root.parent.add(paper);return paper;
  });
  return time=>{
    strap.position.set(1.77+.8*(1-smooth((time-30)/5)),0,.52);
    strap.visible=time>29;
    papers.forEach((paper,i)=>{
      const t=smooth((time-i*2.3)/26);
      const start=offsets[i];
      const frame=angles[i][Math.round(clamp((time-i*2.3)/26)*780)];
      const u=start+(1-start)*t;
      path.getPoint(u,paper.position);
      paper.position.x+=(1-t)*[-.55,.5,-.8,.12][i];
      paper.position.y+=(1-t)*[-.45,-.57,.19,-.4][i];
      paper.position.z+=i*.085*(1-t);
      paper.rotation.set(-.48+.22*t,.13-.25*t,[.23,.14,.1,-.37][i]*(1-t)-.24*t);
      paper.scale.setScalar(.72+.28*t);
      // Integrate a moving crease across equal-length segments. The sheet
      // bends without stretching, then relaxes as it meets the binding.
      const pos=paper.geometry.attributes.position;
      let x=-1.63,z=0;
      for(let k=0;k<=42;k++){
        const a=frame[k];
        for(const j of [k,k+43]){pos.setX(j,x);pos.setZ(j,z);}
        x+=Math.cos(a)*3.26/42;z+=Math.sin(a)*3.26/42;
      }
      pos.needsUpdate=true;paper.geometry.computeVertexNormals();
      paper.position.z-=smooth((t-.91)/.09)*.15;
      paper.visible=t<.999;
    });
  };
}
export async function stage(canvas,kind,exporting=false,context=undefined){
  const file=({hero:"executive",binder:"binder",fold:"fold"})[kind]||"emblems";
  const parts=await read(file);
  const renderer=new T.WebGLRenderer({canvas,context,alpha:true,antialias:true,preserveDrawingBuffer:exporting});
  const [w,h]=({hero:[9,7.5],binder:[11,8.25],fold:[13,5.85],signin:[11,5.5]})[kind]||[6,6];
  const size=exporting?canvas.width:Math.min(1400,Math.round(canvas.clientWidth*Math.min(2,devicePixelRatio*1.4)));
  renderer.setSize(size,Math.round(size*h/w),false);
  const camera=new T.PerspectiveCamera(22,w/h,.1,80);
  camera.position.z=h/(2*Math.tan(11*pi/180));
  const scene=new T.Scene(),root=new T.Group(),groups={main:root};
  scene.add(root,new T.HemisphereLight(0xfff9ec,0xa58458,1.68));
  const key=new T.DirectionalLight(0xfff5df,2.35);key.position.set(-3,6,5);scene.add(key);
  const mats={gold:brass(),bronze:new T.MeshPhongMaterial({color:0x926333}),linen:new T.MeshPhongMaterial({color:0x103328,shininess:12}),green:new T.MeshPhongMaterial({color:0x10503b,shininess:56,specular:0x23261b}),paper:new T.MeshLambertMaterial({color:0xfffbed}),edge:new T.MeshLambertMaterial({color:0xc7ae89})};
  for(const part of parts){
    let [name,material]=part.name.split(":");
    if(!material){material=name;name="main";}
    if(file==="emblems"&&name!==kind&&!(name==="seal"&&["privacy","signup","signin"].includes(kind)))continue;
    if(!groups[name]){groups[name]=new T.Group();root.add(groups[name]);}
    const geo=new T.BufferGeometry();
    geo.setAttribute("position",new T.BufferAttribute(part.POSITION,3));
    geo.setAttribute("normal",new T.BufferAttribute(part.NORMAL,3));
    geo.setIndex(new T.BufferAttribute(part.indices,1));
    groups[name].add(new T.Mesh(geo,mats[material]));
  }
  let animate=()=>{};
  if(kind==="hero"){
    root.position.set(.82,-.09,0);root.rotation.set(-.42,-.22,-.36);
    printed(root,kind,3.99,5.19,.309);
  }else if(kind==="binder"){
    root.position.set(.65,-.22,0);root.rotation.set(-.38,-.18,-.26);
    root.scale.setScalar(1.02);
    printed(root,kind,3.99,5.19,.309);
    groups.cover.position.set(-2.28,0,.02);
    const pocket=new T.Mesh(new T.PlaneGeometry(3.95,2),new T.MeshLambertMaterial({color:0xf0e6cc}));
    pocket.position.set(-2.25,-1.6,.14);groups.cover.add(pocket);
    const seam=new T.Mesh(new T.BoxGeometry(3.95,.027,.04),mats.gold);
    seam.position.set(-2.25,-.59,.16);groups.cover.add(seam);
    printed(groups.slip,"approval",1.78,2.08,.03).position.x=.9;
    groups.slip.rotation.z=-.24;
    animate=p=>{
      groups.cover.rotation.y=(17+20*p)*pi/180;
      groups.slip.position.set(.34+1.49*p,-.15,-.3);
      root.position.z=.6*p;
    };
  }else if(kind==="fold"){
    root.position.set(3.2,0,0);root.rotation.set(-.26,-.12,-.24);
    printed(root,kind,3.32,4.48,.344);
    animate=folding(root,groups.strap);
  }else{
    root.rotation.set(-.24,-.36,-.19);
    if(groups.seal)groups.seal.position.z=.38;
    if(kind==="signin"){root.rotation.set(-.22,-.13,.15);groups.seal.scale.setScalar(1.85);groups.seal.position.set(1.26,-.17,1.12);}
    if(kind==="terms"){
      const page=printed(root,"hero",2.44,3.44,.388);
      page.position.x=.1;
      const triangle=new T.BufferGeometry();
      triangle.setAttribute("position",new T.Float32BufferAttribute([.43,1.72,.4,1.31,.84,.4,.43,.84,.8],3));
      triangle.computeVertexNormals();mats.gold.side=T.DoubleSide;root.add(new T.Mesh(triangle,mats.gold));
    }
  }
  const initial=root.rotation.clone();
  return (p,x=0,y=0)=>{
    animate(p);
    root.rotation.x=initial.x+y*pi/36;root.rotation.y=initial.y+x*pi/36;
    key.position.x=-3+x*4;
    renderer.render(scene,camera);
  };
}