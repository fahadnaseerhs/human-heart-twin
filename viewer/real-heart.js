// One beating heart. Zoom distance decides what can be seen; there are no view modes.
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Blood } from "./real-heart-blood.js";
import { Life } from "./real-heart-life.js";
import { showCard, showReal, listHearts, finding } from "./real-heart-card.js";

const $ = id => document.getElementById(id);
const HOME = 400, NEAREST = 45, BEAT = 900;
const DIR = "bundles/real_heart/";
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const ease = (x, a, b) => { const u = clamp((x - a) / (b - a)); return u * u * (3 - 2 * u); };
const wrap = x => (x % BEAT + BEAT) % BEAT;

const stage = $("stage");
const ren = new T.WebGLRenderer({ antialias: true, stencil: true });
let sharp = Math.min(devicePixelRatio, 1.5);
ren.setPixelRatio(sharp);
ren.localClippingEnabled = true;
ren.toneMapping = T.ACESFilmicToneMapping;
ren.toneMappingExposure = .62;
stage.prepend(ren.domElement);
const scene = new T.Scene();
const embed = new URLSearchParams(location.search).has("embed"); // inside the project dashboard
document.body.classList.toggle("embed", embed);
scene.background = new T.Color(embed ? 0x0b1624 : 0x121314);
const cam = new T.PerspectiveCamera(30, 1, 2, 1500);
const orbit = new OrbitControls(cam, ren.domElement);
Object.assign(orbit, { enableDamping: true, enableZoom: false, enablePan: false });
scene.add(new T.HemisphereLight(0xfff3ea, 0x3a3036, 1.5), cam);
for (const [c, s, p] of [[0xfff0e2, 2.4, [2, 3, 4]], [0xffb99c, 1, [-4, 1, -2]], [0xb9cbe6, .9, [3, -2, -4]]]) {
  const l = new T.DirectionalLight(c, s);
  l.position.set(...p);
  cam.add(l);
}

const plane = new T.Plane(new T.Vector3(0, 0, -1), 1e4);
const U = {
  uC: { value: 0 }, uK: { value: 0 }, uT: { value: 0 }, uR: { value: 1 }, uOpen: { value: 0 }, uDeep: { value: 0 },
  uClear: { value: 0 }, uPlane: { value: new T.Vector4(0, 0, -1, 1e4) }, cutT: { value: null }, cutN: { value: null },
  cutX: { value: null }, uPick: { value: 0 }, uAttack: { value: 0 }, uHurt: { value: 0 }, uShiver: { value: 0 }, lo: { value: new T.Vector3() }, hi: { value: new T.Vector3() },
};
const COMMON = `uniform float uC,uK,uT,uR,uOpen,uDeep,uClear,uAttack,uHurt,uShiver;
vec3 tone(float k){vec3 q=k<.5?vec3(.40,.045,.038):k<1.5?vec3(.45,.13,.105):k<2.5?vec3(.47,.165,.135):k<3.5?vec3(.58,.21,.15):k<4.5?vec3(.20,.26,.43):k<5.5?vec3(.50,.18,.16):vec3(.18,.23,.39);
 float l=dot(q,vec3(.3,.5,.2));return mix(q,mix(vec3(l),q,.7)*.62,uOpen);}
vec3 marked(vec3 b,vec2 m){b=mix(b,vec3(.17,.17,.40),m.x*.6);return uAttack>.5?mix(b,vec3(.12,.085,.17),m.y*uHurt*.86):mix(b,vec3(.80,.46,.09),m.y*.62);}
float passing(float at){if(at>5000.)return 0.;if(uShiver>.5)at=fract(sin(floor(at*.35))*43758.5)*900.;float x=mod(uT-at,900.);return smoothstep(0.,4.,x)*(1.-smoothstep(12.,60.,x));}
`;
const MOVE = "vec3 transformed=position+dx*uR*uC+da*uR*uK;";
const COLOUR = "diffuseColor.rgb=mix(marked(tone(vK),vM),vec3(.16,.95,.72),vPick*.8);";
const GLOW = "totalEmissiveRadiance+=vec3(1.,.55,.12)*.28*uDeep*passing(vAt);";

