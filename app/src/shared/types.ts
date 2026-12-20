/** Shared between main, preload, renderer and the Remotion composition. */

export interface DisplayInfo {
  id: number; scale: number
  pointWidth: number; pointHeight: number
  width: number; height: number
}
export interface CursorShape { file: string; hotspot: [number, number]; size: [number, number] }
export interface ClickEvent { t: number; type: 'down' | 'up'; button: string; x: number; y: number }

/** events.json written by recorder/narrate.py. All `t` are host-clock seconds. */
export interface RecordingEvents {
  version: number
  display: DisplayInfo
  fps: number
  tLaunch: number; tEnd: number
  t0Video: number; t0Mic: number | null
  videoDuration: number; videoFrames: number
  cursors: Record<string, CursorShape>
  cursorChanges: [number, string][]
  moves: [number, number, number][]
  clicks: ClickEvent[]
  scrolls: unknown[]
  /** Keyboard shortcuts only (combos with Ctrl/Alt/Win, function keys), host-clock seconds; never plain typing. */
  keys?: { t: number; keys: string }[]
  micOffset: number | null
  pauses?: [number, number][]
  /** Camera (spec §10): its own file on the shared clock, composited at render time, never baked in. */
  t0Camera?: number | null
  cameraOffset?: number | null
  camera?: { width: number; height: number; duration: number } | null
  /** System audio (spec §15): its own file on the shared clock. */
  t0System?: number | null
  systemOffset?: number | null
  /** Set by recorder/narrate_win.py; absent on macOS recordings. */
  platform?: Platform
  encoder?: string
  files: { screen: string; mic: string | null; camera?: string | null; system?: string | null }
  /** 'import' = an outside video brought in with Upload (no cursor, no clicks); absent for recordings. */
  source?: 'import'
  originalName?: string
  /** Imports: where the speaker's face is (video pixels), for punch-ins and vertical crops; `face` is its size when found. */
  focus?: [number, number]
  face?: { w: number; h: number } | null
}

export interface Project {
  dir: string
  name: string
  createdAt: string
  events: RecordingEvents
  /** http URLs served by the app for the renderer + Remotion. */
  assets: ProjectAssets
  /** Saved edits (project.json); null for a recording that has never been opened in the editor. */
  file: ProjectFile | null
  /** transcript.json, when the recording has been transcribed. */
  transcript: Transcript | null
}

/** A removed stretch of the recording, in seconds relative to the start of screen.mp4. */
export type Cut = [number, number]

export interface Chapter { t: number; title: string }
/** A zoom the user placed by hand (spec §26): zoom in before `t`, hold on (x, y) for `duration`, zoom out. Screen pixels. */
export interface ManualZoom { id: string; t: number; duration: number; x: number; y: number; level: number
  /** Punch-in: jump straight in and out on a cut instead of easing (talking heads). */
  snap?: boolean }
/** Kinetic text (auto-edit): a key phrase that pops in big over the video from `t` for `duration` (source seconds). */
/** pop / title / name, plus the short-template cards: step (top panel of the split layout, `sub` = its label),
 *  point (numbered card, `sub` = the number), band (full-width colour band), check (one line of a checklist panel). */
/** note = a small side note in a corner (text added from the script: on screen, not said). */
export type TextStyle = 'pop' | 'title' | 'name' | 'step' | 'point' | 'band' | 'check' | 'object' | 'note'
/** Visual objects made from what was said (short templates; `style: 'object'`). Everything is drawn, nothing generated:
 *  sticker = an icon on a die-cut sticker with a handwritten label; stat = a number counting up in a ring; search = a search
 *  bar typing the words; notify = a notification card (app or brand named); note = a taped paper note in handwriting;
 *  photo = a taped polaroid of this very moment; behind = one giant word behind the speaker (needs the cut-out); edge =
 *  huge words bleeding off the frame edge; marquee = a scrolling band; doodle = a hand-drawn circle / underline / arrow / star. */
