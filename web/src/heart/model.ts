// Builds the 3D parts of one patient's heart from its file.
import * as T from "three";
import type { HeartData, HeartInfo } from "../data/types";
import { Arrays } from "./arrays";
import { Blood, type Pipe } from "./blood";
import { fedMap, fedPoints } from "./supply";
import { pipeMaterial, valveMaterial, type Materials, type Uniforms } from "./materials";

const VALVES = ["mitral", "tricuspid", "aortic", "pulmonary"]; // the first two let blood in, the last two out

export interface Valve {
  inlet: boolean;
  mesh: T.Mesh;
  material: T.Material;
}
export interface HeartModel {
  info: HeartInfo;
  arrays: Arrays;
  group: T.Group;
  /** Seen only while the heart is cut open. */
  cutParts: T.Object3D[];
  cap: T.Mesh;
  valves: Valve[];
  wires: T.Mesh;
  pipes: Pipe[];
  blood: Blood;
  /** Works out which artery feeds each point. Done only for a heart whose arteries are being shut. */
  feed(): void;
  /** Points the shared shaders at this heart's maps. */
  use(): void;
  dispose(): void;
}

function attribute(g: T.BufferGeometry, name: string, a: T.TypedArray, size: number, normalized = false) {
  g.setAttribute(name, new T.BufferAttribute(a, size, normalized));
}

type Keep = <X extends { dispose(): void }>(x: X) => X;

function surface(arrays: Arrays, k: string, keep: Keep) {
  const g = keep(new T.BufferGeometry());
  attribute(g, "position", arrays.get(k + "_p", "<f4"), 3);
  attribute(g, "normal", arrays.get(k + "_n0", "i1"), 4, true);
  attribute(g, "n1", arrays.get(k + "_n1", "i1"), 4, true);
  attribute(g, "dx", arrays.get(k + "_x", "<i2"), 3, true);
  attribute(g, "da", arrays.get(k + "_a", "<i2"), 3, true);
  attribute(g, "at", arrays.get(k + "_t", "<f4"), 1);
  attribute(g, "kind", arrays.get(k + "_k", "<f4"), 3);
  if (k === "heart") attribute(g, "area", arrays.get("heart_s", "u1"), 1);
  g.setIndex(new T.BufferAttribute(arrays.get(k + "_i", "<u4"), 1));
  return g;
}

function arteries(arrays: Arrays, keep: Keep) {
  const g = keep(new T.BufferGeometry());
  attribute(g, "position", arrays.get("art_p", "<f4"), 3);
  attribute(g, "normal", arrays.get("art_n", "i1"), 4, true);
  attribute(g, "dx", arrays.get("art_x", "<i2"), 3, true);
  attribute(g, "da", arrays.get("art_a", "<i2"), 3, true);
  attribute(g, "narrow", arrays.get("art_m", "<f4"), 1);
  g.setIndex(new T.BufferAttribute(arrays.get("art_i", "<u4"), 1));
  return g;
}

/** Each wire piece becomes a flat strip of four corners that know both of its ends. */
function wireStrips(arrays: Arrays) {
  const wp = arrays.get("wire_p", "<f4"), wx = arrays.get("wire_x", "<i2"), wa = arrays.get("wire_a", "<i2");
  const wt = arrays.get("wire_t", "<f4"), wk = arrays.get("wire_k", "<f4"), n = wt.length / 2;
  const [p, other, inf] = [0, 1, 2].map(() => new Float32Array(n * 12)) as [Float32Array, Float32Array, Float32Array];
  const [dx, da, ox, oa] = [0, 1, 2, 3].map(() => new Int16Array(n * 12)) as [Int16Array, Int16Array, Int16Array, Int16Array];
  const index = new Uint32Array(n * 6);
  for (let s = 0; s < n; s++) {
    for (let c = 0; c < 4; c++) {
      const e = s * 2 + (c >> 1), f = s * 2 + 1 - (c >> 1), i = (s * 4 + c) * 3;
      for (let k = 0; k < 3; k++) {
        p[i + k] = wp[e * 3 + k]!; other[i + k] = wp[f * 3 + k]!;
        dx[i + k] = wx[e * 3 + k]!; da[i + k] = wa[e * 3 + k]!;
        ox[i + k] = wx[f * 3 + k]!; oa[i + k] = wa[f * 3 + k]!;
      }
      inf.set([wt[e]!, wk[e]!, (c & 1 ? 1 : -1) * (c >> 1 ? -2 : 1)], i);
    }
    index.set([0, 1, 2, 2, 1, 3].map((k) => s * 4 + k), s * 6);
  }
  const g = new T.BufferGeometry();
  attribute(g, "position", p, 3);
  attribute(g, "other", other, 3);
  attribute(g, "info", inf, 3);
  for (const [k, a] of [["dx", dx], ["da", da], ["ox", ox], ["oa", oa]] as const) attribute(g, k, a, 3, true);
  g.setIndex(new T.BufferAttribute(index, 1));
  return g;
}

