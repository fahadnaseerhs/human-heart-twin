// Soft points spread evenly over the body's skin, each tied to the skeleton as the skin under it is.
import { BufferAttribute, BufferGeometry, Vector3, type SkinnedMesh } from "three";

const smooth = (x: number, from: number, to: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** The chest opens forwards and sideways, away from this line up through the back (metres behind the body's middle). */
export const BREATH_AXIS_Z = -0.06;

/** Which way a place on the chest moves with the breath: straight away from that line. */
const outward = (x: number, z: number) => {
  const far = Math.hypot(x, z - BREATH_AXIS_Z) || 1;
  return [x / far, (z - BREATH_AXIS_Z) / far] as const;
};

/** How much each vertex moves with the breath, 0 to 1: the chest and upper belly, most at the front, never the arms. */
function breathWeights(mesh: SkinnedMesh) {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  mesh.geometry.computeBoundingBox();
  const tall = mesh.geometry.boundingBox!.max.y;
  const trunk = mesh.skeleton.bones.map((b) => b.name.startsWith("spine"));
  return Float32Array.from({ length: position!.count }, (_, v) => {
    let own = 0;
    for (let k = 0; k < 4; k++) if (trunk[skinIndex!.getComponent(v, k)]) own += skinWeight!.getComponent(v, k);
    const height = position!.getY(v) / tall;
    const front = 0.2 + 0.8 * smooth(outward(position!.getX(v), position!.getZ(v))[1], 0, 0.8);
    return own * front * smooth(height, 0.58, 0.68) * (1 - smooth(height, 0.77, 0.83));
  });
}

const corner = [new Vector3(), new Vector3(), new Vector3()] as const;

/** Runs over the triangles: their three vertices and area in square metres. */
function eachTriangle(mesh: SkinnedMesh, visit: (a: number, b: number, c: number, area: number) => void) {
  const { index, attributes } = mesh.geometry;
  for (let i = 0; i < index!.count; i += 3) {
    const v = [index!.getX(i), index!.getX(i + 1), index!.getX(i + 2)] as const;
    corner.forEach((p, k) => p.fromBufferAttribute(attributes.position!, v[k]!));
    const area = corner[1].sub(corner[0]).cross(corner[2].sub(corner[0])).length() / 2;
    visit(...v, area);
  }
}

/**
 * Area that moves with the breath, seen along the way it moves, in square metres: a litre moves it out by
 * 1 / (1000 x area) metres.
 */
export function chestArea(mesh: SkinnedMesh) {
  const { position, normal } = mesh.geometry.attributes;
  const swept = breathWeights(mesh).map((w, v) => {
    const [x, z] = outward(position!.getX(v), position!.getZ(v));
    return w * (x * normal!.getX(v) + z * normal!.getZ(v));
  });
  let sum = 0;
  eachTriangle(mesh, (a, b, c, area) => (sum += (area * (swept[a]! + swept[b]! + swept[c]!)) / 3));
  return sum;
}

/** Repeatable, so the body looks the same on every visit. */
function dice() {
  let seed = 1;
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Random places on the skin, equally likely everywhere. */
function tryPlaces(mesh: SkinnedMesh, count: number) {
  const { position } = mesh.geometry.attributes;
  const corners: number[] = [];
  const upTo: number[] = [];
  let area = 0;
  eachTriangle(mesh, (a, b, c, own) => {
    corners.push(a, b, c);
    upTo.push((area += own));
  });
  const out = { corners: new Uint32Array(count * 3), shares: new Float32Array(count * 3), at: new Float32Array(count * 3), area };
  const roll = dice();
  for (let i = 0; i < count; i++) {
    const wanted = roll() * area;
    let [low, high] = [0, upTo.length - 1];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (upTo[middle]! < wanted) low = middle + 1;
      else high = middle;
    }
    let [u, v] = [roll(), roll()];
    if (u + v > 1) [u, v] = [1 - u, 1 - v];
    [1 - u - v, u, v].forEach((share, k) => {
      const vertex = corners[low * 3 + k]!;
      out.corners[i * 3 + k] = vertex;
      out.shares[i * 3 + k] = share;
      for (let axis = 0; axis < 3; axis++) out.at[i * 3 + axis]! += share * position!.getComponent(vertex, axis);
    });
  }
  return out;
}

const CUBES = 1 << 16;

/** Chooses places that keep a distance from each other, first far apart, then closer, until there are enough. */
function spread({ at, area }: { at: Float32Array; area: number }, count: number): number[] {
  const chosen: number[] = [];
  let left = Array.from({ length: at.length / 3 }, (_, i) => i);
  const first = new Int32Array(CUBES);
  const next = new Int32Array(at.length / 3);
  let apart = 1.6 * Math.sqrt(area / count);
  while (chosen.length < count) {
    // Chosen places by the cube they are in, as linked lists: `first` of each cube, then `next`.
    first.fill(-1);
    const cube = (x: number) => Math.floor(x / apart);
    const slot = (x: number, y: number, z: number) => ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) & (CUBES - 1);
    const add = (i: number, at: number) => {
      next[i] = first[at]!;
      first[at] = i;
    };
    for (const i of chosen) add(i, slot(cube(at[i * 3]!), cube(at[i * 3 + 1]!), cube(at[i * 3 + 2]!)));
    const alone = (px: number, py: number, pz: number) => {
      const [x, y, z] = [cube(px), cube(py), cube(pz)];
      for (let a = x - 1; a <= x + 1; a++) for (let b = y - 1; b <= y + 1; b++) for (let c = z - 1; c <= z + 1; c++) {
        for (let j = first[slot(a, b, c)]!; j >= 0; j = next[j]!) {
          if ((at[j * 3]! - px) ** 2 + (at[j * 3 + 1]! - py) ** 2 + (at[j * 3 + 2]! - pz) ** 2 < apart * apart) return false;
        }
      }
      return true;
    };
    const rest: number[] = [];
    for (const i of left) {
      const [x, y, z] = [at[i * 3]!, at[i * 3 + 1]!, at[i * 3 + 2]!];
      if (chosen.length < count && alone(x, y, z)) {
        chosen.push(i);
        add(i, slot(cube(x), cube(y), cube(z)));
      } else rest.push(i);
    }
    left = rest;
    apart *= 0.88;
  }
  return chosen;
}

/** The first half of the points covers the body as evenly as all of them, so a slow machine can draw only that half. */
export function samplePoints(mesh: SkinnedMesh, count: number): BufferGeometry {
  const { normal, skinIndex, skinWeight } = mesh.geometry.attributes;
  const breath = breathWeights(mesh);
  const tried = tryPlaces(mesh, count * 4);
  const out = {
    position: new Float32Array(count * 3),
    normal: new Float32Array(count * 3),
    skinIndex: new Uint8Array(count * 4),
    skinWeight: new Float32Array(count * 4),
    breath: new Float32Array(count),
  };
  spread(tried, count).forEach((from, to) => {
    const pull = new Map<number, number>();
    for (let k = 0; k < 3; k++) {
      const vertex = tried.corners[from * 3 + k]!;
      const share = tried.shares[from * 3 + k]!;
      for (let c = 0; c < 3; c++) out.normal[to * 3 + c]! += share * normal!.getComponent(vertex, c);
      out.breath[to]! += share * breath[vertex]!;
      for (let c = 0; c < 4; c++) {
        const bone = skinIndex!.getComponent(vertex, c);
        pull.set(bone, (pull.get(bone) ?? 0) + share * skinWeight!.getComponent(vertex, c));
      }
    }
    for (let c = 0; c < 3; c++) out.position[to * 3 + c] = tried.at[from * 3 + c]!;
    const strongest = [...pull].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = strongest.reduce((s, [, w]) => s + w, 0);
    strongest.forEach(([bone, w], c) => {
      out.skinIndex[to * 4 + c] = bone;
      out.skinWeight[to * 4 + c] = w / sum;
    });
  });
  const geometry = new BufferGeometry();
  for (const [name, size] of [["position", 3], ["normal", 3], ["skinIndex", 4], ["skinWeight", 4], ["breath", 1]] as const) {
    geometry.setAttribute(name, new BufferAttribute(out[name], size));
  }
  return geometry;
}
