// The moving body: soft points that walk, run, breathe and beat as the session snapshot says. See gait.ts for each rule.
import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { Snapshot } from "../sim/types";
import { Figure } from "./figure";

const FILE = `${import.meta.env.BASE_URL}body/body.glb`;

export interface BodyProps {
  /** Read once for every picture drawn. */
  snapshot: () => Snapshot;
  /** Pulse as a share of the estimated peak pulse; null when either is not known. */
  effort: number | null;
  /** False stops the drawing while nobody can see it. */
  visible?: boolean;
}

/** Fills its parent. Needs a `Suspense` around it: the body file is read first. */
export function Body({ visible = true, ...props }: BodyProps) {
  return (
    <Canvas flat frameloop={visible ? "always" : "never"} dpr={[1, 1.5]} camera={{ fov: 27, near: 0.5, far: 20, position: [2.75, 1.45, 3.55] }}>
      <Moving {...props} />
    </Canvas>
  );
}

const CALM = "(prefers-reduced-motion: reduce)";
const watchCalm = (changed: () => void) => {
  const query = window.matchMedia(CALM);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
const isCalm = () => window.matchMedia(CALM).matches;

function Moving({ snapshot, effort }: Omit<BodyProps, "visible">) {
  const file = useLoader(GLTFLoader, FILE);
  const figure = useMemo(() => new Figure(file), [file]);
  const calm = useSyncExternalStore(watchCalm, isCalm);
  const camera = useThree((s) => s.camera);

  useEffect(() => () => figure.dispose(), [figure]);
  useLayoutEffect(() => camera.lookAt(0, figure.tall * 0.5, 0), [camera, figure]);
  useFrame(({ gl }, passed) => figure.show(snapshot(), effort, calm, gl.domElement.height, passed));

  return (
    <>
      <primitive object={figure.root} />
      <primitive object={figure.points} />
      <primitive object={figure.glow} />
      <primitive object={figure.ground} />
    </>
  );
}
