// The body and exercise part: switched on in Settings, and only once this patient has an exercise simulation.
import { useState } from "react";

const KEY = "heart-twin-body";

const saved = () => {
  try {
    return localStorage.getItem(KEY) === "on";
  } catch {
    return false; // storage can be blocked; the page then starts with the finished parts
  }
};

export function useBodySwitch() {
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