export type ObjKind = 'sticker' | 'stat' | 'search' | 'notify' | 'note' | 'photo' | 'behind' | 'edge' | 'marquee' | 'doodle'
export type TextAnim = 'pop' | 'slide' | 'type' | 'slam'
/** A point in an item's movement: `at` = seconds from the item's start. Between keyframes everything eases smoothly. */
export interface Keyframe { at: number; x: number; y: number; scale: number; rotate: number; opacity: number }
/** Where an on-screen item sits when it has been placed by hand: x/y = its centre as a fraction of the frame. */
export interface Placed { x?: number; y?: number; scale?: number; rotate?: number; opacity?: number; kf?: Keyframe[] }
export type AnimOut = 'none' | 'fade' | 'slide' | 'shrink'
export const TEXT_FONTS = ['Aeonik', 'Helvetica Neue', 'Avenir Next', 'Futura', 'Georgia', 'Didot', 'Impact', 'Marker Felt', 'Chalkboard SE', 'Courier New']
export interface TextPop extends Placed { id: string; t: number; duration: number; text: string; style: TextStyle
  font?: string; color?: string; bg?: string; animOut?: AnimOut
  /** Second line of a name tag ('name' style): the person's role, e.g. "Principal engineer, Microsoft". */
  sub?: string
  /** How it comes in: pop (springs up), slide (rises in), type (typewriter), slam (drops in big). Default pop. */
  anim?: TextAnim
  /** style 'object': which object, its icon (Tabler name), the number for a stat, a doodle's shape. */
  obj?: ObjKind; icon?: string; num?: number; unit?: string; shape?: 'circle' | 'underline' | 'arrow' | 'star' | 'sparkle' | 'heart' | 'squiggle' }
/** Stickers: an emoji or a flat brand shape on top of the video. x/y = centre as a fraction of the frame; size = fraction of frame width. */
export type StickerShape = 'arrow' | 'star' | 'sparkle' | 'heart' | 'burst'
export interface Sticker { id: string; t: number; duration: number; emoji?: string; shape?: StickerShape; color?: Background; x: number; y: number; size: number; rotate: number; opacity?: number; kf?: Keyframe[] }
export const STICKER_EMOJI = ['🔥', '👀', '💯', '🚀', '✨', '😂', '🤯', '👏', '❤️', '✅', '💡', '📌']
export const STICKER_SHAPES: StickerShape[] = ['arrow', 'star', 'sparkle', 'heart', 'burst']
/** B-roll (CapCut-style overlay): a picture or clip shown over the video from `t` for `duration` (source seconds).
 *  `file` is relative to the project folder (media/…). 'full' covers the frame; 'card' floats a rounded card above the speaker. */
export type OverlayShape = 'rect' | 'round' | 'circle' | 'heart' | 'star'
export type Blend = 'normal' | 'screen' | 'multiply' | 'overlay'
export interface Overlay extends Placed { id: string; t: number; duration: number; file: string; kind: 'image' | 'video'; name: string; fit: 'full' | 'card'
  shape?: OverlayShape; blend?: Blend; animIn?: ClipAnim; animOut?: AnimOut
  /** A clip's own length in seconds (it is never shown past its end). */
  length?: number }
export type ClipAnim = 'none' | 'fade' | 'zoom' | 'slide'
/**
 * A clip or still that plays in the main line, pushing the rest along: another video, a picture, a freeze frame, or a
 * reversed / smoothed / steadied piece. `at` = the source second it plays at. `v` = its private time slot past the end of
 * the recording, so text and stickers placed on it keep the same timing model as everything else.
 */
export interface InsertClip { id: string; at: number; v: number; file: string; kind: 'image' | 'video'; name: string; in: number; out: number; volume: number; length?: number; animIn?: ClipAnim; animOut?: AnimOut
  /** Stands in for this stretch of the recording (reversed, slowed or steadied). Smart edit keeps it cut; versions keep the original. */
  replaces?: [number, number] }
/** Background music: one track under the whole video, looped, ducked while anyone speaks. `file` is relative (media/…). */
export interface MusicTrack { file: string; name: string; volume: number; duck: boolean }
/** A spoken line made from typed text with one of the computer's own voices (macOS `say`), placed at source time t. */
export interface Voiceover { id: string; t: number; text: string; voice: string; file: string; duration: number; volume: number
  /** Recorded with the microphone in the editor (CapCut-style voiceover), rather than made from typed text. */
  recorded?: boolean
  /** The video's own sound (voice and computer sound) dips while this voiceover plays. */
  duck?: boolean }
export type ClipOp = 'reverse' | 'slowmo' | 'stabilise' | 'copy'
/** Saved once for the whole app: the colours, font, handle and logo used across every project. */
export interface BrandKit { colors: string[]; font: string; handle: string; logo: string | null }
/** A file the user added to a project (copied into <project>/media). */
export interface MediaFile { file: string; url: string; kind: 'image' | 'video' | 'audio'; name: string; duration?: number }
/** Playback speed for a stretch of the recording (spec §40); 1 = normal. Source seconds. */
export interface SpeedRange { start: number; end: number; rate: number }
/** Privacy mask (spec §49): a rectangle in screen pixels, blurred or painted over, from `start` to `end` (source seconds). */
export interface Mask { id: string; start: number; end: number; x: number; y: number; w: number; h: number; kind: 'blur' | 'solid' }

