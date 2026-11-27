import Svg, { Path } from 'react-native-svg'

function glyph(d) {
  return function Icon({ color = '#102539', size = 24, strokeWidth = 1.8 }) {
    return <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false}>
      <Path d={d} fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  }
}

export const AlertCircle = glyph('M12 8v4.5m0 3.5h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z')
export const ArrowLeft = glyph('M20 12H4m7-6-7 6 7 6')
export const ArrowRight = glyph('M4 12h16m-7-6 7 6-7 6')
export const Bell = glyph('M18.5 10a6.5 6.5 0 0 0-13 0c0 4-1.5 5-2 6.5h17c-1-1.5-2-2.5-2-6.5ZM10 20h4')
export const Building2 = glyph('M4 21V8h6m0 13V3h10v18H4Zm10-14h2m-2 4h2m-2 4h2m-9-3h.1M7 16h.1')
export const CalendarDays = glyph('M7 3v4m10-4v4M4 10h16M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2 9h.1m4 0h.1m4 0h.1M8 17.5h.1m4 0h.1')
export const Check = glyph('m5 12 4.5 4.5L19 7')
export const ChevronRight = glyph('m9 5 7 7-7 7')
export const CircleDollarSign = glyph('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm2.5-13H11a2 2 0 1 0 0 4h2a2 2 0 1 1 0 4H9.5M12 6v2m0 8v2')
export const ClipboardList = glyph('M9 5H6v16h12V5h-3m-6-2h6v4H9V3Zm0 9h6m-6 4h6')
export const Clock = glyph('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-14v5l3 2')
export const Compass = glyph('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-4-5 2.5-5.5L16 8l-2.5 5.5L8 16Z')
export const FileHeart = glyph('M13 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9Zm0 0v6h6m-7 9-3-2.7a1.8 1.8 0 0 1 3-2 1.8 1.8 0 0 1 3 2Z')
export const HeartPulse = glyph('M3 12h4l2-4 3 8 2.5-4H21m-1.8 3c-2 2-5 4.3-7.2 6-2.1-1.7-5.2-4-7.3-6M3.1 9.2C2 4 8.2 2 12 6.2c3.8-4.2 10-2.2 8.9 3')
export const House = glyph('m3 10 9-7 9 7m-2-1v12H5V9m5 12v-7h4v7')
export const Inbox = glyph('m3 13 3-8h12l3 8v6H3Zm0 0h5l1.5 3h5l1.5-3h5')
export const LockKeyhole = glyph('M7 10V7a5 5 0 0 1 10 0v3M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Zm6 5v2')
export const LogOut = glyph('M11 4H4v16h7m3-13 5 5-5 5m-6-5h11')
export const Mic = glyph('M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3Zm-6 8a6 6 0 0 0 12 0m-6 6v4m-3 0h6')
export const Search = glyph('M15.5 15.5 21 21M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z')
export const ShieldCheck = glyph('M12 3 5 6v6c0 4 3.7 7 7 9 3.3-2 7-5 7-9V6Zm-3 9 2 2 4-4')
export const Square = glyph('M6 5h12a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z')
export const Stethoscope = glyph('M5 3H3v6a5 5 0 0 0 10 0V3h-2M8 14v1a5 5 0 0 0 10 0v-1m0 0a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z')
export const UserRound = glyph('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2')
export const Volume2 = glyph('M4 9h4l5-5v16l-5-5H4Zm12 0a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10')