function rig(m, part) {
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U);
    s.vertexShader = COMMON + "attribute vec3 dx,da,n1;attribute vec3 kind;attribute float at,area;uniform float uPick;varying float vAt,vK,vPick;varying vec2 vM;\n"
      + s.vertexShader
        .replace("#include <beginnormal_vertex>", "vec3 objectNormal=normalize(mix(normal,n1,uC));")
        .replace("#include <begin_vertex>", "vPick=uPick>.5&&abs(area-uPick)<.5?1.:0.;vAt=at;vK=kind.x;vM=kind.yz;" + MOVE);
    s.fragmentShader = COMMON + "varying float vAt,vK,vPick;varying vec2 vM;\n" + s.fragmentShader
      .replace("#include <color_fragment>", part === "valve" ? "diffuseColor.rgb=vec3(.74,.66,.52);" : COLOUR)
      .replace("#include <emissivemap_fragment>", part === "wall" ? GLOW : "");
  };
  m.customProgramCacheKey = () => part;
  return m;
}

const wallM = rig(new T.MeshPhongMaterial({ specular: 0x2e2422, shininess: 28, side: T.DoubleSide }), "wall");
const maskM = [[T.BackSide, T.IncrementWrapStencilOp], [T.FrontSide, T.DecrementWrapStencilOp]].map(([side, op]) =>
  rig(new T.MeshBasicMaterial({ side, depthWrite: false, depthTest: false, colorWrite: false, stencilWrite: true,
    stencilFunc: T.AlwaysStencilFunc, stencilFail: op, stencilZFail: op, stencilZPass: op, clippingPlanes: [plane] }), "mask"));
// The cut face finds each point's resting place in a small 3D map, so colour runs through the wall.
const capM = new T.MeshLambertMaterial({ side: T.DoubleSide, stencilWrite: true, stencilRef: 0,
  stencilFunc: T.NotEqualStencilFunc, stencilFail: T.ReplaceStencilOp, stencilZFail: T.ReplaceStencilOp, stencilZPass: T.ReplaceStencilOp });
capM.onBeforeCompile = s => {
  Object.assign(s.uniforms, U);
  s.vertexShader = "varying vec3 wp;\n" + s.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nwp=(modelMatrix*vec4(position,1.)).xyz;");
  s.fragmentShader = COMMON + "precision highp sampler3D;uniform sampler3D cutT,cutN,cutX;uniform vec3 lo,hi;varying vec3 wp;\n" + s.fragmentShader
    .replace("#include <color_fragment>", `vec3 q=wp;for(int i=0;i<5;i++)q=mix(q,wp-(texture(cutX,(q-lo)/(hi-lo)).rgb*255.-128.)/127.*uR*uC,.8);
vec3 uv=(q-lo)/(hi-lo);vec4 smoothT=texture(cutT,uv),nearT=texture(cutN,uv);
vec3 g=uv*vec3(textureSize(cutN,0))-.5,f=fract(g),mixed=vec3(0.);ivec3 g0=ivec3(floor(g)),top=textureSize(cutN,0)-1;
for(int e=0;e<8;e++){ivec3 c=ivec3(e&1,(e>>1)&1,e>>2);vec3 w=mix(1.-f,f,vec3(c));
mixed+=w.x*w.y*w.z*tone(floor(texelFetch(cutN,clamp(g0+c,ivec3(0),top),0).a*255./30.+.5));}
diffuseColor.rgb=marked(mixed*1.25+.012,smoothT.gb);`)
    .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance+=vec3(1.,.55,.12)*.28*uDeep*(nearT.r>.997?0.:passing(smoothT.r*408.));");
};
const arteryM = new T.MeshStandardMaterial({ roughness: .35, transparent: true, side: T.FrontSide });
arteryM.onBeforeCompile = s => {
  Object.assign(s.uniforms, U);
  s.vertexShader = COMMON + "attribute vec3 dx,da;attribute float narrow;varying float vN;\n" + s.vertexShader
    .replace("#include <begin_vertex>", "vN=narrow;vec3 transformed=position+dx*60.*uC+da*60.*uK;");
  s.fragmentShader = COMMON + "varying float vN;\n" + s.fragmentShader
    .replace("#include <color_fragment>", "diffuseColor.rgb=uAttack>.5?mix(vec3(.70,.035,.02),vec3(.085,.03,.06),vN*uHurt):mix(vec3(.70,.035,.02),vec3(1.,.55,.08),vN*.85);diffuseColor.a=mix(1.,.26,uClear);")
    .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance+=diffuseColor.rgb*.16;");
};
const pipeM = new T.ShaderMaterial({ uniforms: { ...U, tint: { value: new T.Color() } }, transparent: true, depthWrite: false, side: T.DoubleSide,
  vertexShader: "varying vec3 vP,vN;varying float vU;void main(){vU=uv.x;vP=(modelMatrix*vec4(position,1.)).xyz;vN=normalize(normalMatrix*normal);gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.);}",
  fragmentShader: "uniform vec4 uPlane;uniform vec3 tint;varying vec3 vP,vN;varying float vU;void main(){if(dot(uPlane.xyz,vP)+uPlane.w<0.)discard;float rim=1.-abs(normalize(vN).z);gl_FragColor=vec4(tint*(.35+.65*rim),(.16+.5*rim*rim)*(1.-smoothstep(.55,1.,vU)));}" });