/**
 * A derivative of the master (add-on §4–5): the same recording with its own removed stretches and a few config
 * overrides (aspect, camera…). Never a rendered file — always editable, always re-exportable from the master.
 */
export type AssetKind = 'quick' | 'linkedin' | 'vertical' | 'teaser' | 'clip'
export interface DerivedAsset {
  id: string
  kind: AssetKind
  name: string
  cuts: Cut[]                      // its own removed stretches (the complement of its selected segments)
  config: Partial<RenderConfig>    // overrides on top of the master config
  createdAt: string
  fromMasterSavedAt: string | null // which master state it was generated from
  note?: string                    // why the generator chose what it chose
}
export const ASSET_LABEL: Record<AssetKind, string> = { quick: 'Quick Demo', linkedin: 'LinkedIn', vertical: 'Vertical Teaser', teaser: '15s Teaser', clip: 'Clip' }

/** project.json — every edit is an instruction here; raw media are never touched (spec §38, §60). Autosaved (§61). */
export interface ProjectFile {
  version: 1
  config: RenderConfig
  cuts: Cut[]
  assets?: DerivedAsset[]
  zooms?: ManualZoom[]
  speeds?: SpeedRange[]
  masks?: Mask[]
  texts?: TextPop[]
  overlays?: Overlay[]
  stickers?: Sticker[]
  music?: MusicTrack | null
  voiceovers?: Voiceover[]
  inserts?: InsertClip[]
  /** Where the user split the video (source seconds); a split only divides, nothing is removed. */
  splits?: number[]
  /** When the automatic first edit of an uploaded video ran (it runs once; "Auto-edit again" redoes it). */
  autoEditedAt?: string
  template?: TemplateRun | null
  chapters?: Chapter[]
  /** Stand-alone moments (source seconds) the user kept from the Smart Director; future clip sources (add-on §19). */
  highlights?: [number, number][]
  /** Smart Director bookkeeping: proposal ids the user accepted or rejected (add-on §8–9). */
  director?: { accepted: string[]; rejected: string[]; dismissedAt?: string }
  savedAt: string
}

/** transcript.json — written by `narrate_win.py transcribe` (spec §43). Times are source seconds (already shifted by micOffset). */
export interface TranscriptWord { start: number; end: number; word: string; p: number
  /** Voice the recogniser left out, found in the gap between words: shown in the script as "(sound)" so it can be removed. */
  hidden?: boolean }
export interface TranscriptSegment { start: number; end: number; text: string; words: TranscriptWord[] }
export interface Transcript { version: number; language: string; model: string; createdAt: string; duration: number; segments: TranscriptSegment[] }

/** Caption looks: minimal pill, bold sentence, and the social ones that show a few words at a time
 *  (box = coral block behind the spoken word, karaoke = words light up as they are said, word = one big word at a time). */
export type CaptionStyle = 'off' | 'minimal' | 'bold' | 'box' | 'karaoke' | 'word' | 'pill' | 'clean' | 'outline' | 'soft' | 'line'
export const CAPTION_STYLES: { id: CaptionStyle; label: string }[] = [
  { id: 'off', label: 'Off' }, { id: 'minimal', label: 'Minimal' }, { id: 'bold', label: 'Bold' },
  { id: 'box', label: 'Box' }, { id: 'karaoke', label: 'Karaoke' }, { id: 'word', label: 'One word' },
  { id: 'pill', label: 'White box' }, { id: 'clean', label: 'Clean' }, { id: 'outline', label: 'Outline' }, { id: 'soft', label: 'Soft serif' }, { id: 'line', label: 'Calm line' },
]
/** Where the video sits: full frame; split = a card panel on top and the speaker below; stack = a framed screen with a headline above and captions under it. */
export type FrameLayout = 'full' | 'split' | 'stack' | 'card'
/** A short made from a template (Shorts panel): which one and how long, so the panel can show it and switch. */
export interface TemplateRun { id: string; length: number; at: string }

/** analysis.json — written by `narrate_win.py analyze` (add-on spec §7–9). Signals are raw; proposals are editable suggestions. */
export type ProposalType = 'REMOVE' | 'ZOOM' | 'CHAPTER' | 'HIGHLIGHT' | 'SPEED'
export interface Proposal {
  id: string; type: ProposalType; start: number; end: number
  reason: string; confidence: 'high' | 'medium' | 'low'
  score?: number; clicks?: number; x?: number; y?: number; rate?: number
}
export interface Analysis {
  version: number; analyzedAt: string; duration: number
  signals: { silences: [number, number][]; scenes: [number, number][]; idle: [number, number][]; clickGroups: [number, number, number][] }
  proposals: Proposal[]
  summary: Record<ProposalType, number> & { removableSeconds: number }
}
export interface ProjectAssets { screen: string; mic: string | null; micClean: string | null; camera: string | null; system: string | null; cursors: Record<string, string>
  /** screen.cutout.webm: the speaker cut out (transparent), made on request for Remove / blur background. */
  cutout?: string | null
  /** Files in <project>/media (music, B-roll), relative path → URL. */
  media?: Record<string, string> }
