import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';

import { useTheme } from '@/state/settings';

/** The ground every glass surface sits on: the theme's gradient and a few soft glows. */
export function Backdrop() {
  const theme = useTheme();
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearGradient colors={theme.gradient} style={StyleSheet.absoluteFill} />
      <Svg style={StyleSheet.absoluteFill} viewBox="0 0 100 100" preserveAspectRatio="none">
        <Defs>
          {theme.blobs.map(([color], i) => (
            <RadialGradient key={i} id={`glow${i}`} cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor={color} stopOpacity={theme.dark ? 0.55 : 0.9} />
              <Stop offset="1" stopColor={color} stopOpacity={0} />
            </RadialGradient>
          ))}
        </Defs>
        {theme.blobs.map(([, cx, cy, r], i) => (
          <Circle key={i} cx={cx} cy={cy} r={r} fill={`url(#glow${i})`} />
        ))}
      </Svg>
    </View>
  );
}