// Wires are flat ribbons that always face you.
const wireM = new T.ShaderMaterial({ uniforms: U, transparent: true, side: T.DoubleSide, depthWrite: false,
  vertexShader: `uniform float uC,uK;attribute vec3 dx,da,other,ox,oa;attribute vec3 info;varying float vAt,vK,vS;varying vec3 vP;
void main(){vec3 a=position+dx*60.*uC+da*60.*uK,b=other+ox*60.*uC+oa*60.*uK;vP=a;vAt=info.x;vK=info.y;vS=abs(info.z)>1.5?-sign(info.z):info.z;
vec4 p=viewMatrix*vec4(a,1.),q=viewMatrix*vec4(b,1.);vec2 d=q.xy-p.xy;d=length(d)>1e-5?normalize(d):vec2(1.,0.);
float w=vK<1.5||(vK>1.5&&vK<2.5)||vK>4.5?.75:.36;p.xy+=vec2(-d.y,d.x)*sign(info.z)*w;p.z+=1.3;gl_Position=projectionMatrix*p;}`,
  fragmentShader: `uniform float uT,uDeep,uShiver;uniform vec4 uPlane;varying float vAt,vK,vS;varying vec3 vP;
void main(){if(uDeep<.01||dot(uPlane.xyz,vP)+uPlane.w<-1.2)discard;float at=uShiver>.5?fract(sin(floor(vAt*.35))*43758.5)*900.:vAt;float x=mod(uT-at,900.),on=vAt>5000.?0.:smoothstep(0.,2.,x)*(1.-smoothstep(18.,85.,x));
vec3 b=vK>4.5||vK<.5?vec3(.80,.62,.20):mod(vK,2.)>.5?vec3(.18,.66,.50):vec3(.68,.42,.74);
gl_FragColor=vec4(mix(b*.8,vec3(1.,.97,.70),on),uDeep*mix(.72,1.,on)*(1.-.5*abs(vS)));}` });

const TYPES = { "<f4": Float32Array, "<i2": Int16Array, i1: Int8Array, u1: Uint8Array, "<u4": Uint32Array };
let H = null, ticket = 0;

async function fetchHeart(id) {
  const get = async tail => {
    const r = await fetch(DIR + id + tail);
    if (!r.ok) throw Error(`the file ${id + tail} is missing`);
    return r;
  };
  const [info, buffer] = await Promise.all([get(".json").then(r => r.json()), get(".bin").then(r => r.arrayBuffer())]);
  const raw = k => { const [o, n, t, s] = info.meta[k]; return { v: new TYPES[t](buffer, o, n), s: t === "<i2" ? s / 32767 : 1 }; };
  return { info, raw, get: k => raw(k).v };
}

