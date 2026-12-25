// The dashboard's living heart: one heart in the middle, and everything around it follows the same beat.
import { DISEASE, percent, reason } from "./real-heart-card.js";
import { bodyFigure } from "./anatomy.js";

const $ = id => document.getElementById(id);
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
const title = pid => `Patient ${+pid.slice(-3)}`;
const WHERE = { anterior: "front", anteroseptal: "front, between the chambers", inferoseptal: "underside, between the chambers", septal: "between the chambers",
  inferior: "underside", inferolateral: "underside, outer side", anterolateral: "front, outer side", lateral: "outer side" };
const INSIDE = new Set([2, 3, 8, 9, 14]);
const LEVEL = { basal: "top", mid: "middle", apical: "tip" };
const place = name => { const [a, b] = name.split(" "); return `${LEVEL[a] || a}, ${WHERE[b] || b}`; };

export function createTwin(loader) {
  const frame = $("heartFrame");
  let info = null, mode = "rest", level = 1, pid = null, picked = 0, shown = "", bodyOn = false, seen = -1;
  const heart = () => frame.contentWindow?.realHeart;
  const life = () => heart()?.life;

  bodyFigure(loader).then(() => { bodyOn = true; }).catch(() => { $("atlasBody").textContent = ""; });

  // ---- the three pictures of the monitor
  const lines = [["ecg", "#62f4a4", -.42, 1.12], ["pressure", "#ff8b7d", 0, 190], ["volume", "#7cc7ff", 0, 1]].map(([k, colour, lo, hi]) => ({ k, colour, lo, hi, c: $("wave-" + k) }));
  function waves(L) {
    const tr = L.trace, span = 1000;
    lines[2].hi = info.story.work[0].full_ml * 1.12;
    for (const { k, colour, lo, hi, c } of lines) {
      const w = c.clientWidth * devicePixelRatio | 0, h = c.clientHeight * devicePixelRatio | 0;
      if (!w || !h) continue;
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const x = c.getContext("2d"), count = Math.min(span, tr.n);
      x.clearRect(0, 0, w, h);
      x.strokeStyle = colour; x.lineWidth = 1.7 * devicePixelRatio; x.lineJoin = "round";
      x.beginPath();
      for (let i = 0; i < count; i += 2) {
        const v = tr[k][(tr.n - count + i) % tr.keep];
        x.lineTo((span - count + i) / span * (w - 5), h - 4 - (v - lo) / (hi - lo) * (h - 8));
      }
      x.stroke();
      if (count) { const v = tr[k][(tr.n - 1) % tr.keep]; x.fillStyle = "#fff"; x.beginPath(); x.arc(w - 5, h - 4 - (v - lo) / (hi - lo) * (h - 8), 2.6 * devicePixelRatio, 0, 7); x.fill(); }
    }
  }
  const put = (id, v) => { const e = $(id); if (e.textContent !== v) e.textContent = v; };
  function numbers(L) {
    const v = L.vitals;
    put("v-bpm", v.beating ? String(Math.round(v.bpm)) : "none");
    put("v-press", v.beating ? `${Math.round(v.upper)}/${Math.round(v.lower)}` : String(Math.round(v.upper)));
    put("v-flow", v.litres_min.toFixed(1));
    put("v-ef", `${Math.round(v.ef_pct)}%`);
    $("monitor").classList.toggle("alarm", !v.beating);
  }

  // ---- words that change with what is happening
  function story() {
    if (!info) return;
    const s = info.story, r = s.work[0], a = s.attack, n = x => x.toFixed(1), hard = s.work[2];
    const say = {
      rest: `The heart pumps ${n(r.litres_min)} litres a minute. Each beat pushes out ${Math.round(r.ef_pct)}% of the blood in the left chamber${r.ef_pct < 45 ? ". A healthy heart pushes out more than half" : ""}.`,
      work: `Working muscles need more blood. The heart beats faster and squeezes harder. At the hardest work here it pumps ${n(hard.litres_min)} litres a minute, up from ${n(r.litres_min)}.` + (s.reserve < .95 ? " This heart is weak, so it has less to give." : ""),
      attack: `The front artery is shut. The wall it feeds gets no blood, turns dark and stops squeezing. Each beat now pushes out ${Math.round(a.ef_pct)}% of the blood instead of ${Math.round(r.ef_pct)}%, so the heart beats faster to make up for it.`,
      worst: "The electric signal has become chaos (ventricular fibrillation). The heart only shivers, so blood stops moving. Without help within minutes, the person dies.",
    }[mode];
    put("happening", say);
    for (const b of document.querySelectorAll("[data-live]")) b.setAttribute("aria-pressed", b.dataset.live === mode);
    $("effort").hidden = mode !== "work";
    put("effortText", level < .35 ? "very light" : level < .8 ? "light" : level < 1.3 ? "medium" : level < 1.75 ? "hard" : "hardest");
    answer(); wall();
  }
  function answer() {
    const c = info.card, box = $("aiAnswer"), ai = info.story.attack.ai, after = mode === "attack";
    if (mode === "worst") {
      box.replaceChildren(el("p", "Our AI", "soft"), el("h3", "No answer"), el("p", "The AI judges how a heart squeezes. This heart no longer squeezes, so there is nothing for it to judge."),
        el("p", `At rest it said: ${DISEASE[c.top][0].toLowerCase()}, ${percent(c.probabilities[c.top])} sure.`));
      return;
    }
    const odds = after ? ai : c.probabilities, order = Object.entries(odds).sort((x, y) => y[1] - x[1]), [top, sure] = order[0];
    const bars = el("div", undefined, "odds");
    for (const [k, p] of order) {
      const m = el("meter"); Object.assign(m, { min: 0, max: 1, value: p }); m.setAttribute("aria-label", DISEASE[k][0]);
      bars.append(el("span", DISEASE[k][0]), m, el("span", percent(p), "n"));
    }
    box.replaceChildren(el("p", after ? "If this attack happened, our AI would say" : "Our AI looked at the MRI and says", "soft"),
      el("h3", DISEASE[top][0]), el("p", `${DISEASE[top][1]} · ${percent(sure)} sure`, "soft"), bars);
    if (after) box.append(el("p", `Before the attack it said: ${DISEASE[c.top][0].toLowerCase()}, ${percent(c.probabilities[c.top])} sure. The AI learned old heart attacks, not fresh ones, so this answer is only a test.`),
      ...(top === "MINF" ? [] : [el("p", "It does not name the attack here. That is a weak point of our AI.", "warn")]));
    else {
      box.append(el("p", c.doctors === c.top ? "The doctors said the same." : `The doctors said: ${DISEASE[c.doctors][0].toLowerCase()}.`));
      const ul = el("ul"); for (const r of c.reasons) ul.append(el("li", reason(r)));
      box.append(el("h4", "Why the AI said it"), ul);
    }
  }

  // ---- 16 wall areas, joined to the heart
  function readout(n) {
    const s = info.card.wall.find(q => q.id === n);
    if (!s) return "Touch an area. It lights up on the heart.";
    const hurt = (mode === "attack" || mode === "worst") && info.story.attack.areas.includes(n), f = info.card.flags;
    const how = s.thickening === null ? "movement not measured" : s.thickening < 0 ? `gets ${Math.round(-s.thickening)}% thinner in a beat` : `thickens ${Math.round(s.thickening)}% in a beat`;
    return `Area ${n} (${place(s.name)}): ${s.mm.toFixed(1)} mm thick, ${hurt ? "now gets no blood and barely moves" : how}.` +
      (hurt ? "" : f.LOW_THICKENING?.includes(n) ? " That is weaker than in healthy hearts." : f.HYPERTROPHY?.includes(n) ? " That is thicker than in healthy hearts." : "") + (INSIDE.has(n) ? " It is inside the heart: zoom in to see it." : "");
  }
  function pick(n) { picked = n; heart()?.pick(n); put("wallText", readout(n)); for (const p of $("wallMap").querySelectorAll("path")) p.classList.toggle("on", +p.dataset.area === n); }
  function wall() {
    const box = $("wallMap"), f = info.card.flags, dark = mode === "attack" || mode === "worst" ? info.story.attack.areas : [], NS = "http://www.w3.org/2000/svg";
    box.replaceChildren();
    const ring = (ids, r0, r1, from) => ids.forEach((id, i) => {
      const step = 360 / ids.length, a = (from - (i + 1) * step) * Math.PI / 180, b = a + step * Math.PI / 180, xy = (r, t) => `${(r * Math.cos(t)).toFixed(1)} ${(r * Math.sin(t)).toFixed(1)}`;
      const p = document.createElementNS(NS, "path"), t = document.createElementNS(NS, "text"), m = (a + b) / 2, r = (r0 + r1) / 2;
      p.setAttribute("d", `M${xy(r1, a)}A${r1} ${r1} 0 0 1 ${xy(r1, b)}L${xy(r0, b)}A${r0} ${r0} 0 0 0 ${xy(r0, a)}Z`);
      p.setAttribute("fill", dark.includes(id) ? "#3a2f52" : f.LOW_THICKENING?.includes(id) ? "#6f78c4" : f.HYPERTROPHY?.includes(id) ? "#c98a2b" : "#b9675c");
      p.dataset.area = id; p.setAttribute("tabindex", "0"); p.setAttribute("role", "button"); p.setAttribute("aria-label", readout(id));
      p.onpointerenter = p.onfocus = p.onclick = () => pick(id);
      t.setAttribute("x", (r * Math.cos(m)).toFixed(1)); t.setAttribute("y", (r * Math.sin(m) + 3.5).toFixed(1)); t.textContent = id;
      box.append(p, t);
    });
    // Seen as in the MRI: front at the top, the wall between the chambers on the left (AHA 2002).
    ring([1, 2, 3, 4, 5, 6], 74, 108, -60); ring([7, 8, 9, 10, 11, 12], 42, 74, -60); ring([13, 14, 15, 16], 12, 42, -45);
    box.onpointerleave = () => pick(0);
    const keys = [["#b9675c", "moves normally"]];
    if (f.LOW_THICKENING?.length) keys.push(["#6f78c4", "weak"]);
    if (f.HYPERTROPHY?.length) keys.push(["#c98a2b", "too thick"]);
    if (dark.length) keys.push(["#3a2f52", "no blood"]);
    $("wallKey").replaceChildren(...keys.map(([c, w]) => { const s = el("span", w), i = el("i"); i.style.background = c; s.prepend(i); return s; }));
    pick(picked);
  }
  let scores = null;
  fetch("bundles/real_heart/scores.json").then(r => r.json()).then(s => { scores = s; quality(); }).catch(() => {});
  function quality() {
    if (!scores || !pid) return;
    const s = scores, pc = x => (x * 100).toFixed(1) + "%", own = s.outlines.each[pid];
    $("aiScores").replaceChildren(...[
      ["Draws the heart on the MRI", pc(s.outlines.mean), `Match with the experts' drawing, 100 patients.${own ? ` This patient: ${pc(own)}.` : ""}`],
      ["Names the disease", `${s.diagnosis.correct} of ${s.diagnosis.patients}`, "Patients it had not trained on. The five here were all right, so they look better than usual."],
      ["Reads an ECG", s.ecg.macro_auc.toFixed(3), "Score from 0.5 (guessing) to 1 (perfect). Extra pretraining gave no measurable gain."],
    ].map(([a, b, c]) => { const d = el("div"); d.append(el("span", a), el("b", b), el("small", c)); return d; }));
  }

  async function set(next, x = level) {
    if (!info) return;
    mode = next; level = x;
    story();
    $("anatomy").dataset.mode = mode;
    await heart().live(mode, level);
    if (picked) heart().pick(picked);
  }
  for (const b of document.querySelectorAll("[data-live]")) b.onclick = () => set(b.dataset.live);
  $("effortLevel").oninput = () => set("work", +$("effortLevel").value);

  document.addEventListener("heartReady", e => {
    if (e.detail.replace("-attack", "") !== pid) return;
    const h = heart();
    if (!e.detail.endsWith("-attack")) info = h.heart.info;
    $("sceneStatus").hidden = true;
    if (!info.story) { put("happening", "This heart has no simulation yet. Run scripts/build_real_heart.py for it."); info = null; return; }
    story(); quality();
  });
  const wait = () => new Promise(ok => { const look = () => heart() ? ok(heart()) : setTimeout(look, 60); look(); });

  return {
    get beat() { return mode === "rest" && info && heart() ? { t: heart().t, clock: info.ventClock } : null; },
    get speed() { return heart()?.speed ?? .5; },
    async load(next) {
      pid = next; info = null; mode = "rest"; picked = 0; seen = -1;
      $("twinPanels").hidden = !pid; $("happening").textContent = ""; $("aiAnswer").replaceChildren(); $("anatomy").dataset.mode = mode;
      if (!pid) { $("sceneStatus").hidden = false; $("sceneStatus").textContent = "No heart loaded."; return; }
      put("heartTitle", `${title(pid)}’s heart`);
      $("sceneStatus").hidden = false; $("sceneStatus").textContent = "Loading the heart…";
      if (!frame.src) frame.src = `real-heart.html?embed&heart=${pid}`;
      else { const h = await wait(); if (pid === next) h.show(pid); }
    },
    tick() {
      const L = life();
      if (!info || !L?.story) return;
      if (L.trace.n !== seen) { seen = L.trace.n; waves(L); numbers(L); }
      if (bodyOn) {
        const h = heart(), u = ((h.t - info.ventClock - 40) / 900 % 1 + 1) % 1, moving = L.beating;
        $("atlasBody").style.setProperty("--wave", (moving ? u * 92 : -20) + "%");
        $("atlasBody").style.setProperty("--return", (moving ? (1 - u) * 92 : -20) + "%");
        $("atlasBody").classList.toggle("still", !moving);
      }
    },
  };
}