/** What sits behind the speaker once they are cut out: nothing (the original video), a blurred copy, a colour or a picture. */
export type BackdropFill = 'off' | 'blur' | 'color' | 'image'

export type Background = 'indigo' | 'coral' | 'ink' | 'paper'
export type CameraShape = 'off' | 'circle' | 'rounded'
export type CameraCorner = 'br' | 'bl' | 'tr' | 'tl'
/** Output aspect (spec §28–29). 'source' = the screen's own aspect; portrait/square presets crop and follow the action. */
export type Aspect = 'source' | '16:9' | '9:16' | '1:1' | '4:5'
export const ASPECTS: { id: Aspect; label: string; ratio: number | null }[] = [
  { id: 'source', label: 'Screen', ratio: null }, { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 }, { id: '1:1', label: '1:1', ratio: 1 }, { id: '4:5', label: '4:5', ratio: 4 / 5 },
]
/** Podcast scenes (HomaPod / Riverside tracks): who is on screen and how, on the main picture's clock. */
export interface PodPerson { id: string; label: string; kind: 'host' | 'guest'; videos: { file: string; start: number; end: number | null }[] }
/** talk.json: one character per `hop` seconds per person, '1' = talking. */
export interface PodTalk { hop: number; duration: number; people: PodPerson[]; active: Record<string, string> }
/** side = everyone side by side · speaker = the talker big, the others small · solo = one person full frame · stack = top and bottom (9:16) */
export type PodShotKind = 'side' | 'speaker' | 'solo' | 'stack'
export interface PodShot { t: number; end: number; shot: PodShotKind; focus: string | null }
export interface PodcastConfig {
  on: boolean
  /** auto = solo on whoever talks, side by side (stacked in 9:16) when both talk */
  layout: 'auto' | PodShotKind
  /** hand-picked shots that win over the layout for their stretch (source seconds) */
  overrides: PodShot[]
  /** gap between tiles and around them, as a fraction of the short side; 0 = edge to edge */
  gap: number
  /** tile corner radius, fraction of the short side */
  corner: number
  names: boolean
}
export const defaultPodcast: PodcastConfig = { on: true, layout: 'auto', overrides: [], gap: 0.02, corner: 0.02, names: true }

export interface RenderConfig {
  aspect: Aspect
  zoom: number          // 1 = off, 2 = Screen-Studio-like
  padding: number       // fraction of screen width on each side
  radius: number        // px at source scale
  background: Background
  cursorScale: number
  outputHeight: number  // 0 = source size
  outputFps: 30 | 60    // export frame rate (spec Phase 6); 30 renders about twice as fast
  cameraShape: CameraShape
  cameraSize: number    // fraction of screen width
  cameraCorner: CameraCorner
  cameraMirror: boolean // selfie view: flip horizontally
  micVolume: number     // 0..1.5, 1 = as recorded
  systemVolume: number  // 0..1.5, 0 = muted
  captions: CaptionStyle
  voice: 'raw' | 'clean' // 'clean' uses mic.clean.wav when it exists (spec §16); the raw track is always kept
  keycaps: boolean      // show pressed shortcuts as keycaps (spec §46)
  sfx: boolean          // whoosh on punch-ins and B-roll, pop on text pops
  sfxVolume: number     // 0..1
  backdrop: BackdropFill
  backdropColor: Background
  backdropImage: string | null  // media/… file
  progressBar: 'off' | 'top' | 'bottom'
  /** Colour look on the video (CapCut "filters") plus three fine adjustments, 1 = unchanged. */
  look: Look
  /** How strong the look is: 0 = unchanged, 1 = full; 0.6 by default so looks stay subtle. */
  lookAmount?: number
  /** Podcast scenes, for projects with several people's tracks (HomaPod, Riverside). */
  podcast?: PodcastConfig
  brightness: number; contrast: number; saturation: number
  /** Transition at each cut: 'big' = only where more than 2 s was removed (pause trims stay clean jump cuts). */
  transition: Transition
  transitionAt: 'big' | 'all'
  /** Opening title card over the first seconds (blurred video behind it) and a follow card over the last seconds. */
  intro: boolean; introTitle: string; introSub: string
  outro: boolean; outroText: string; outroSub: string
  /** Captions: key words (numbers, names, strong words) in mustard, and a matching emoji after the line. */
  capHighlight: boolean; capEmoji: boolean
  /** Cinematic finish: dark edges, film grain, letterbox bars, a short shake on every punch-in. */
  vignette: boolean; grain: boolean; bars: boolean; shake: boolean
  /** Voice changer: plays media/voice-<fx>.wav instead of the voice track. Same timing, so cuts and captions still line up. */
  voiceFx: VoiceFx
  layout: FrameLayout
  /** Colour of highlighted caption words. */
  capColor: string
  /** What the canvas is made of around the video on split / stack / card layouts: flat colour, grainy warm paper, or grey stripes. */
  surface?: 'flat' | 'paper' | 'stripes'
  /** Key words in the captions get a highlighter swipe behind them. */
  capMarker?: boolean
}
export type VoiceFx = 'none' | 'deep' | 'high' | 'radio' | 'robot' | 'echo'
export type Look = 'none' | 'warm' | 'cool' | 'punchy' | 'soft' | 'film' | 'mono' | 'redroom'
/**
 * Colour looks as amounts away from "unchanged", so a strength setting can scale them (cfg.lookAmount, default 0.6:
 * subtle). Full strength = the values below. 'redroom' (from the Inspiration Board colour-grading reference: dark red
 * room, neon frames behind, red rim light, natural skin) is drawn in the composition from the cut-out of the speaker.
 */
