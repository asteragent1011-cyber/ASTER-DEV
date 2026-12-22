import Svg, { Circle, ClipPath, Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { LUMA, STAR } from '@/components/luma-path';

const BOX = 228;
const PAD = 14;
const EYE = { rx: 7, ry: 9.5 };
const EYE_GAP = 26;

/**
 * Luma, the ASTER companion, as on the desktop (AsterBlobAvatar): a soft
 * matte pebble lit from the upper left, two small dark eyes with a
 * catch-light, a blush and a tiny smile — or the closed ^ ^ when happy.
 * Always drawn in its own colours, whatever the theme.
 */
export function Mascot({ size, happy }: { size: number; happy: boolean }) {
  const p = LUMA.palette;
  const { x: fx, y: fy } = LUMA.face;
  const arc = (x: number) =>
    `M${x - EYE.rx * 1.15},${EYE.ry * 0.4} Q${x},${EYE.ry * 0.4 - EYE.ry * 1.5} ${x + EYE.rx * 1.15},${EYE.ry * 0.4}`;
  return (
    <Svg width={size} height={size} viewBox={`${-PAD} ${-PAD} ${BOX + PAD * 2} ${BOX + PAD * 2}`}>
      <Defs>
        <RadialGradient id="body" cx="38%" cy="26%" r="88%">
          <Stop offset="0" stopColor={p.light} />
          <Stop offset="0.55" stopColor={p.mid} />
          <Stop offset="1" stopColor={p.deep} />
        </RadialGradient>
        <LinearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0.55" stopColor={p.deep} stopOpacity={0} />
          <Stop offset="1" stopColor={p.deep} stopOpacity={0.45} />
        </LinearGradient>
        <RadialGradient id="gloss" cx="34%" cy="20%" r="34%">
          <Stop offset="0" stopColor="#fff" stopOpacity={0.85} />
          <Stop offset="1" stopColor="#fff" stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id="blush" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={p.accent} stopOpacity={0.75} />
          <Stop offset="1" stopColor={p.accent} stopOpacity={0} />
        </RadialGradient>
        <ClipPath id="clip">
          <Path d={LUMA.d} />
        </ClipPath>
      </Defs>

      <Path d={LUMA.d} fill="url(#body)" />
      <G clipPath="url(#clip)">
        <Rect x={0} y={0} width={BOX} height={BOX} fill="url(#shade)" />
        <Rect x={0} y={0} width={BOX} height={BOX} fill="url(#gloss)" />
      </G>
      <Path d={LUMA.d} fill="none" stroke={p.deep} strokeOpacity={0.35} strokeWidth={1.5} />

      <G transform={`translate(${fx} ${fy})`}>
        <Ellipse cx={-EYE_GAP - 14} cy={EYE.ry + 8} rx={15} ry={9} fill="url(#blush)" />
        <Ellipse cx={EYE_GAP + 14} cy={EYE.ry + 8} rx={15} ry={9} fill="url(#blush)" />
        {happy ? (
          <G fill="none" stroke={p.ink} strokeWidth={EYE.rx * 0.6} strokeLinecap="round">
            <Path d={arc(-EYE_GAP)} />
            <Path d={arc(EYE_GAP)} />
          </G>
        ) : (
          <G>
            {[-1, 1].map((side) => (
              <G key={side}>
                <Ellipse cx={side * EYE_GAP} cy={0} rx={EYE.rx} ry={EYE.ry} fill={p.ink} />
                <Circle cx={side * EYE_GAP + EYE.rx * 0.35} cy={-EYE.ry * 0.38} r={EYE.rx * 0.36} fill="#fff" />
              </G>
            ))}
          </G>
        )}
        <Path d={`M-6,${EYE.ry + 6} Q0,${EYE.ry + 11} 6,${EYE.ry + 6}`} fill="none" stroke={p.ink} strokeWidth={2.6} strokeLinecap="round" />
      </G>
    </Svg>
  );
}

/** A lone twinkle for the celebration burst. */
export function Sparkle({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32">
      <Path d={STAR} fill={color} />
    </Svg>
  );
}