function build({ info, raw, get }) {
  const group = new T.Group(), trash = [];
  const keep = x => (trash.push(x), x);
  const attr = (g, n, a, s, norm) => g.setAttribute(n, new T.BufferAttribute(a, s, norm));
  const add = (g, m, order) => { const x = new T.Mesh(g, m); x.frustumCulled = false; x.renderOrder = order; group.add(x); return x; };
  const surface = k => {
    const g = keep(new T.BufferGeometry());
    attr(g, "position", get(k + "_p"), 3); attr(g, "normal", get(k + "_n0"), 4, true); attr(g, "n1", get(k + "_n1"), 4, true);
    attr(g, "dx", get(k + "_x"), 3, true); attr(g, "da", get(k + "_a"), 3, true);
    attr(g, "at", get(k + "_t"), 1); attr(g, "kind", get(k + "_k"), 3);
    if (k === "heart" && info.meta.heart_s) attr(g, "area", get("heart_s"), 1);
    g.setIndex(new T.BufferAttribute(get(k + "_i"), 1));
    return g;
  };
  const hg = surface("heart"), wall = add(hg, wallM, 3), masks = maskM.map((m, i) => add(hg, m, 1 + i / 10));
  const cap = add(keep(new T.PlaneGeometry(600, 600)), capM, 2);
  cap.onAfterRender = r => r.clearStencil();
  const valves = ["mitral", "tricuspid", "aortic", "pulmonary"].map((k, i) => {
    const m = keep(rig(new T.MeshStandardMaterial({ roughness: .7, transparent: true, side: T.DoubleSide, depthWrite: false }), "valve"));
    return { m, inlet: i < 2, mesh: add(surface(k), m, 5) };
  });
  const tex = (k, filter) => {
    const t = keep(new T.Data3DTexture(get(k), ...info.cut.dim));
    Object.assign(t, { format: T.RGBAFormat, type: T.UnsignedByteType, minFilter: filter, magFilter: filter, unpackAlignment: 1, needsUpdate: true });
    return t;
  };
  U.cutT.value = tex("cut_t", T.LinearFilter); U.cutN.value = tex("cut_t", T.NearestFilter); U.cutX.value = tex("cut_x", T.LinearFilter);
  U.lo.value.set(...info.cut.lo); U.hi.value.set(...info.cut.hi); U.uR.value = info.reach;

  const ag = keep(new T.BufferGeometry());
  attr(ag, "position", get("art_p"), 3); attr(ag, "normal", get("art_n"), 4, true);
  attr(ag, "dx", get("art_x"), 3, true); attr(ag, "da", get("art_a"), 3, true); attr(ag, "narrow", get("art_m"), 1);
  ag.setIndex(new T.BufferAttribute(get("art_i"), 1));
  const artery = add(ag, arteryM, 4);

  const wp = get("wire_p"), wx = get("wire_x"), wa = get("wire_a"), wt = get("wire_t"), wk = get("wire_k"), n = wt.length / 2;
  const F = (s, T_ = Float32Array) => new T_(n * 4 * s);
  const p = F(3), o = F(3), dx = F(3, Int16Array), da = F(3, Int16Array), ox = F(3, Int16Array), oa = F(3, Int16Array), inf = F(3), idx = new Uint32Array(n * 6);
  for (let s = 0; s < n; s++) {
    for (let c = 0; c < 4; c++) {
      const e = s * 2 + (c >> 1), f = s * 2 + 1 - (c >> 1), i = (s * 4 + c) * 3;
      for (let k = 0; k < 3; k++) { p[i + k] = wp[e * 3 + k]; o[i + k] = wp[f * 3 + k]; dx[i + k] = wx[e * 3 + k]; da[i + k] = wa[e * 3 + k]; ox[i + k] = wx[f * 3 + k]; oa[i + k] = wa[f * 3 + k]; }
      inf.set([wt[e], wk[e], (c & 1 ? 1 : -1) * (c >> 1 ? -2 : 1)], i);
    }
    idx.set([0, 1, 2, 2, 1, 3].map(k => s * 4 + k), s * 6);
  }
  const wg = keep(new T.BufferGeometry());
  attr(wg, "position", p, 3); attr(wg, "other", o, 3); attr(wg, "info", inf, 3);
  for (const [k, a] of [["dx", dx], ["da", da], ["ox", ox], ["oa", oa]]) attr(wg, k, a, 3, true);
  wg.setIndex(new T.BufferAttribute(idx, 1));
  const wires = add(wg, wireM, 7);

  const pipes = info.pipes.map(q => {
    const at = new T.Vector3(...q.at), dir = new T.Vector3(...q.dir), length = q.outflow ? 46 : 34;
    const bend = q.name === "Aorta" ? new T.Vector3(.15, -.1, -.5) : q.name === "Lung artery" ? new T.Vector3(.1, 0, -.55) : new T.Vector3();
    const curve = new T.QuadraticBezierCurve3(at.clone().addScaledVector(dir, -4), at.clone().addScaledVector(dir, length * .5), at.clone().addScaledVector(dir, length).addScaledVector(bend, length));
    const m = keep(pipeM.clone());
    for (const k in U) m.uniforms[k] = U[k];
    m.uniforms.tint.value.set(q.blue ? 0x7f98d8 : 0xe58a76);
    add(keep(new T.TubeGeometry(curve, 28, q.r + .8, 26)), m, 6);
    return { ...q, curve, length: curve.getLength() };
  });
  const blood = new Blood(info, raw, get, pipes, plane);
  group.add(...blood.objects);
  trash.push(...blood.trash);
  return { info, group, wall, masks, cap, valves, artery, wires, pipes, blood, find: finding(info, get),
    drop() { U.uPick.value = 0; scene.remove(group); trash.forEach(x => x.dispose()); this.tags.forEach(t => t.el.remove()); } };
}