type LookParams = { sepia?: number; saturate?: number; hue?: number; brightness?: number; contrast?: number; grayscale?: number }
const LOOK_PARAMS: Record<Look, LookParams> = {
  none: {}, warm: { sepia: 0.18, saturate: 1.12, hue: -6, brightness: 1.02 }, cool: { saturate: 0.94, hue: 8, brightness: 1.02, contrast: 1.03 },
  punchy: { contrast: 1.14, saturate: 1.28 }, soft: { contrast: 0.9, brightness: 1.05, saturate: 0.92 }, film: { sepia: 0.22, contrast: 1.08, saturate: 0.85, brightness: 0.98 },
  mono: { grayscale: 1, contrast: 1.1 }, redroom: { contrast: 1.06, saturate: 1.04 },
}
/** CSS filter for a look at a strength (0 = unchanged, 1 = full). */
export function lookFilter(look: Look, amount = 0.6): string {
  const p = LOOK_PARAMS[look] ?? {}, k = Math.max(0, Math.min(1.5, amount))
  const mix = (v: number | undefined, neutral: number) => (v == null ? null : +(neutral + (v - neutral) * k).toFixed(3))
  return [mix(p.sepia, 0) && `sepia(${mix(p.sepia, 0)})`, mix(p.grayscale, 0) && `grayscale(${mix(p.grayscale, 0)})`, mix(p.saturate, 1) != null && `saturate(${mix(p.saturate, 1)})`,
    mix(p.hue, 0) && `hue-rotate(${mix(p.hue, 0)}deg)`, mix(p.brightness, 1) != null && `brightness(${mix(p.brightness, 1)})`, mix(p.contrast, 1) != null && `contrast(${mix(p.contrast, 1)})`]
    .filter(Boolean).join(' ')
}
export const LOOKS: { id: Look; label: string; css: string }[] = (['none', 'warm', 'cool', 'punchy', 'soft', 'film', 'mono', 'redroom'] as Look[]).map((id) => ({
  id, label: ({ none: 'None', warm: 'Warm', cool: 'Cool', punchy: 'Punchy', soft: 'Soft', film: 'Film', mono: 'B&W', redroom: 'Red studio' } as Record<Look, string>)[id],
  css: id === 'redroom' ? 'brightness(0.8) sepia(0.4) hue-rotate(-28deg) saturate(1.8) contrast(1.05)' : lookFilter(id, 0.6),
}))
export type Transition = 'none' | 'zoom' | 'flash' | 'blur' | 'whip'
export const defaultConfig: RenderConfig = {
  aspect: 'source', zoom: 2, padding: 0.06, radius: 24, background: 'indigo', cursorScale: 1.6, outputHeight: 1080, outputFps: 60,
  cameraShape: 'circle', cameraSize: 0.2, cameraCorner: 'br', cameraMirror: true,
  micVolume: 1, systemVolume: 0.8, captions: 'off', voice: 'raw', keycaps: true,
  sfx: false, sfxVolume: 0.55, backdrop: 'off', backdropColor: 'paper', backdropImage: null,
  progressBar: 'off', look: 'none', brightness: 1, contrast: 1, saturation: 1, transition: 'none', transitionAt: 'big',
  intro: false, introTitle: '', introSub: '', outro: false, outroText: 'Follow for more', outroSub: '',
  capHighlight: false, capEmoji: false, vignette: false, grain: false, bars: false, shake: false, voiceFx: 'none', layout: 'full', capColor: '#F5C36A',
}

