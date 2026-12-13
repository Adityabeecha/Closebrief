// Node 22+, three 0.160.1, draco3d 1.5.7, @gltf-transform/{core,extensions,functions} 4
import * as T from "three";
import {RoundedBoxGeometry} from "three/addons/geometries/RoundedBoxGeometry.js";
import {mergeGeometries,mergeVertices} from "three/addons/utils/BufferGeometryUtils.js";
import {Document,NodeIO} from "@gltf-transform/core";
import {KHRDracoMeshCompression} from "@gltf-transform/extensions";
import {draco} from "@gltf-transform/functions";
import draco3d from "draco3d";
const io=new NodeIO().registerExtensions([KHRDracoMeshCompression]).registerDependencies({"draco3d.encoder":await draco3d.createEncoderModule()});
const parts=new Map(),pi=Math.PI;
function add(key,g,x=0,y=0,z=0,angle=0){
  g.rotateZ(angle).translate(x,y,z);
  if(g.index)g=g.toNonIndexed();
  g.deleteAttribute("uv");
  if(!parts.has(key))parts.set(key,[]);
  parts.get(key).push(g);
}
function box(key,w,h,d,x,y,z,r=.04,angle=0){
  add(key,new RoundedBoxGeometry(w,h,d,2,r),x,y,z,angle);
}
function ring(key,r,t,x,y,z,a=0){add(key,new T.TorusGeometry(r,t,10,52).rotateX(a),x,y,z)}
function rod(key,path,r){
  add(key,new T.TubeGeometry(new T.CatmullRomCurve3(path.map(p=>new T.Vector3(...p))),64,r,12,false));
}
async function save(name){
  const doc=new Document(),buffer=doc.createBuffer(),scene=doc.createScene();
  const acc=(array,type)=>doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  for(const [key,arr] of parts){
    const g=mergeVertices(mergeGeometries(arr));
    const prim=doc.createPrimitive().setIndices(acc(g.index.array,"SCALAR"));
    for(const k of ["position","normal"])prim.setAttribute(k.toUpperCase(),acc(g.attributes[k].array,"VEC3"));
    scene.addChild(doc.createNode(key).setMesh(doc.createMesh(key).addPrimitive(prim)));
  }
  await doc.transform(draco({quantizePosition:14,quantizeNormal:10}));
  await io.write("ui/web/vendor/"+name+".glb",doc);parts.clear();
}
// The screen-facing report is 4 by 5.2 units. Paper, metal and covers have real thickness.
function pages(){
  box("edge",4.04,5.24,.19,0,0,.18);
  for(let i=0;i<6;i++)box("paper",4.04-i*.009,5.22,.026,0,0,.11+i*.036,.01);
}
box("bronze",4.55,5.77,.19,0,0,-.06,.1);
box("gold",4.47,5.7,.13,0,0,.03,.07);
box("linen",4.32,5.55,.05,0,0,.1);
pages();
box("gold",1.94,.29,.12,0,2.55,.4);
box("bronze",1.7,.13,.06,0,2.52,.47);
box("gold",1.65,.07,.05,0,2.5,.51);
rod("gold",[[-.77,2.61,.44],[-.68,2.92,.43],[0,2.98,.42],[.68,2.92,.43],[.77,2.61,.44]],.048);
for(let x of [-.87,.87])ring("bronze",.043,.018,x,2.55,.464);
rod("gold",[[2.18,.24,0],[2.54,.2,.03],[2.55,-.2,.05],[2.17,-.25,.06]],.048);
await save("executive");
box("linen",4.65,5.75,.22,0,0,-.06,.12);
box("gold",4.6,5.71,.045,0,0,.056);
pages();
box("gold",.35,5.52,.12,-2.08,0,.16);
for(let y of [-1.9,-1.48,1.48,1.9])ring("gold",.36,.055,-2.09,y,.31,pi/2);
box("cover:linen",4.42,5.76,.16,-2.22,0,0,.08);
box("cover:paper",4.25,5.55,.035,-2.22,0,.086);
box("cover:gold",.04,5.48,.03,-.26,0,.119);
for(let [y,c] of [[1.65,"gold"],[.89,"edge"],[.13,"green"]])box(c,.4,.72,.08,2.16,y,.19);
box("slip:paper",1.8,2.1,.046,.9,0,0,.02);
await save("binder");
box("linen",3.66,4.8,.23,0,0,-.06,.08);
box("gold",3.57,4.73,.055,0,0,.055);
box("edge",3.4,4.56,.24,0,0,.19);
box("paper",3.34,4.51,.035,0,0,.32);
box("gold",.18,4.68,.15,-1.72,0,.24);
box("strap:gold",.42,.7,.16,0,0,0);
await save("fold");
function medallion(prefix){
  add(prefix+":green",new T.CylinderGeometry(.78,.78,.2,64).rotateX(pi/2),0,0,.25);
  ring(prefix+":gold",.75,.06,0,0,.36);ring(prefix+":gold",.63,.016,0,0,.36);
  box(prefix+":gold",.39,.092,.09,-.21,-.08,.37,.042,-.72);
  box(prefix+":gold",.72,.092,.09,.13,.045,.37,.042,.77);
}
medallion("seal");
for(let [k,s,z] of [["gold",1,0],["green",.915,.22]]){
  const sh=new T.Shape();sh.moveTo(0,1.97);sh.quadraticCurveTo(.95,1.46,1.64,1.42);
  sh.bezierCurveTo(1.7,-.56,1.35,-1.29,0,-2.1);sh.bezierCurveTo(-1.35,-1.29,-1.7,-.56,-1.64,1.42);sh.quadraticCurveTo(-.95,1.46,0,1.97);
  add("privacy:"+k,new T.ExtrudeGeometry(sh,{depth:.2,bevelSize:.084,bevelThickness:.08,bevelSegments:4}).scale(s,s,1),0,0,z);
}
rod("security:gold",[[-1,.15,0],[-1,1.26,0],[-.65,1.97,0],[0,2.17,0],[.65,1.97,0],[1,1.26,0],[1,.15,0]],.19);
box("security:gold",3.44,2.7,1.02,0,-.68,0,.25);
box("security:green",3.28,2.52,.3,0,-.68,.43,.17);
for(let y of [-1.61,.25])box("security:gold",3,.032,.03,0,y,.58);
add("security:gold",new T.CylinderGeometry(.31,.31,.08,46).rotateX(pi/2),0,-.46,.6);
box("security:gold",.23,.7,.1,0,-.92,.6);
for(let k of ["terms","signup"]){
  const p=k+":";
  box(p+"linen",3.2,4.25,.55,0,0,0,.14);
  box(p+"edge",3.06,4.05,.4,.13,0,0);
  box(p+"gold",3.24,4.29,.08,0,0,.24);
  box(p+"green",3.18,4.22,.11,0,0,.31);
  box(p+"gold",.055,4.19,.04,-1.23,0,.37);
  for(let y of [-1.7,-1.47,1.47,1.7])box(p+"gold",.32,.083,.71,-1.5,y,0);
  box(p+"gold",.51,.66,.18,1.44,0,.4);
}
for(let j=0;j<4;j++){
  const line=[];
  for(let i=0;i<=44;i++){
    const t=i/44,a=t*6.3;
    line.push([10*t-5,1.08*Math.sin(a+.55)+.29*j+1.9*t-1.6,1.4*Math.cos(a+j*.2)]);
  }
  rod("signin:gold",line,j===0?.105:.022);
}
await save("emblems");