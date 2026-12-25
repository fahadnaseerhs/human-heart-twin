import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Niivue } from "./node_modules/@niivue/niivue/dist/index.js";

import { createExplorer } from "./explore.js";

const CLASSES = ["NOR", "DCM", "HCM", "MINF", "ARV"];
const state = {
  patients: [],
  bundle: null,
  mode: "model",          // "model" | "expert"
  mriPhase: "ed",         // "ed" | "es"
  ahaMetric: "thickness", // "thickness" | "thickening"
  view3d: "anatomy",      // "anatomy" | "thickness" | "thickening"
  frameIdx: 0,
  playing: true,
  fps: 10,
  lastTick: 0,
};

// DOM references
const el = (id) => document.getElementById(id);
const patientSelect = el("patientSelect");
const patientSubtitle = el("patientSubtitle");
const modeModelBtn = el("modeModelBtn");
const modeExpertBtn = el("modeExpertBtn");
const globalProvBadge = el("globalProvBadge");
const playBtn = el("playBtn");
const jumpEdBtn = el("jumpEdBtn");
const jumpEsBtn = el("jumpEsBtn");
const frameSlider = el("frameSlider");
const frameReadout = el("frameReadout");
const cineSourceBadge = el("cineSourceBadge");
const mriEdBtn = el("mriEdBtn");
const mriEsBtn = el("mriEsBtn");
const overlayOpacity = el("overlayOpacity");
const view3dMode = el("view3dMode");
const toggleLV = el("toggleLV");
const toggleMYO = el("toggleMYO");
const toggleRV = el("toggleRV");
const metricsTbody = document.querySelector("#metricsTable tbody");
const diagnosisBody = el("diagnosisBody");
const ahaThicknessBtn = el("ahaThicknessBtn");
const ahaThickeningBtn = el("ahaThickeningBtn");
const bullseyeSvg = el("bullseyeSvg");
const segReadout = el("segReadout");
const flagsWrap = el("flagsWrap");
const vtSvg = el("vtSvg");
const vtStats = el("vtStats");

// ---- NiiVue Panel 1 ---------------------------------------------------------
let nv = null;
let mriQueue = Promise.resolve();
function refreshNiiVue() {
  mriQueue = mriQueue.then(loadMRI);
}
async function initNiiVue() {
  try {
    nv = new Niivue({
      isResizeCanvas: true,
      backColor: [0.03, 0.04, 0.07, 1],
      crosshairColor: [0.22, 0.74, 0.97, 0.85],
    });
    await nv.attachToCanvas(el("niivueCanvas"));
    nv.setSliceType(nv.sliceTypeMultiplanar);
  } catch (err) {
    el("mriNote").textContent = "NiiVue failed to initialize: " + err.message;
  }
}

async function loadMRI() {
  if (!nv || !state.bundle) return;
  const m = state.bundle.modes[state.mode];
  const current = state.bundle;
  el("niivueCanvas").style.visibility = "hidden";
  const mriUrl = state.mriPhase === "ed" ? m.nifti.mri_ed : m.nifti.mri_es;
  const maskUrl = state.mriPhase === "ed" ? m.nifti.mask_ed : m.nifti.mask_es;
  const op = Number(overlayOpacity.value);
  try {
    await nv.loadVolumes([
      { url: mriUrl, colormap: "gray", opacity: 1.0 },
      { url: maskUrl, colormap: "warm", opacity: op, cal_min: 0, cal_max: 3 },
    ]);
    if (state.bundle !== current) return;
    el("niivueCanvas").style.visibility = "visible";
    el("mriNote").textContent =
      `${state.bundle.patient.pid} · ${state.mriPhase.toUpperCase()} · ${m.provenance} · spacing ${state.bundle.patient.spacing_mm.join(" × ")} mm`;
  } catch (err) {
    el("mriNote").textContent = "Error loading MRI/mask: " + err.message;
  }
}

// ---- three.js Panel 2 -------------------------------------------------------
const threeContainer = el("threeContainer");
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
threeContainer.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070a10);
const camera = new THREE.PerspectiveCamera(36, 1, 1, 2000);
camera.position.set(0, -140, 150);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

scene.add(new THREE.HemisphereLight(0xeef4ff, 0x1e293b, 1.35));
const keyLight = new THREE.DirectionalLight(0xffffff, 1.6);
keyLight.position.set(120, -120, 180);
scene.add(keyLight);
const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.7);
rimLight.position.set(-120, 100, -80);
scene.add(rimLight);

