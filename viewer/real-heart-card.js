// The patient list, the saved machine-learning result in plain words, and what is real.
export const DISEASE = {
  NOR: ["Healthy heart", "normal"],
  DCM: ["Weak, stretched heart", "dilated cardiomyopathy"],
  HCM: ["Thick heart muscle", "hypertrophic cardiomyopathy"],
  MINF: ["Old heart attack", "previous infarction"],
  ARV: ["Right side problem", "abnormal right ventricle"],
};
const REASON = {
  lv_edvi: ["Size of the full left chamber", " mL per m² of body"], lv_esvi: ["Size of the squeezed left chamber", " mL per m² of body"],
  lv_ef_pct: ["Blood the left side pumps out", "%"], rv_edvi: ["Size of the full right chamber", " mL per m² of body"],
  rv_esvi: ["Size of the squeezed right chamber", " mL per m² of body"], rv_ef_pct: ["Blood the right side pumps out", "%"],
  lvmi: ["Weight of the left muscle", " g per m² of body"], rv_lv_edv_ratio: ["Right chamber size against the left", " to 1"],
  myo_lv_edv_ratio: ["Left muscle size against the left chamber", " to 1"], wt_ed_max: ["Thickest wall area", " mm"], wt_ed_mean: ["Average wall thickness", " mm"],
  wt_ed_std: ["How uneven the wall is", " mm"], thickening_mean: ["Average wall thickening in a beat", "%"], thickening_min: ["Wall area that thickens least", "%"],
  thickening_std: ["How uneven the thickening is", "%"], height_cm: ["Height", " cm"], weight_kg: ["Weight", " kg"], bsa_m2: ["Body size", " m²"],
};
export const percent = p => p > .995 && p < 1 ? ">99%" : p > 0 && p < .005 ? "<1%" : `${Math.round(p * 100)}%`;
export const reason = r => {
  const [words, unit] = REASON[r.feature] || [r.label, ""], x = Math.round(r.value * 10) / 10;
  return `${words}: ${r.feature === "thickening_min" && x < 0 ? `gets ${-x}% thinner instead` : x + unit}`;
};
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
const ml = x => `${Math.round(x)} mL`;
const title = id => id === "example" ? "Example heart (CT scan)" : `Patient ${+id.slice(-3)}`;

export function listHearts(box, hearts, first, choose) {
  for (const h of hearts) {
    const label = el("label"), radio = el("input");
    Object.assign(radio, { type: "radio", name: "heart", value: h.id, checked: h.id === first });
    radio.onchange = () => choose(h.id);
    label.append(radio, el("span", title(h.id)));
    box.append(label);
  }
}

// The one place on the heart that the AI's answer points at.
export function finding(info, get) {
  const c = info.card;
  if (!c) return null;
  const m = c.measured, middle = k => {
    const kind = get("heart_k"), p = get("heart_p");
    let s = 0; const o = [0, 0, 0];
    for (let i = 0; i < kind.length / 3; i++) { const w = kind[i * 3 + k]; if (w > .5) { s++; for (let a = 0; a < 3; a++) o[a] += p[i * 3 + a]; } }
    return s ? o.map(x => x / s) : info.chambers["Left ventricle"];
  };
  return {
    DCM: { text: `Stretched: holds ${ml(m.lv_edv_ml)}`, at: info.chambers["Left ventricle"].map((x, i) => x * .55 + info.apex[i] * .45) },
    HCM: { text: `Thick wall: up to ${Math.max(...c.wall.map(s => s.mm)).toFixed(1)} mm`, at: middle(2) },
    MINF: { text: "This wall barely squeezes", at: middle(1) },
    ARV: { text: `Weak right side: pumps out ${Math.round(m.rv_ef_pct)}%`, at: info.chambers["Right ventricle"].map((x, i) => x * .8 + info.apex[i] * .2) },
  }[c.top] || null;
}

