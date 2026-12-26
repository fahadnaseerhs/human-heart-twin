// Where you are. Zoom distance alone decides what can be seen; there are no view modes.
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { clamp, ease } from "./life";
import type { HeartModel } from "./model";
import type { Tags } from "./tags";

const HOME = 400;
const NEAREST = 45;
/** Just near enough for the wall to be fully open. */
const INSIDE = 232;
interface Shown {
  model: HeartModel;
  tags: Tags;
}

/** Shared by hearts that turn and zoom together. The one touched last leads. */
export interface Pair {
  lead: Eye | null;
}

export class Eye {
  readonly cam = new T.PerspectiveCamera(30, 1, 2, 1500);
  /** 0 is the whole heart, 1 is cut open. */
  open = 0;
  focus: "heart" | "artery" = "heart";
  shown: Shown | null = null;
  /** Squeeze now, so the pointer finds a moving spot. */
  squeeze = 0;
  private readonly el: HTMLElement;
  private readonly orbit: OrbitControls;
  private readonly listeners = new AbortController();
  private readonly onZoomedOut: () => void;
  private readonly aim = new T.Vector3();
  private readonly aimGoal = new T.Vector3();
  private fit = 1;
  private dist = HOME;
  private goal = HOME;
  private grip = -1;
  private readonly v = new T.Vector3();
  private readonly w = new T.Vector3();
  private readonly dir = new T.Vector3();

  /** `pageScrolls`: a plain wheel or an upward swipe belongs to the page; Ctrl and the wheel, or a pinch, zooms. */
  constructor(el: HTMLElement, canvas: HTMLCanvasElement, onZoomedOut: () => void, private readonly pageScrolls = false, private readonly pair: Pair = { lead: null }) {
    this.el = el;
    this.onZoomedOut = onZoomedOut;
    this.orbit = new OrbitControls(this.cam, canvas);
    Object.assign(this.orbit, { enableDamping: true, enableZoom: false, enablePan: false });
    if (pageScrolls) {
      canvas.style.touchAction = "pan-y"; // the controls had set "none"
      this.cam.fov = 38; // room for the whole opened heart, which is the start view there
    }
    this.listen(canvas);
    this.goHome();
  }
  /** Distance on a screen of normal shape: 400 outside, 45 deepest. */
  get near() {
    return this.dist / this.fit;
  }
  /** 0 outside, 1 deepest. */
  get depth() {
    return Math.log(this.home / this.dist) / Math.log(this.home / NEAREST);
  }
  get clear() {
    return this.focus === "artery" ? 1 - ease(this.near, 95, 180) : 0;
  }
  get deep() {
    return this.open * (1 - ease(this.near, 118, 165));
  }
  private get home() {
    return HOME * this.fit;
  }

  /** How far the eye has turned from this heart's own front, in radians: around, and over. */
  get turned(): readonly [around: number, over: number] {
    const now = new T.Spherical().setFromVector3(this.cam.position.clone().sub(this.orbit.target)), front = this.front();
    return [now.theta - front.theta, now.phi - front.phi];
  }
  private front() {
    return new T.Spherical().setFromVector3(new T.Vector3(...(this.shown?.model.info.face ?? [0, 0.3, 1])));
  }
  /** Hearts lie differently in each chest, so the turn from the heart's own front is copied, not the place in the room. */
  private followLead() {
    const { lead } = this.pair;
    if (!lead || lead === this || !this.shown || !lead.shown) return;
    const zoom = lead.goal / lead.fit / (this.goal / this.fit);
    if (Math.abs(zoom - 1) > 1e-3 && !(zoom > 1 && this.goal >= this.home - 1)) this.zoomBy(zoom);
    const [around, over] = lead.turned, front = this.front();
    front.set(this.dist, clamp(front.phi + over, 0.05, 3.09), front.theta + around);
    this.cam.position.setFromSpherical(front).add(this.orbit.target);
  }

