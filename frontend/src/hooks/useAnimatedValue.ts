import { useEffect, useRef, useState } from "react";

/**
 * Smoothly interpolates a numeric value using requestAnimationFrame.
 * Starts at 0 on first mount and sweeps up to the first live reading like a speedometer,
 * then smoothly eases on subsequent updates.
 */
export function useAnimatedValue(target: number, ready: boolean, initialMs = 950, updateMs = 620): number {
  const safeTarget = Number.isFinite(target) ? target : 0;
  const [display, setDisplay] = useState(0);
  const currentRef = useRef(0);
  const hasSweptRef = useRef(false);

  useEffect(() => {
    if (!ready) return;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReduced) {
      currentRef.current = safeTarget;
      setDisplay(safeTarget);
      hasSweptRef.current = true;
      return;
    }

    const from = currentRef.current;
    const to = safeTarget;
    if (Math.abs(to - from) < 0.001) {
      currentRef.current = to;
      setDisplay(to);
      hasSweptRef.current = true;
      return;
    }

    const duration = hasSweptRef.current ? updateMs : initialMs;
    const isInitial = !hasSweptRef.current;
    hasSweptRef.current = true;

    let rafId = 0;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      // easeOutQuart for dramatic speedometer launch, easeOutCubic for live updates
      const eased = isInitial ? 1 - Math.pow(1 - t, 4) : 1 - Math.pow(1 - t, 3);
      const next = from + (to - from) * eased;
      currentRef.current = next;
      setDisplay(next);
      if (t < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        currentRef.current = to;
        setDisplay(to);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [safeTarget, ready, initialMs, updateMs]);

  return display;
}