const TAGS = {
  "Left ventricle": "in", "Right ventricle": "in", "Left atrium": "in", "Right atrium": "in", Aorta: "in", "Lung artery": "in",
};
function makeTags(h) {
  const tag = (text, at, when, extra = {}) => {
    const el = document.createElement("div");
    el.className = "tag " + (extra.cls || "");
    el.textContent = text;
    stage.append(el);
    return { el, at: new T.Vector3(...at), when, w: el.offsetWidth, ...extra };
  };
  const out = [], i = h.info;
  if (h.find) out.push(tag(h.find.text, h.find.at, "always", { cls: "find" }));
  if (i.arteries.narrow) out.push(tag("Narrow spot", i.arteries.narrow.at, "surface", { cls: "find", move: i.arteries.narrow }));
  for (const q of h.pipes) {
    const words = { Aorta: "Aorta: out to the body", "Lung artery": "Lung artery: out to the lungs", "Upper body vein": "In from the upper body", "Lower body vein": "In from the lower body" }[q.name];
    if (words) out.push(tag(words, q.curve.getPoint(.8).toArray(), "far", { cls: q.blue ? "pipe blue" : "pipe red" }));
  }
  if (i.name.endsWith("-attack")) out.push(tag("Blocked here", i.arteries.clot.at, "surface", { cls: "find", move: i.arteries.clot }));
  const lung = h.pipes.filter(q => q.name.includes("lung vein"));
  if (lung.length) out.push(tag("In from the lungs", lung[0].curve.getPoint(.9).toArray(), "far", { cls: "pipe red" }));
  for (const [k, p] of Object.entries(i.wires)) out.push(tag(k, p, "deep", { cls: "wire" }));
  for (const [k, p] of Object.entries(i.chambers)) out.push(tag(k, p, TAGS[k] || "in"));
  for (const [k, p] of Object.entries(i.arteries.names)) out.push(tag(k, p, "surface"));
  return out;
}

// ---- where you are -------------------------------------------------------------------------
let fit = 1, dist = HOME, goal = HOME, open = 0, focus = "heart", grip = -1, playing = !matchMedia("(prefers-reduced-motion: reduce)").matches, t = 0;
const aim = new T.Vector3(), aimGoal = new T.Vector3(), ray = new T.Raycaster(), v = new T.Vector3(), w = new T.Vector3(), dir = new T.Vector3();
const near = () => dist / fit, home = () => HOME * fit;

