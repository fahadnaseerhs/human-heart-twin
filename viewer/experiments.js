import { previewCohort, revealCohort } from "./cohort.js";

const $ = id => document.getElementById(id);
const fmt = n => Number.isFinite(n) ? n.toFixed(2) : "—";
const base = "bundles/studies/";

async function json(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error("File unavailable");
  return response.json();
}

export async function referenceFlow() {
  const box = $("flowContent");
  try {
    const flow = await json("bundles/reference-flow.json");
    if (flow.origin!=="simulated" || flow.model_version!=="svzerod 3.2") throw Error();
    box.innerHTML = '<p>svZeroDSolver 3.2 · Reference only</p><label>Vessel <select><option>Aorta · branch0_seg0</option></select></label>'+
      '<label>Section <select id="section"><option value="in">Inlet</option><option value="out">Outlet</option></select></label>'+
      '<svg viewBox="0 0 300 164" role="img" aria-label="Signed reference branch flow in millilitres per second"></svg>'+
      '<input type="range" id="simTime" value="0" min="0" aria-label="Reference seconds"><div id="flowValue"></div>';
    const slider=$("simTime"),times=flow.time_s;
    slider.max=times.length-1;
    function update(){
      const sec=flow.sections[$("section").value], q=sec.flow_ml_s, i=Number(slider.value);
      const max=Math.max(...q.map(Math.abs),1);
      const x=j=>34+252*times[j]/flow.period_s, y=v=>132-104*v/max;
      const line=q.map((v,j)=>x(j)+","+y(v)).join(" ");
      box.querySelector("svg").innerHTML='<path d="M34 18V132H286" stroke="#68839c" fill="none"/>'+
        '<polyline points="'+line+'" stroke="#69dbce" stroke-width="2" fill="none"/>'+
        '<circle cx="'+x(i)+'" cy="'+y(q[i])+'" r="4" fill="white"/>'+
        '<g fill="#becde1" font-size="11"><text x="3" y="32">'+Math.ceil(max)+'</text><text x="10" y="135">0</text>'+
        '<text x="36" y="14">mL/s</text><text x="34" y="150">0</text><text x="246" y="150">'+fmt(flow.period_s)+' s</text></g>';
      $("flowValue").textContent="Reference clock "+fmt(times[i])+" s · "+fmt(q[i])+" mL/s · "+fmt(sec.pressure_mmhg[i])+
        " mmHg · Net "+fmt(sec.net_ml)+" mL/cycle. Positive toward the outlet.";
    }
    $("section").onchange=slider.oninput=update;
    update();
  } catch {
    box.textContent="Reference solver output unavailable. Run the optional reference-flow command.";
  }
}

