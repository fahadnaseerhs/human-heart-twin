"""Makes public/body/body.glb from the two free Quaternius packs (CC0).

Run by hand, only when the body has to be made again; nothing here reaches the page:

    python build_body.py UAL1_Standard.glb Superhero_Female_FullBody.gltf ../../../public/body/body.glb

It keeps one body mesh without textures and four movements. Each movement is carried over to the body's own skeleton
and stored as STEPS evenly spaced poses, with the left foot landing at pose 0, so that they can be blended.
Idle is one held pose: its sway in the pack is not driven by anything measured or computed.
"""

import json
import struct
import sys
from pathlib import Path

import numpy as np

STEPS = 48
# The recorded runs lean forward like a game character. Their upper body is set this much more upright, in degrees.
UPRIGHT = {"jog": 12, "sprint": 12}
CLIPS = {"idle": "Idle_Loop", "walk": "Walk_Loop", "jog": "Jog_Fwd_Loop", "sprint": "Sprint_Loop"}
TYPES = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


class Model:
    def __init__(self, path):
        raw = Path(path).read_bytes()
        if raw[:4] == b"glTF":
            size = struct.unpack("<I", raw[12:16])[0]
            self.json, self.bin = json.loads(raw[20 : 20 + size]), raw[28 + size :]
        else:
            self.json = json.loads(raw)
            self.bin = (Path(path).parent / Path(self.json["buffers"][0]["uri"]).name).read_bytes()
        nodes = self.json["nodes"]
        self.names = [n["name"] for n in nodes]
        self.parent = {self.names[c]: self.names[i] for i, n in enumerate(nodes) for c in n.get("children", [])}
        self.moves = {n["name"]: np.array(n.get("translation", [0, 0, 0]), float) for n in nodes}
        self.turns = {n["name"]: np.array(n.get("rotation", [0, 0, 0, 1]), float) for n in nodes}
        self.joints = [self.names[j] for j in self.json["skins"][0]["joints"]]

    def read(self, index):
        a = self.json["accessors"][index]
        view = self.json["bufferViews"][a["bufferView"]]
        kind, width = TYPES[a["componentType"]], WIDTH[a["type"]]
        if view.get("byteStride", width * kind().nbytes) != width * kind().nbytes:
            raise ValueError("interleaved data is not handled")
        start = view.get("byteOffset", 0) + a.get("byteOffset", 0)
        return np.frombuffer(self.bin, kind, a["count"] * width, start).reshape(a["count"], width)

    def clip(self, name):
        """(bone, "rotation" or "translation") to (times, values)."""
        clip = next(a for a in self.json["animations"] if a["name"] == name)
        out = {}
        for c in clip["channels"]:
            s = clip["samplers"][c["sampler"]]
            if s.get("interpolation", "LINEAR") not in ("LINEAR", "STEP"):
                raise ValueError("only straight-line movement data is handled")
            key = self.names[c["target"]["node"]], c["target"]["path"]
            out[key] = self.read(s["input"])[:, 0].astype(float), self.read(s["output"]).astype(float)
        return out

    def order(self):
        done = []
        while len(done) < len(self.names):
            done += [n for n in self.names if n not in done and self.parent.get(n) in (None, *done)]
        return done


def mul(a, b):
    x, y, z, w = a
    X, Y, Z, W = b
    return np.array(
        [
            w * X + x * W + y * Z - z * Y,
            w * Y - x * Z + y * W + z * X,
            w * Z + x * Y - y * X + z * W,
            w * W - x * X - y * Y - z * Z,
        ]
    )


def inv(q):
    return q * [-1, -1, -1, 1]


def turn(q, v):
    return mul(mul(q, [*v, 0]), inv(q))[:3]


def world(model, turns, moves):
    """Place every bone in the world: name to (rotation, position)."""
    out = {}
    for n in model.order():
        q, p = out.get(model.parent.get(n), (np.array([0, 0, 0, 1.0]), np.zeros(3)))
        out[n] = mul(q, turns[n]), p + turn(q, moves[n])
    return out