const loader = new GLTFLoader();
let cineGroups = [];
let problemGroups = {};
let loadToken = 0;

function resizeThree() {
  const w = threeContainer.clientWidth || 400;
  const h = threeContainer.clientHeight || 330;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resizeThree);
setTimeout(resizeThree, 50);

function applyLayerVisibility(group) {
  if (!group) return;
  group.traverse((obj) => {
    if (!obj.isMesh && !obj.name) return;
    const n = (obj.name || "").toUpperCase();
    if (!explorer.creator()) obj.visible = true;
    else if (n.startsWith("LV")) obj.visible = toggleLV.checked;
    else if (n.startsWith("MYO")) obj.visible = toggleMYO.checked;
    else if (n.startsWith("RV")) obj.visible = toggleRV.checked;
  });
}

function showCurrent3D() {
  for (const g of cineGroups) if (g) g.visible = false;
  for (const k of Object.keys(problemGroups)) if (problemGroups[k]) problemGroups[k].visible = false;

  if (explorer.bodyVisible()) return;
  if (explorer.creator() && state.view3d !== "anatomy" && problemGroups[state.view3d]) {
    problemGroups[state.view3d].visible = true;
    applyLayerVisibility(problemGroups[state.view3d]);
  } else if (cineGroups[state.frameIdx]) {
    cineGroups[state.frameIdx].visible = true;
    applyLayerVisibility(cineGroups[state.frameIdx]);
  }
}

async function load3DForBundle(bundle) {
  const token = ++loadToken;
  for (const g of cineGroups) if (g) scene.remove(g);
  for (const k of Object.keys(problemGroups)) if (problemGroups[k]) scene.remove(problemGroups[k]);
  cineGroups = [];
  problemGroups = {};

  const frames = bundle.temporal.glb_frames || [];
  const loadFrame = async (url, i) => {
    const gltf = await loader.loadAsync(url);
    if (token !== loadToken) return;
    const g = gltf.scene;
    g.traverse((obj) => {
      if (obj.isMesh && obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          // Preserve M4's label colours while giving the surface a diffuse finish.
          mat.metalness = 0;
          mat.roughness = 0.68;
          mat.color.setScalar(1.35);
          if ((obj.name || "").toUpperCase().startsWith("MYO")) {
            mat.transparent = true;
            mat.opacity = 0.62;
            mat.depthWrite = false;
          }
          mat.side = THREE.DoubleSide;
        }
      }
    });
    g.visible = false;
    scene.add(g);
    cineGroups[i] = g;
    if (i === state.frameIdx) showCurrent3D();
  };

  await Promise.all(frames.map((u, i) => loadFrame(u, i)));

  const probs = bundle.temporal.problem_area_glbs || {};
  for (const [k, url] of Object.entries(probs)) {
    const gltf = await loader.loadAsync(url);
    if (token !== loadToken) return;
    const g = gltf.scene;
    g.traverse((obj) => {
      if (obj.isMesh && obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          mat.side = THREE.DoubleSide;
          if ((obj.name || "").toUpperCase().startsWith("MYO")) {
            mat.transparent = false;
            mat.opacity = 0.95;
          }
        }
      }
    });
    g.visible = false;
    scene.add(g);
    problemGroups[k] = g;
  }
  showCurrent3D();
}

