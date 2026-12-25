import { createTwin } from "./twin.js";
const $=id=>document.getElementById(id);
const fmt=v=>v.toFixed(1);
const text=(id,t)=>{$(id).textContent=t};

async function reference(){
  const canvas=$("trace"), ctx=canvas.getContext("2d");
  try {
    const r=await fetch("bundles/ecg-reference.json");
    if(!r.ok) throw Error();
    const e=await r.json();
    if (e.source!=="PTB-XL"||e.fold!==3||e.record!==1||e.lead!=="II"||e.hz!==400||e.samples.length!==4000) throw Error();
    text("ecgCredit","Separate training recording · PTB-XL 00001 · 10 seconds · Normalized · Unrelated to the MRI");
    function paint(){
      const w=canvas.width=Math.max(400,canvas.clientWidth*2), h=canvas.height=180;
      const scale=(h-22)/(Math.max(...e.samples)-Math.min(...e.samples));
      ctx.strokeStyle="#58e4c7";ctx.lineWidth=2.2;ctx.lineJoin="round";
      const top=Math.max(...e.samples);
      e.samples.forEach((y,i)=>ctx.lineTo(i*w/e.samples.length,11+(top-y)*scale));
      ctx.stroke();
    }
    new ResizeObserver(paint).observe(canvas);
    paint();
  }catch{
    canvas.hidden=true;
    text("ecgCredit","Independent ECG example unavailable. No ECG is paired with this scan.");
  }
}

export function createLive(loader){
  const twin=createTwin(loader);
  let bundle,report,image,forecast,outlines,token=0,last=-1,own=0,before=performance.now();
  const canvas=$("cine"),ctx=canvas.getContext("2d");
  $("showOutlines").onchange=()=>{last=-1;};
  $("exerciseJump").onclick=()=>$("studies").scrollIntoView({behavior:"smooth"});
  reference();

  function refresh(){
    last=-1;
    $("primaryMetrics").replaceChildren();
    canvas.hidden=true;
    text("scanLabel","");
    text("english","");
    text("scanName","The real MRI, with the AI's drawing");
    text("origin","ACDC");
    if(!forecast&&!report){
      text("scanLabel","No matched scan loaded");
      return;
    }
    const v=forecast?forecast.models["personalized-0d"]:report.chambers.LV;
    const id=forecast?forecast.plan.rest.identity.participant:report.participant;
    if(forecast){
      text("scanName",id+" · "+(forecast.plan.experiment==="A"?"First workload":"Maximum effort"));
      text("origin","Predicted");
      text("scanLabel","Predicted LV volume · One simulated beat");
      text("english","This exercise model predicts that the left ventricle will pump "+fmt(v.sv)+
        " mL per beat. The volunteer is separate from the ACDC scan.");
    }else{
      text("origin",id);
      text("scanLabel",image?"Real scan at rest · "+bundle.patient.n_frames+" pictures":"Loading cine MRI…");
      text("english","The left ventricle fills to about "+Math.round(v.edv)+" mL and pumps out "+
        Math.round(v.sv)+" mL per beat. That’s "+fmt(v.ef)+"% of the filled volume. Measured from the AI's drawing.");
    }
    canvas.hidden=!forecast&&!image;
    $("primaryMetrics").innerHTML=[["Filled · EDV",v.edv,"mL"],["Remaining · ESV",v.esv,"mL"],
      ["Pumped · SV",v.sv,"mL"],["Ejection · EF",v.ef,"%"]].map(([label,value,unit])=>
      '<div><span>'+label+'</span><b>'+fmt(value)+' <small>'+unit+'</small></b></div>').join("");
  }
  document.addEventListener("forecastView",event=>{forecast=event.detail;refresh();});
  function load(b,r){
    bundle=b;report=r;image=null;forecast=null;outlines=null;
    twin.load(r?r.participant:null);
    const run=++token;
    refresh();
    if(!r)return;
    const img=new Image();
    img.onload=()=>{
      if(run!==token)return;
      if(img.height!==b.patient.n_frames*r.shape_zyx[1]||img.width!==r.shape_zyx[2]){
        if(!forecast)text("scanLabel","Cine dimensions do not match this scan");
        return;
      }
      image=img;refresh();
    };
    img.onerror=()=>{if(run===token&&!forecast)text("scanLabel","Cine MRI unavailable")};
    img.src="bundles/"+r.participant+"/cine.png";
    fetch("bundles/real_heart/"+r.participant+"-cine.json").then(x=>x.ok?x.json():null).then(x=>{
      if(run===token&&x&&x.pid===r.participant&&x.frames.length===b.patient.n_frames){outlines=x.frames;last=-1;}
    }).catch(()=>{});
  }
  function tick(){
    twin.tick();
    const wall=performance.now(), t=wall/1000;
    own+=(wall-before)/900*twin.speed;before=wall;
    let phase=0;
    if(forecast){
      const s=forecast.simulation, values=s.estimated_cycle_ml, v=forecast.models["personalized-0d"];
      phase=t*s.predicted_bpm/60%1;
      const i=Math.floor(phase*(values.length-1));
      if(i!==last){
        last=i;
        canvas.width=620;canvas.height=275;
        const y=x=>232-175*(values[x]-v.esv)/v.sv;
        ctx.strokeStyle="#60dbcd";ctx.lineWidth=4;
        values.forEach((_,j)=>ctx.lineTo(18+584*j/(values.length-1),y(j)));
        ctx.stroke();ctx.fillStyle="white";ctx.beginPath();ctx.arc(18+584*phase,y(i),7,0,2*Math.PI);ctx.fill();
        ctx.font="22px system-ui";ctx.fillText(fmt(values[i])+" mL",20,30);
      }
    }else if(bundle&&report){
      // At rest the scan follows the drawn heart. In a simulation it goes on showing the real resting beat.
      const n=bundle.patient.n_frames, b=twin.beat;
      phase=b?((b.t-b.clock-40)/900+bundle.patient.ed_frame/n+2)%1:own%1;
      const idx=Math.min(n-1,Math.floor(phase*n));
      if(image&&idx!==last){
        last=idx;
        const h=image.height/n;
        canvas.width=image.width;canvas.height=h;
        const s=3;canvas.width*=s;canvas.height*=s;ctx.scale(s,s);
        ctx.drawImage(image,0,idx*h,image.width,h,0,0,image.width,h);
        if(outlines&&$("showOutlines").checked){
          ctx.translate(.5,.5);ctx.lineWidth=1;
          for(const [k,c] of [["RV","#61baff"],["MYO","#ffc27e"],["LV","#ff596e"]])for(const line of outlines[idx][k]){
            ctx.strokeStyle=c;ctx.beginPath();for(const [x,y] of line)ctx.lineTo(x,y);ctx.closePath();ctx.stroke();
          }
        }
      }
    }
  }
  return {load,tick};
}