def at(track, t):
    times, values = track
    i = int(np.clip(np.searchsorted(times, t) - 1, 0, max(len(times) - 2, 0)))
    if len(times) == 1:
        return values[0]
    a, b = values[i], values[i + 1]
    f = np.clip((t - times[i]) / (times[i + 1] - times[i]), 0, 1)
    out = a + f * ((-b if len(a) == 4 and a @ b < 0 else b) - a)
    return out / np.linalg.norm(out) if len(a) == 4 else out


def pose(model, clip, t):
    turns = {n: at(clip[n, "rotation"], t) if (n, "rotation") in clip else model.turns[n] for n in model.names}
    moves = {n: at(clip[n, "translation"], t) if (n, "translation") in clip else model.moves[n] for n in model.names}
    return world(model, turns, moves)


def carry_over(source, target, clip, times, upright=0):
    """The clip as local rotations and pelvis positions of the target's skeleton."""
    s0, t0 = (world(m, m.turns, m.moves) for m in (source, target))
    leg = [sum(np.linalg.norm(m.moves[n]) for n in ("calf_l", "foot_l")) for m in (source, target)]
    half = np.radians(-upright) / 2
    upper = {n for n in target.names if n == "spine_01"}
    for n in target.order():
        if target.parent.get(n) in upper:
            upper.add(n)
    turns, moves = {n: [] for n in target.joints}, []
    for t in times:
        now = pose(source, clip, t)
        placed = {
            n: mul(mul(now[n][0], inv(s0[n][0])), t0[n][0]) if n in now and n in target.joints else t0[n][0] for n in t0
        }
        placed |= {n: mul(np.array([np.sin(half), 0, 0, np.cos(half)]), placed[n]) for n in upper}
        for n in target.joints:
            up = target.parent.get(n)
            q = mul(inv(placed[up]), placed[n])
            if turns[n] and turns[n][-1] @ q < 0:
                q = -q
            turns[n].append(q / np.linalg.norm(q))
        change = (now["pelvis"][1] - s0["pelvis"][1]) * leg[1] / leg[0]
        root = target.parent["pelvis"]
        moves.append(turn(inv(placed[root]), t0["pelvis"][1] + change - t0[root][1]))
    return turns, moves


def left_landing(source, clip, length):
    """The time at which the left foot is furthest forward and coming down: the start of its contact."""
    times = np.linspace(0, length, 240, endpoint=False)
    foot = np.array([min(pose(source, clip, t)[n][1][1] for n in ("foot_l", "ball_l")) for t in times])
    ankle = np.array([pose(source, clip, t)["foot_l"][1][2] - pose(source, clip, t)["pelvis"][1][2] for t in times])
    low = foot < foot.min() + 0.25 * (foot.max() - foot.min())
    starts = [i for i in range(240) if low[i] and not low[i - 1]]
    return times[max(starts, key=lambda i: ankle[i])]


class Writer:
    def __init__(self):
        self.bin, self.views, self.accessors = b"", [], []

    def add(self, values, gltf_type, target=None, normalized=False):
        values = np.ascontiguousarray(values)
        self.bin += b"\0" * (-len(self.bin) % 4)
        self.views.append(
            {"buffer": 0, "byteOffset": len(self.bin), "byteLength": values.nbytes}
            | ({"target": target} if target else {})
        )
        kind = {v: k for k, v in TYPES.items()}[values.dtype.type]
        self.accessors.append(
            {"bufferView": len(self.views) - 1, "componentType": kind, "count": len(values), "type": gltf_type}
        )
        if normalized:
            self.accessors[-1]["normalized"] = True
        if gltf_type in ("SCALAR", "VEC3") and kind == 5126:
            v = values.reshape(len(values), -1)
            self.accessors[-1] |= {"min": v.min(0).tolist(), "max": v.max(0).tolist()}
        self.bin += values.tobytes()
        return len(self.accessors) - 1


