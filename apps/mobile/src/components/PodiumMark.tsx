import { View } from 'react-native'
import Svg, { Path, Rect } from 'react-native-svg'

/** The app's mark, as on the icon: the same art as `assets/icon.svg`, with its corners cut. */
export function PodiumMark({ size = 60 }: { size?: number }) {
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel="Podium"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.225,
        borderCurve: 'continuous',
        overflow: 'hidden',
      }}
    >
      <Svg width={size} height={size} viewBox="0 0 1024 1024">
        <Rect width={1024} height={1024} fill="#17150f" />
        <Path d="M-40 912 L1064 712 L1064 1064 L-40 1064 Z" fill="#b8944f" />
        <Path
          transform="translate(545 512) scale(4.3) translate(-378.35 -383.8)"
          fill="#f5eddd"
          d="M366.5 237.84C382.17 237.71 397.83 237.84 413.5 237.78C425.68 237.74 439.18 238.04 448.67 246.85C460.33 257.68 459.8 274.99 458.13 289.5C455.82 309.57 451.8 329.66 448.22 349.54C444.43 370.55 440.9 393.5 423.35 407.89C414.65 415.02 403.67 419.09 392.5 419.97C382.97 420.71 372.86 419.07 363.5 420.64C355.77 457.07 348.03 493.51 340.3 529.94C325.83 529.94 311.37 529.94 296.9 529.94C320.1 432.57 343.3 335.21 366.5 237.84ZM394.5 273.09C386.93 309.23 379.35 345.36 371.78 381.5C374.8 382.45 377.72 382.46 380.97 382.5C384.65 382.54 388.56 382.49 392.13 381.56C405.6 378.03 406.84 360.73 409.13 349.53C411.59 337.55 413.67 325.5 416.04 313.5C417.79 304.62 423.82 285.42 418.98 277.55C414.65 270.5 401.34 272.07 394.5 273.09Z"
        />
      </Svg>
    </View>
  )
}
