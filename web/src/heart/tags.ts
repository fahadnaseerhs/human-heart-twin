// The small words that point at parts of the heart, and the one place the AI's answer points at.
import * as T from "three";
import type { HeartInfo, Vec3 } from "../data/types";
import type { Arrays } from "./arrays";
import { clamp, isAttack } from "./life";
import type { Uniforms } from "./materials";
import type { HeartModel } from "./model";

type When = "always" | "far" | "surface" | "inside" | "deep";
interface Tag {
  el: HTMLElement;
  at: T.Vector3;
  when: When;
  width: number;
  /** Stays visible up close, unlike the other names on the surface. */
  finding: boolean;
  /** Moves with the wall. */
  move?: { x: Vec3; a: Vec3 };
}
export interface View {
  cam: T.Camera;
  plane: T.Plane;
  near: number;
  open: number;
  width: number;
  height: number;
}
const PIPE_WORDS: Record<string, string> = {
  Aorta: "Aorta: out to the body",
  "Lung artery": "Lung artery: out to the lungs",
  "Upper body vein": "In from the upper body",
  "Lower body vein": "In from the lower body",
};

/** Where the AI's answer points on the heart, with the measured number behind it. */
export function finding(info: HeartInfo, arrays: Arrays): { text: string; at: Vec3 } | null {
  const { card, chambers, apex } = info, m = card.measured;
  const towardsTip = (from: Vec3, share: number) => from.map((x, i) => x * (1 - share) + apex[i]! * share) as Vec3;
  const middle = (mark: 1 | 2): Vec3 => {
    const kind = arrays.get("heart_k", "<f4"), p = arrays.get("heart_p", "<f4"), sum: Vec3 = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < kind.length; i += 3) if (kind[i + mark]! > 0.5) {
      n++;
      for (let a = 0; a < 3; a++) sum[a]! += p[i + a]!;
    }
    return n ? (sum.map((x) => x / n) as Vec3) : chambers["Left ventricle"]!;
  };
  switch (card.top) {
    case "DCM": return { text: `Stretched: holds ${Math.round(m.lv_edv_ml)} mL`, at: towardsTip(chambers["Left ventricle"]!, 0.45) };
    // In the attack file the third mark is the starved wall, not the thick one.
    case "HCM": return isAttack(info) ? null : { text: `Thick wall: up to ${Math.max(...card.wall.map((s) => s.mm)).toFixed(1)} mm`, at: middle(2) };
    case "MINF": return { text: "This wall barely squeezes", at: middle(1) };
    case "ARV": return { text: `Weak right side: pumps out ${Math.round(m.rv_ef_pct)}%`, at: towardsTip(chambers["Right ventricle"]!, 0.2) };
    default: return null;
  }
}

export class Tags {
  private readonly tags: Tag[] = [];
  private readonly layer: HTMLElement;
  /** The blocked spot, which catches the wheel. */
  readonly spot: Tag | undefined;

  constructor(el: HTMLElement, h: HeartModel) {
    this.layer = document.createElement("div");
    this.layer.className = "heart-tags";
    const { info } = h;
    const found = finding(info, h.arrays);
    if (found) this.add(found.text, found.at, "always", "find");
    for (const q of h.pipes) {
      const words = PIPE_WORDS[q.name];
      if (words) this.add(words, q.curve.getPoint(0.8).toArray(), "far", q.blue ? "blue" : "red");
    }
    if (isAttack(info)) this.spot = this.add("Blocked here", info.arteries.clot.at, "surface", "find", info.arteries.clot);
    const lung = h.pipes.find((q) => q.name.includes("lung vein"));
    if (lung) this.add("In from the lungs", lung.curve.getPoint(0.9).toArray(), "far", "red");
    for (const [k, p] of Object.entries(info.wires)) this.add(k, p, "deep", "wire");
    for (const [k, p] of Object.entries(info.chambers)) this.add(k, p, "inside");
    for (const [k, p] of Object.entries(info.arteries.names)) this.add(k, p, "surface");
    el.append(this.layer);
    for (const g of this.tags) g.width = g.el.offsetWidth;
  }
  private add(text: string, at: Vec3, when: When, look = "", move?: Tag["move"]) {
    const el = document.createElement("span");
    el.className = `heart-tag ${look}`.trim();
    el.textContent = text;
    el.style.visibility = "hidden";
    this.layer.append(el);
    const tag: Tag = { el, at: new T.Vector3(...at), when, width: 0, finding: look === "find", move };
    this.tags.push(tag);
    return tag;
  }

  place({ cam, plane, near, open, width: W, height: H }: View, U: Uniforms) {
    const v = new T.Vector3(), w = new T.Vector3(), d = new T.Vector3(), deep = U.uDeep.value;
    const used: { x: number; y: number; w: number }[] = [];
    const wanted: Record<When, (g: Tag) => boolean> = {
      always: () => deep < 0.5,
      far: () => open < 0.5 && near > 300,
      surface: (g) => open < 0.15 && (near < 330 || g.finding),
      inside: () => open > 0.5 && deep < 0.8,
      deep: () => deep > 0.4,
    };
    for (const g of this.tags) {
      let show = wanted[g.when](g);
      if (show) {
        g.width ||= g.el.offsetWidth;
        v.copy(g.at);
        if (g.move) v.addScaledVector(w.set(...g.move.x), U.uC.value).addScaledVector(w.set(...g.move.a), U.uK.value);
        const off = plane.distanceToPoint(v);
        if (open > 0.5 && (off < -14 || (g.when === "deep" && off > 45))) show = false;
        // Names on the far side of an uncut heart stay hidden.
        if (open < 0.15 && g.when === "surface" && w.copy(cam.position).sub(v).normalize().dot(d.copy(v).normalize()) < 0.05) show = false;
        v.project(cam);
        const x = clamp(((v.x + 1) * W) / 2, g.width / 2 + 6, W - g.width / 2 - 6);
        const y = ((1 - v.y) * H) / 2 - (g.when === "surface" ? 18 + 40 * U.uClear.value : 0);
        if (v.z > 1 || Math.abs(v.x) > 1.02 || y < 56 || y > H - 70) show = false;
        if (used.some((q) => Math.abs(q.x - x) < (q.w + g.width) / 2 + 4 && Math.abs(q.y - y) < 23)) show = false;
        if (show) {
          used.push({ x, y, w: g.width });
          g.el.style.transform = `translate(${x - g.width / 2}px,${y - 11}px)`;
        }
      }
      g.el.style.visibility = show ? "visible" : "hidden";
    }
  }
  dispose() {
    this.layer.remove();
  }
}