// ---- Panel 3: Clinical Function Report --------------------------------------
function renderMetrics() {
  const m = state.bundle.modes[state.mode];
  const r = m.clinical_report;
  const rows = [
    ["LV EDV", `${r.lv_edv_ml} mL`, null],
    ["LV ESV", `${r.lv_esv_ml} mL`, null],
    ["LV SV", `${r.lv_sv_ml} mL`, null],
    ["LV EDVi", `${r.lv_edvi} mL/m²`, "lv_edvi"],
    ["LV EF", `${r.lv_ef_pct} %`, "lv_ef_pct"],
    ["LV Mass", `${r.lv_mass_g} g`, null],
    ["LVMi", `${r.lvmi} g/m²`, "lvmi"],
    ["RV EDV", `${r.rv_edv_ml} mL`, null],
    ["RV EDVi", `${r.rv_edvi} mL/m²`, "rv_edvi"],
    ["RV EF", `${r.rv_ef_pct} %`, "rv_ef_pct"],
    ["BSA", `${r.bsa_m2} m²`, null],
  ];

  metricsTbody.innerHTML = rows.map(([label, val, refKey]) => {
    if (!refKey || !r.references[refKey]) {
      return `<tr><td>${label}</td><td class="num">${val}</td><td style="color:var(--muted);font-size:11px;">—</td><td></td></tr>`;
    }
    const ref = r.references[refKey];
    const span = ref.high - ref.low;
    const minPlot = ref.low - span * 0.45;
    const maxPlot = ref.high + span * 0.45;
    const pct = (x) => Math.max(0, Math.min(100, ((x - minPlot) / (maxPlot - minPlot)) * 100));
    const bandLeft = pct(ref.low);
    const bandWidth = pct(ref.high) - bandLeft;
    const dotLeft = pct(ref.value);
    const bar = `
      <div class="range-bar" title="Ref ${ref.low}–${ref.high} ${ref.unit}">
        <div class="range-band" style="left:${bandLeft}%;width:${bandWidth}%"></div>
        <div class="range-dot" style="left:${dotLeft}%"></div>
      </div>
      <div style="font-size:10px;color:var(--muted);margin-top:2px;">${ref.low}–${ref.high}</div>`;
    return `<tr>
      <td>${label}</td>
      <td class="num">${val}</td>
      <td>${bar}</td>
      <td><span class="status-pill status-${ref.status}">${ref.status}</span></td>
    </tr>`;
  }).join("");
}

// ---- Panel 4: Diagnosis Card ------------------------------------------------
function renderDiagnosis() {
  const d = state.bundle.modes[state.mode].diagnosis;
  const probs = d.probabilities || {};
  const confBadge = d.low_confidence
    ? `<span class="status-pill status-borderline">Low confidence (H=${d.entropy_norm})</span>`
    : `<span class="status-pill status-normal">Confident (H=${d.entropy_norm ?? "—"})</span>`;

  const bars = CLASSES.map((cls) => {
    const p = Number(probs[cls] ?? 0);
    const isTop = cls === d.top_class;
    return `<div class="prob-row">
      <span style="font-weight:${isTop ? 700 : 500};color:${isTop ? "#fff" : "var(--muted)"}">${cls}</span>
      <div class="prob-track"><div class="prob-fill ${isTop ? "top" : ""}" style="width:${(p * 100).toFixed(1)}%"></div></div>
      <span class="prob-val">${(p * 100).toFixed(1)}%</span>
    </div>`;
  }).join("");

  const reasons = (d.rules?.reasons || []).map((t) => `<li>${t}</li>`).join("");
  const attrs = (d.top_attributions || []).map((a) => {
    const cls = a.contribution >= 0 ? "attr-pos" : "attr-neg";
    const sign = a.contribution >= 0 ? "+" : "";
    return `<div class="attr-row">
      <span>${a.label}: <strong>${a.value ?? "—"}</strong></span>
      <span class="${cls}">${sign}${a.contribution.toFixed(3)}</span>
    </div>`;
  }).join("");

  diagnosisBody.innerHTML = `
    <div class="diag-header">
      <div>
        <div style="font-size:10.5px;color:var(--muted);">Predicted (${d.model_name} · ${d.evaluation_mode || ""})</div>
        <div class="diag-class">${d.top_class} <span style="font-size:12px;font-weight:500;color:var(--muted);">· true: ${d.true_group}</span></div>
      </div>
      ${confBadge}
    </div>
    ${bars}
    <div class="sub-head">Rules Baseline (${d.rules?.predicted_class || "—"})</div>
    <ul class="reason-list">${reasons || "<li>No rules fired.</li>"}</ul>
    <div class="sub-head">Top Feature Attributions</div>
    ${attrs || '<div class="tiny-note">No attributions available.</div>'}
  `;
}

// ---- Panel 5: Interactive AHA-16 Bullseye -----------------------------------
function zToColor(z) {
  if (z === null || z === undefined || !Number.isFinite(z)) return "#2a3448";
  const t = Math.max(0, Math.min(1, (z + 3) / 6));
  const lerp = (a, b, u) => Math.round(a + (b - a) * u);
  if (t < 0.5) {
    const u = t * 2;
    return `rgb(${lerp(45, 235, u)},${lerp(125, 238, u)},${lerp(246, 242, u)})`;
  }
  const u = (t - 0.5) * 2;
  return `rgb(${lerp(235, 230, u)},${lerp(238, 57, u)},${lerp(242, 70, u)})`;
}

