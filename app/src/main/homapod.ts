/**
 * HomaPod remote recording (Tassy, 2026-11-20: "build both").
 *
 * The guest only ever gets one VDO.Ninja link and installs nothing. HomaCapture joins the same room in a hidden window
 * (the VDO.Ninja scene view, which shows every guest) and records each guest's stream as its own file, plus Tassy's own
 * camera and mic straight from her devices, all on one clock.
 *   A  "Open the call here": the call itself also runs in a HomaCapture window.
 *   B  "I'll talk in Chrome": she runs the call in Chrome as today; HomaCapture records quietly alongside as the backup.
 * Stop turns it into a normal project (the main camera as the video, everyone's voices mixed as the sound, every other
 * camera in media/) plus homapod.json, the map the HomaPod edit pipeline reads. Phone 4K files are lined up later by
 * sound (`narrate.py align`); they are linked, never copied.
 */
import { app, BrowserWindow, dialog, ipcMain, powerSaveBlocker, screen, session, shell, type IpcMainEvent } from 'electron'
import { createWriteStream, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statfsSync, statSync, symlinkSync, writeFileSync, type WriteStream } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { spawn } from 'node:child_process'
import type { HomapodFile, HomapodGuest, HomapodStatus, HomapodTrack, PodTalk, Project } from '../shared/types'
import type { Recorder } from './recorder'

const VDO = 'https://vdo.ninja/'
const HOST_SID = 'homapodhost'
const PARTITION = 'persist:homapod'

type Track = { key: string; kind: HomapodTrack['kind']; sid: string | null; mime: string; t0: number; t1: number | null
  width: number | null; height: number | null; hasVideo: boolean; hasAudio: boolean; raw: string; out: WriteStream; bytes: number }

export function guestLink(room: string, guest: string) {
  const q = new URLSearchParams({ room }); q.set('webcam', ''); q.set('quality', '0')
  // guests see each other sharp: VDO.Ninja caps what each person receives in a room at 500 kbps by default (2026-12-19)
  q.set('totalroombitrate', '6000')
  q.set('scale', '100')   // and full size: VDO.Ninja otherwise shrinks what you receive to the tile's size
  q.set('roombitrate', '6000')   // and what each person SENDS to the others in the room is allowed up to 6 Mbps too
  if (guest.trim()) q.set('label', guest.trim())
  return `${VDO}?${q.toString().replace(/=(&|$)/g, '$1').replace(/\+/g, '%20')}`
}
export function hostLink(room: string, host: string) {
  const q = new URLSearchParams({ room, push: HOST_SID }); q.set('webcam', ''); q.set('quality', '0'); q.set('totalroombitrate', '6000'); q.set('scale', '100'); q.set('roombitrate', '6000'); q.set('label', host || 'Host')
  return `${VDO}?${q.toString().replace(/=(&|$)/g, '$1').replace(/\+/g, '%20')}`
}
const sceneLink = (room: string) => `${VDO}?scene=0&room=${encodeURIComponent(room)}&videobitrate=12000&audiobitrate=256&scale=100&cleanoutput`   // scale=100: record guests at the size they send, not the hidden window's