/** The scan stops just above the heart. We draw the ends of the big pipes a little longer. */
function lengthen(q: HeartInfo["pipes"][number]): Pipe {
  const at = new T.Vector3(...q.at), dir = new T.Vector3(...q.dir), length = q.outflow ? 46 : 34;
  const bend = q.name === "Aorta" ? new T.Vector3(0.15, -0.1, -0.5) : q.name === "Lung artery" ? new T.Vector3(0.1, 0, -0.55) : new T.Vector3();
  const curve = new T.QuadraticBezierCurve3(
    at.clone().addScaledVector(dir, -4),
    at.clone().addScaledVector(dir, length * 0.5),
    at.clone().addScaledVector(dir, length).addScaledVector(bend, length),
  );
  return { ...q, curve, length: curve.getLength() };
}

/** Throws when the file lacks something, after giving back whatever had been made by then. */
export function buildHeart(data: HeartData, U: Uniforms, M: Materials, plane: T.Plane): HeartModel {
  const trash: { dispose(): void }[] = [];
  try {
    return build(data, U, M, plane, trash);
  } catch (e) {
    for (const x of trash) x.dispose();
    throw e;
  }
}

function build(data: HeartData, U: Uniforms, M: Materials, plane: T.Plane, trash: { dispose(): void }[]): HeartModel {
  const { info } = data, arrays = new Arrays(data), group = new T.Group();
  const keep: Keep = (x) => (trash.push(x), x);
  const add = (g: T.BufferGeometry, m: T.Material, order: number) => {
    const x = new T.Mesh(g, m);
    x.frustumCulled = false;
    x.renderOrder = order;
    group.add(x);
    return x;
  };
  const texture = (k: string, filter: T.MagnificationTextureFilter) => {
    const t = keep(new T.Data3DTexture(arrays.get(k, "u1"), ...info.cut.dim));
    Object.assign(t, { format: T.RGBAFormat, type: T.UnsignedByteType, minFilter: filter, magFilter: filter, unpackAlignment: 1 });
    t.needsUpdate = true;
    return t;
  };

  const heart = surface(arrays, "heart", keep);
  add(heart, M.wall, 3);
  const masks = M.masks.map((m, i) => add(heart, m, 1 + i / 10));
  const cap = add(keep(new T.PlaneGeometry(600, 600)), M.cap, 2);
  cap.onAfterRender = (r) => r.clearStencil();
  const valves = VALVES.map((k, i): Valve => {
    const material = keep(valveMaterial(U));
    return { inlet: i < 2, material, mesh: add(surface(arrays, k, keep), material, 5) };
  });
  const colours = texture("cut_t", T.LinearFilter), parts = texture("cut_t", T.NearestFilter), moves = texture("cut_x", T.LinearFilter);
  const vessels = arteries(arrays, keep);
  add(vessels, M.artery, 4);
  const wires = add(keep(wireStrips(arrays)), M.wire, 7);
  const pipes = info.pipes.map(lengthen);
  for (const q of pipes) add(keep(new T.TubeGeometry(q.curve, 28, q.r + 0.8, 26)), keep(pipeMaterial(U, q.blue ? 0x7f98d8 : 0xe58a76)), 6);
  const blood = new Blood(info, arrays, pipes, plane);
  group.add(...blood.objects);
  trash.push(...blood.trash);

  return {
    info, arrays, group, cap, valves, wires, pipes, blood,
    cutParts: [...masks, cap, ...valves.map((v) => v.mesh)],
    feed() {
      if (heart.hasAttribute("fed")) return;
      const points = fedPoints(arrays), map = fedMap(info, arrays, points);
      attribute(heart, "fed", points, 3);
      attribute(vessels, "fed", map.read(arrays.get("art_p", "<f4")), 3);
      U.fedT.value = keep(map.texture);
    },
    use() {
      U.cutT.value = colours;
      U.cutN.value = parts;
      U.cutX.value = moves;
      U.lo.value.set(...info.cut.lo);
      U.hi.value.set(...info.cut.hi);
      U.uR.value = info.reach;
    },
    dispose() {
      group.removeFromParent();
      for (const x of trash) x.dispose();
    },
  };
}
