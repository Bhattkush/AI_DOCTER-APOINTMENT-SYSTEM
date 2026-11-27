import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { AlertCircle, ArrowLeft, ArrowRight, ChevronRight, HeartPulse, Inbox } from './icons'

export const c = {
  bg: '#F4F8FB', white: '#FFFFFF', ink: '#102539', muted: '#516A7B', line: '#D7E5EC',
  blue: '#1555C4', paleBlue: '#E7F0FF', dark: '#102C48', teal: '#087B70', paleTeal: '#DFF5EF',
  red: '#9C2434', paleRed: '#FFF0F2', amber: '#824706', paleAmber: '#FFF1D9',
}

export function Brand({ light = false }) {
  return <View style={s.brand}><View style={[s.mark, light && s.markLight]}><HeartPulse size={23} color={light ? c.teal : c.white} /></View>
    <Text style={[s.brandText, light && { color: c.white }]}>MediConnect<Text style={{ color: light ? '#8FE6D6' : c.teal }}> AI</Text></Text></View>
}

export function Button({ children, onPress, icon: Icon, kind = 'primary', busy, disabled }) {
  const danger = kind === 'danger'
  const primary = kind === 'primary'
  const color = primary ? c.white : danger ? c.red : c.blue
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }} disabled={disabled || busy} onPress={onPress} style={({ pressed }) =>
    [s.button, primary ? s.primary : danger ? s.danger : s.secondary, (pressed || disabled) && s.faded]}>
    {busy ? <ActivityIndicator color={color} /> : Icon ? <Icon color={color} size={18} /> : null}
    <Text style={[s.buttonText, { color }]}>{children}</Text>
  </Pressable>
}

export function IconButton({ label, icon: Icon, onPress }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [s.iconButton, pressed && s.faded]}><Icon size={22} color={c.ink} /></Pressable>
}

export function Field({ label, hint, ...props }) {
  return <View style={s.field}><Text style={s.label}>{label}</Text><TextInput accessibilityLabel={label} placeholderTextColor={c.muted} style={s.input} {...props} />{hint && <Text style={s.note}>{hint}</Text>}</View>
}

export function Screen({ children, refreshControl, footer }) {
  return <>
    <ScrollView style={s.scroll} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" refreshControl={refreshControl}>{children}</ScrollView>
    {footer && <View style={s.footer}><View style={s.footerContent}>{footer}</View></View>}
  </>
}

export function Header({ title, subtitle, back }) {
  return <View style={s.heading}>
    {back && <IconButton label="Go back" icon={ArrowLeft} onPress={back} />}
    {subtitle && <Text style={s.note}>{subtitle}</Text>}
    <Text accessibilityRole="header" style={s.title}>{title}</Text>
  </View>
}

export function Section({ title, children, action, actionLabel = 'See all' }) {
  return <View style={s.section}><View style={s.sectionTitle}><Text accessibilityRole="header" style={s.h2}>{title}</Text>
    {action && <Pressable accessibilityRole="button" onPress={action} hitSlop={8} style={s.row}><Text style={s.link}>{actionLabel}</Text><ArrowRight color={c.blue} size={15} /></Pressable>}</View>{children}</View>
}

export function Card({ children, style }) { return <View style={[s.card, style]}>{children}</View> }
export function Copy({ children, style }) { return <Text style={[s.copy, style]}>{children}</Text> }

export function Row({ title, subtitle, icon: Icon, accessory, onPress, selected }) {
  const layout = <>
    {Icon && <View style={s.tile}><Icon size={21} color={c.teal} /></View>}
    <View style={s.grow}><Text style={s.rowTitle}>{title}</Text>{subtitle && <Text style={s.note}>{subtitle}</Text>}</View>
    {accessory || (onPress && <ChevronRight color={c.muted} size={19} />)}
  </>
  return onPress
    ? <Pressable accessibilityRole={selected === undefined ? 'button' : 'radio'} accessibilityState={selected === undefined ? undefined : { checked: selected }}
        onPress={onPress} style={({ pressed }) => [s.listRow, selected && s.selectedRow, pressed && s.pressed]}>{layout}</Pressable>
    : <View style={s.listRow}>{layout}</View>
}

export function Chip({ children, selected, onPress }) {
  if (!onPress) return <View style={s.chip}><Text style={s.chipText}>{children}</Text></View>
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: !!selected }} onPress={onPress} style={[s.chip, selected && s.selected]}>
    <Text style={[s.chipText, selected && { color: c.white }]}>{children}</Text></Pressable>
}

export function Notice({ children, retry }) {
  if (!children) return null
  return <View style={s.notice} accessibilityLiveRegion="polite"><AlertCircle size={19} color={c.red} /><View style={s.grow}>
    <Text style={s.noticeText}>{children}</Text>{retry && <Pressable accessibilityRole="button" onPress={retry} hitSlop={8}><Text style={s.link}>Try again</Text></Pressable>}
  </View></View>
}

export function Loading({ label = 'Loading…' }) {
  return <View style={s.loading} accessibilityLiveRegion="polite"><ActivityIndicator color={c.blue} /><Text style={s.note}>{label}</Text></View>
}