function grab(node) { if (node >= 0) { focus = "artery"; grip = node; } }
function arteryUnder(x, y, within = 16) {
  if (!H || open > .3) return -1;
  const b = H.blood, W = stage.clientWidth, h = stage.clientHeight;
  let best = -1, score = within;
  for (let i = 0; i < b.nodes; i++) {
    b.node(i, v);
    if (w.copy(cam.position).sub(v).normalize().dot(dir.copy(v).normalize()) < .1) continue;
    v.project(cam);
    const d = Math.hypot((v.x + 1) * W / 2 - x, (1 - v.y) * h / 2 - y);
    if (d < score) { score = d; best = i; }
  }
  return best;
}
function zoomBy(factor, x, y) {
  const before = goal, pointed = x !== undefined;
  goal = clamp(goal * factor, NEAREST, home());
  if (goal >= home() - 1) { aimGoal.set(0, 0, 0); focus = "heart"; grip = -1; return; }
  const middle = () => { const c = H.info.chambers; return w.set(...c["Left ventricle"]).add(v.set(...c["Right ventricle"])).multiplyScalar(.5); };
  if (factor > 1) { aimGoal.multiplyScalar(1 - (goal - before) / Math.max(1, home() - before)); if (goal / fit > 260) { focus = "heart"; grip = -1; } return; }
  if (focus === "artery") return;
  if (!pointed) {
    if (H) aimGoal.lerp(middle(), 1 - goal / before);
    return;
  }
  // Only the narrow spot catches the wheel. Any other artery opens with a double-click.
  const spot = H?.tags.find(k => k.move);
  if (spot && open < .3) {
    v.copy(spot.at).addScaledVector(w.set(...spot.move.x), U.uC.value).project(cam);
    if (Math.hypot((v.x + 1) * stage.clientWidth / 2 - x, (1 - v.y) * stage.clientHeight / 2 - y) < 55) { grab(arteryUnder(x, y, 70)); return; }
  }
  // While the wall opens the whole heart stays in the picture; after that you move toward the pointer.
  if (H && goal / fit > 235) { aimGoal.lerp(middle(), .5 * (1 - goal / before)); return; }
  // Move toward whatever is under the pointer, at the depth of the heart's middle.
  ray.setFromCamera({ x: x / stage.clientWidth * 2 - 1, y: 1 - y / stage.clientHeight * 2 }, cam);
  cam.getWorldDirection(dir);
  const mid = new T.Plane().setFromNormalAndCoplanarPoint(dir, v.copy(aimGoal).multiplyScalar(open > .5 ? 1 : 0));
  if (ray.ray.intersectPlane(mid, w)) { w.clampLength(0, 58); aimGoal.lerp(w, 1 - goal / before); }
}
stage.addEventListener("wheel", e => {
  e.preventDefault();
  const r = stage.getBoundingClientRect(), d = e.deltaMode ? e.deltaY * 30 : e.deltaY;
  zoomBy(Math.exp(clamp(d, -240, 240) * .0017), e.clientX - r.left, e.clientY - r.top);
}, { passive: false });
stage.addEventListener("dblclick", e => {
  if (e.target !== ren.domElement || !H) return;
  const r = stage.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  grab(arteryUnder(x, y));
  if (focus === "artery") goal = 105 * fit; else for (let i = 0; i < 4; i++) zoomBy(.84, x, y);
});
// The slider and the wheel are the same thing: one distance, from outside to deepest.
const depthOf = d => Math.log(home() / d) / Math.log(home() / NEAREST);
$("depth").oninput = () => { focus = "heart"; grip = -1; zoomBy(home() * (NEAREST / home()) ** (+$("depth").value) / goal); };
let pinch = 0;
stage.addEventListener("touchmove", e => {
  if (e.touches.length !== 2) { pinch = 0; return; }
  const [a, b] = e.touches, d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), r = stage.getBoundingClientRect();
  if (pinch) zoomBy(pinch / d, (a.clientX + b.clientX) / 2 - r.left, (a.clientY + b.clientY) / 2 - r.top);
  pinch = d;
}, { passive: true });
stage.addEventListener("touchend", () => pinch = 0);
function turn(x, y) { const s = new T.Spherical().setFromVector3(v.copy(cam.position).sub(orbit.target)); s.theta += x; s.phi = clamp(s.phi + y, .05, 3.09); cam.position.setFromSpherical(s).add(orbit.target); }
function goHome() {
  goal = dist = home(); aim.set(0, 0, 0); aimGoal.set(0, 0, 0); focus = "heart"; grip = -1; open = 0;
  orbit.target.set(0, 0, 0);
  const f = H ? new T.Vector3(...H.info.face) : new T.Vector3(0, .3, 1);
  cam.position.copy(f).setLength(dist);
}
const setPlaying = on => { playing = on; $("play").textContent = on ? "Pause" : "Play"; };
$("play").onclick = () => setPlaying(!playing);
$("in").onclick = () => zoomBy(.72);
$("out").onclick = () => zoomBy(1.39);
$("home").onclick = goHome;
$("speed").oninput = () => $("speedText").textContent = $("speed").value === "1" ? "real" : Math.round($("speed").value * 100) + "%";
$("speed").oninput();
stage.addEventListener("keydown", e => {
  if (e.target !== stage) return;
  const act = { ArrowLeft: () => turn(-.12, 0), ArrowRight: () => turn(.12, 0), ArrowUp: () => turn(0, -.1), ArrowDown: () => turn(0, .1),
    "+": () => zoomBy(.85), "=": () => zoomBy(.85), "-": () => zoomBy(1.18), "0": goHome, " ": () => setPlaying(!playing) }[e.key];
  if (act) { e.preventDefault(); act(); }
});

