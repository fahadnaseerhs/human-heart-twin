// The preview contains only frozen inputs and forecasts. Load the matched file on reveal.
const methods={
  "unchanged-rest":"Unchanged rest","development-mean":"Rest + average trend",
  "unchanged-first":"First scan held constant","stage-mean":"First scan + average stage change",
  "calibrated-linear":"Individual linear trend","original-0d":"Original 0D","personalized-0d":"Revised hybrid"
};
const metrics={edv:"End-diastolic volume",esv:"End-systolic volume",sv:"Stroke volume",ef:"Ejection fraction"};
const sim="personalized-0d";
const pid=f=>f.plan.rest.identity.participant;
const n=x=>x.toFixed(2);
const diff=x=>(x>0?"+":"")+n(x);
const unit=k=>k==="ef"?"pp":k==="sv"?"mL/beat":"mL";
const select=(box,id,choices)=>{
  const element=box.querySelector("#"+id);
  for (const [key,label] of Object.entries(choices)) element.add(new Option(label,key));
  return element;
};

export function previewCohort(box,data,exp){
  if(!/^[0-9a-f]{64}$/.test(data.key)||exp!==data.experiment||!data.forecasts.length||
     data.forecasts.some(f=>f.plan.experiment!==exp||!/^vol\d\d$/.test(pid(f))||!f.models[sim])) throw Error();
  const a=exp==="A";
  box.innerHTML='<div class="cohortHeader"><div><div class="eyebrow">Frozen predictions · '+data.forecasts.length+
    ' volunteers</div><h2>'+(a?'Rest → first workload':'First workload → maximum effort')+
    '</h2></div><span>Supine cycling · LV</span></div>'+
    '<p>Cutoff after '+(a?'rest':'the first exercise scan')+'. Heart rate estimated from earlier MRI timing. '+
    'The solver uses an individual volume scale and LV elastance, with a stage response learned from '+
    data.forecasts[0].simulation.response.participants.length+' other volunteers.</p>'+
    '<button id="previewBeat">View simulated beat ↑</button> <label>Volunteer <select id="beatId"></select></label>'+
    '<div class="resultTable"><table><thead><tr><th>Volunteer</th><th>Predicted bpm</th><th>EDV · mL</th>'+
    '<th>ESV · mL</th><th>SV · mL/beat</th><th>EF · %</th></tr></thead><tbody>'+
    data.forecasts.map(f=>'<tr><td>'+pid(f)+'</td><td>'+n(f.simulation.predicted_bpm)+'</td>'+
      Object.keys(metrics).map(k=>'<td>'+n(f.models[sim][k])+'</td>').join("")+'</tr>').join("")+'</tbody></table></div>'+
    '<details><summary>Frozen parameters and simulated LV cycles</summary><pre id="parameters"></pre></details>';
  box.querySelector("pre").textContent=JSON.stringify(data.forecasts,null,2);
  const who=select(box,"beatId",Object.fromEntries(data.forecasts.map(f=>[pid(f),pid(f)])));
  const show=()=>document.dispatchEvent(new CustomEvent("forecastView",{detail:data.forecasts.find(f=>pid(f)===who.value)}));
  who.onchange=show;
  box.querySelector("#previewBeat").onclick=()=>{show();window.scrollTo(0,0)};
  show();
}

export async function revealCohort(data){
  const response=await fetch("bundles/revision/"+data.experiment+"/"+data.key+".json");
  if(!response.ok) throw Error();
  const bytes=await response.arrayBuffer();
  const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  if(Array.from(hash,x=>x.toString(16).padStart(2,"0")).join("")!==data.key) throw Error();
  const pack=JSON.parse(new TextDecoder().decode(bytes));
  const ids=new Set();
  for(const {forecast:f,report:r} of pack.rows){
    const p=f.plan,o=r.observation;
    if(ids.has(pid(f))||JSON.stringify(f)!==JSON.stringify(data.forecasts.find(t=>pid(t)===pid(f)))||
       o.stage!==p.target||o.workload!==p.workload||
       Object.entries(p.rest.identity).some(([key,v])=>o.identity[key]!==v)) throw Error();
    ids.add(pid(f));
  }
  if(pack.experiment!==data.experiment||!ids.size||
     data.forecasts.some(f=>!ids.has(pid(f))&&!Object.hasOwn(pack.excluded,pid(f)))) throw Error();
  return box=>display(box,pack);
}

