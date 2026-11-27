import { useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder } from 'expo-audio'
import { File } from 'expo-file-system'
import * as Speech from 'expo-speech'
import { Mic, Search, Square, Volume2 } from './icons'
import { ApiError, api } from './api'
import { useAction, useData } from './data'
import { Button, Card, Chip, Copy, Field, Header, Notice, Screen, c, s } from './ui'

function cleanSearch(text) {
  return text.trim()
    .replace(/^(?:please\s+)?(?:find|search for|show me|look for|book(?: an appointment)? with)\s+/i, '')
    .replace(/^(?:a\s+|an\s+|the\s+)?(?:(?:doctor|clinic)\s+(?:called|named)\s+|dr\.?\s+)/i, '')
    .replace(/\s+(?:please|near me)\s*[.!?]*$/i, '')
    .replace(/[.!?]+$/, '').slice(0, 100)
}

export function Voice({ go, back }) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY)
  const [recording, setRecording] = useState(false)
  const [text, setText] = useState('')
  const [type, setType] = useState('doctors')
  const live = useRef(false)
  const timer = useRef(null)
  const active = useRef(true)
  const upload = useRef(null)
  const { run, busy, error, setError } = useAction()
  const specials = useData('/specializations?limit=100')

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      clearTimeout(timer.current)
      upload.current?.abort()
      void Speech.stop().catch(() => null)
      if (live.current) {
        live.current = false
        void Promise.resolve().then(() => recorder.stop()).then(() => {
          if (recorder.uri) new File(recorder.uri).delete()
        }).catch(() => null).finally(() => setAudioModeAsync({ allowsRecording: false }).catch(() => null))
      }
    }
  }, [recorder])

  const finish = () => {
    if (!live.current) return
    live.current = false
    clearTimeout(timer.current)
    setRecording(false)
    return run(async () => {
      let file
      try {
        await recorder.stop()
        if (!recorder.uri) throw new ApiError('The recording didn’t save. Try again or type a search.')
        file = new File(recorder.uri)
        const controller = new AbortController()
        upload.current = controller
        const result = await api('/patient-mobile/voice-search', { method: 'POST', upload: file, signal: controller.signal })
        if (active.current) {
          setText(result.text)
          if (/\bclinic\b/i.test(result.text)) setType('clinics')
        }
      } finally {
        upload.current = null
        try { if (file?.exists) file.delete() } catch { /* File is in the app’s temporary cache. */ }
        await setAudioModeAsync({ allowsRecording: false }).catch(() => null)
      }
    })
  }

  const start = () => run(async () => {
    const permission = await AudioModule.requestRecordingPermissionsAsync()
    if (!permission.granted) throw new ApiError('Microphone access was declined. You can type your search below.')
    await Speech.stop()
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true })
    try {
      await recorder.prepareToRecordAsync()
      if (!active.current) {
        await recorder.stop().catch(() => null)
        if (recorder.uri) { try { new File(recorder.uri).delete() } catch {} }
        await setAudioModeAsync({ allowsRecording: false })
        return
      }
      recorder.record()
      live.current = true
      setRecording(true)
      timer.current = setTimeout(finish, 15000)
    } catch (cause) {
      await setAudioModeAsync({ allowsRecording: false }).catch(() => null)
      throw cause
    }
  })

  const search = () => {
    const term = cleanSearch(text)
    if (!term) return setError('Enter a doctor, specialty or clinic name.')
    const specialty = type === 'doctors' && specials.value?.items.find(item =>
      item.name.toLowerCase() === term.replace(/^(a|an)\s+/i, '').toLowerCase())
    go('find', { type, term: specialty ? '' : term, specialization: specialty?.id })
  }

  return <Screen><Header title="Voice assistant" subtitle="Appointment search" back={recording ? undefined : back} />
    <View style={styles.stage}><View style={styles.mic}><Mic color="#A2EDDF" size={44} strokeWidth={1.5} /></View>
      <Text style={styles.heading}>{recording ? 'Listening…' : 'Find care by voice'}</Text>
      <Text style={styles.detail}>Say a doctor, specialty or clinic name.</Text>
    </View>
    <Copy>Recordings are sent to the transcription service to create a search. Only share the name you’re looking for.</Copy>
    <Button icon={recording ? Square : Mic} busy={busy} onPress={recording ? finish : start}>
      {recording ? 'Stop and transcribe' : 'Record voice search'}
    </Button>
    <Button kind="secondary" icon={Volume2} disabled={recording || busy}
      onPress={() => Speech.speak('Say a doctor, specialty, or clinic name. You can review your search before continuing.')}>Hear search instructions</Button>
    <Card><Field label="Review or type your search" value={text} onChangeText={setText} maxLength={250} editable={!recording && !busy}
      returnKeyType="search" onSubmitEditing={search} />
      <View style={s.wrap}>
        <Chip selected={type === 'doctors'} onPress={() => setType('doctors')}>Doctors</Chip>
        <Chip selected={type === 'clinics'} onPress={() => setType('clinics')}>Clinics</Chip>
      </View>
      <Button disabled={recording || busy} icon={Search} onPress={search}>Find care</Button>
    </Card><Notice>{error}</Notice>
  </Screen>
}

const styles = StyleSheet.create({
  stage: { alignItems: 'center', padding: 24, borderRadius: 27, backgroundColor: c.dark, gap: 9 },
  mic: { alignItems: 'center', justifyContent: 'center', width: 84, height: 84, borderRadius: 31, backgroundColor: '#235366' },
  heading: { color: c.white, fontSize: 24, fontWeight: '800' },
  detail: { color: '#DDEBF4', fontSize: 15, textAlign: 'center' },
})