function phase() {
  if (life && !life.beating) return "The heart only shivers. It pumps no blood.";
  const b = H.blood, up = b.squeeze(t + 5) - b.squeeze(t - 5), c = b.squeeze(t);
  if (b.kick(t) > .08) return "The upper chambers squeeze and top up the lower ones.";
  if (up > .004) return "The lower chambers squeeze. Blood leaves for the body and the lungs.";
  if (up < -.012) return "The lower chambers relax and draw blood in from the upper ones.";
  return c > .6 ? "The outlet valves shut." : "The heart rests. Blood drifts in slowly.";
}
function place(ms) {
  const z = near();
  const opening = focus === "artery" ? 0 : 1 - ease(z, 235, 355);
  open += (opening - open) * (1 - Math.exp(-clamp(ms, 0, 400) / 110));
  if (Math.abs(opening - open) < .002) open = opening;
  cam.getWorldDirection(dir);
  // The cut faces you and slides in from the front of the heart to the point you are heading for.
  plane.normal.copy(dir);
  plane.constant = -dir.dot(v.copy(aim).addScaledVector(dir, -(1 - open) * 105));
  const cutting = open > .01;
  wallM.clippingPlanes = arteryM.clippingPlanes = cutting ? [plane] : [];
  U.uPlane.value.set(plane.normal.x, plane.normal.y, plane.normal.z, cutting ? plane.constant : 1e4);
  U.uOpen.value = ease(open, .1, .7);
  U.uDeep.value = open * (1 - ease(z, 118, 165));
  U.uClear.value = focus === "artery" ? 1 - ease(z, 95, 180) : 0;
  if (!H) return;
  for (const m of H.masks) m.visible = cutting;
  H.cap.visible = cutting;
  H.cap.position.copy(plane.normal).multiplyScalar(-plane.constant);
  H.cap.lookAt(v.copy(H.cap.position).add(plane.normal));
  H.wires.visible = U.uDeep.value > .01;
  const rising = H.blood.squeeze(t + 4) - H.blood.squeeze(t - 4) > .003;
  for (const k of H.valves) { k.mesh.visible = cutting; k.m.clippingPlanes = [plane]; const shut = k.inlet === rising; k.m.opacity += ((shut ? .8 : .06) - k.m.opacity) * .3; }
}
function placeTags() {
  const W = stage.clientWidth, h = stage.clientHeight, z = near(), used = [];
  for (const g of H.tags) {
    let show = g.when === "always" ? U.uDeep.value < .5 : g.when === "far" ? open < .5 && z > 300 : g.when === "surface" ? open < .15 && (z < 330 || g.cls) : g.when === "deep" ? U.uDeep.value > .4 : open > .5 && U.uDeep.value < .8;
    if (show) {
      v.copy(g.at);
      if (g.move) v.addScaledVector(w.set(...g.move.x), U.uC.value).addScaledVector(w.set(...g.move.a), U.uK.value);
      const d = plane.distanceToPoint(v);
      if (open > .5 && (d < -14 || (g.when === "deep" && d > 45))) show = false;
      if (open < .15 && g.when === "surface" && w.copy(cam.position).sub(v).normalize().dot(dir.copy(v).normalize()) < .05) show = false;
      v.project(cam);
      const x = clamp((v.x + 1) * W / 2, g.w / 2 + 6, W - g.w / 2 - 6), y = (1 - v.y) * h / 2 - (g.when === "surface" ? 18 + 40 * U.uClear.value : 0);
      if (v.z > 1 || Math.abs(v.x) > 1.02 || y < 56 || y > h - 70) show = false;
      if (show && used.some(q => Math.abs(q.x - x) < (q.w + g.w) / 2 + 4 && Math.abs(q.y - y) < 23)) show = false;
      if (show) { used.push({ x, y, w: g.w }); g.el.style.transform = `translate(${x - g.w / 2}px,${y - 11}px)`; }
    }
    g.el.style.visibility = show ? "visible" : "hidden";
  }
}
function frame(ms) {
  const real = clamp(ms, 0, 100) * (playing ? +$("speed").value : 0), g = real * (life ? life.pace(t) : 1);
  if (H) {
    if (life && playing) life.advance(real, clamp(ms, 0, 500) / 1000, t + g, x => H.blood.base(x));
    if (life) {
      [H.blood.from, H.blood.to] = life.reach(H.sick);
      H.blood.shiver = H.sick && !life.beating;
      H.blood.blocked = H.sick;
      U.uHurt.value = life.hurt; U.uShiver.value = H.blood.shiver ? 1 : 0;
    }
    U.uAttack.value = H.sick ? 1 : 0;
    H.blood.advance(t, g, open > .05, focus === "artery");
    t = wrap(t + g);
    U.uT.value = t; U.uC.value = H.blood.squeeze(t); U.uK.value = H.blood.kick(t);
    if (grip >= 0) H.blood.node(grip, aimGoal);
  }
  const k = 1 - Math.exp(-clamp(ms, 0, 400) / 110), was = v.copy(aim).clone();
  dist += (goal - dist) * k;
  aim.lerp(aimGoal, grip >= 0 ? Math.max(k, .16) : k);
  cam.position.add(aim).sub(was);
  orbit.target.copy(aim);
  orbit.update();
  cam.position.sub(aim).setLength(dist).add(aim);
  cam.updateMatrixWorld();
  place(ms);
  if (document.activeElement !== $("depth") || Math.abs(goal - dist) < 1) $("depth").value = depthOf(dist);
  if (H) { H.blood.draw(t, U.uC.value, U.uK.value, open > .05, U.uClear.value > .02, cam.position); $("now").textContent = phase(); placeTags(); }
  ren.render(scene, cam);
}

