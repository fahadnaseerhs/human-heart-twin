// The computed chaotic rhythm as a 3D picture of the muscle that changes over time.
import * as T from "three";
import type { HeartInfo, RhythmData } from "../data/types";

/** True when the rhythm was computed on this heart's own box; anything else would light the wrong muscle. */
export const rhythmFits = (r: RhythmData, h: HeartInfo) =>
  [0, 1, 2].every((i) => Math.abs(r.info.lo[i]! - h.cut.lo[i]!) < 0.01 && Math.abs(r.info.hi[i]! - h.cut.hi[i]!) < 0.01);

/** The frame `seconds` after the rhythm broke. After the last frame it repeats the part from `loop_from`. */
export function frameAt({ frames, ms_per_frame, loop_from }: RhythmData["info"], seconds: number): number {
  const n = Math.max(0, Math.floor((seconds * 1000) / ms_per_frame));
  return n < frames ? n : loop_from + ((n - frames) % (frames - loop_from));
}

export class RhythmPicture {
  readonly texture: T.Data3DTexture;
  private readonly data: RhythmData;
  private readonly size: number;
  private shown = 0;

  constructor(data: RhythmData) {
    const [x, y, z] = data.info.dim;
    this.data = data;
    this.size = x * y * z;
    // Bytes run z, y, x with x fastest, which is a 3D texture's own order.
    this.texture = new T.Data3DTexture(this.bytes(0), x, y, z);
    Object.assign(this.texture, { format: T.RedFormat, type: T.UnsignedByteType, minFilter: T.LinearFilter, magFilter: T.LinearFilter, unpackAlignment: 1 });
    this.texture.needsUpdate = true;
  }
  private bytes(frame: number) {
    return this.data.frames.subarray(frame * this.size, (frame + 1) * this.size) as Uint8Array<ArrayBuffer>;
  }
  /** Seconds the file lasts before it starts to repeat. */
  get length() {
    return (this.data.info.frames * this.data.info.ms_per_frame) / 1000;
  }
  show(seconds: number) {
    const frame = frameAt(this.data.info, seconds);
    if (frame === this.shown) return frame;
    this.shown = frame;
    this.texture.image.data = this.bytes(frame);
    this.texture.needsUpdate = true;
    return frame;
  }
}