export type ScreencastProps = { assets: ProjectAssets; events: RecordingEvents; config: RenderConfig; cuts?: Cut[]; zooms?: ManualZoom[]; speeds?: SpeedRange[]; masks?: Mask[]; texts?: TextPop[]; overlays?: Overlay[]; stickers?: Sticker[]; music?: MusicTrack | null; voiceovers?: Voiceover[]; inserts?: InsertClip[]; transcript?: Transcript | null; [k: string]: unknown }
/** Master-level instructions every derivative inherits. */
export interface MasterExtras { pod?: PodTalk | null; zooms: ManualZoom[]; speeds: SpeedRange[]; masks: Mask[]; texts?: TextPop[]; overlays?: Overlay[]; stickers?: Sticker[]; music?: MusicTrack | null; voiceovers?: Voiceover[]; inserts?: InsertClip[] }

export type MicPermission = 'authorized' | 'denied' | 'restricted' | 'notDetermined' | 'unknown'
export interface Permissions { screen: boolean; mic: MicPermission }
export type RecorderEvent =
  | { event: 'started'; out: string; mic?: string | null; camera?: string | null; systemAudio?: boolean; warning?: string | null }
  | { event: 'paused'; t: number } | { event: 'resumed'; t: number }
  | { event: 'stopped'; out: string; duration: number }
  | { event: 'finalizing'; step: 'video' | 'audio' }
  | { event: 'recovering'; step: 'video' | 'audio' | 'done' }
  | { event: 'analyzing'; step: 'audio' | 'screen' | 'interaction' | 'done' }
  | { event: 'transcribing'; stage: 'installing' | 'loading' | 'transcribing' | 'done'; message?: string; done?: number; total?: number }
  | { event: 'enhancing'; step: 'measure' | 'render' | 'done' }
  | { event: 'importing'; step: 'reading' | 'video' | 'audio' | 'framing' }
  | { event: 'matting'; done: number; total: number }
  | { event: 'ready'; out: string; project: Project }
  | { event: 'error'; code: string; message: string }
export type RecState = 'idle' | 'countdown' | 'recording' | 'paused' | 'finalizing'

export interface Devices {
  screens: { index: number; name: string }[]
  mics: { index: number; name: string }[]
  /** Absent from the macOS recorder for now. */
  cameras?: { index: number; name: string }[]
  displays: { ordinal: number; id: number; width: number; height: number; name: string }[]
}
/** Part of a screen to record, in that screen's pixels. */
export interface CaptureArea { x: number; y: number; w: number; h: number }
export interface StartOptions { screen: number; mic: number | null; camera?: number | null; systemAudio?: boolean; fps: number; area?: CaptureArea | null; displayId?: number }
/** A recording folder whose recorder died before writing events.json (recording.json still present). */
export interface UnfinishedRecording { dir: string; name: string; startedAt: string; display: DisplayInfo; mic: string | null }
export type ExportFormat = 'mp4' | 'gif'
/** Sharing on the owner's Cloudflare R2 bucket; the secret never leaves the main process. */
export type ShareSettings = { configured: false } | { configured: true; endpoint: string; bucket: string; publicUrl: string; accessKeyId: string }
export type ShareSettingsInput = { endpoint: string; bucket: string; publicUrl: string; accessKeyId: string; secret: string }
/** Export presets (spec §56): output and safe-area choices only, no platform branding. */
export const EXPORT_PRESETS: { id: string; label: string; config: Partial<RenderConfig> }[] = [
  { id: 'youtube', label: 'YouTube', config: { aspect: '16:9', outputHeight: 1080, outputFps: 60 } },
  { id: 'shorts', label: 'Shorts / TikTok / Reels', config: { aspect: '9:16', outputHeight: 1080, outputFps: 30, captions: 'bold', cameraCorner: 'tr', cameraSize: 0.3 } },
  { id: 'instagram', label: 'Instagram feed', config: { aspect: '1:1', outputHeight: 1080, outputFps: 30, captions: 'minimal' } },
  { id: 'linkedin', label: 'LinkedIn', config: { aspect: '4:5', outputHeight: 1080, outputFps: 30, captions: 'minimal' } },
  { id: 'web', label: 'Web (compact)', config: { aspect: 'source', outputHeight: 720, outputFps: 30 } },
]
export interface ExportProgress { progress: number; stage: 'bundling' | 'rendering' | 'done' | 'error'; message?: string; output?: string; suffix?: string }

export type Platform = 'darwin' | 'win32' | 'linux'

