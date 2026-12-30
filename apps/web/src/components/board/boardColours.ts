import type { BoardSubCanvasColour } from "@t3tools/contracts/board";

// R16: a Sub-canvas is drawn in its colour as a tinted area with a border. The colours are the
// ones T3 Code offers for project icons (apps/web/src/projectIconColors.ts); Tailwind needs each
// class written out in full to find it.
const SUB_CANVAS_COLOUR_CLASS: Record<BoardSubCanvasColour, string> = {
  gray: "border-gray-500/60 bg-gray-500/8",
  red: "border-red-500/60 bg-red-500/8",
  orange: "border-orange-500/60 bg-orange-500/8",
  amber: "border-amber-500/60 bg-amber-500/8",
  yellow: "border-yellow-500/60 bg-yellow-500/8",
  lime: "border-lime-500/60 bg-lime-500/8",
  green: "border-green-500/60 bg-green-500/8",
  emerald: "border-emerald-500/60 bg-emerald-500/8",
  teal: "border-teal-500/60 bg-teal-500/8",
  cyan: "border-cyan-500/60 bg-cyan-500/8",
  sky: "border-sky-500/60 bg-sky-500/8",
  blue: "border-blue-500/60 bg-blue-500/8",
  indigo: "border-indigo-500/60 bg-indigo-500/8",
  violet: "border-violet-500/60 bg-violet-500/8",
  purple: "border-purple-500/60 bg-purple-500/8",
  fuchsia: "border-fuchsia-500/60 bg-fuchsia-500/8",
  pink: "border-pink-500/60 bg-pink-500/8",
  rose: "border-rose-500/60 bg-rose-500/8",
};

/** The classes that draw a Sub-canvas in its colour, or plainly when it has none. */
export function subCanvasColourClass(colour: BoardSubCanvasColour | null): string {
  return colour === null ? "border-border bg-muted/24" : SUB_CANVAS_COLOUR_CLASS[colour];
}
