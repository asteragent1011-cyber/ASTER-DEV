/**
 * Luma — the default ASTER companion — built the same way as the desktop's
 * (src/components/aster/AsterBlobAvatar.tsx): a superellipse "pebble" with
 * its own top and bottom, in a 228-unit box centred on (114, 126). The
 * numbers match the desktop's PEBBLES.luma and COMPANION_PALETTES.luma, so the
 * phone's mascot is the same soft mochi.
 */
const CY = 126;
const PEBBLE = { rx: 98, top: 92, bottom: 78, nTop: 2.2, nBottom: 3.2, faceY: 8 };

function pebblePath(): string {
  const steps = 96;
  const pow = (v: number, n: number) => Math.sign(v) * Math.abs(v) ** (2 / n);
  const points: string[] = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    const c = Math.cos(t);
    const s = Math.sin(t);
    const upper = s < 0;
    const n = upper ? PEBBLE.nTop : PEBBLE.nBottom;
    const x = 114 + PEBBLE.rx * pow(c, n);
    const y = CY + (upper ? PEBBLE.top : PEBBLE.bottom) * pow(s, n);
    points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return `M${points.join('L')}Z`;
}

export const LUMA = {
  d: pebblePath(),
  /** Where the face sits: between the eyes. */
  face: { x: 114, y: CY + PEBBLE.faceY },
  palette: { light: '#FFFFFF', mid: '#F4EEE8', deep: '#D9CBBE', accent: '#F2B8A8', ink: '#2A2622' },
} as const;

/** A four-point twinkle for the celebration burst. */
export const STAR =
  'M16,1.5c1.1,7.6 6.9,13.4 14.5,14.5 -7.6,1.1 -13.4,6.9 -14.5,14.5C14.9,22.9 9.1,17.1 1.5,16 9.1,14.9 14.9,9.1 16,1.5Z';
