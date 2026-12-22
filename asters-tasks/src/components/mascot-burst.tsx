import { useEffect, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { LUMA } from '@/components/luma-path';
import { Mascot, Sparkle } from '@/components/mascot';

const SIZE = 150;
const LAND_MS = 380;
const TOTAL_MS = 1450;
/** Where each sparkle flies to, relative to the mascot's centre, and its size. */
const SPARKS = [
  { x: -92, y: -58, s: 22 },
  { x: 88, y: -74, s: 18 },
  { x: -70, y: 52, s: 14 },
  { x: 96, y: 34, s: 16 },
] as const;

/**
 * The swipe-to-run easter egg: Luma hops up from the bottom, lands with a
 * squash, grins ^ ^, throws a few sparkles and floats away. It plays once on
 * mount, so the caller re-keys it per play; once it has faded it is inert
 * (transparent, untouchable). Reduced motion gets a quiet fade instead.
 */
export function MascotBurst() {
  const { height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const [happy, setHappy] = useState(reduced);

  const y = useSharedValue(0);
  const sx = useSharedValue(1);
  const sy = useSharedValue(1);
  const opacity = useSharedValue(0);
  const spark = useSharedValue(0);

  useEffect(() => {
    if (reduced) {
      y.value = 0;
      sx.value = 1;
      sy.value = 1;
      spark.value = 0;
      opacity.value = withSequence(
        withTiming(1, { duration: 200 }),
        withDelay(800, withTiming(0, { duration: 250 })),
      );
      return;
    }

    const ease = Easing.out(Easing.cubic);
    opacity.value = withSequence(
      withTiming(1, { duration: 120 }),
      withDelay(TOTAL_MS - 120 - 380, withTiming(0, { duration: 380 })),
    );
    y.value = withSequence(
      withTiming(height * 0.55, { duration: 0 }),
      withTiming(-24, { duration: LAND_MS - 80, easing: ease }),
      withTiming(0, { duration: 80, easing: Easing.in(Easing.quad) }),
      withDelay(560, withTiming(-height * 0.45, { duration: 430, easing: Easing.in(Easing.cubic) })),
    );
    // Stretch on the way up, squash on landing, wobble back.
    sx.value = withSequence(
      withTiming(0.86, { duration: LAND_MS - 80 }),
      withTiming(1.22, { duration: 90 }),
      withSpring(1, { damping: 6, stiffness: 260 }),
    );
    sy.value = withSequence(
      withTiming(1.16, { duration: LAND_MS - 80 }),
      withTiming(0.8, { duration: 90 }),
      withSpring(1, { damping: 6, stiffness: 260 }),
    );
    spark.value = withSequence(
      withTiming(0, { duration: 0 }),
      withDelay(LAND_MS, withTiming(1, { duration: 700, easing: ease })),
    );
    const grin = setTimeout(() => setHappy(true), LAND_MS);
    return () => clearTimeout(grin);
  }, [reduced, height, y, sx, sy, opacity, spark]);

  const body = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: y.value }, { scaleX: sx.value }, { scaleY: sy.value }],
  }));

  return (
    <View style={styles.overlay} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {SPARKS.map((s, i) => (
        <SparkleView key={i} {...s} progress={spark} />
      ))}
      <Animated.View style={[styles.mascot, body]}>
        <Mascot size={SIZE} happy={happy} />
      </Animated.View>
    </View>
  );
}

function SparkleView({ x, y, s, progress }: { x: number; y: number; s: number; progress: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const p = progress.value;
    return {
      opacity: p === 0 ? 0 : 1 - p,
      transform: [{ translateX: x * p }, { translateY: y * p }, { scale: 0.3 + Math.sin(p * Math.PI) }, { rotate: `${p * 90}deg` }],
    };
  });
  return (
    <Animated.View style={[styles.spark, style]}>
      <Sparkle size={s} color={s % 4 === 0 ? LUMA.palette.accent : LUMA.palette.deep} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mascot: { width: SIZE, height: SIZE },
  spark: { position: 'absolute' },
});
