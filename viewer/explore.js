import * as THREE from "three";
import { comparison, referenceFlow } from "./experiments.js";
import { createLive } from "./live.js";

const $ = id => document.getElementById(id);
const fmt = n => Number.isFinite(n) ? n.toFixed(1) : "—";
const headings = {body:"Whole body", heart:"Ventricular surface", flow:"Chamber section", effort:"Exercise & recovery"};
const palette = {LV:"#ff596e", RV:"#61baff", MYO:"#ffc27e"};

export function createExplorer({state,scene,camera,renderer,controls,loader,setFrame,showCurrent3D,
  resizeThree,refreshNiiVue,currentMesh}) {
  let page, data, atlas, phase, targetDistance, imageToken = 0;
  const creator = () => page === "creator";
  let atlasStatus = "idle";
  const bodyVisible = () => page === "body" && !!atlas;
  const cut = new THREE.Plane(new THREE.Vector3(0,1,0),0);
  const samples = new THREE.Points(new THREE.BufferGeometry(),new THREE.PointsMaterial({
    size:3.2,color:0xffffff,depthTest:false,transparent:true
  }));
  samples.renderOrder=10;
  samples.visible=false;
  scene.add(samples);
  $("studies").append($("comparison"));
  $("referencePanel").append($("flowData"));
  const live = createLive(loader);
  const study = comparison();
  referenceFlow();
  const pause = () => {
    state.playing = false;
    $("playBtn").textContent = "Play";
    $("playBtn").classList.remove("active");
  };
  function boundary(key) {
    if (!state.bundle) return;
    pause();
    const t = state.bundle.temporal;
    const idx = creator() ? t["detected_"+key+"_idx"] : t.frame_indices.indexOf(state.bundle.patient[key+"_frame"]);
    if (idx >= 0) setFrame(idx);
  }
  function clear() {
    live.load(null);
    samples.visible=false;
    $("intro").hidden=false;
    data = phase = null;
    imageToken++;
    $("slice").hidden = true;
    $("slicePanel").hidden = true;
    $("region").replaceChildren();
    $("chamber").value = "LV";
    for (const id of ["values","limits","sources","context","regionInfo","sceneNote"]) $(id).textContent = "";
    $("intro").textContent = "No MRI case loaded.";
    study.reset();
  }
  async function load(bundle) {
    const res = await fetch("bundles/"+bundle.patient.pid+"/research/case.json");
    if (bundle !== state.bundle) return;
    if (!res.ok) {
      $("intro").textContent = "No source report. Run python -m hearttwin.research case " + bundle.patient.pid;
      return;
    }
    const result = await res.json();
    if (bundle !== state.bundle) return;
    if (result.participant !== bundle.patient.pid || result.schema_version !== "case-1" ||
        ["ed","es"].some(k => result.phases[k].frame !== bundle.patient[k+"_frame"] ||
        result.phases[k].mesh !== bundle.temporal.glb_frames[bundle.temporal.frame_indices.indexOf(result.phases[k].frame)]))
      throw Error("Research report does not match this scan");
    data = result;
    live.load(bundle,result);
    $("sliceIndex").max = data.shape_zyx[0]-1;
    $("sliceIndex").value = Math.floor(data.shape_zyx[0]/2);
    $("region").replaceChildren(new Option("All contours",""),
      ...Object.entries(data.segments).map(([n,s]) => new Option(n+" · "+s.name,n)));
    update();
    sync();
  }
  function update() {
    if (!data || creator()) return;
    $("patientSubtitle").textContent=data.session+" · Development scan";
    $("context").textContent = data.session+"   /   ACDC cine MRI   ·   Posture, activity and workload unrecorded";
    $("slicePanel").hidden = page !== "heart";
    $("intro").hidden = page === "heart";
    $("intro").innerHTML = ({
      body:'<div class="eyebrow">Anatomical context</div><h2>From body to beat</h2><p>Select the chest to open the ventricular scan at the current frame.</p><p>Reference pose only. No patient registration or motion capture.</p><p>Heart rate and blood pressure were not acquired with this scan.</p>',
      flow:'<div class="eyebrow">MRI geometry</div><h2>Inside the chambers</h2><p>Move the cut plane through the ventricular surfaces. Drag to rotate the section.</p><p>No vessel lumen, measured flow or intracardiac velocity field is available for this case.</p>',
      effort:'<div class="eyebrow">Baseline only</div><h2>No exercise series</h2><p>This scan has no paired workload or recovery frames. Select an independent forecast if available.</p>'
    })[page] || "";
    const v = data.chambers[$("chamber").value];
    $("values").innerHTML = Object.entries({edv:"End diastole",esv:"End systole",sv:"Stroke volume",ef:"Ejection fraction",co:"Cardiac output"})
      .map(([k,label])=>'<div class="metric"><span>'+label+'</span><b>'+fmt(v[k])+' <small>'+data.units[k]+'</small></b></div>').join("");
    $("limits").textContent = "Output unavailable · "+data.unavailable.co+". No paired M12 recording or exercise prediction.";
    $("sources").textContent = [data.source,"Run "+data.model_version,"Z/Y/X "+data.spacing_mm.join(" × ")+" mm",
      "Source ED / ES "+data.phases.ed.frame+" / "+data.phases.es.frame,"mask_model_{ed,es}.nii.gz",
      ...data.quality, "No uncertainty interval. M6 is separate in Creator."].join("\n");
    $("sceneNote").textContent = bodyVisible() ? "BodyParts3D © The Database Center for Life Science · CC BY 4.0 · adapted reference" :
      (page==="body" ? (atlasStatus==="loading"?"Loading reference anatomy · ":"Atlas unavailable · ") : "") +
      "MRI-derived mesh · Drag to orbit · Scroll to zoom";
    $("stageTitle").textContent = bodyVisible() ? "Reference anatomy" : page==="flow" ? headings.flow : headings.heart;
    $("stageTitle").title = "No atria, valves or coronary detail in ACDC masks";
  }
  function draw(selectSupport = false) {
    samples.visible=false;
    const token = ++imageToken;
    $("slice").hidden = true;
    if (!data || page !== "heart") return;
    const p = data.phases[phase], seg = $("region").value;
    $("phaseName").textContent = phase ? (phase==="ed" ? "End diastole" : "End systole") : "Cine frame only";
    document.querySelectorAll("[data-phase]").forEach(b=>b.classList.toggle("chosen", b.dataset.phase === phase));
    $("sliceIndex").disabled = !p;
    if (!p) {
      $("sliceLabel").textContent = "No matching slice";
      $("regionInfo").textContent = "Choose ED or ES for source contours and regional measurements.";
      return;
    }
    const points = p.support[seg] || {};
    const slices = Object.keys(points).sort((a,b)=>points[b].length-points[a].length);
    if (selectSupport && slices.length) $("sliceIndex").value = slices[0];
    const z = Number($("sliceIndex").value);
    $("sliceLabel").textContent = "Slice "+(z+1)+" / "+data.shape_zyx[0]+" · frame "+p.frame;
    const exclusion = p.excluded.find(x => x.slice_idx===z);
    const s = data.segments[seg];
    if(points[z] && $("outline").checked) {
      samples.geometry.dispose();
      samples.geometry=new THREE.BufferGeometry().setFromPoints(points[z].map(([x,y])=>
        new THREE.Vector3(...[z,y,x].map((v,i)=>v*data.spacing_mm[i]-data.center_zyx_mm[i]))));
      samples.visible=true;
    }
    $("regionInfo").textContent = exclusion ? "Excluded · "+exclusion.reason :
      !s ? "Select an AHA segment to inspect its endocardial samples." :
      !points[z] ? "No support on this slice. "+(slices.length ? "See slice "+(+slices[0]+1)+"." : "Region unavailable.") :
      fmt(s[phase+"_mm"])+" mm mean · "+points[z].length+" points here. ED "+fmt(s.ed_mm)+" / ES "+fmt(s.es_mm)+
      " mm. Regional means, no tracked tissue.";
    const img = new Image();
    img.onload = () => {
      if (token !== imageToken) return;
      const c = $("slice"), ctx = c.getContext("2d");
      c.width = img.width*3;
      c.height = img.height*3;
      c.style.aspectRatio = (img.width*data.spacing_mm[2])/(img.height*data.spacing_mm[1]);
      ctx.scale(3,3);
      ctx.drawImage(img,0,0);
      ctx.translate(.5,.5);
      if ($("outline").checked) {
        for (const [label,lines] of Object.entries(p.outlines[z])) {
          ctx.strokeStyle=palette[label];
          ctx.lineWidth=.85;
          for (const line of lines) {
            ctx.beginPath();
            for (const [x,y] of line) ctx.lineTo(x,y);
            ctx.stroke();
          }
        }
        ctx.fillStyle="#fff";
        for (const [x,y] of points[z]||[]) ctx.fillRect(x-1,y-1,2,2);
      }
      c.hidden=false;
    };
    img.onerror=()=>{ if(token===imageToken) $("sliceLabel").textContent="Source image missing"; };
    img.src="bundles/"+data.participant+"/research/"+phase+"-"+z+".png";
  }
  function sync() {
    if (creator() || !data || !state.bundle) return;
    const f=state.bundle.temporal.frame_indices[state.frameIdx];
    const next=Object.keys(data.phases).find(k=>data.phases[k].frame===f);
    if (next!==phase || page==="heart") {
      const changed = phase!==next;
      phase=next;
      draw(changed && !!$("region").value);
    }
    if (page==="flow" || page==="body") $("stageTitle").textContent = bodyVisible() ? "Reference anatomy" :
        (page==="flow" ? headings.flow : headings.heart)+" · "+f;
  }
  function fit(reset=false) {
    controls.target.set(0,0,0);
    if (reset) camera.position.set(0,-140,150);
    const aspect = Math.min(1,camera.aspect);
    targetDistance = (bodyVisible()?294:245)/aspect;
    controls.minDistance=90;
    controls.maxDistance=700;
    controls.enablePan=creator();
  }
  function animate() {
    if (!creator()) live.tick();
    if (!targetDistance) return;
    const delta=targetDistance-camera.position.length();
    camera.position.setLength(camera.position.length()+delta*.15);
    if (Math.abs(delta)<.5) targetDistance=null;
  }
  function route() {
    const hash=location.hash.slice(1);
    page=hash==="creator" ? "creator" : "heart";
    if(hash==="effort") requestAnimationFrame(()=>$("studies").scrollIntoView());
    if (page==="body" && atlasStatus==="idle") loadAtlas();
    samples.visible=false;
    for (const [i,p] of state.patients.entries()) {
      $("patientSelect").options[i].textContent=creator() ?
        p.pid+" — "+p.true_group+" (pred: "+(p.predicted_group||"?")+", EF "+p.lv_ef_pct_model+"%)" : "Patient "+Number(p.pid.slice(-3));
    }
    document.body.dataset.view=page;
    $("explore").hidden=creator();
    $("dashboard").hidden=!creator();
    if (creator()) {
      if (state.bundle) {
        const p=state.bundle.patient;
        $("patientSubtitle").textContent=p.pid+" · "+p.true_group+" · hold-out fold "+p.holdout_fold+
          " · H "+p.height_cm+" cm / W "+p.weight_kg+" kg · BSA "+p.bsa_m2+" m²";
      }
      $("creator3D").prepend($("threeContainer"));
      $("dashboard").before($("playback"));
      if (state.bundle) refreshNiiVue();
    } else {
      pause();
      $("viewport").append($("threeContainer"));
      $("timeline").append($("playback"));
      if (state.view3d!=="anatomy") state.view3d=$("view3dMode").value="anatomy";
    }
    study.reset();
    $("flowData").hidden=false;
    $("comparison").hidden=false;
    $("numbers").hidden=page==="flow" || page==="effort";
    $("goHeart").hidden=page!=="body";
    $("cutLabel").hidden=page!=="flow";
    if (atlas) atlas.visible=bodyVisible();
    renderer.clippingPlanes=page==="flow"?[cut]:[];
    scene.background=creator()?new THREE.Color(0x070a10):null;
    resizeThree();
    fit();
    showCurrent3D();
    if (!data) $("intro").hidden=false;
    update();
    sync();
  }
  window.addEventListener("hashchange",route);
  $("outline").onchange=()=>draw();
  $("sliceIndex").oninput=()=>draw();
  $("chamber").onchange=update;
  $("resetView").onclick=()=>fit(true);
  $("cut").oninput=()=>{cut.constant=Number($("cut").value);};
  $("region").onchange=()=>{if (!phase) boundary("ed"); draw(true);};
  document.querySelectorAll("[data-phase]").forEach(b=>b.onclick=()=>boundary(b.dataset.phase));
  renderer.domElement.addEventListener("click",e=>{
    if (!bodyVisible() && page!=="heart") return;
    const box=renderer.domElement.getBoundingClientRect(), ray=new THREE.Raycaster();
    ray.setFromCamera({x:2*(e.clientX-box.left)/box.width-1,y:1-2*(e.clientY-box.top)/box.height},camera);
    const group=bodyVisible()?atlas:currentMesh();
    if(!group) return;
    const hits=ray.intersectObject(group,true);
    if(bodyVisible() && hits.some(h=>h.object.name==="heart")) location.hash="heart";
    else if(page==="heart") {
      const hit=hits.find(h=>["LV","RV"].includes(h.object.name));
      if(hit) { $("chamber").value=hit.object.name; update(); }
    }
  });
  async function loadAtlas() {
    atlasStatus="loading";
    let gltf;
    try {
      gltf=await loader.loadAsync("bundles/atlas.glb");
    } catch {
      atlasStatus="missing";
      $("goHeart").textContent="Open MRI →";
      update();
      return;
    }
    atlasStatus="ready";
    atlas=gltf.scene;
    atlas.traverse(obj=>{
      if(!obj.isMesh) return;
      const [color,opacity]=({skin:[0x9ec8e6,.14],bones:[0xb0c9db,.12],heart:[0xff5340,1],
        arteries:[0xf66b60,1],veins:[0x539be3,1]})[obj.name]||[0x94c3e0,.13];
      obj.geometry.computeVertexNormals();
      obj.material=new THREE.MeshPhongMaterial({color,emissive:color,emissiveIntensity:.32,
        transparent:opacity<1,opacity,depthWrite:opacity===1,side:THREE.FrontSide});
    });
    scene.add(atlas);
    atlas.visible=bodyVisible();
    if (bodyVisible()) {fit();showCurrent3D();update();}
  }
  clear();
  return {route,creator,clear,load,sync,boundary,bodyVisible,animate};
}