  private listen(canvas: HTMLCanvasElement) {
    const { el } = this, { signal } = this.listeners;
    for (const touch of ["pointerdown", "touchstart", "keydown", "wheel"] as const)
      el.addEventListener(touch, () => { this.pair.lead = this; }, { signal, capture: true, passive: true });
    const place = (x: number, y: number) => {
      const r = el.getBoundingClientRect();
      return [x - r.left, y - r.top] as const;
    };
    el.addEventListener("wheel", (e) => {
      if (this.pageScrolls && !e.ctrlKey) return;
      e.preventDefault();
      const d = e.deltaMode ? e.deltaY * 30 : e.deltaY;
      this.zoomBy(Math.exp(clamp(d, -240, 240) * 0.0017), ...place(e.clientX, e.clientY));
    }, { passive: false, signal });
    canvas.addEventListener("dblclick", (e) => {
      if (!this.shown) return;
      const [x, y] = place(e.clientX, e.clientY);
      this.grab(this.arteryUnder(x, y));
      if (this.focus === "artery") this.goal = 105 * this.fit;
      else for (let i = 0; i < 4; i++) this.zoomBy(0.84, x, y);
    }, { signal });
    let pinch = 0;
    el.addEventListener("touchmove", (e) => {
      const [a, b] = e.touches;
      if (!a || !b || e.touches.length !== 2) { pinch = 0; return; }
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (pinch) this.zoomBy(pinch / d, ...place((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2));
      pinch = d;
    }, { passive: true, signal });
    el.addEventListener("touchend", () => { pinch = 0; }, { signal });
    el.addEventListener("keydown", (e) => {
      if (e.target !== el || e.ctrlKey || e.metaKey || e.altKey) return;
      const act = {
        ArrowLeft: () => this.turn(-0.12, 0), ArrowRight: () => this.turn(0.12, 0),
        ArrowUp: () => this.turn(0, -0.1), ArrowDown: () => this.turn(0, 0.1),
        "+": () => this.zoomBy(0.85), "=": () => this.zoomBy(0.85), "-": () => this.zoomBy(1.18), "0": () => this.goHome(),
      }[e.key];
      if (act) { e.preventDefault(); act(); }
    }, { signal });
  }

  private turn(x: number, y: number) {
    const s = new T.Spherical().setFromVector3(this.v.copy(this.cam.position).sub(this.orbit.target));
    s.theta += x;
    s.phi = clamp(s.phi + y, 0.05, 3.09);
    this.cam.position.setFromSpherical(s).add(this.orbit.target);
  }
  goHome() {
    this.pair.lead = null;
    this.goal = this.dist = this.home;
    this.aim.set(0, 0, 0);
    this.aimGoal.set(0, 0, 0);
    this.orbit.target.set(0, 0, 0);
    this.letGo();
    this.open = 0;
    this.cam.position.set(...(this.shown?.model.info.face ?? [0, 0.3, 1])).setLength(this.dist);
  }
  /** From the start view, forward until the wall is fully open and both lower chambers show. */
  goInside() {
    this.goHome();
    this.zoomBy(INSIDE / HOME);
  }
  private letGo() {
    this.focus = "heart";
    this.grip = -1;
  }
  private grab(node: number) {
    if (node >= 0) { this.focus = "artery"; this.grip = node; }
  }
  private toScreen(p: T.Vector3) {
    p.project(this.cam);
    return [((p.x + 1) * this.el.clientWidth) / 2, ((1 - p.y) * this.el.clientHeight) / 2] as const;
  }
  private arteryUnder(x: number, y: number, within = 16) {
    if (!this.shown || this.open > 0.3) return -1;
    const { blood } = this.shown.model, { v, w, dir } = this;
    let best = -1, score = within;
    for (let i = 0; i < blood.nodes; i++) {
      blood.node(i, v);
      if (w.copy(this.cam.position).sub(v).normalize().dot(dir.copy(v).normalize()) < 0.1) continue;
      const [sx, sy] = this.toScreen(v), d = Math.hypot(sx - x, sy - y);
      if (d < score) { score = d; best = i; }
    }
    return best;
  }

  zoomBy(factor: number, x?: number, y?: number) {
    const before = this.goal, { v, w, dir, aimGoal } = this;
    // Zooming out from the very start: leave the heart.
    if (factor > 1 && before >= this.home - 1 && this.dist >= this.home * 0.985) { this.onZoomedOut(); return; }
    this.goal = clamp(this.goal * factor, NEAREST, this.home);
    if (this.goal >= this.home - 1) { aimGoal.set(0, 0, 0); this.letGo(); return; }
    if (factor > 1) {
      aimGoal.multiplyScalar(1 - (this.goal - before) / Math.max(1, this.home - before));
      if (this.goal / this.fit > 260) this.letGo();
      return;
    }
    if (this.focus === "artery" || !this.shown) return;
    const { chambers } = this.shown.model.info;
    const middle = () => w.set(...chambers["Left ventricle"]!).add(v.set(...chambers["Right ventricle"]!)).multiplyScalar(0.5);
    if (x === undefined || y === undefined) { aimGoal.lerp(middle(), 1 - this.goal / before); return; }
    // Only the blocked spot catches the wheel. Any other artery opens with a double-click.
    const { spot } = this.shown.tags;
    if (spot?.move && this.open < 0.3) {
      const [sx, sy] = this.toScreen(v.copy(spot.at).addScaledVector(w.set(...spot.move.x), this.squeeze));
      if (Math.hypot(sx - x, sy - y) < 55) { this.grab(this.arteryUnder(x, y, 70)); return; }
    }
    // While the wall opens the whole heart stays in the picture; after that you move toward the pointer.
    if (this.goal / this.fit > 235) { aimGoal.lerp(middle(), 0.5 * (1 - this.goal / before)); return; }
    // Move toward whatever is under the pointer, at the depth of the heart's middle.
    const ray = new T.Raycaster();
    ray.setFromCamera(new T.Vector2((x / this.el.clientWidth) * 2 - 1, 1 - (y / this.el.clientHeight) * 2), this.cam);
    this.cam.getWorldDirection(dir);
    const mid = new T.Plane().setFromNormalAndCoplanarPoint(dir, v.copy(aimGoal).multiplyScalar(this.open > 0.5 ? 1 : 0));
    if (ray.ray.intersectPlane(mid, w)) { w.clampLength(0, 58); aimGoal.lerp(w, 1 - this.goal / before); }
  }

  /** Moves the eye by `ms` of screen time and slides the cut to match. */
  move(ms: number, plane: T.Plane) {
    const { cam, aim, orbit, dir } = this, k = 1 - Math.exp(-clamp(ms, 0, 400) / 110);
    if (this.grip >= 0 && this.shown) this.shown.model.blood.node(this.grip, this.aimGoal);
    this.followLead();
    const was = this.v.copy(aim).clone();
    this.dist += (this.goal - this.dist) * k;
    aim.lerp(this.aimGoal, this.grip >= 0 ? Math.max(k, 0.16) : k);
    // Arrive, instead of creeping closer for ever.
    if (Math.abs(this.goal - this.dist) < 0.02) this.dist = this.goal;
    if (aim.distanceToSquared(this.aimGoal) < 1e-4) aim.copy(this.aimGoal);
    cam.position.add(aim).sub(was);
    orbit.target.copy(aim);
    orbit.update();
    cam.position.sub(aim).setLength(this.dist).add(aim);
    cam.updateMatrixWorld();
    const opening = this.focus === "artery" ? 0 : 1 - ease(this.near, 235, 355);
    this.open += (opening - this.open) * k;
    if (Math.abs(opening - this.open) < 0.002) this.open = opening;
    // The cut faces you and slides in from the front of the heart to the point you are heading for.
    cam.getWorldDirection(dir);
    plane.normal.copy(dir);
    plane.constant = -dir.dot(this.v.copy(aim).addScaledVector(dir, -(1 - this.open) * 105));
  }
  resize(width: number, height: number) {
    this.cam.aspect = width / height;
    this.cam.updateProjectionMatrix();
    const old = this.fit;
    this.fit = Math.max(1, 1.02 / this.cam.aspect);
    this.dist *= this.fit / old;
    this.goal *= this.fit / old;
  }
  dispose() {
    if (this.pair.lead === this) this.pair.lead = null;
    this.listeners.abort();
    this.orbit.dispose();
  }
}
