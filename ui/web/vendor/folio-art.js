// Typeset at print resolution so the report stays sharp when it tilts.
export function artwork(kind){
  const c=document.createElement("canvas");
  c.width=960; c.height=1248;
  const ctx=c.getContext("2d"), ink="#17291f",gold="#997238";
  const fill=(x,y,w,h,color)=>{ctx.fillStyle=color;ctx.fillRect(x,y,w,h)};
  const text=(s,x,y,size,font="Schibsted Grotesk",color=ink)=>{
    ctx.fillStyle=color;ctx.font=size+'px "'+font+'"';ctx.fillText(s,x,y);
  };
  const rule=(y,h=2)=>fill(66,y,828,h,"#b3ae99");
  fill(0,0,960,1248,"#fffcf2");
  const pixels=ctx.getImageData(0,0,960,1248);
  let seed=5;
  for(let i=0;i<pixels.data.length;i+=4){
    seed=seed*16807%2147483647;
    const n=seed%13;
    for(let j=0;j<3;j++) pixels.data[i+j]-=n;
  }
  ctx.putImageData(pixels,0,0);
  if(kind==="sheet"){
    fill(60,58,80,80,"#185e40");text("X",77,119,56,"Arial","white");
    text("FINAL_final_v7.xlsx",170,120,63);
    for(let i=0;i<13;i++){
      if(i%2===0)fill(60,210+i*72,840,72,"#e8ebde");
      for(let j=0;j<4;j++)text(i?String((i*1923+j*183)%9900):["KPI","Plan","Actual","Gap"][j],86+j*208,258+i*72,39,"Red Hat Mono");
    }
    for(let j=0;j<=4;j++) fill(60+j*210,210,2,936,"#c6c8bc");
    return c;
  }
  if(kind==="approval"){
    text("Reviewed",90,216,152,"Newsreader");
    rule(282);for(let i=0;i<4;i++)fill(90,370+i*65,730-i*60,18,"#aca893");
    ctx.beginPath();ctx.arc(497,885,206,0,Math.PI*2);ctx.fillStyle="#115537";ctx.fill();
    text("âœ“",343,994,365,"Arial","#f1db92");return c;
  }
  text("NORTHSTAR     /     DECEMBER 2025",72,133,32,"Red Hat Mono",gold);
  text(kind==="hero"?"Executive Summary":kind==="fold"?"Board Pack":"Financial Review",66,250,92,"Newsreader");
  text("Monthly performance  ·  USD millions",70,303,38);
  rule(352,4);
  ["Metric","Actual","Plan","Trend"].forEach((s,i)=>text(s,[70,455,610,765][i],414,34));
  const rows=[["Net revenue","5.22","5.14"],["Operating expenses","2.05","2.15"],["Gross profit","3.17","3.29"],["EBITDA","1.21","1.09"],["Cash balance","10.72","11.00"]];
  const trends=[[4999,5084,4947,4811,4930,4817,4987,5221],[2054,2065,2104,2012,2087,2169,2125,2049],[3328,3229,3107,3135,3203,3236,3193,3166],[1169,1054,1128,1004,1048,1039,966,1206],[11500,11194,11185,10988,10879,11209,10683,10716]];
  rows.forEach(([name,a,b],i)=>{
    const y=504+i*103;
    if(i===1)fill(55,y-65,850,99,"#dce9d8");
    rule(y-66);
    text(name,70,y,35);
    [a,b].forEach((v,j)=>text(v+"M",451+j*162,y,34,"Red Hat Mono"));
    ctx.beginPath();ctx.strokeStyle="#296344";ctx.lineWidth=6;
    const t=trends[i],min=Math.min(...t);
    t.forEach((value,k)=>ctx.lineTo(770+k*17,y+6-48*(value-min)/(Math.max(...t)-min)));
    ctx.stroke();
  });
  rule(970,3);
  text(kind==="hero"?"Variance commentary":kind==="fold"?"December close":"2 of 10 approved",68,1057,53,"Newsreader","#155039");
  text(kind==="hero"?"Facilities moved the office refit to January.":"Approved commentary only",70,1110,32);
  text("CLOSEBRIEF     /     SAMPLE CLOSE",70,1204,26,"Red Hat Mono",gold);
  return c;
}