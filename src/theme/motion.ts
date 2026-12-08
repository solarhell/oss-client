import type { AnimatedValue, ViewStyle } from "nsh";
import { createAnimatedValue, Easing, effect, reduceMotion } from "nsh";

/**
 * Shared motion tokens matching `DESIGN.md` and `nsh-design-guides`.
 * All components obey `reduceMotion()`.
 */
export const motion = {
  press: { stiffness: 520, damping: 34 },
  settle: { stiffness: 320, damping: 30 },
  control: { stiffness: 1218, damping: 70 },
  move: { stiffness: 504, damping: 38 },
  drawer: { duration: 180, easing: Easing.out(Easing.cubic) },
  modal: { duration: 150, easing: Easing.out(Easing.cubic) },
  dropOverlay: { duration: 120, easing: Easing.out(Easing.quad) },
  toast: { stiffness: 460, damping: 32 },
} as const;

/** Native-driven spring value that snaps instantaneously when `reduceMotion()` is active. */
export function follow(
  target: () => number,
  spring: { stiffness: number; damping: number } = motion.control,
): AnimatedValue {
  const v = createAnimatedValue(target());
  let shown = target();
  effect(() => {
    const next = target();
    if (next === shown) return;
    shown = next;
    if (reduceMotion()) v.set(next);
    else v.spring(next, spring);
  });
  return v;
}

/** Tactile scale press sink (`scale: 0.985`) omitted under reduced motion. */
export function pressSink(scale = 0.985): {
  activeStyle: ViewStyle;
  transitionClass: string;
} {
  if (reduceMotion()) {
    return { activeStyle: {}, transitionClass: "transition-none" };
  }
  return {
    activeStyle: { transform: [{ scale }] },
    transitionClass: "transition duration-150 motion-reduce:transition-none",
  };
}