function display(box,{experiment,rows,summary,excluded}){
  const a=experiment==="A", count=rows.length;
  box.innerHTML='<div class="cohortHeader"><div><div class="eyebrow">Exercise MRI · '+count+
    ' paired volunteers · '+(a?"End-expiration":"Exploratory")+'</div><h2>'+
    (a?"Rest → first workload":"First workload → maximum effort")+'</h2></div>'+
    '<label>Before &nbsp; <select id="baseline"></select></label></div>'+
    '<div class="chartIntro"><strong>Mean absolute error</strong> · Lower is better'+
    '<span><i></i> Before &nbsp; <i class="after"></i> After · Revised hybrid</span></div>'+
    '<div id="paired"></div><p id="meaning"></p>'+
    '<div class="cohortHeader"><strong>Forecasts against measured MRI</strong><label>Metric &nbsp; '+
    '<select id="endpoint"></select></label></div><div class="resultTable"><table id="individuals"></table></div>'+
    '<p id="cautions"></p><details><summary>All models, uncertainty and source records</summary>'+
    '<div class="resultTable"><table id="allMethods"></table></div><pre id="parameters"></pre></details>';
  const get=id=>box.querySelector("#"+id);
  const choices=Object.fromEntries(Object.entries(methods).filter(([key])=>key!==sim&&summary.edv[key]));
  const baseline=select(box,"baseline",choices);
  baseline.value="original-0d";
  const endpoint=select(box,"endpoint",metrics);
  get("meaning").textContent="Change = after − before. Ranges show paired 95% bootstrap intervals. "+
    "Wins count volunteers with lower absolute error. EF differences use percentage points (pp).";
  get("cautions").textContent=(a?"Rest-only forecast. "+Object.entries(excluded).map(([id,why])=>id+" excluded · "+why+". ").join(""):
    "Forecast calibrated at first exercise. Maximum effort lacks end-expiration indices. All three stages mix respiratory phases. ")+
    "Ordinal workloads only. Same development cohort replayed. No measured cardiac output.";
  const peak=(group,field)=>Math.max(...rows.map(r=>Math.abs(r.forecast.simulation[group][field])));
  get("meaning").insertAdjacentHTML("afterend",'<div class="flowChecks"><strong>Worst LV flow imbalance · mL per beat</strong>'+
    '<span>Raw '+peak("original_qc","raw_balance_ml").toFixed(3)+'</span><span>Valve correction '+
    peak("original_qc","balance_ml").toFixed(3)+'</span><span>Finer steps '+peak("qc","balance_ml").toFixed(4)+
    '</span><span>Outlet check '+peak("qc","outlet_balance_ml").toFixed(4)+'</span></div>');
  get("parameters").textContent=JSON.stringify(rows,null,2);
  get("allMethods").innerHTML='<tr><th>Mean absolute error</th><th>EDV</th><th>ESV</th><th>SV</th><th>EF</th></tr>'+
    Object.keys(summary.edv).map(key=>'<tr><td>'+methods[key]+'</td>'+Object.keys(metrics).map(k=>
      '<td>'+n(summary[k][key].mae)+'</td>').join("")+'</tr>').join("");
  function render(){
    const key=baseline.value,k=endpoint.value;
    get("paired").innerHTML=Object.entries(metrics).map(([m,title])=>{
      const b=summary[m][key],s=summary[m][sim],max=Math.max(b.mae,s.mae,0.01);
      const bar=(value,style)=>'<div class="bar"><i class="'+style+'" style="width:'+100*value/max+'%"></i>'+
        '<b>'+n(value)+'</b></div>';
      return '<section><div>'+title+' <small>· '+unit(m)+'</small></div>'+bar(b.mae,"")+bar(s.mae,"after")+
        '<div class="delta"><b class="'+(b.delta>0?"worse":"better")+'">'+diff(b.delta)+'</b> ['+
        b.interval.map(diff).join(", ")+']<span>'+b.wins+'/'+count+' wins</span></div></section>';
    }).join("");
    get("individuals").innerHTML='<thead><tr><th>'+k.toUpperCase()+' · '+(k==="ef"?"%":unit(k))+
      '</th><th>Before</th><th>After</th><th>MRI</th><th>Absolute error change · '+unit(k)+'</th></tr></thead><tbody>'+
      rows.map(({forecast:f,report:r})=>{
        const delta=r.errors[sim][k].absolute-r.errors[key][k].absolute;
        return '<tr><td>'+pid(f)+'</td><td>'+n(f.models[key][k])+'</td><td>'+n(f.models[sim][k])+
          '</td><td><strong>'+n(r.observed[k])+'</strong></td><td class="'+(delta>0?"worse":"better")+'">'+diff(delta)+'</td></tr>';
      }).join("")+'</tbody>';
  }
  baseline.onchange=endpoint.onchange=render;
  render();
}