export function registerHomapod(deps: {
  main: () => BrowserWindow | null
  recordings: string
  preload: string
  recorder: Recorder
  ffmpeg: () => string | null
  loadProject: (dir: string) => Project | null
  /** load a renderer route (#hpbar) into a window */
  load: (w: BrowserWindow, hash: string) => void
  /** show the main window, opening it again if it was closed */
  openMain: (projectDir?: string | null) => void
  mainPreload: string
}) {
  let recWin: BrowserWindow | null = null, callWin: BrowserWindow | null = null
  let room = '', mode: 'here' | 'chrome' = 'chrome', guestName = '', hostName = 'Tassy'
  let dir: string | null = null, startedAt = 0, phase: HomapodStatus['phase'] = 'off', message: string | null = null
  let guests: HomapodGuest[] = []
  const labels: Record<string, string> = {}
  const maxSize: Record<string, { w: number; h: number }> = {}   // the largest picture each guest sent during the call
  let tracks = new Map<string, Track>()
  let poll: NodeJS.Timeout | null = null
  let stopped: (() => void) | null = null
  let saved: string | null = null
  let quitAfterSave = false
  let awake: number | null = null   // keeps the Mac awake while recording
  let diskTimer: NodeJS.Timeout | null = null
  // Auto record (Tassy, 2026-11-21: "when i hit start/record for the vdo, the homapod recording should start as well"):
  // her own camera joining the room (VDO.Ninja's START, in Chrome or the call window) starts recording; leaving the call
  // for more than 10 s stops and saves. The record options come from the HomaPod screen.
  type RecOpts = { micLabel: string | null; camLabel: string | null; headphones: boolean }
  let recOpts: RecOpts = { micLabel: 'default', camLabel: 'default', headphones: true }   // the Mac's default mic and camera until the screen says otherwise
  let autoRecord = !process.env.NARRATE_TEST_NOAUTO, autoStarted = false, hostInCall = false, hostGoneAt = 0
  let bar: BrowserWindow | null = null
  const test = !!process.env.NARRATE_TEST_HOMAPOD

  const status = (): HomapodStatus => ({ phase, room, mode, guests, since: startedAt || null, dir, message, saved, auto: autoRecord, hostInCall,
    stalled: phase === 'recording' && Date.now() - lastData > 6000,
    guestStalled: phase === 'recording' ? stalledGuests().map((g) => g.label) : [],
    guestLink: room ? guestLink(room, guestName) : '', hostLink: room ? hostLink(room, hostName) : '',
    tracks: [...tracks.values()].map((t) => ({ key: t.key, kind: t.kind, label: t.sid ? labels[t.sid] ?? t.sid : t.kind === 'host-mic' ? 'Your mic' : 'Your camera', bytes: t.bytes })) })
  const send = () => { const st = status(); deps.main()?.webContents.send('homapod:status', st); if (bar && !bar.isDestroyed()) bar.webContents.send('homapod:status', st) }

  /** The floating Record / Stop bar: stays on top of Chrome or the call window, never takes focus when it appears. */
  function showBar() {
    if (test && process.env.NARRATE_TEST_HOMAPOD !== 'shot' && process.env.NARRATE_TEST_HOMAPOD !== 'auto') return
    if (bar && !bar.isDestroyed()) { if (!test) bar.showInactive(); return }
    // On the right edge, halfway down: clear of the call's own buttons (bottom) and the browser's toolbar (top).
    // Dragged somewhere else, it remembers (Tassy, 2026-11-21: "blocks the vdo record button on chrome").
    const BW = 176, BH = 150, posFile = join(app.getPath('userData'), 'homapod-bar.json')
    const area = screen.getPrimaryDisplay().workArea
    let x = area.x + area.width - BW - 12, y = area.y + Math.round((area.height - BH) / 2)
    try {
      const p = JSON.parse(readFileSync(posFile, 'utf8')) as { x: number; y: number }
      if (screen.getAllDisplays().some((d) => p.x >= d.workArea.x && p.y >= d.workArea.y && p.x + BW <= d.workArea.x + d.workArea.width && p.y + BH <= d.workArea.y + d.workArea.height)) { x = p.x; y = p.y }
    } catch { /* first time: the default spot */ }
    bar = new BrowserWindow({ width: BW, height: BH, x, y,
      frame: false, transparent: true, alwaysOnTop: true, resizable: false, movable: true, hasShadow: true, skipTaskbar: true,
      focusable: true, fullscreenable: false, show: false, acceptFirstMouse: true, webPreferences: { preload: deps.mainPreload, sandbox: false } })
    bar.setAlwaysOnTop(true, 'screen-saver'); bar.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    bar.on('closed', () => { bar = null })
    bar.on('moved', () => { if (bar) { const b = bar.getBounds(); try { writeFileSync(posFile, JSON.stringify({ x: b.x, y: b.y })) } catch { /* not saved */ } } })
    bar.once('ready-to-show', () => { if (!test) bar?.showInactive() })
    deps.load(bar, '#hpbar')
  }
  const hideBar = () => { bar?.destroy(); bar = null }
  // closing the card (its ×, or leaving the HomaPod screen) never stops a recording
  ipcMain.handle('homapod:closeCard', () => { if (phase !== 'recording' && phase !== 'saving') hideBar() })
  ipcMain.handle('homapod:focusMain', () => deps.openMain(saved))   // Show = the saved HomaPod, open in the editor

  const ses = () => {
    const s = session.fromPartition(PARTITION)
    // camera + mic for VDO.Ninja only (the call and the recorder); nothing else on this partition asks
    s.setPermissionRequestHandler((wc, perm, cb) => cb((perm === 'media' || perm === 'speaker-selection') && wc.getURL().startsWith(VDO)))
    s.setPermissionCheckHandler((_wc, perm, origin) => (perm === 'media') && origin.startsWith('https://vdo.ninja'))
    return s
  }

  /** Join the room in the hidden recorder window; it watches who is there from now on. */
  async function connect() {
    if (recWin && !recWin.isDestroyed()) return
    ses()
    recWin = new BrowserWindow({ show: false, width: 1280, height: 720, webPreferences: { partition: PARTITION, preload: deps.preload, sandbox: false, backgroundThrottling: false } })
    recWin.webContents.setAudioMuted(true)
    recWin.webContents.on('will-prevent-unload', (e) => e.preventDefault())   // VDO.Ninja's "leave this page?" guard must never block quitting   // records the guests' sound, never plays it out of the speakers
    recWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    const me = recWin
    recWin.on('closed', () => { if (recWin === me) recWin = null })   // only forget the window that closed, never its replacement
    // The recorder crashed (2026-12-19, 14 min into her first batch): files so far are kept, a fresh recorder joins the
    // room again and recording carries on into the next part of the same HomaPod. A few seconds are lost at most.
    recWin.webContents.on('render-process-gone', (_e, d) => {
      console.log('[homapod] recorder gone:', d.reason)
      const crashed = recWin; recWin = null
      if (poll) { clearInterval(poll); poll = null }
      for (const t of tracks.values()) { if (!t.t1) t.t1 = Date.now(); t.out.end() }
      setTimeout(() => crashed?.destroy(), 0)
      if (phase !== 'recording' || !liveOpts) return
      message = 'The recorder restarted after a hiccup. Recording carries on.'; send()
      void (async () => {
        await connect()
        ;(recWin as BrowserWindow | null)?.webContents.send('homapod:start', { hostSid: HOST_SID, ...liveOpts })
        send()
      })()
    })
    await recWin.loadURL(sceneLink(room))
    poll = setInterval(async () => {
      if (!recWin || recWin.isDestroyed()) return
      try {
        const r = await recWin.webContents.executeJavaScript(`JSON.stringify({ v: [...document.querySelectorAll('video[data-sid]')].map(v => ({ sid: v.dataset.sid, w: v.videoWidth, h: v.videoHeight, a: !!(v.srcObject && v.srcObject.getAudioTracks().length) })),
          l: Object.values((window.session && session.rpcs) || {}).map(r => [r.streamID, r.label || '']) })`)
        const { v, l } = JSON.parse(r) as { v: { sid: string; w: number; h: number; a: boolean }[]; l: [string, string][] }
        for (const [sid, label] of l) if (sid && label) labels[sid] = label
        guests = v.filter((g) => g.sid !== HOST_SID).map((g) => ({ sid: g.sid, label: labels[g.sid] || 'Guest', width: g.w, height: g.h, audio: g.a }))
        for (const g of guests) { const m = maxSize[g.sid]; if (g.width * g.height > (m ? m.w * m.h : 0)) maxSize[g.sid] = { w: g.width, h: g.height } }
        const wasIn = hostInCall
        hostInCall = v.some((g) => g.sid === HOST_SID)
        if (autoRecord && hostInCall && !wasIn && phase === 'ready') { autoStarted = true; void startRecording(recOpts) }
        if (phase === 'recording' && autoStarted) {
          if (hostInCall) hostGoneAt = 0
          else if (!hostGoneAt) hostGoneAt = Date.now()
          else if (Date.now() - hostGoneAt > 10000) { hostGoneAt = 0; void stopRecording().catch(() => {}) }
        }
        watchGuests()
        send()
      } catch { /* page reloading */ }
    }, 1500)
  }

  function disconnect() {
    hideBar()
    if (poll) clearInterval(poll); poll = null
    recWin?.destroy(); recWin = null
    callWin?.destroy(); callWin = null
    guests = []
  }

  ipcMain.handle('homapod:prepare', async (_e, o: { room: string; guest: string; host: string; mode: 'here' | 'chrome' }) => {
    if (phase === 'recording' || phase === 'saving') return status()
    const nextRoom = o.room.replace(/[^\w]/g, '').slice(0, 40)
    if (!nextRoom) throw new Error('Give the room a name (letters and numbers).')
    if (nextRoom !== room) disconnect()
    room = nextRoom; guestName = o.guest; hostName = o.host || 'Tassy'; mode = o.mode
    phase = 'ready'; message = null; saved = null
    await connect()
    showBar()
    if (mode === 'here') openCall()
    else { callWin?.destroy(); callWin = null }
    send(); return status()
  })

  function openCall() {
    if (callWin && !callWin.isDestroyed()) { if (!test) callWin.show(); return }
    ses()
    callWin = new BrowserWindow({ width: 1280, height: 800, show: !test, title: 'HomaPod call', backgroundColor: '#14140F',
      webPreferences: { partition: PARTITION, sandbox: true, backgroundThrottling: false } })
    callWin.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) void shell.openExternal(url); return { action: 'deny' } })
    callWin.webContents.on('will-prevent-unload', (e) => e.preventDefault())
    callWin.on('closed', () => { callWin = null })
    // Her laptop camera, always (Tassy, 2026-12-19: "always set to my laptop camera, not my iPhone"): the call starts on
    // the camera picked on the HomaPod screen, and never on an iPhone (Continuity Camera).
    const cam = recOpts.camLabel && !/iphone/i.test(recOpts.camLabel) ? recOpts.camLabel : 'MacBook'
    const vd = cam.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase().replace(/\s+/g, '_')
    void callWin.loadURL(hostLink(room, hostName) + `&vd=${encodeURIComponent(vd)}` + (test ? '&autostart' : ''))
  }
  ipcMain.handle('homapod:openCall', () => { openCall(); return status() })
  ipcMain.handle('homapod:openChrome', () => shell.openExternal(hostLink(room, hostName)))
  ipcMain.handle('homapod:status', () => status())


  // Quitting HomaCapture closes the call windows first (a hidden VDO.Ninja page used to block Quit, 2026-11-21).
  // Quitting never cuts a HomaPod off (2026-12-19: a quit mid-recording left 6 minutes unsaved): while it records or
  // saves, Quit is refused with a message; otherwise the call windows close so Quit goes through.
  app.on('before-quit', (e) => {
    if (phase === 'recording' || phase === 'saving' || savingJobs > 0) {
      e.preventDefault()
      const w = deps.main()
      if (!test) void dialog.showMessageBox(w ?? (undefined as unknown as BrowserWindow), { type: 'warning', buttons: ['OK'], message: phase === 'recording' ? 'A HomaPod is recording.' : 'A HomaPod is still saving.',
        detail: phase === 'recording' ? 'Press Stop on the card first. HomaCapture quits once it has saved.' : 'HomaCapture will quit by itself once it has saved.' })
      if (phase !== 'recording') quitAfterSave = true
      return
    }
    if (poll) clearInterval(poll); recWin?.destroy(); callWin?.destroy(); bar?.destroy()
  })
  ipcMain.handle('homapod:options', (_e, o: RecOpts & { auto: boolean }) => { recOpts = { micLabel: o.micLabel, camLabel: o.camLabel, headphones: o.headphones }; autoRecord = o.auto; send(); return status() })
  ipcMain.handle('homapod:record', async (_e, o: RecOpts) => { autoStarted = false; return startRecording(o) })
  const renamed = new Map<string, string>()   // recorder's name → this recording's file name, after a restart
  let liveOpts: RecOpts | null = null   // the options of the recording in progress, to pick it up again after a crash
  let lastData = 0                       // when the last piece of video/sound arrived
  // Guest watchdog (Tassy, 2026-12-20: "make sure that this never happens again with any guest", after Clinton's camera
  // went missing for 22 min). Every guest who is in the call must have a recording that keeps growing. If one gets
  // nothing for 8 s, their recording is restarted at once (a new part, joined on save) and the card names them in red.
  const lastBySid = new Map<string, number>(), seenSid = new Map<string, number>(), kickedAt = new Map<string, number>()
  const stalledGuests = () => guests.filter((g) => g.width > 0 && Date.now() - Math.max(lastBySid.get(g.sid) ?? 0, seenSid.get(g.sid) ?? 0, startedAt) > 8000)
  function watchGuests() {
    if (phase !== 'recording') return
    for (const g of guests) if (!seenSid.has(g.sid)) seenSid.set(g.sid, Date.now())
    for (const g of stalledGuests()) {
      if (Date.now() - (kickedAt.get(g.sid) ?? 0) < 10000) continue
      kickedAt.set(g.sid, Date.now())
      recWin?.webContents.send('homapod:restartGuest', g.sid)
    }
  }
  async function startRecording(o: RecOpts) {
    if (phase === 'recording' || phase === 'saving') return status()
    liveOpts = o; lastData = Date.now()
    if (!recWin) await connect()
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16)
    dir = join(deps.recordings, `homapod-${room}-${stamp}`)
    mkdirSync(join(dir, 'homapod', 'raw'), { recursive: true })
    tracks = new Map(); renamed.clear(); lastBySid.clear(); seenSid.clear(); kickedAt.clear(); startedAt = Date.now(); phase = 'recording'; message = null; saved = null
    // the Mac must not sleep mid-call (a sleeping Mac stops the camera and the call)
    if (awake === null) awake = powerSaveBlocker.start('prevent-display-sleep')
    // space: warn under 20 GB free; under 3 GB it stops and saves by itself, so nothing is lost to a full disk
    const freeGB = () => { try { const f = statfsSync(deps.recordings); return (f.bavail * f.bsize) / 1e9 } catch { return 999 } }
    if (freeGB() < 20) message = `Only ${Math.round(freeGB())} GB free. A HomaPod needs about 30 GB per hour while it saves.`
    if (diskTimer) clearInterval(diskTimer)
    diskTimer = setInterval(() => { if (phase === 'recording' && freeGB() < 3) { message = 'Your Mac is almost full, so the HomaPod was stopped and saved.'; void stopRecording().catch(() => {}) } }, 10000)
    writeFileSync(join(dir, 'homapod', 'session.json'), JSON.stringify({ room, mode, guestName, startedAt }, null, 1))
    recWin!.webContents.send('homapod:start', { hostSid: HOST_SID, ...o })
    showBar()   // back up if she had closed it
    send(); return status()
  }

  const fromRec = (e: IpcMainEvent) => !!recWin && e.sender === recWin.webContents
  ipcMain.on('homapod:track', (e, m: Omit<Track, 'raw' | 'out' | 'bytes' | 't1'>) => {
    if (!fromRec(e) || !dir) return
    const ext = m.mime.startsWith('video/mp4') ? '.mp4' : '.webm'
    // after a crash the recorder starts over with the same names: those become the next part, never overwrite the first
    let key = m.key; for (let n = 2; tracks.has(key); n++) key = `${m.key}-r${n}`
    if (key !== m.key) renamed.set(m.key, key)
    const raw = join(dir, 'homapod', 'raw', key + ext)
    tracks.set(key, { ...m, key, t1: null, raw, out: createWriteStream(raw), bytes: 0 })
    lastData = Date.now()
    send()
  })
  ipcMain.on('homapod:chunk', (e, key: string, buf: Uint8Array) => {
    if (!fromRec(e)) return
    const t = tracks.get(renamed.get(key) ?? key); if (!t) return
    t.out.write(Buffer.from(buf)); t.bytes += buf.byteLength; lastData = Date.now()
    if (t.sid && t.hasVideo) lastBySid.set(t.sid, lastData)
  })
  ipcMain.on('homapod:trackEnd', (e, key: string, at: number) => { if (fromRec(e)) { const t = tracks.get(key); if (t) t.t1 = at } })
  ipcMain.on('homapod:error', (e, msg: string) => { if (fromRec(e)) { message = msg; send() } })
  ipcMain.on('homapod:stopped', (e) => { if (fromRec(e)) stopped?.() })

  ipcMain.handle('homapod:stop', () => stopRecording())
  const isRec = () => (phase as string) === 'recording'   // read live: a new recording may have started meanwhile
  let savingJobs = 0   // HomaPods still being saved in the background; a new recording can start meanwhile
  async function stopRecording(): Promise<Project | null> {
    autoStarted = false
    if (diskTimer) { clearInterval(diskTimer); diskTimer = null }
    if (phase !== 'recording' || !dir || !recWin) return null
    phase = 'saving'; message = 'Saving the tracks…'; send()
    await new Promise<void>((res) => { stopped = res; recWin!.webContents.send('homapod:stop'); setTimeout(res, 20000) })
    stopped = null
    await Promise.all([...tracks.values()].map((t) => new Promise<void>((res) => t.out.end(res))))
    // From here the files are complete on disk. The next recording can start straight away (Tassy, 2026-12-19: "while
    // the previous one is saving, the recording can't start"); this one is converted in the background.
    const out = dir, snap = snapNow()
    savingJobs++; phase = 'ready'; startedAt = 0; liveOpts = null; message = 'Saving the last recording in the background. You can record again.'; send()
    try {
      const p = await finalize(out, snap)
      saved = p.dir; if (!isRec()) message = null
      return p
    } catch (err) {
      message = `The recording is kept as raw files in ${out}, but making the project failed: ${(err as Error).message}`
      throw err
    } finally {
      savingJobs--; send()
      if (awake !== null && !isRec() && savingJobs === 0) { powerSaveBlocker.stop(awake); awake = null }
      if (quitAfterSave && savingJobs === 0 && !isRec()) setTimeout(() => app.quit(), 500)
    }
  }

  ipcMain.handle('homapod:leave', () => { if (phase !== 'recording' && phase !== 'saving') { disconnect(); phase = 'off'; room = ''; send() } return status() })

  // ---- after Stop: raw files → project ------------------------------------------------------------------------------
  const ff = (args: string[]) => new Promise<void>((res, rej) => {
    const bin = deps.ffmpeg(); if (!bin) return rej(new Error('ffmpeg was not found.'))
    const p = spawn(bin, ['-v', 'error', '-y', ...args]); let err = ''
    p.stderr.on('data', (d) => { err += d })
    p.on('close', (c) => c === 0 ? res() : rej(new Error(err.trim().slice(-400) || `ffmpeg exited ${c}`)))
  })
  const say = (m: string) => { if (phase !== 'recording') { message = m; send() } }

  type Snap = { tracks: Track[]; labels: Record<string, string>; maxSize: Record<string, { w: number; h: number }>; hostName: string; room: string; mode: 'here' | 'chrome' }
  const snapNow = (): Snap => ({ tracks: [...tracks.values()], labels: { ...labels }, maxSize: { ...maxSize }, hostName, room, mode })
  async function finalize(out: string, snap: Snap = snapNow()): Promise<Project> {
    const { labels, maxSize, hostName, room, mode } = snap
    const list = snap.tracks.filter((t) => t.bytes > 0)
    if (!list.length) throw new Error('Nothing was recorded: no camera, mic or guest was connected.')
    const hp = join(out, 'homapod'), media = join(out, 'media')
    mkdirSync(media, { recursive: true })
    const safe = (s: string) => s.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'guest'
    const made: (HomapodTrack & { _t0: number })[] = []
    for (const t of list) {
      const label = t.sid ? labels[t.sid] || 'Guest' : t.kind === 'host-mic' || t.hasAudio ? hostName : `${hostName} camera`
      say(`Saving ${label}…`)
      // one file per part, never shared: the part tag (-2, -p2, -r2…) stays in the name so parts can't overwrite each other
      const base = t.kind === 'guest' ? `guest-${safe(label)}${t.sid ? t.key.slice(`guest-${t.sid.replace(/[^\w-]/g, '')}`.length) : ''}` : t.key
      let video: string | null = null, wav: string | null = null
      if (t.hasVideo) {
        video = join(hp, base + '.mp4')
        // a guest's picture changes size during a call: every frame goes into one fixed size, the largest they sent
        const big = t.sid ? maxSize[t.sid] : undefined
        const W = Math.max(2, Math.round((big?.w ?? t.width ?? 1280) / 2) * 2), H = Math.max(2, Math.round((big?.h ?? t.height ?? 720) / 2) * 2)
        const fit = t.kind === 'guest' ? `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p` : 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p'
        if (t.kind === 'guest') { t.width = W; t.height = H }
        const px = (t.width ?? 1920) * (t.height ?? 1080)
        const mbps = Math.max(8, Math.round(px * 8 / 1_000_000))
        // constant 30 fps (the call's frames arrive unevenly), sound kept in the file, nothing scaled
        // one unreadable part (a crash can leave a near-empty file) must never stop the rest from being saved
        try {
          await ff(['-fflags', '+genpts', '-i', t.raw, '-map', '0:v:0', ...(t.hasAudio ? ['-map', '0:a:0', '-c:a', 'aac', '-b:a', '256k', '-af', 'aresample=async=1:first_pts=0'] : []),
            '-fps_mode', 'cfr', '-r', '30', '-vf', fit,
            ...(process.platform === 'darwin' ? ['-c:v', 'h264_videotoolbox', '-b:v', `${mbps}M`] : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16']),
            '-movflags', '+faststart', video])
        } catch (e) { console.log(`[homapod] ${t.key}: no usable video (${(e as Error).message.slice(-120)})`); rmSync(video, { force: true }); video = null }
      }
      if (t.hasAudio) {
        wav = join(hp, base + '.wav')
        try { await ff(['-i', t.raw, '-map', '0:a:0', '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', wav]) }
        catch (e) { console.log(`[homapod] ${t.key}: no usable sound (${(e as Error).message.slice(-120)})`); rmSync(wav, { force: true }); wav = null }
      }
      if (!video && !wav) continue   // nothing in it; its capture file stays in homapod/raw, untouched
      // her camera's big capture file goes as soon as it is fully converted, so saving never needs two copies of it at
      // once. Anything that did not convert keeps its capture file: nothing recorded is ever deleted unconverted.
      if (t.kind !== 'guest' && (!t.hasVideo || video) && (!t.hasAudio || wav)) rmSync(t.raw, { force: true })
      made.push({ key: t.key, kind: t.kind, sid: t.sid, label, video: video ? `homapod/${basename(video)}` : null, wav: wav ? `homapod/${basename(wav)}` : null,
                  start: 0, end: t.t1 ? (t.t1 - t.t0) / 1000 : null, width: t.width, height: t.height, _t0: t.t0 })
    }
    // the main picture: Tassy's camera when it was recorded, otherwise the guest seen longest
    const vids = made.filter((m) => m.video)
    const mainT = vids.find((m) => m.kind === 'host-camera') ?? vids.sort((a, b) => (b.end ?? 0) - (a.end ?? 0))[0] ?? null
    const t0 = mainT ? mainT._t0 : Math.min(...made.map((m) => m._t0))
    for (const m of made) m.start = (m._t0 - t0) / 1000

    // One person's recording can come in parts: every 10 minutes a new file starts (files must stay far below 4 GB), a
    // crash restarts the recorder, a guest drops and rejoins. Each person's parts are joined back into ONE continuous
    // video (black only where nothing was recorded); where two parts overlap by a moment, the later one's head is
    // trimmed so picture and voice never drift. The same trims apply to the sound mix below.
    const probeBin = (deps.ffmpeg() ?? 'ffmpeg').replace(/ffmpeg$/, 'ffprobe')
    const dur = (f: string) => new Promise<number>((res) => { const p = spawn(probeBin, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]); let o = ''; p.stdout.on('data', (x) => { o += x }); p.on('close', () => res(parseFloat(o) || 0)) })
    const trimHead = new Map<string, number>()
    const groups = new Map<string, typeof made>()
    for (const m of made) { const g = m.kind === 'guest' ? `guest:${m.sid}` : m.kind; groups.set(g, [...(groups.get(g) ?? []), m]) }
    for (const [, parts] of groups) {
      parts.sort((x, y) => x.start - y.start)
      let end = -Infinity
      for (const m of parts) {
        const f = m.video ? join(out, m.video) : m.wav ? join(out, m.wav) : null
        const len = f ? await dur(f) : (m.end ?? 0)
        if (end > m.start + 0.001) trimHead.set(m.key, Math.min(end - m.start, len))
        end = Math.max(end, m.start + len)
      }
      const vparts = parts.filter((m) => m.video)
      if (vparts.length < 2) continue
      say(`Joining ${vparts[0].label}'s parts…`)
      const W = vparts[0].width ?? 1920, H = vparts[0].height ?? 1080, FPS = 30
      // Exact to the frame: each part fills its own stretch of the timeline, from where it starts (after any overlap is
      // cut) to where the next one starts. Frame numbers come from absolute times, so rounding never adds up over an hour.
      const t0 = vparts[0].start
      const from = vparts.map((m) => m.start + (trimHead.get(m.key) ?? 0))
      const lens = await Promise.all(vparts.map((m) => dur(join(out, m.video!))))
      const ends = vparts.map((m, i) => i < vparts.length - 1 ? from[i + 1] : m.start + lens[i])
      const ins: string[] = [], chains: string[] = [], seq: string[] = []
      vparts.forEach((m, i) => {
        const frames = Math.max(1, Math.round((ends[i] - t0) * FPS) - Math.round((from[i] - t0) * FPS))
        const cut = trimHead.get(m.key) ?? 0
        ins.push('-i', join(out, m.video!))
        chains.push(`[${i}:v]trim=start=${cut.toFixed(3)},setpts=PTS-STARTPTS,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${FPS},format=yuv420p,tpad=stop_mode=clone:stop_duration=600,trim=end_frame=${frames},setpts=PTS-STARTPTS[p${i}]`)
        seq.push(`[p${i}]`)
      })
      const at = ends[ends.length - 1]
      const base = vparts[0].kind === 'guest' ? `guest-${(vparts[0].label || 'guest').replace(/[^\w-]+/g, '-')}-joined` : `${vparts[0].kind}-joined`
      const joined = join(hp, `${base}.mp4`)
      await ff([...ins, '-filter_complex', `${chains.join(';')};${seq.join('')}concat=n=${seq.length}:v=1:a=0[v]`, '-map', '[v]',
        ...(process.platform === 'darwin' ? ['-c:v', 'h264_videotoolbox', '-b:v', `${Math.max(8, Math.round(W * H * 8 / 1_000_000))}M`] : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16']), '-movflags', '+faststart', joined])
      if (!process.env.NARRATE_TEST_KEEP) for (const m of vparts) rmSync(join(out, m.video!), { force: true })
      vparts.forEach((m, i) => { m.video = i === 0 ? `homapod/${basename(joined)}` : null })
      vparts[0].end = at - vparts[0].start
    }

    say('Making the project…')
    let mainVideo = mainT?.video ? join(out, mainT.video) : null
    if (!mainVideo) {   // sound only: a plain dark picture the length of the talk so the editor still opens it
      const longest = Math.max(...made.map((m) => (m.end ?? 0) + m.start), 1)
      mainVideo = join(hp, 'audio-only.mp4')
      await ff(['-f', 'lavfi', '-i', `color=c=0x14140F:s=1920x1080:r=30:d=${longest.toFixed(2)}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mainVideo])
    }
    await deps.recorder.importVideo(mainVideo, out)          // screen.mp4 + events.json, same shape as any recording
    // screen.mp4 is now the main picture: drop the duplicate the import copied from
    if (mainT?.video) { rmSync(join(out, mainT.video), { force: true }); mainT.video = 'screen.mp4' }
    else rmSync(mainVideo, { force: true })

    // the sound of the whole conversation, every voice in place on the main picture's clock
    const voices = made.filter((m) => m.wav)
    if (voices.length) {
      say('Mixing everyone’s voices…')
      const ins = voices.flatMap((v) => ['-i', join(out, v.wav!)])
      // every voice is levelled first, so a quiet mic sits as loud as the guest's call audio (her own was 23 dB lower, 2026-12-19)
      const lvl = 'dynaudnorm=f=250:g=31:p=0.9:m=30'
      const chains = voices.map((v, i) => {
        const st = v.start + (trimHead.get(v.key) ?? 0), cut = trimHead.get(v.key) ?? 0   // overlap with the previous part: dropped
        const head = cut > 0 ? `atrim=start=${cut.toFixed(3)},asetpts=N/SR/TB,` : ''
        return st >= 0 ? `[${i}:a]${head}${lvl},adelay=${Math.round(st * 1000)}:all=1[a${i}]` : `[${i}:a]atrim=start=${Math.max(cut, -v.start).toFixed(3)},asetpts=N/SR/TB,${lvl}[a${i}]`
      })
      const mix = voices.length > 1 ? `${voices.map((_, i) => `[a${i}]`).join('')}amix=inputs=${voices.length}:normalize=0:dropout_transition=0[m]` : `[a0]anull[m]`
      await ff([...ins, '-filter_complex', `${chains.join(';')};${mix}`, '-map', '[m]', '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', join(out, 'mic.wav.tmp.wav')])
      renameSync(join(out, 'mic.wav.tmp.wav'), join(out, 'mic.wav'))
      const evp = join(out, 'events.json'), ev = JSON.parse(readFileSync(evp, 'utf8'))
      ev.t0Mic = 0; ev.micOffset = 0; ev.files.mic = 'mic.wav'; ev.capture = 'homapod'
      writeFileSync(evp, JSON.stringify(ev))
    }
    // every other camera into the project's media (moved, not copied), so it is there as a cutaway in the editor
    for (const m of made) {
      if (!m.video || m.video === 'screen.mp4') continue
      const to = join(media, basename(m.video)); renameSync(join(out, m.video), to); m.video = `media/${basename(to)}`
    }
    // her own camera's capture file is converted 1:1 and goes; each guest's original stays in homapod/raw, so a bad
    // conversion can always be made again (their 2026-12-19 test video could not be recovered)
    for (const t of list) if (t.kind !== 'guest') rmSync(t.raw, { force: true })
    const file: HomapodFile = { version: 1, room, mode, startedAt: new Date(t0).toISOString(), main: mainT?.key ?? null,
      tracks: made.map(({ _t0, ...m }) => m), phones: [] }
    writeFileSync(join(out, 'homapod.json'), JSON.stringify(file, null, 1))
    say('Finding who talks when…')
    try { await deps.recorder.talk(out) } catch (e) { console.log('[homapod] talk:', (e as Error).message) }
    const p = deps.loadProject(out); if (!p) throw new Error('The project could not be opened.')
    return p
  }

  // ---- a HomaPod cut off mid-recording (crash, forced quit, power loss) is saved the next time HomaCapture opens --------
  // Its capture files are already on disk (written every second); each track's start comes from when its file was made.
  // Runs as a background save job like stopRecording's (Tassy, 2026-12-19: recovery once blocked her from starting the
  // next call). It never touches phase, room, mode or the live track list, so Start/Join work the whole time; it only
  // counts in savingJobs (Quit waits for it) and waits between HomaPods while one is being recorded.
  let recovering = false
  async function recoverUnfinished() {
    if (recovering) return
    let dirs: string[] = []
    try { dirs = readdirSync(deps.recordings).filter((d) => d.startsWith('homapod-') && (!test || d.includes('hptest'))).map((d) => join(deps.recordings, d)) } catch { return }   // tests only ever touch their own
    const probeBin = (deps.ffmpeg() ?? 'ffmpeg').replace(/ffmpeg$/, 'ffprobe')
    const knownLabel = (sid: string) => {   // the guest's name from another HomaPod with the same guest
      for (const d of dirs) { try { const f = JSON.parse(readFileSync(join(d, 'homapod.json'), 'utf8')) as HomapodFile; const t = f.tracks.find((x) => x.sid === sid); if (t) return t.label } catch { /* none */ } }
      return null
    }
    const tell = (m: string) => { if (!isRec()) { message = m; send() } }
    recovering = true; savingJobs++
    try {
      for (const d of dirs) {
        if (d === dir) continue   // the HomaPod being recorded right now
        const raw = join(d, 'homapod', 'raw')
        if (existsSync(join(d, 'homapod.json')) || !existsSync(raw)) continue
        const files = readdirSync(raw).filter((f) => /\.(mp4|webm)$/.test(f) && statSync(join(raw, f)).size > 0)
        if (!files.length) continue
        if (files.some((f) => Date.now() - statSync(join(raw, f)).mtimeMs < 60000)) continue   // still being written: leave it
        while (isRec()) await new Promise((r) => setTimeout(r, 5000))   // keep the Mac free for the live call
        tell('Saving a HomaPod that was cut off, in the background. You can record meanwhile.')
        let session: { room?: string; mode?: 'here' | 'chrome' } = {}
        try { session = JSON.parse(readFileSync(join(d, 'homapod', 'session.json'), 'utf8')) } catch { /* defaults */ }
        const found = new Map<string, Track>(), lab: Record<string, string> = { ...labels }, big: Record<string, { w: number; h: number }> = { ...maxSize }
        for (const f of files) {
          const key = f.replace(/\.(mp4|webm)$/, ''), st = statSync(join(raw, f))
          const kind: Track['kind'] = key.startsWith('guest') ? 'guest' : key === 'host-mic' ? 'host-mic' : 'host-camera'
          const sid = kind === 'guest' ? key.replace(/^guest-/, '').replace(/-\d+$/, '') : null
          let info = { v: false, a: false, w: 0, h: 0 }
          try {
            const out = await new Promise<string>((res) => { const p = spawn(probeBin, ['-v', 'error', '-show_entries', 'stream=codec_type,width,height', '-of', 'json', join(raw, f)]); let o = ''; p.stdout.on('data', (x) => { o += x }); p.on('close', () => res(o)); p.on('error', () => res('')) })
            const ss = (JSON.parse(out).streams ?? []) as { codec_type: string; width?: number; height?: number }[]
            const vs = ss.find((x) => x.codec_type === 'video')
            info = { v: !!vs, a: ss.some((x) => x.codec_type === 'audio'), w: vs?.width ?? 0, h: vs?.height ?? 0 }
          } catch { /* unreadable: skipped below */ }
          if (!info.v && !info.a) continue
          if (sid) { const l = knownLabel(sid); if (l) lab[sid] = l; if (!big[sid]) big[sid] = { w: Math.max(info.w, 1280), h: Math.max(info.h, 720) } }
          found.set(key, { key, kind, sid, mime: f.endsWith('.webm') ? 'video/webm' : 'video/mp4', t0: st.birthtimeMs || st.ctimeMs, t1: st.mtimeMs,
            width: info.w || null, height: info.h || null, hasVideo: info.v, hasAudio: info.a, raw: join(raw, f), out: null as unknown as WriteStream, bytes: st.size })
        }
        if (!found.size) continue
        try {
          const p = await finalize(d, { tracks: [...found.values()], labels: lab, maxSize: big, hostName, room: session.room ?? room, mode: session.mode ?? mode })
          saved = p.dir; tell('A HomaPod that was cut off has been saved.')
        } catch (err) { tell(`A HomaPod that was cut off could not be saved yet: ${(err as Error).message}`) }
      }
    } finally {
      recovering = false; savingJobs--; send()
      if (quitAfterSave && savingJobs === 0 && !isRec()) setTimeout(() => app.quit(), 500)
    }
  }
  setTimeout(() => { void recoverUnfinished() }, test ? 1000 : 4000)

  // ---- phone 4K files, lined up by sound ------------------------------------------------------------------------------
  /** Who is talking when (talk.json), measured once per project and again after the tracks change. */
  ipcMain.handle('homapod:talk', async (_e, d: string): Promise<PodTalk | null> => {
    const hp = join(d, 'homapod.json'), tk = join(d, 'talk.json')
    if (!existsSync(hp)) return null
    if (!existsSync(tk) || statSync(tk).mtimeMs < statSync(hp).mtimeMs) await deps.recorder.talk(d)
    try { return JSON.parse(readFileSync(tk, 'utf8')) } catch { return null }
  })
  ipcMain.handle('homapod:read', (_e, d: string): HomapodFile | null => {
    const f = join(d, 'homapod.json'); if (!existsSync(f)) return null
    try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return null }
  })
  ipcMain.handle('homapod:addPhone', async (_e, d: string, paths?: string[]): Promise<HomapodFile> => {
    const f = join(d, 'homapod.json'); const file = JSON.parse(readFileSync(f, 'utf8')) as HomapodFile
    let srcs = paths
    if (!srcs?.length) {
      const r = await dialog.showOpenDialog(deps.main()!, { title: 'Add the phone videos from this HomaPod', properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Videos', extensions: ['mov', 'mp4', 'm4v'] }] })
      if (r.canceled) return file
      srcs = r.filePaths
    }
    const refs = file.tracks.filter((t) => t.wav)
    if (!refs.length) throw new Error('This HomaPod has no recorded sound to line the phone videos up with.')
    for (const src of srcs) {
      if (!existsSync(src)) continue
      deps.main()?.webContents.send('homapod:status', { ...status(), message: `Lining up ${basename(src)} by sound…` })
      const a = await deps.recorder.align(src, refs.map((t) => join(d, t.wav!)))
      const ref = refs[a.ref]
      const link = join(d, 'media', `phone-${basename(src, extname(src)).replace(/[^\w-]+/g, '-')}${extname(src).toLowerCase()}`)
      // the 4K original stays where it is; nothing copied. Windows refuses symlinks without admin rights: a hard link
      // there (same drive), and if even that fails the offset is still saved and the original is used from where it is.
      if (!existsSync(link)) { try { symlinkSync(src, link) } catch { try { linkSync(src, link) } catch { /* path kept in homapod.json */ } } }
      const entry = { file: src, media: `media/${basename(link)}`, start: +(a.offset + ref.start).toFixed(3), matchedTo: ref.label, score: +a.score.toFixed(1), confident: a.confident,
        size: statSync(src).size }
      file.phones = [...file.phones.filter((p) => p.file !== src), entry]
      writeFileSync(f, JSON.stringify(file, null, 1))
    }
    send()
    return file
  })
  return {
    /** tests only: hang up the call window (as if she closed the call) */
    hangUp: () => { callWin?.destroy(); callWin = null },
    status: () => status(),
    /** tests only: crash the hidden recorder, like the 12:03 crash */
    crashRecorder: () => { recWin?.webContents.forcefullyCrashRenderer() },
    /** tests only: the guest's recorder goes silent (nothing arrives) while the call carries on */
    muteGuest: () => { recWin?.webContents.send('homapod:testMuteGuest') },
    /** tests only: swap a guest's tracks the way VDO.Ninja does on a quality change, to prove the recorder follows it */
    testSwap: (): Promise<boolean> => recWin ? recWin.webContents.executeJavaScript(
      `(() => { const v = document.querySelector('video[data-sid]'); if (!v || !v.srcObject) return false; v.srcObject = new MediaStream(v.srcObject.getTracks().map(t => t.clone())); return true })()`) : Promise.resolve(false),
  }
}