export function showCard(box, info) {
  box.replaceChildren();
  box.hidden = false;
  const c = info.card;
  if (!c) {
    const [before, tight] = info.arteries.width;
    box.append(el("h2", "A healthy person's heart"),
      el("p", "There is no machine-learning result for this heart. It comes from a CT scan, so its upper chambers are real too."),
      el("p", `One artery has a real narrowing from another person's scan: ${tight.toFixed(1)} mm wide, where ${before.toFixed(1)} mm is normal for that spot. At rest we estimate the muscle still gets enough blood.`));
    return;
  }
  const m = c.measured, [name, medical] = DISEASE[c.top], sure = c.probabilities[c.top];
  box.append(el("p", "The machine learning says", "quiet"), el("h2", name), el("p", `${medical} · ${percent(sure)} sure`, "quiet"));
  if (c.lowConfidence || sure < .75) box.append(el("p", "It is not very sure. Look at the second answer too."));
  const odds = el("div", undefined, "odds");
  for (const [k, p] of Object.entries(c.probabilities).sort((a, b) => b[1] - a[1])) {
    const bar = el("meter");
    Object.assign(bar, { min: 0, max: 1, value: p });
    bar.setAttribute("aria-label", DISEASE[k][0]);
    odds.append(el("span", DISEASE[k][0]), bar, el("span", percent(p), "n"));
  }
  box.append(odds, el("p", c.doctors === c.top ? "The doctors' label is the same." : `The doctors' label is different: ${DISEASE[c.doctors][0].toLowerCase()}.`));

  box.append(el("h3", "Main reasons"));
  const why = el("ul");
  for (const r of c.reasons) why.append(el("li", reason(r)));
  box.append(why, el("h3", "Measured from the MRI"));
  const list = el("dl");
  for (const [k, x] of [["Left chamber, full", ml(m.lv_edv_ml)], ["Left chamber, squeezed", ml(m.lv_esv_ml)], ["Left side pumps out", `${Math.round(m.lv_ef_pct)}%`],
    ["Right chamber, full", ml(m.rv_edv_ml)], ["Right chamber, squeezed", ml(m.rv_esv_ml)], ["Right side pumps out", `${Math.round(m.rv_ef_pct)}%`]]) list.append(el("dt", k), el("dd", x));
  box.append(list);

  const marks = [["LOW_THICKENING", "#6f78c4", "walls that thicken too little"], ["HYPERTROPHY", "#c98a2b", "walls that are too thick"]].filter(([k]) => c.flags[k]?.length);
  if (marks.length) {
    box.append(el("h3", "Marked on the heart"));
    for (const [k, colour, words] of marks) {
      const p = el("p"), key = el("span", undefined, "key");
      key.style.background = colour;
      p.append(key, `${c.flags[k].length} of 16 areas: ${words}`);
      box.append(p);
    }
  }
  if (c.usualArtery) box.append(el("p", `Most of the weak areas are usually fed by the ${c.usualArtery}. This MRI does not show arteries, so we cannot say if it is blocked.`));
  const gap = Math.abs(m.lv_sv_ml - m.rv_sv_ml);
  if (gap > .15 * Math.max(m.lv_sv_ml, m.rv_sv_ml)) box.append(el("p", `The left side pumps ${ml(m.lv_sv_ml)} per beat and the right ${ml(m.rv_sv_ml)}. In a real body they must match over time. This may be an outlining error or a leaking valve.`));
  for (const q of c.scanWarnings) box.append(el("p", /STEP/.test(q) ? "Scan warning: the measured volume jumps between some pictures, so the beat was smoothed." : /ED_SHIFT/.test(q) ? "Scan warning: the fullest moment was found in a different picture than the one the dataset names." : `Scan warning: ${q}`, "quiet"));
  box.append(el("p", "Research result, not a medical diagnosis. The AI had not trained on this patient. Over 100 training-set patients it was right 89 times; the five shown here were all right, so they look better than it really is.", "quiet"));
}

export function showReal(box, info) {
  box.replaceChildren();
  const c = info.checks, patient = !!info.card;
  const rows = patient ? [
    ["Lower chambers and left wall", "This patient's MRI, outlined by our AI. Wall thickness is within " + c.wall.mean_abs_mm.toFixed(1) + " mm of the measured value on average."],
    ["How they move", "The full and the squeezed shape are measured. The moments between follow the measured left volume. The speed, 67 beats a minute, is assumed."],
    ["Tip and top of the lower chambers", "Partly guessed. MRI slices are 5 to 10 mm apart."],
    ["Upper chambers, valves, right wall (paler)", "Borrowed from a healthy person's CT and stretched to fit."],
    ["Arteries", "Borrowed from another person. The MRI does not show them, so no narrowing is drawn."],
    ["Electric signal and wires", "Typical timing and paths. This patient has no ECG here."],
  ] : [
    ["Heart shape, walls, chambers", "One healthy person's CT scan."],
    ["Beat", `Calculated. The right chamber holds ${Math.round(c.rv_full_ml)} mL here, but the published value is ${c.published.rv_full_ml} mL. We have not explained the difference.`],
    ["Arteries and narrowing", "A real scan of another person, bent to fit this heart."],
    ["Electric signal and wires", "Calculated. A CT scan cannot show the wires."],
  ];
  rows.push(["Blood in the chambers", "Calculated from how the walls move, not measured. Swirls are missing. Each dot is a fixed share of the blood; a few are moved now and then to keep the amounts right."],
    ["Blood in the heart's arteries", "Drawn from typical flow. Not measured."],
    ["Ends of the big pipes", "Drawn longer by us. The scan stops just above the heart."],
    ["Blue blood", "Real blood is never blue. The colour marks blood going to the lungs."]);
  const table = el("table");
  for (const r of rows) { const tr = el("tr"); tr.append(...r.map(x => el("td", x))); table.append(tr); }
  box.append(table, el("p", "Heart: Rodero et al., Zenodo 4590294. Wiring: Riebel et al., Zenodo 14699735. Arteries: Bransby and Paulsen, ImageCAS-X, Zenodo 23894668. All CC BY 4.0, changed. MRI: ACDC dataset.", "quiet"));
}
