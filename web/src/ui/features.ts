// Parts of the page that are not finished, and whether the reader has switched them on. Kept in this browser only.
import { useState } from "react";

const KEY = "heart-twin-body-preview";

const saved = () => {
  try {
    return localStorage.getItem(KEY) === "on";
  } catch {
    return false; // storage can be blocked; the page then starts with the finished parts
  }
};

export function useBodyPreview() {
  const [on, setOn] = useState(saved);
  return [on, (next: boolean) => {
    setOn(next);
    try {
      localStorage.setItem(KEY, next ? "on" : "off");
    } catch {
      // It still works until the page is closed.
    }
  }] as const;
}

/** What is still being built. `simulated`: this patient has an exercise simulation. */
export const unfinished = (simulated: boolean) => [
  { name: "This patient's exercise numbers", ready: simulated, why: simulated ? "Ready. Shown in the body section." : "Not ready. The exercise model has not passed its test." },
  { name: "Worst case", ready: simulated, why: simulated ? "Ready. Shown in the body section." : "Not ready. It needs this patient's exercise numbers." },
  { name: "Arteries and blockages", ready: false, why: "Not ready. It is being built." },
];