def main(pack, body, out):
    source, target = Model(pack), Model(body)
    w = Writer()
    mesh = max(
        target.json["meshes"],
        key=lambda m: target.json["accessors"][m["primitives"][0]["attributes"]["POSITION"]]["count"],
    )
    part = mesh["primitives"][0]
    read = {k: target.read(part["attributes"][k]) for k in ("POSITION", "NORMAL", "JOINTS_0", "WEIGHTS_0")}
    # Seams for textures split vertices; without textures they can be joined again.
    keys = np.concatenate([np.round(read["POSITION"], 5), np.round(read["NORMAL"], 2), read["JOINTS_0"]], 1)
    _, first, same = np.unique(keys, axis=0, return_index=True, return_inverse=True)
    index = same.reshape(-1)[target.read(part["indices"])[:, 0]]
    weights = read["WEIGHTS_0"][first].astype(np.float32)
    attributes = {
        "POSITION": w.add(read["POSITION"][first], "VEC3", 34962),
        "NORMAL": w.add(read["NORMAL"][first], "VEC3", 34962),
        "JOINTS_0": w.add(read["JOINTS_0"][first].astype(np.uint8), "VEC4", 34962),
        "WEIGHTS_0": w.add(weights / weights.sum(1, keepdims=True), "VEC4", 34962),
    }
    indices = w.add(index.astype(np.uint16), "SCALAR", 34963)

    bones = [n for n in target.order() if n in target.joints]
    node = {n: i for i, n in enumerate(bones)}
    nodes = [{"name": n, "translation": target.moves[n].tolist(), "rotation": target.turns[n].tolist()} for n in bones]
    for n in bones:
        if (up := target.parent.get(n)) in node:
            nodes[node[up]].setdefault("children", []).append(node[n])
    nodes.append({"name": "body", "mesh": 0, "skin": 0})
    bind = w.add(target.read(target.json["skins"][0]["inverseBindMatrices"]).astype(np.float32), "MAT4")

    animations = []
    for name, clip_name in CLIPS.items():
        clip = source.clip(clip_name)
        length = max(times[-1] for times, _ in clip.values())
        start = left_landing(source, clip, length) if name != "idle" else 0
        count = STEPS if name != "idle" else 1
        turns, moves = carry_over(
            source, target, clip, [(start + length * i / count) % length for i in range(count)], UPRIGHT.get(name, 0)
        )
        time = w.add(np.arange(count, dtype=np.float32) / count, "SCALAR")
        samplers, channels = [], []
        for n, values, path in [*((n, turns[n], "rotation") for n in bones), ("pelvis", moves, "translation")]:
            samplers.append(
                {"input": time, "output": w.add(np.array(values, np.float32), "VEC4" if path == "rotation" else "VEC3")}
            )
            channels.append({"sampler": len(samplers) - 1, "target": {"node": node[n], "path": path}})
        animations.append({"name": name, "samplers": samplers, "channels": channels})
        print(f"{name}: {clip_name}, {length:.3f} s in the pack, left foot lands at {start:.3f} s")

    root = [i for n, i in node.items() if target.parent.get(n) not in node]
    gltf = {
        "asset": {"version": "2.0", "copyright": "CC0 1.0, Quaternius (quaternius.com)"},
        "scene": 0,
        "scenes": [{"nodes": [*root, len(nodes) - 1]}],
        "nodes": nodes,
        "meshes": [{"primitives": [{"attributes": attributes, "indices": indices}]}],
        "skins": [{"joints": [node[n] for n in target.joints], "inverseBindMatrices": bind}],
        "animations": animations,
        "accessors": w.accessors,
        "bufferViews": w.views,
        "buffers": [{"byteLength": len(w.bin)}],
    }
    text = json.dumps(gltf, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    w.bin += b"\0" * (-len(w.bin) % 4)
    chunks = struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(w.bin), 0x004E4942) + w.bin
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    Path(out).write_bytes(struct.pack("<4sII", b"glTF", 2, 12 + len(chunks)) + chunks)
    print(f"{len(first)} vertices, {len(index) // 3} triangles, {12 + len(chunks)} bytes")


if __name__ == "__main__":
    main(*sys.argv[1:])