/** The API exposed to the renderer by preload. */
/** HomaPod (remote podcast recording over VDO.Ninja). Times are seconds on the main picture's clock (screen.mp4). */
export interface HomapodGuest { sid: string; label: string; width: number; height: number; audio: boolean }
export interface HomapodStatus {
  phase: 'off' | 'ready' | 'recording' | 'saving'
  room: string; mode: 'here' | 'chrome'; guestLink: string; hostLink: string
  guests: HomapodGuest[]; since: number | null; dir: string | null; message: string | null
  /** the project folder of the last HomaPod saved in this room (shown as 'Saved' until the next Record) */
  saved: string | null
  /** start recording when the host joins the call (VDO.Ninja START), save when they leave */
  auto: boolean
  /** the host's own camera is in the call right now */
  hostInCall: boolean
  /** recording, but nothing has arrived for 6 s: something is wrong */
  stalled?: boolean
  /** guests in the call whose video has not reached the recording for 8 s (it is being restarted) */
  guestStalled?: string[]
  tracks: { key: string; kind: HomapodTrack['kind']; label: string; bytes: number }[]
}
export interface HomapodTrack {
  key: string; kind: 'guest' | 'host-camera' | 'host-mic'; sid: string | null; label: string
  /** project-relative files; video is 'screen.mp4' for the main picture, media/… for the others */
  video: string | null; wav: string | null
  start: number; end: number | null; width: number | null; height: number | null
}
export interface HomapodPhone { file: string; media: string; start: number; matchedTo: string; score: number; confident: boolean; size: number }
export interface HomapodFile { version: 1; room: string; mode: 'here' | 'chrome'; startedAt: string; main: string | null; tracks: HomapodTrack[]; phones: HomapodPhone[] }