function arcPath(rInner, rOuter, a0Deg, a1Deg) {
  const rad = (d) => (d * Math.PI) / 180;
  const x0o = rOuter * Math.cos(rad(a0Deg)), y0o = rOuter * Math.sin(rad(a0Deg));
  const x1o = rOuter * Math.cos(rad(a1Deg)), y1o = rOuter * Math.sin(rad(a1Deg));
  const x1i = rInner * Math.cos(rad(a1Deg)), y1i = rInner * Math.sin(rad(a1Deg));
  const x0i = rInner * Math.cos(rad(a0Deg)), y0i = rInner * Math.sin(rad(a0Deg));
  const large = a1Deg - a0Deg > 180 ? 1 : 0;
  return `M ${x0o} ${y0o} A ${rOuter} ${rOuter} 0 ${large} 1 ${x1o} ${y1o} L ${x1i} ${y1i} A ${rInner} ${rInner} 0 ${large} 0 ${x0i} ${y0i} Z`;
}

function renderAHA() {
  const reg = state.bundle.modes[state.mode].regional;
  const segById = Object.fromEntries(reg.segments.map((s) => [s.segment_id, s]));
  const paths = [];

  // Basal 1-6 (outer ring), Mid 7-12 (mid ring), Apical 13-16 (inner ring)
  const addRing = (ids, rIn, rOut, startDeg) => {
    const step = 360 / ids.length;
    ids.forEach((id, i) => {
      const a0 = startDeg + i * step;
      const a1 = a0 + step;
      const s = segById[id];
      const z = state.ahaMetric === "thickness" ? s?.z_thickness : s?.z_thickening;
      const fill = zToColor(z);
      const midRad = ((a0 + a1) / 2) * (Math.PI / 180);
      const rTxt = (rIn + rOut) / 2;
      const tx = rTxt * Math.cos(midRad), ty = rTxt * Math.sin(midRad);
      const txtColor = z !== null && Math.abs(z) > 1.4 ? "#fff" : "#0b0f17";
      paths.push(
        `<path class="seg-path" data-seg="${id}" d="${arcPath(rIn, rOut, a0, a1)}" fill="${fill}"></path>`,
        `<text x="${tx.toFixed(1)}" y="${(ty + 3.5).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="${txtColor}" pointer-events="none">${id}</text>`
      );
    });
  };
  addRing([1, 2, 3, 4, 5, 6], 74, 108, -120);
  addRing([7, 8, 9, 10, 11, 12], 42, 74, -120);
  addRing([13, 14, 15, 16], 16, 42, -135);
  paths.push(`<circle cx="0" cy="0" r="16" fill="#0b0f17" stroke="#26324a" stroke-width="1.5"></circle>`);
  paths.push(`<text x="0" y="3.5" text-anchor="middle" font-size="7.5" fill="#8fa0bc">APEX</text>`);

  bullseyeSvg.innerHTML = paths.join("");
  bullseyeSvg.querySelectorAll(".seg-path").forEach((node) => {
    node.addEventListener("mouseenter", () => {
      const s = segById[Number(node.dataset.seg)];
      if (!s) return;
      segReadout.textContent = `Seg ${s.segment_id} (${s.name}): ED ${s.ed_thickness_mm ?? "—"} mm · Th ${s.thickening_pct ?? "—"}% · Z_ed=${s.z_thickness ?? "—"} · Z_th=${s.z_thickening ?? "—"}`;
    });
  });

  // Flags
  const flags = reg.flags || [];
  if (!flags.length) {
    flagsWrap.innerHTML = `<span class="flag-pill flag-ok">No M5-Q04 regional flags fired</span>`;
  } else {
    flagsWrap.innerHTML = flags.map((f) => {
      const label = f.code || f.flag || "FLAG";
      const val = f.value !== undefined && f.value !== null ? ` (${f.value})` : "";
      const thr = f.threshold !== undefined ? ` thr=${f.threshold}` : "";
      return `<span class="flag-pill" title="${JSON.stringify(f).replace(/"/g, "&quot;")}">${label}${val}${thr}</span>`;
    }).join("");
  }
}