let life = null;
async function show(id, keep = false) {
  const mine = ++ticket;
  $("message").textContent = "Loading the heart…";
  try {
    const data = await fetchHeart(id);
    if (mine !== ticket) return;
    H?.drop();
    H = build(data);
    H.sick = id.endsWith("-attack");
    if (!H.sick && !keep) life = new Life(data.info, data.info.story);
    H.tags = makeTags(H);
    scene.add(H.group);
    if (!H.sick) { showCard($("card"), data.info); showReal($("realBody"), data.info); }
    if (!keep) goHome();
    $("message").textContent = "";
    stage.dataset.heart = id;
    if (embed) parent.document.dispatchEvent(new CustomEvent("heartReady", { detail: id }));
  } catch (e) {
    if (mine !== ticket) return;
    console.error(e);
    H?.drop(); H = null; life = null;
    $("card").hidden = true; $("now").textContent = ""; delete stage.dataset.heart;
    $("message").textContent = `This heart could not open: ${e.message}. Choose another heart, or build it with scripts/build_real_heart.py.`;
  }
}
// rest, work, attack or worst. The attack has its own calculated heart, because its wall and blood move differently.
async function live(mode, level) {
  if (!life?.story) return;
  life.set(mode, level);
  const id = life.info.name + (mode === "attack" || mode === "worst" ? "-attack" : "");
  if (stage.dataset.heart !== id) await show(id, true);
}
const size = () => {
  const W = stage.clientWidth, h = stage.clientHeight;
  if (!W || !h) return;
  const old = fit;
  ren.setSize(W, h, false);
  cam.aspect = W / h;
  if (embed) cam.setViewOffset(W, h, 0, h * .035, W, h); // leave room for the controls
  cam.updateProjectionMatrix();
  fit = Math.max(1, 1.02 / cam.aspect) * (embed ? 1.03 : 1);
  dist *= fit / old; goal *= fit / old;
};
new ResizeObserver(size).observe(stage);
size(); setPlaying(playing); goHome();
try {
  const r = await fetch(DIR + "index.json");
  if (!r.ok) throw Error();
  const { hearts } = await r.json();
  const wanted = new URLSearchParams(location.search).get("heart");
  const first = hearts.find(h => h.id === wanted) || hearts.find(h => h.top) || hearts[0];
  if (!first) throw Error();
  listHearts($("hearts"), hearts, first.id, show);
  show(first.id);
} catch {
  $("message").textContent = "No hearts are built yet. Run scripts/build_real_heart.py --example --patients patient001.";
}
let last = performance.now();
// Too slow for 30 pictures a second? Draw a little less sharply, step by step.
let slow = 0, counted = 0;
ren.setAnimationLoop(now => {
  const ms = now - last;
  last = now;
  frame(ms);
  if (!H || ms > 250) return; // loading, or a hidden page
  slow += ms;
  if (++counted < 24) return;
  if (slow / counted > 29 && sharp > .8) { sharp = Math.max(.8, sharp * .86); ren.setPixelRatio(sharp); size(); }
  slow = counted = 0;
});
// For the page tests: step without waiting for the screen.
window.realHeart = { show, live, get life() { return life; }, get speed() { return +$("speed").value; }, pick(n) { U.uPick.value = n || 0; }, frame, zoomBy, goHome, ren, setPlaying, get sharp() { return sharp; }, get heart() { return H; }, get t() { return t; }, set t(x) { t = x; },
  get state() { return { near: near(), open, deep: U.uDeep.value, clear: U.uClear.value, focus, squeeze: U.uC.value }; } };