export interface NarrateApi {
  platform: Platform
  listDevices(): Promise<Devices>
  relaunch(): Promise<void>
  /** Opens the drag-to-select layer over a screen; null if cancelled. */
  pickArea(displayId: number): Promise<CaptureArea | null>
  areaDone(rect: { x: number; y: number; w: number; h: number } | null): void
  /** Clears HomaCapture's stale Screen Recording entry and asks macOS again. */
  repairScreen(): Promise<Permissions>
  checkPermissions(request: boolean): Promise<Permissions>
  openSettings(which: 'screen' | 'mic'): Promise<void>
  startRecording(opts: StartOptions): Promise<void>
  pauseRecording(): Promise<void>
  resumeRecording(): Promise<void>
  stopRecording(): Promise<void>
  onRecorderEvent(cb: (e: RecorderEvent) => void): () => void
  getRecState(): Promise<{ state: RecState; since: number; pausedTotal: number; startedAt: number }>
  listProjects(): Promise<Project[]>
  /** Crash recovery (spec §62): unfinished recordings and the call that finalises one into a project. */
  listUnfinished(): Promise<UnfinishedRecording[]>
  recoverRecording(dir: string): Promise<Project>
  /** Live microphone level (spec §14): 0..1 at ~10 Hz while the meter runs. */
  startMicMeter(mic: number): Promise<void>
  stopMicMeter(): Promise<void>
  onMicLevel(cb: (level: number) => void): () => void
  saveProject(dir: string, file: ProjectFile): Promise<void>
  /** Smart Director: cached analysis.json, or run the analysis (force = redo). Progress arrives via onRecorderEvent 'analyzing'. */
  analyzeProject(dir: string, force?: boolean): Promise<Analysis>
  /** Local speech recognition → transcript.json. Progress arrives via onRecorderEvent 'transcribing'. */
  transcribeProject(dir: string): Promise<Transcript>
  /** Cleaned voice track (noise reduction + loudness) → mic.clean.wav; resolves with the reloaded project. */
  enhanceAudio(dir: string): Promise<Project>
  /** Render one asset of the recording; `suffix` names the output file (`<stamp>-<suffix>.mp4`). */
  /** Ask Claude (optional): is the Claude Code CLI on this computer and signed in; sign in (opens her browser);
   *  one request (project brief JSON + what she typed) → edit operations; stop the request that is running. */
  claudeStatus(fresh?: boolean): Promise<import('./askclaude').ClaudeStatus>
  claudeSignIn(): Promise<import('./askclaude').ClaudeStatus>
  askClaude(brief: string, request: string): Promise<import('./askclaude').AskResult>
  cancelAsk(): Promise<void>
  getShareSettings(): Promise<ShareSettings>
  saveShareSettings(s: ShareSettingsInput): Promise<ShareSettings>
  /** Uploads an exported MP4 + player page; resolves to the public link. Progress arrives on onShareProgress (0–1). */
  shareFile(file: string, title: string): Promise<string>
  onShareProgress(cb: (p: number) => void): () => void
  copyText(text: string): Promise<void>
  exportProject(dir: string, config: RenderConfig, cuts: Cut[], suffix?: string, format?: ExportFormat, extra?: MasterExtras): Promise<string>
  /** Thumbnail candidates at the given output seconds → PNG paths plus http URLs for display. */
  renderThumbnails(dir: string, config: RenderConfig, cuts: Cut[], timesOut: number[], extra?: MasterExtras): Promise<{ path: string; url: string }[]>
  onExportProgress(cb: (p: ExportProgress) => void): () => void
  reveal(path: string): Promise<void>
  trashProject(dir: string): Promise<void>
  /** Upload (spec add-on): bring an outside video in as a project. No path = show the file picker; null = cancelled.
   *  Progress arrives via onRecorderEvent 'importing'. */
  importVideo(path?: string): Promise<Project | null>
  /** The file path of a file dropped on the window (Electron webUtils). */
  pathForFile(file: File): string
  /** Add a music track or a B-roll picture/clip: file picker, copied into <project>/media. null = cancelled. */
  addMedia(dir: string, kind: 'music' | 'broll' | 'image'): Promise<MediaFile | null>
  /** Pixabay's free music page in a window; the track downloaded there comes back saved in the project. null = closed. */
  browseMusic(dir: string): Promise<MediaFile | null>
  /** Cut the speaker out (screen.cutout.webm) for Remove / blur background. Progress via onRecorderEvent 'matting'. */
  matteProject(dir: string): Promise<Project>
  /** The computer's own voices for voiceovers (macOS), and a spoken file made from text into the project's media/. */
  listVoices(): Promise<{ name: string; lang: string }[]>
  speak(dir: string, text: string, voice: string): Promise<{ file: string; url: string; duration: number }>
  /** A voiceover take recorded in the editor (webm/opus bytes) → cleaned, level-matched audio in the project's media/. */
  saveVoice(dir: string, data: ArrayBuffer): Promise<{ file: string; url: string; duration: number }>
  /** A still of the recording at t seconds into media/ (freeze frames and the picture on the look tiles). */
  grabFrame(dir: string, t: number, poster?: boolean): Promise<MediaFile>
  /** Makes a new file from a stretch: reversed, smooth slow motion or steadied. */
  processClip(dir: string, op: ClipOp, start: number, end: number, source?: string): Promise<MediaFile>
  /** A keyed version of a green-screen clip or picture (transparent webm or png). */
  chromaKey(dir: string, file: string, color: string, similarity: number): Promise<MediaFile>
  voiceChange(dir: string, fx: Exclude<VoiceFx, 'none'>, clean: boolean): Promise<MediaFile>
  /** Frames and sound shape for the timeline. */
  timelineStrip(dir: string): Promise<{ strip: string; frames: number; aspect: number; wave: string | null }>
  /** A light 1080p preview copy for 4K / HEVC / HDR videos (made once); null when the original plays fine. Preview only. */
  previewProxy(dir: string): Promise<string | null>
  getBrand(): Promise<BrandKit>
  setBrand(b: BrandKit): Promise<BrandKit>
  pickBrandLogo(): Promise<string | null>
  /** Copies the saved logo into a project's media/. */
  addMediaPath(dir: string, path: string): Promise<MediaFile>
  /** HomaPod remote recording (VDO.Ninja). */
  homapodPrepare(o: { room: string; guest: string; host: string; mode: 'here' | 'chrome' }): Promise<HomapodStatus>
  homapodStatus(): Promise<HomapodStatus>
  homapodOpenCall(): Promise<HomapodStatus>
  homapodOpenChrome(): Promise<void>
  homapodRecord(o: { micLabel: string | null; camLabel: string | null; headphones: boolean }): Promise<HomapodStatus>
  homapodStop(): Promise<Project | null>
  homapodLeave(): Promise<HomapodStatus>
  homapodRead(dir: string): Promise<HomapodFile | null>
  homapodAddPhone(dir: string, paths?: string[]): Promise<HomapodFile>
  onHomapodStatus(cb: (s: HomapodStatus) => void): () => void
  homapodFocusMain(): Promise<void>
  homapodCloseCard(): Promise<void>
  homapodOptions(o: { micLabel: string | null; camLabel: string | null; headphones: boolean; auto: boolean }): Promise<HomapodStatus>
  /** talk.json for a podcast project (measured on first ask); null for a normal recording */
  podTalk(dir: string): Promise<PodTalk | null>
  /** Developer screenshots only (NARRATE_OPEN): open a recording folder in the editor on launch. */
  onDevOpen(cb: (dir: string) => void): () => void
}