export function comparison() {
  let entries=[], report, prediction, request=0;
  const select=$("study"), box=$("forecast"), reveal=$("reveal"), reason=$("reason");
  select.add(new Option("MRI cohort A · First workload","cohort-A"));
  select.add(new Option("MRI cohort B · Maximum effort","cohort-B"));
  function reset() {
    document.dispatchEvent(new CustomEvent("forecastView",{detail:null}));
    $("backScan").hidden=true;
    ++request;
    report=prediction=null;
    select.value="";
    reveal.disabled=true;
    box.textContent="Baseline MRI only · Workload and recovery unavailable.";
    reason.textContent="No matching exercise observation or planned workload in ACDC.";
    document.body.classList.remove("independent");
    document.body.classList.remove("cohort");
    reveal.hidden=false;
  }
  $("backScan").onclick=reset;
  function table() {
    const name=$("model").value;
    const rows=["edv","esv","sv","ef","co"].map(k=>{
      const v=prediction.models[name][k];
      const e=report?.errors[name][k];
      return "<tr><td>"+k.toUpperCase()+" · "+prediction.units[k]+"</td><td>"+fmt(v)+"</td><td>"+
        fmt(report?.observed[k])+"</td><td>"+fmt(e?.signed)+"</td><td>"+fmt(e?.absolute)+"</td></tr>";
    });
    $("resultRows").innerHTML=rows.join("");
  }
  function display(id) {
    const p=prediction.plan, s=p.rest.identity;
    box.innerHTML='<h2 id="studyName"></h2><p id="protocol"></p><div id="stages"></div><p id="cutoff"></p>'+
      '<details><summary>Frozen inputs and parameters</summary><pre id="parameters"></pre></details>'+
      '<label>Forecast <select id="model"></select></label><div class="resultTable"><table><thead><tr>'+
      '<th>Target</th><th>Forecast</th><th>Observed</th><th>Error</th><th>|Error|</th></tr></thead><tbody id="resultRows"></tbody></table></div>'+
      '<p id="methods"></p><p id="obsSource"></p>';
    $("studyName").textContent=s.participant+" / "+s.session+" · "+s.chamber;
    $("protocol").textContent=[s.protocol,s.posture,s.activity,"Experiment "+p.experiment,p.experiment==="A"?"Rest only":"Calibrated forecast"].join(" · ");
    $("stages").textContent="Rest → "+(p.first?"First workload → ":"")+
      "Forecast for "+(s.workload_unit==="stage"?"stage "+p.workload:p.workload+" W")+" · Recovery unavailable";
    $("parameters").textContent=JSON.stringify({plan:p,slopes:prediction.slopes,version:prediction.config_version},null,2);
    $("cutoff").textContent="Cutoff after "+prediction.cutoff+" · Frozen "+prediction.frozen_at+" · "+prediction.model_version;
    $("methods").textContent="Signed error = forecast − observed. EF errors in percentage points. Uncertainty unavailable. "+
      p.rest.quality.join(" ")+" "+(s.workload_unit==="stage"?"Ordinal stages only. Power unknown. ":"")+"Sources · "+
      [p.rest.source,p.first?.source,p.trend?.source].filter(Boolean).join(", ") + ". "+Object.values(prediction.unavailable).join(". ");
    for (const name of Object.keys(prediction.models)) $("model").add(new Option(name,name));
    $("model").value=prediction.models["calibrated-linear"]?"calibrated-linear":"unchanged-rest";
    $("model").onchange=table;
    table();
    reveal.disabled=!entries.find(e=>e.id===id)?.verified;
    reason.textContent=reveal.disabled?"No verification artifact for this participant, session, protocol and target.":"Observation withheld until reveal.";
  }
  select.onchange=async()=>{
    const id=select.value;
    reset();
    if(!id) return;
    select.value=id;
    $("backScan").hidden=false;
    document.body.classList.add("independent");
    const token=request;
    box.textContent="Loading frozen forecast…";
    reason.textContent="";
    try {
      if (id.startsWith("cohort-")) {
        const result=await json("bundles/revision/"+id.at(-1)+".json");
        if (token!==request) return;
        document.body.classList.add("cohort");
        prediction=result;
        previewCohort(box,result,id.at(-1));
        reveal.disabled=false;
        reason.textContent="Exercise targets withheld. Reveal the matched MRI measurements to compare errors.";
        return;
      }
      const result=await json(base+id+"/forecast.json");
      if (token!==request) return;
      prediction=result;
      display(id);
    } catch {
      if(token===request) box.textContent=id.startsWith("cohort-") ?
        "Cohort unavailable. Generate the local exercise forecasts with hearttwin.research.cohort." :
        "Cannot load this forecast.";
    }
  };
  reveal.onclick=async()=>{
    const token=request,id=select.value;
    reveal.disabled=true;
    try {
      if (id.startsWith("cohort-")) {
        const render=await revealCohort(prediction);
        if(token!==request) return;
        render(box);
        reveal.hidden=true;
        reason.textContent="Research only · Schilling et al. · Zenodo 10639392 · Corrected MRI contours · Supine cycling";
        return;
      }
      const result=await json(base+id+"/verification.json");
      if (token!==request) return;
      const p=prediction.plan,o=result.observation;
      if (result.forecast_id!==id || o.stage!==p.target || o.workload!==p.workload ||
          Object.entries(p.rest.identity).some(([k,v])=>o.identity[k]!==v)) throw Error();
      report=result;
      table();
      $("obsSource").textContent=["Observation",o.origin,o.source,...o.quality].join(" · ");
      reason.textContent="Matched observation revealed. A dash means unavailable.";
    } catch {
      if(token===request) reason.textContent="Verification missing or mismatched. No observation shown.";
    }
  };
  json("/studies.json").then(async list=>{
    entries=list;
    for(const {id} of list) {
      try {
        const {plan,frozen_at}=await json(base+id+"/forecast.json");
        select.add(new Option(plan.rest.identity.participant+" · "+plan.experiment+" → "+plan.target+" · "+frozen_at.slice(0,19),id));
      } catch { select.add(new Option("Unreadable forecast",id)); }
    }
  }).catch(()=>{ select.title="Local forecast index unavailable"; });
  return {reset};
}