export function Empty({ title, detail, icon: Icon = Inbox }) {
  return <Card style={s.empty}><View style={s.tile}><Icon size={22} color={c.teal} /></View><Text style={s.rowTitle}>{title}</Text>
    {detail && <Copy style={{ textAlign: 'center' }}>{detail}</Copy>}</Card>
}

export function Result({ resource, children, label }) {
  if (resource.status === 'loading') return <Loading label={label} />
  if (resource.status === 'error') return <Notice retry={resource.reload}>{resource.error}</Notice>
  return resource.status === 'ready' ? children(resource.value) : null
}

export function Pager({ page, setOffset, previousLabel = 'Previous', nextLabel = 'Next' }) {
  if (!page.offset && !page.has_more) return null
  return <View style={s.between}><Button kind="secondary" disabled={!page.offset} onPress={() => setOffset(Math.max(0, page.offset - page.limit))}>{previousLabel}</Button>
    <Button kind="secondary" disabled={!page.has_more} onPress={() => setOffset(page.offset + page.limit)}>{nextLabel}</Button></View>
}

export const s = StyleSheet.create({
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  mark: { width: 43, height: 43, borderRadius: 14, backgroundColor: c.teal, alignItems: 'center', justifyContent: 'center' },
  markLight: { backgroundColor: '#DFF8F2' },
  brandText: { color: c.ink, fontSize: 21, fontWeight: '800', letterSpacing: -0.6 },
  scroll: { flex: 1 },
  footer: { backgroundColor: c.white, borderTopWidth: 1, borderTopColor: c.line },
  footerContent: { width: '100%', maxWidth: 680, alignSelf: 'center', gap: 7, paddingVertical: 10, paddingHorizontal: 20 },
  content: { flexGrow: 1, width: '100%', maxWidth: 680, alignSelf: 'center', padding: 20, paddingBottom: 28, gap: 17 },
  heading: { gap: 7, paddingVertical: 4, alignItems: 'flex-start' },
  title: { color: c.ink, fontSize: 33, letterSpacing: -1.2, fontWeight: '800' },
  h2: { color: c.ink, fontSize: 20, letterSpacing: -0.45, fontWeight: '800', flexShrink: 1 },
  section: { gap: 11 },
  sectionTitle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 31, gap: 8 },
  copy: { color: c.muted, fontSize: 15, lineHeight: 22 },
  note: { color: c.muted, fontSize: 13, lineHeight: 18 },
  link: { color: c.blue, fontSize: 14, fontWeight: '700', paddingVertical: 4 },
  label: { color: c.ink, fontSize: 14, fontWeight: '700' },
  field: { gap: 7 },
  input: { backgroundColor: c.white, color: c.ink, fontSize: 16, paddingHorizontal: 14, paddingVertical: 11, minHeight: 52, borderWidth: 1, borderColor: '#B9CFDD', borderRadius: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  between: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  stack: { gap: 9 },
  grow: { flex: 1, minWidth: 0, gap: 3 },
  card: { backgroundColor: c.white, borderWidth: 1, borderColor: c.line, borderRadius: 23, padding: 17, gap: 12 },
  listRow: { minHeight: 72, backgroundColor: c.white, borderWidth: 1, borderColor: c.line, borderRadius: 19, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 11 },
  pressed: { backgroundColor: c.paleBlue },
  selectedRow: { borderColor: c.blue, backgroundColor: c.paleBlue },
  rowTitle: { color: c.ink, fontSize: 16, lineHeight: 21, fontWeight: '700' },
  tile: { width: 44, height: 44, borderRadius: 14, backgroundColor: c.paleTeal, justifyContent: 'center', alignItems: 'center' },
  iconButton: { width: 46, height: 46, borderRadius: 15, borderWidth: 1, borderColor: c.line, backgroundColor: c.white, alignItems: 'center', justifyContent: 'center' },
  button: { minHeight: 50, borderRadius: 14, paddingHorizontal: 15, paddingVertical: 11, justifyContent: 'center', alignItems: 'center', flexDirection: 'row', gap: 8, borderWidth: 1 },
  primary: { backgroundColor: c.blue, borderColor: c.blue },
  secondary: { backgroundColor: c.white, borderColor: '#BFD5E7' },
  danger: { backgroundColor: c.paleRed, borderColor: '#F1BCC4' },
  buttonText: { flexShrink: 1, textAlign: 'center', fontWeight: '700', fontSize: 15 },
  faded: { opacity: .66 },
  chip: { minHeight: 42, paddingHorizontal: 13, paddingVertical: 8, justifyContent: 'center', borderRadius: 18, backgroundColor: c.paleBlue, borderWidth: 1, borderColor: '#CCDCF6' },
  selected: { backgroundColor: c.blue, borderColor: c.blue },
  chipText: { color: c.blue, fontSize: 13, fontWeight: '700' },
  empty: { alignItems: 'center', paddingVertical: 23 },
  loading: { flexDirection: 'row', alignItems: 'center', padding: 20, gap: 10, justifyContent: 'center' },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, padding: 13, borderWidth: 1, borderColor: '#EDC4CC', borderRadius: 15, backgroundColor: c.paleRed },
  noticeText: { color: c.red, fontSize: 14, lineHeight: 20 },
})
