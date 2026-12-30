import Svg, { Circle, Path } from 'react-native-svg'

/** The Overseer's mark, as on the desktop: a night lamp, left on while the person is away. */
export function OverseerMark({ size, ink }: { size: number; ink: string }) {
  const line = {
    stroke: ink,
    strokeWidth: 1.7,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    fill: 'none',
  } as const
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path {...line} d="M9 5.6V5a3 3 0 0 1 6 0v.6" />
      <Path {...line} d="M5.6 7.8h12.8" />
      <Path {...line} d="M7.4 7.8 5.8 18.6h12.4L16.6 7.8" />
      <Path {...line} d="M4.6 21.2h14.8" />
      <Circle {...line} cx="12" cy="13.4" r="2.7" />
    </Svg>
  )
}
