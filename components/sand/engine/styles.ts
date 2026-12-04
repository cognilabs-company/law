// How a change from one shape to the next looks. Every change is the same
// motion (each grain springs from where it is to its place in the new shape);
// a style only decides when each grain sets off and what detour it takes.

export interface MorphStyle {
  /** Seconds for the whole change. */
  dur: number;
  /** 0 = all grains leave together; towards 1 = one after another. */
  stagger: number;
  /** Weights of the start order: sweep along `axis`, from the centre, chance, from a point. Negative runs a term backwards. */
  keyW: readonly [number, number, number, number];
  axis: readonly [number, number, number];
  /** Measure the start order on the old shape (1) or the new one (0). */
  fromA: number;
  /** Detour half way: spread out (× radius), swirl (radians), rise (× radius). */
  expand: number;
  swirl: number;
  lift: number;
  /** Turbulence half way. */
  turb: number;
}

const style = (s: MorphStyle) => s;

export const STYLES = {
  /** From scattered dust into the first shape: a spiral gathering, edge first. */
  gather: style({ dur: 3.6, stagger: 0.55, keyW: [0, -1, 0.35, 0], axis: [1, 0, 0], fromA: 0, expand: 0, swirl: 2.4, lift: 0, turb: 1.6 }),
  /** A wind sweeping across: left to right. */
  drift: style({ dur: 2.7, stagger: 0.5, keyW: [1, 0, 0.4, 0], axis: [1, 0.25, 0], fromA: 0, expand: 0.3, swirl: 0.35, lift: 0.2, turb: 2.2 }),
  /** Drawn in by a whirl from the centre out. */
  vortex: style({ dur: 2.8, stagger: 0.45, keyW: [0, 1, 0.3, 0], axis: [1, 0, 0], fromA: 0, expand: 0.15, swirl: 3.4, lift: 0, turb: 1.2 }),
  /** Blown apart, then gathered. */
  explode: style({ dur: 2.5, stagger: 0.3, keyW: [0, 0, 1, 0], axis: [1, 0, 0], fromA: 0, expand: 1.0, swirl: 0.3, lift: 0, turb: 2.6 }),
  /** Rising from the bottom up. */
  rise: style({ dur: 2.7, stagger: 0.55, keyW: [1, 0, 0.35, 0], axis: [0, 1, 0], fromA: 0, expand: 0.1, swirl: 0.2, lift: 0.6, turb: 2.0 }),
  /** A ripple from a point (a click). */
  ripple: style({ dur: 2.5, stagger: 0.55, keyW: [0, 0, 0.25, 1], axis: [1, 0, 0], fromA: 1, expand: 0.25, swirl: 0.8, lift: 0, turb: 1.8 }),
  /** Quick: for a reply to an action. */
  snap: style({ dur: 1.3, stagger: 0.25, keyW: [0, 1, 0.3, 0], axis: [1, 0, 0], fromA: 0, expand: 0.05, swirl: 1.4, lift: 0, turb: 0.9 }),
};

export type StyleName = keyof typeof STYLES;

export function isStyle(name: string | undefined): name is StyleName {
  return !!name && Object.prototype.hasOwnProperty.call(STYLES, name);
}