// ---- Bottom Panel: Synced Volume-Time Curve ---------------------------------
function renderVTCurve() {
  const t = state.bundle.temporal;
  const lv = t.v_lv_ml, rv = t.v_rv_ml;
  const n = lv.length;
  const W = 960, H = 190, padL = 48, padR = 20, padT = 16, padB = 28;
  const innerW = W - padL - padR, innerH = H - padT - padB;
  const all = lv.concat(rv);
  const yMin = Math.max(0, Math.min(...all) * 0.85);
  const yMax = Math.max(...all, 10) * 1.1;

  const xOf = (i) => padL + (n > 1 ? (i / (n - 1)) * innerW : innerW / 2);
  const yOf = (v) => padT + innerH - ((v - yMin) / Math.max(yMax - yMin, 1)) * innerH;
  const poly = (arr) => arr.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(" ");

  const edX = xOf(t.detected_ed_idx), esX = xOf(t.detected_es_idx);
  const curX = xOf(state.frameIdx);

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const y = padT + innerH * f;
    const val = (yMax - (yMax - yMin) * f).toFixed(0);
    return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#1d2638" stroke-width="1"/>
            <text x="${padL - 6}" y="${y + 4}" text-anchor="end" font-size="10" fill="#8fa0bc">${val}</text>`;
  }).join("");

  const xLabels = t.frame_indices.map((origF, i) =>
    `<text x="${xOf(i)}" y="${H - 8}" text-anchor="middle" font-size="9.5" fill="#8fa0bc">${origF}</text>`
  ).join("");

  vtSvg.innerHTML = `
    ${gridLines}
    <line x1="${edX}" y1="${padT}" x2="${edX}" y2="${H - padB}" stroke="#22c55e" stroke-dasharray="3,3" opacity="0.6"/>
    <text x="${edX + 3}" y="${padT + 10}" font-size="9.5" fill="#22c55e">ED</text>
    <line x1="${esX}" y1="${padT}" x2="${esX}" y2="${H - padB}" stroke="#f59e0b" stroke-dasharray="3,3" opacity="0.6"/>
    <text x="${esX + 3}" y="${padT + 10}" font-size="9.5" fill="#f59e0b">ES</text>
    <polyline fill="none" stroke="#dc3545" stroke-width="2.5" points="${poly(lv)}"/>
    <polyline fill="none" stroke="#3b82f6" stroke-width="2.2" points="${poly(rv)}"/>
    <line id="vtCursor" x1="${curX}" y1="${padT}" x2="${curX}" y2="${H - padB}" stroke="#ffffff" stroke-width="1.8" opacity="0.9"/>
    <circle id="vtDotLV" cx="${curX}" cy="${yOf(lv[state.frameIdx])}" r="4.5" fill="#dc3545" stroke="#fff" stroke-width="1.5"/>
    <circle id="vtDotRV" cx="${curX}" cy="${yOf(rv[state.frameIdx])}" r="4.0" fill="#3b82f6" stroke="#fff" stroke-width="1.5"/>
    ${xLabels}
  `;

  vtSvg.onclick = (ev) => {
    const rect = vtSvg.getBoundingClientRect();
    const x = ((ev.clientX - rect.left) / rect.width) * W;
    const idx = Math.round(((x - padL) / innerW) * Math.max(n - 1, 1));
    setFrame(Math.max(0, Math.min(n - 1, idx)));
  };

  const qc = t.qc_flags?.length ? t.qc_flags.join(", ") : "OK";
  vtStats.innerHTML = `
    <span><i class="swatch" style="background:var(--lv)"></i>LV EDV <strong>${t.lv_edv_ml.toFixed(1)}</strong> mL</span>
    <span>LV EF <strong>${t.lv_ef_pct.toFixed(1)}%</strong></span>
    <span>PER <strong>${t.peak_ejection_rate_edv_per_cycle.toFixed(2)}</strong> ${t.rate_unit}</span>
    <span>PFR <strong>${t.peak_filling_rate_edv_per_cycle.toFixed(2)}</strong> ${t.rate_unit}</span>
    <span>QC: <strong style="color:${t.qc_flags?.length ? "var(--warn)" : "var(--ok)"}">${qc}</strong></span>
  `;
}

function updateVTCursor() {
  if (!state.bundle) return;
  const t = state.bundle.temporal;
  const lv = t.v_lv_ml, rv = t.v_rv_ml;
  const n = lv.length;
  const W = 960, H = 190, padL = 48, padR = 20, padT = 16, padB = 28;
  const innerW = W - padL - padR, innerH = H - padT - padB;
  const all = lv.concat(rv);
  const yMin = Math.max(0, Math.min(...all) * 0.85);
  const yMax = Math.max(...all, 10) * 1.1;
  const x = padL + (n > 1 ? (state.frameIdx / (n - 1)) * innerW : innerW / 2);
  const yOf = (v) => padT + innerH - ((v - yMin) / Math.max(yMax - yMin, 1)) * innerH;

  const cur = el("vtCursor");
  const dLv = el("vtDotLV");
  const dRv = el("vtDotRV");
  if (cur) { cur.setAttribute("x1", x); cur.setAttribute("x2", x); }
  if (dLv) { dLv.setAttribute("cx", x); dLv.setAttribute("cy", yOf(lv[state.frameIdx])); }
  if (dRv) { dRv.setAttribute("cx", x); dRv.setAttribute("cy", yOf(rv[state.frameIdx])); }
}

// ---- Global Mode & Frame Sync -----------------------------------------------
function updateProvenanceBadges() {
  const m = state.bundle.modes[state.mode];
  const isModel = state.mode === "model";
  globalProvBadge.textContent = `source: ${m.provenance}`;
  globalProvBadge.className = `prov-badge ${isModel ? "model" : "expert"}`;
  modeModelBtn.className = isModel ? "active-model" : "";
  modeExpertBtn.className = !isModel ? "active-expert" : "";
  document.querySelectorAll("[data-prov-tag]").forEach((elTag) => {
    elTag.textContent = isModel ? "model OOF" : "expert GT";
    elTag.className = `prov-badge ${isModel ? "model" : "expert"}`;
  });
}

function setFrame(idx) {
  if (!state.bundle) return;
  const n = state.bundle.temporal.frame_indices.length;
  state.frameIdx = ((idx % n) + n) % n;
  frameSlider.value = String(state.frameIdx);
  const origFrame = state.bundle.temporal.frame_indices[state.frameIdx];
  frameReadout.textContent = `Frame ${state.frameIdx + 1}/${n} (t=${origFrame})`;
  showCurrent3D();
  updateVTCursor();
  explorer.sync();
}

function renderAll() {
  if (!state.bundle) return;
  const p = state.bundle.patient;
  patientSubtitle.textContent =
    `${p.pid} · ${p.true_group} · hold-out fold ${p.holdout_fold} · H ${p.height_cm} cm / W ${p.weight_kg} kg · BSA ${p.bsa_m2} m²`;
  cineSourceBadge.textContent =
    state.bundle.temporal.cine_source === "4d_oof"
      ? `4D Cine (${state.bundle.temporal.frame_indices.length} frames)`
      : "ED/ES only";
  frameSlider.max = String(Math.max(0, state.bundle.temporal.frame_indices.length - 1));
  updateProvenanceBadges();
  renderMetrics();
  renderDiagnosis();
  renderAHA();
  renderVTCurve();
  if (explorer.creator()) refreshNiiVue();
}

const explorer = createExplorer({state, scene, camera, renderer, controls, loader, setFrame, showCurrent3D,
  resizeThree, refreshNiiVue, currentMesh: () => cineGroups[state.frameIdx]});
new ResizeObserver(resizeThree).observe(threeContainer);

let request = 0;
async function selectPatient(pid) {
  const token = ++request;
  ++loadToken;
  state.bundle = null;
  patientSubtitle.textContent = "Loading case…";
  el("dashboard").style.visibility = "hidden";
  el("niivueCanvas").style.visibility = "hidden";
  el("segReadout").textContent = "Hover a segment for details";
  el("threeContainer").style.visibility = "hidden";
  frameReadout.textContent = "—";
  frameSlider.value = "0";
  explorer.clear();
  try {
    const entry = state.patients.find(x => x.pid === pid);
    if (!entry) throw Error("Unknown case");
    const resp = await fetch(entry.bundle_url);
    if (!resp.ok) throw Error("Missing patient bundle");
    const bundle = await resp.json();
    if (token !== request) return;
    if (bundle.patient.pid !== pid) throw Error("Participant mismatch");
    state.bundle = bundle;
    state.frameIdx = explorer.creator() ? bundle.temporal.detected_ed_idx :
      bundle.temporal.frame_indices.indexOf(bundle.patient.ed_frame);
    if (state.frameIdx < 0) throw Error("No ED surface");
    renderAll();
    el("dashboard").style.visibility = "visible";
    el("threeContainer").style.visibility = "visible";
    setFrame(state.frameIdx);
    await Promise.all([load3DForBundle(bundle), explorer.load(bundle)]);
  } catch (err) {
    if (token !== request) return;
    ++loadToken;
    state.bundle = null;
    el("dashboard").style.visibility = "hidden";
    el("threeContainer").style.visibility = "hidden";
    explorer.clear();
    patientSubtitle.textContent = "Case unavailable · " + err.message;
  }
}

// ---- Events -----------------------------------------------------------------
patientSelect.addEventListener("change", () => selectPatient(patientSelect.value));
modeModelBtn.addEventListener("click", () => { state.mode = "model"; renderAll(); });
modeExpertBtn.addEventListener("click", () => { state.mode = "expert"; renderAll(); });
mriEdBtn.addEventListener("click", () => {
  state.mriPhase = "ed"; mriEdBtn.classList.add("active"); mriEsBtn.classList.remove("active"); refreshNiiVue();
});
mriEsBtn.addEventListener("click", () => {
  state.mriPhase = "es"; mriEsBtn.classList.add("active"); mriEdBtn.classList.remove("active"); refreshNiiVue();
});
overlayOpacity.addEventListener("input", refreshNiiVue);
view3dMode.addEventListener("change", () => { state.view3d = view3dMode.value; showCurrent3D(); });
[toggleLV, toggleMYO, toggleRV].forEach((cb) => cb.addEventListener("change", showCurrent3D));
ahaThicknessBtn.addEventListener("click", () => {
  state.ahaMetric = "thickness"; ahaThicknessBtn.classList.add("active"); ahaThickeningBtn.classList.remove("active"); renderAHA();
});
ahaThickeningBtn.addEventListener("click", () => {
  state.ahaMetric = "thickening"; ahaThickeningBtn.classList.add("active"); ahaThicknessBtn.classList.remove("active"); renderAHA();
});
playBtn.addEventListener("click", () => {
  state.playing = !state.playing;
  playBtn.textContent = state.playing ? "Pause" : "Play";
  playBtn.classList.toggle("active", state.playing);
});
jumpEdBtn.addEventListener("click", () => { if (state.bundle) explorer.boundary("ed"); });
jumpEsBtn.addEventListener("click", () => { if (state.bundle) explorer.boundary("es"); });
frameSlider.addEventListener("input", () => setFrame(Number(frameSlider.value)));

// Animation loop
renderer.setAnimationLoop((now) => {
  if (state.playing && state.bundle && state.view3d === "anatomy" && state.bundle.temporal.frame_indices.length > 1) {
    if (now - state.lastTick >= 1000 / state.fps) {
      state.lastTick = now;
      setFrame(state.frameIdx + 1);
    }
  }
  explorer.animate();
  controls.update();
  if (explorer.creator() || el("inspection").open) renderer.render(scene, camera);
});

// Boot
async function boot() {
  explorer.route();
  await initNiiVue();
  const res = await fetch("bundles/index.json");
  if (!res.ok) throw Error("Run scripts/build_patient_bundle.py to prepare local cases.");
  const idx = await res.json();
  state.patients = (idx.patients || []).filter(p => /^patient(?:00[1-9]|0[1-9][0-9]|100)$/.test(p.pid));
  if (!state.patients.length) {
    patientSubtitle.textContent = "No patient bundles found. Run scripts/build_patient_bundle.py.";
    return;
  }
  patientSelect.replaceChildren(...state.patients.map(p=>new Option(p.pid,p.pid)));
  explorer.route();
  const paramPid = new URLSearchParams(window.location.search).get("patient");
  const startPid = paramPid && state.patients.some((p) => p.pid === paramPid) ? paramPid : state.patients[0].pid;
  patientSelect.value = startPid;
  await selectPatient(startPid);
}

boot().catch((e) => {
  patientSubtitle.textContent = "Startup error: " + e.message;
});
