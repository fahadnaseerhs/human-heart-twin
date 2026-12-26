// Disease names, measurement names and places in the wall, in plain words. Ported from the old page
// (viewer/real-heart-card.js and viewer/twin.js), with the medical word kept beside the plain one.

export const DISEASE: Record<string, [plain: string, medical: string]> = {
  NOR: ["Healthy heart", "normal"],
  DCM: ["Weak, stretched heart", "dilated cardiomyopathy"],
  HCM: ["Thick heart muscle", "hypertrophic cardiomyopathy"],
  MINF: ["Old heart attack", "previous infarction"],
  ARV: ["Right side problem", "abnormal right ventricle"],
};

/** The real patient whose heart shows each disease. The numbers appear only in the project report. */
export const CASES = [
  ["patient061", "NOR"], ["patient001", "DCM"], ["patient021", "HCM"], ["patient041", "MINF"], ["patient081", "ARV"],
] as const;
export const HEALTHY_CASE = "patient061";
/** The page opens on a diseased heart. */
export const FIRST_CASE = "patient001";

/** One plain sentence on what each answer means. */
export const MEANING: Record<string, string> = {
  NOR: "Its size and squeeze look like those of healthy hearts.",
  DCM: "The main pumping chamber is stretched and squeezes weakly.",
  HCM: "The heart muscle is thicker than in healthy hearts.",
  MINF: "Part of the heart wall moves poorly, as it does after an old heart attack.",
  ARV: "The right side, which sends blood to the lungs, is too large or pumps weakly.",
};

export const disease = (group: string) => DISEASE[group]?.[0] ?? group;

const REASON: Record<string, [string, string]> = {
  lv_edvi: ["Size of the full left chamber", " mL per m² of body"],
  lv_esvi: ["Size of the squeezed left chamber", " mL per m² of body"],
  lv_ef_pct: ["Blood the left side pumps out", "%"],
  rv_edvi: ["Size of the full right chamber", " mL per m² of body"],
  rv_esvi: ["Size of the squeezed right chamber", " mL per m² of body"],
  rv_ef_pct: ["Blood the right side pumps out", "%"],
  lvmi: ["Weight of the left muscle", " g per m² of body"],
  rv_lv_edv_ratio: ["Right chamber size against the left", " to 1"],
  myo_lv_edv_ratio: ["Left muscle size against the left chamber", " to 1"],
  wt_ed_max: ["Thickest wall area", " mm"],
  wt_ed_mean: ["Average wall thickness", " mm"],
  wt_ed_std: ["How uneven the wall is", " mm"],
  thickening_mean: ["Average wall thickening in a beat", "%"],
  thickening_min: ["Wall area that thickens least", "%"],
  thickening_std: ["How uneven the thickening is", "%"],
  height_cm: ["Height", " cm"],
  weight_kg: ["Weight", " kg"],
  bsa_m2: ["Body size", " m²"],
};

/** A model's chance, never written as certain either way. */
export const percent = (p: number) => (p >= 0.995 ? ">99%" : p < 0.005 ? "<1%" : `${Math.round(p * 100)}%`);

export const reason = (r: { feature: string; label: string; value: number }) => {
  const [words, unit] = REASON[r.feature] ?? [r.label, ""];
  const x = Math.round(r.value * 10) / 10;
  return `${words}: ${r.feature === "thickening_min" && x < 0 ? `gets ${-x}% thinner instead` : x + unit}`;
};

const SIDE: Record<string, string> = {
  anterior: "front",
  anteroseptal: "front, between the chambers",
  inferoseptal: "underside, between the chambers",
  septal: "between the chambers",
  inferior: "underside",
  inferolateral: "underside, outer side",
  anterolateral: "front, outer side",
  lateral: "outer side",
};
const LEVEL: Record<string, string> = { basal: "top", mid: "middle", apical: "tip" };

/** "basal anteroseptal" to "top, front, between the chambers". */
export const place = (name: string) => {
  const [level = "", side = ""] = name.split(" ");
  return `${LEVEL[level] ?? level}, ${SIDE[side] ?? side}`;
};
