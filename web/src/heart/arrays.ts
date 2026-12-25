// Typed views into a heart's .bin file.
import type { HeartArray, HeartData } from "../data/types";

const VIEWS = {
  "<f4": Float32Array,
  "<i2": Int16Array,
  i1: Int8Array,
  u1: Uint8Array,
  "<u4": Uint32Array,
} as const;
type View<K extends HeartArray[2]> = InstanceType<(typeof VIEWS)[K]>;

/** An array stored as 16-bit steps, with the size of one step in real units. */
export interface Scaled {
  v: Int16Array;
  s: number;
}

export class Arrays {
  private readonly heart: HeartData;
  constructor(heart: HeartData) {
    this.heart = heart;
  }
  get<K extends HeartArray[2]>(name: string, type: K): View<K> {
    const at = this.heart.info.meta[name];
    if (!at || at[2] !== type) throw Error(`The heart file has no usable part "${name}"`);
    return new VIEWS[type](this.heart.buffer as ArrayBuffer & number, at[0], at[1]) as View<K>;
  }
  scaled(name: string): Scaled {
    return { v: this.get(name, "<i2"), s: this.heart.info.meta[name]![3] / 32767 };
  }
}
