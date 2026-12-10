/**
 * Touch input for the explore camera, written by the on-screen pad (ui/Touch.tsx) and read by the
 * camera rig every frame: a stick in -1..1 on each axis (y forward) and a lift of -1, 0 or 1.
 */
export const touchInput = { x: 0, y: 0, lift: 0 };
