/** Tests only (NARRATE_TEST_HOMAPOD=1, with NARRATE_FAKE_MIC=1): a fake guest joins a real VDO.Ninja room, HomaPod records
 *  ~12 s through the app's own API, stops, lines up a fake phone clip, prints a JSON report and quits. Nothing is shown. */
import { app, BrowserWindow, session } from 'electron'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { guestLink } from './homapod'

/** NARRATE_TEST_HOMAPOD=shot: the same, but through the real buttons, saving pictures of the screen to NARRATE_TEST_SHOTS. */
export async function homapodShots(win: BrowserWindow) {
  const out = process.env.NARRATE_TEST_SHOTS ?? app.getPath('temp')
  const js = <T,>(code: string) => win.webContents.executeJavaScript(code) as Promise<T>
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const click = (text: string) => js(`(() => { const b = [...document.querySelectorAll("button")].find(b => (b.textContent.trim() === ${JSON.stringify(text)} || b.querySelector("b")?.textContent === ${JSON.stringify(text)})); if (b) b.click(); return !!b })()`)
  const shot = async (name: string) => { if (name !== 'hp-0-home.png' && name !== 'hp-1-start.png') await js(`document.querySelectorAll('.hp-card')[2].scrollIntoView({ block: 'end' }); true`); await wait(300); const img = await win.webContents.capturePage(); writeFileSync(join(out, name), img.toPNG()); console.log('HPTEST ' + JSON.stringify({ shot: join(out, name), size: img.getSize() })) }
  try {
    if (win.webContents.isLoading()) await new Promise<void>((r) => win.webContents.once('did-finish-load', () => r()))
    const room = 'hptest' + Math.random().toString(36).slice(2, 8)
    await js(`localStorage.setItem('hp.room', '${room}'); localStorage.setItem('hp.guest', 'Mrs Adeyemi'); localStorage.setItem('hp.auto', '${process.env.NARRATE_TEST_NOAUTO ? 0 : 1}'); true`)
    await wait(800); await shot('hp-0-home.png')
    await click('Start a HomaPod'); await wait(1500); await shot('hp-1-start.png')
    await click('Open the call here'); await wait(4000)
    const gs = session.fromPartition('hptest-guest'); gs.setPermissionRequestHandler((_w, _p, cb) => cb(true))
    const guest = new BrowserWindow({ show: false, webPreferences: { partition: 'hptest-guest', backgroundThrottling: false } })
    guest.webContents.setAudioMuted(true)
    await guest.loadURL(guestLink(room, 'Mrs Adeyemi') + '&autostart')
    await wait(9000); await shot('hp-2-guest-joined.png')
    const barShot = async (name: string) => { const b = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('#hpbar')); if (b) { const im = await b.webContents.capturePage(); writeFileSync(join(out, name), im.toPNG()); console.log('HPTEST ' + JSON.stringify({ bar: name, bounds: b.getBounds() })) } }
    await barShot('bar-ready.png')
    await click('Record'); await wait(8000); await shot('hp-3-recording.png'); await barShot('bar-recording.png')
    await click('Stop'); for (let i = 0; i < 60; i++) { await wait(1000); if (await js<boolean>(`!!document.querySelector('.hp-done')`)) break }
    await wait(800); await shot('hp-4-saved.png')
    guest.destroy()
  } catch (e) { console.log('HPTEST ' + JSON.stringify({ step: 'error', message: (e as Error).message })) }
  app.exit(0)
}

export async function homapodSelfTest(win: BrowserWindow, ffmpeg: string, swap: () => Promise<boolean>) {
  const say = (o: unknown) => console.log('HPTEST ' + JSON.stringify(o))
  const js = <T,>(code: string) => win.webContents.executeJavaScript(code) as Promise<T>
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  try {
    if (win.webContents.isLoading()) await new Promise<void>((r) => win.webContents.once('did-finish-load', () => r()))
    const room = 'hptest' + Math.random().toString(36).slice(2, 8)
    const s = await js<{ phase: string }>(`window.narrate.homapodPrepare({ room: '${room}', guest: 'Test Guest', host: 'Tassy', mode: '${process.env.NARRATE_TEST_HOMAPOD === 'chrome' ? 'chrome' : 'here'}' })`)
    say({ step: 'prepared', phase: s.phase, room })
    const gs = session.fromPartition('hptest-guest'); gs.setPermissionRequestHandler((_w, _p, cb) => cb(true))
    const guest = new BrowserWindow({ show: false, webPreferences: { partition: 'hptest-guest', backgroundThrottling: false } })
    guest.webContents.setAudioMuted(true)
    await guest.loadURL(guestLink(room, 'Test Guest') + '&autostart')
    const gs2 = session.fromPartition('hptest-guest2'); gs2.setPermissionRequestHandler((_w, _p, cb) => cb(true))
    const guest2 = new BrowserWindow({ show: false, webPreferences: { partition: 'hptest-guest2', backgroundThrottling: false } })
    guest2.webContents.setAudioMuted(true)
    await guest2.loadURL(guestLink(room, 'Second Guest') + '&autostart')
    let st: { guests: { label: string; width: number; height: number }[] } = { guests: [] }
    for (let i = 0; i < 40 && st.guests.length < 2; i++) { await wait(1000); st = await js('window.narrate.homapodStatus()') }
    say({ step: 'guest-seen', guests: st.guests })
    // Chrome mode: stand in for her Chrome with a hidden window on her own link
    let chrome: BrowserWindow | null = null
    if (process.env.NARRATE_TEST_HOMAPOD === 'chrome') {
      const hs = session.fromPartition('hptest-host'); hs.setPermissionRequestHandler((_w, _p, cb) => cb(true))
      chrome = new BrowserWindow({ show: false, webPreferences: { partition: 'hptest-host', backgroundThrottling: false } })
      chrome.webContents.setAudioMuted(true)
      const s2 = await js<{ hostLink: string }>('window.narrate.homapodStatus()')
      await chrome.loadURL(s2.hostLink + '&autostart')
    }
    // both parties see each other: the guest's page shows the host's tile, and the host side shows the guest
    let hostSeenByGuest = null
    for (let i = 0; i < 25 && !hostSeenByGuest; i++) {
      await wait(1000)
      hostSeenByGuest = await guest.webContents.executeJavaScript(`(() => { const v = document.querySelector('video[data-sid="homapodhost"]'); return v && v.videoWidth ? { w: v.videoWidth, h: v.videoHeight, audio: !!(v.srcObject && v.srcObject.getAudioTracks().length) } : null })()`)
    }
    say({ step: 'guest-sees-host', host: hostSeenByGuest })
    await js(`window.narrate.homapodRecord({ micLabel: 'default', camLabel: 'default', headphones: true })`)
    await wait(5000)
    say({ step: 'swap', ok: await swap() })
    // the guest's picture changes size mid-call (what VDO.Ninja does on a real connection)
    const resize = (w: number, h: number) => guest.webContents.executeJavaScript(`(async () => { const t = [...document.querySelectorAll('video')].map(v => v.srcObject).filter(Boolean).flatMap(s => s.getVideoTracks()).find(t => !/remote/i.test(t.label)); if (!t) return 'no local track'; await t.applyConstraints({ width: ${w}, height: ${h} }); const s = t.getSettings(); return s.width + 'x' + s.height })()`)
    say({ step: 'resize', to: await resize(640, 360) }); await wait(3000)
    say({ step: 'resize', to: await resize(1280, 720) }); await wait(3000)
    await wait(7000)
    const mid = await js<{ tracks: unknown[] }>('window.narrate.homapodStatus()'); say({ step: 'recording', tracks: mid.tracks })
    const p = await js<{ dir: string } | null>('window.narrate.homapodStop()')
    if (!p) throw new Error('stop returned no project')
    say({ step: 'saved', dir: p.dir, files: readdirSync(p.dir), media: readdirSync(join(p.dir, 'media')), homapod: readdirSync(join(p.dir, 'homapod')) })
    const probe = (f: string) => execFileSync(ffmpeg.replace(/ffmpeg$/, 'ffprobe'), ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,avg_frame_rate:format=duration', '-of', 'json', f]).toString().replace(/\s+/g, '')
    for (const f of ['screen.mp4', 'mic.wav', ...readdirSync(join(p.dir, 'media')).map((m) => `media/${m}`)]) say({ step: 'probe', f, size: statSync(join(p.dir, f)).size, info: probe(join(p.dir, f)) })
    say({ step: 'homapod.json', json: JSON.parse(readFileSync(join(p.dir, 'homapod.json'), 'utf8')) })
    // a "phone" clip: the mixed sound from 4 s on, under a plain picture; it should land at about +4 s
    const phone = join(app.getPath('temp'), `hptest-phone-${Date.now()}.mp4`)
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=640x360:r=30', '-ss', '4', '-i', join(p.dir, 'mic.wav'), '-shortest', '-c:v', 'libx264', '-c:a', 'aac', phone])
    const f = await js<{ phones: unknown[] }>(`window.narrate.homapodAddPhone(${JSON.stringify(p.dir)}, [${JSON.stringify(phone)}])`)
    say({ step: 'phone', phones: f.phones })
    const hp = JSON.parse(readFileSync(join(p.dir, 'homapod.json'), 'utf8')) as { tracks: { kind: string; wav: string | null; video: string | null; label: string }[] }
    for (const t of hp.tracks) {
      const level = t.wav ? spawnSync(ffmpeg, ['-i', join(p.dir, t.wav), '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr : 'no sound file'
      const dec = t.video ? spawnSync(ffmpeg, ['-v', 'error', '-i', join(p.dir, t.video), '-f', 'null', '-'], { encoding: 'utf8' }).stderr.split('\n').filter(Boolean).length : 0
      say({ step: 'party', who: t.label, kind: t.kind, video: t.video, decodeErrors: dec, voice: (level.match(/mean_volume: [-\d.]+ dB/) ?? ['?'])[0] })
    }
    // frames from the guest's video across the recording, to look at
    const g = hp.tracks.find((t) => t.kind === 'guest' && t.video)
    if (g && process.env.NARRATE_TEST_SHOTS) for (const at of [2, 6, 9, 12]) spawnSync(ffmpeg, ['-v', 'error', '-y', '-ss', String(at), '-i', join(p.dir, g.video!), '-frames:v', '1', '-vf', 'scale=480:-2', join(process.env.NARRATE_TEST_SHOTS, `guestframe-${at}.jpg`)])
    say({ step: 'mix', level: (spawnSync(ffmpeg, ['-i', join(p.dir, 'mic.wav'), '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/mean_volume: [-\d.]+ dB/) ?? ['?'])[0], raw: readdirSync(join(p.dir, 'homapod', 'raw')) })
    chrome?.destroy()
    guest.destroy(); guest2.destroy()
  } catch (e) { say({ step: 'error', message: (e as Error).message }) }
  app.exit(0)
}

/** NARRATE_TEST_HOMAPOD=scenes NARRATE_OPEN=<podcast project>: pictures of each scene layout at NARRATE_TEST_AT seconds. */
export async function homapodScenes(win: BrowserWindow) {
  const out = process.env.NARRATE_TEST_SHOTS ?? app.getPath('temp')
  const js = <T,>(code: string) => win.webContents.executeJavaScript(code) as Promise<T>
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const say = (o: unknown) => console.log('HPTEST ' + JSON.stringify(o))
  try {
    if (win.webContents.isLoading()) await new Promise<void>((r) => win.webContents.once('did-finish-load', () => r()))
    await wait(1500)
    win.webContents.send('dev:open', process.env.NARRATE_OPEN)
    await wait(6000)
    const at = Number(process.env.NARRATE_TEST_AT ?? 22)
    const key = (k: string, shift = false) => js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', shiftKey: ${shift}, bubbles: true })); true`)
    for (let i = 0; i < Math.floor(at / 5); i++) { await key('ArrowRight', true); await wait(120) }
    for (let i = 0; i < Math.round(at % 5); i++) { await key('ArrowRight'); await wait(120) }
    say({ panel: await js(`document.querySelector('.drawer-title')?.textContent`) })
    for (const [name, label] of [['auto', 'Use Auto mix and match'], ['side', 'Use Side by side'], ['speaker', 'Use Speaker big'], ['stack', 'Use Stacked for shorts']]) {
      await js(`document.querySelector('[aria-label="${label}"]')?.click(); true`)
      await wait(4500)
      const img = await win.webContents.capturePage(); writeFileSync(join(out, `scene-${name}.png`), img.toPNG()); say({ shot: name })
    }
    await js(`document.querySelector('[aria-label="Use Side by side"]')?.click(); true`); await wait(1500)
  } catch (e) { say({ step: 'error', message: (e as Error).message }) }
  app.exit(0)
}

/** NARRATE_TEST_HOMAPOD=auto: joining the call starts recording by itself; hanging up saves it. */
export async function homapodAuto(win: BrowserWindow, hp: { hangUp: () => void; status: () => { phase: string; saved: string | null; hostInCall: boolean } }) {
  const say = (o: unknown) => console.log('HPTEST ' + JSON.stringify(o))
  const js = <T,>(code: string) => win.webContents.executeJavaScript(code) as Promise<T>
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  try {
    if (win.webContents.isLoading()) await new Promise<void>((r) => win.webContents.once('did-finish-load', () => r()))
    const room = 'hptest' + Math.random().toString(36).slice(2, 8)
    const gs = session.fromPartition('hptest-guest'); gs.setPermissionRequestHandler((_w, _p, cb) => cb(true))
    const guest = new BrowserWindow({ show: false, webPreferences: { partition: 'hptest-guest', backgroundThrottling: false } })
    guest.webContents.setAudioMuted(true)
    await guest.loadURL(guestLink(room, 'Test Guest') + '&autostart')
    await js(`window.narrate.homapodPrepare({ room: '${room}', guest: 'Test Guest', host: 'Tassy', mode: 'here' })`)   // the call window joins with START (autostart in tests)
    let s = hp.status()
    for (let i = 0; i < 40 && s.phase !== 'recording'; i++) { await wait(1000); s = hp.status() }
    const cardUp = () => BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.webContents.getURL().includes('#hpbar'))
    say({ step: 'joined', hostInCall: s.hostInCall, phase: s.phase, cardWhileRecording: cardUp() })
    await wait(8000)
    hp.hangUp(); say({ step: 'hung-up' })
    for (let i = 0; i < 60 && !hp.status().saved; i++) await wait(1000)
    s = hp.status(); say({ step: 'after-hang-up', phase: s.phase, saved: s.saved })
    await wait(5000); say({ step: 'card-after-save', up: cardUp() })
    // the card's Show button: opens the saved HomaPod in the editor
    const card = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes('#hpbar'))
    await card?.webContents.executeJavaScript(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Show')?.click(); true`)
    await wait(4000)
    say({ step: 'show-opens', crumb: await js<string>(`document.querySelector('.crumb')?.textContent ?? ''`) })
    if (s.saved) say({ step: 'homapod.json', json: JSON.parse(readFileSync(join(s.saved, 'homapod.json'), 'utf8')).tracks.map((t: { label: string; kind: string; end: number }) => [t.label, t.kind, t.end]) })
    guest.destroy()
  } catch (e) { say({ step: 'error', message: (e as Error).message }) }
  app.exit(0)
}

/** NARRATE_TEST_HOMAPOD=export NARRATE_OPEN=<podcast project>: export it the way the Export button does, report the file. */
export async function homapodExport(win: BrowserWindow) {
  const say = (o: unknown) => console.log('HPTEST ' + JSON.stringify(o))
  try {
    if (win.webContents.isLoading()) await new Promise<void>((r) => win.webContents.once('did-finish-load', () => r()))
    const dir = process.env.NARRATE_OPEN!
    if (process.env.NARRATE_TEST_UI) {
      // through the buttons, like Tassy: open the project, press Export (top), then the export button in the panel
      await new Promise((r) => setTimeout(r, 1500))
      win.webContents.send('dev:open', dir)
      await new Promise((r) => setTimeout(r, 7000))
      const js = (c: string) => win.webContents.executeJavaScript(c)
      say({ step: 'opened', crumb: await js(`document.querySelector('.crumb')?.textContent`) })
      say({ step: 'top-export', clicked: await js(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Export'); b?.click(); return !!b })()`) })
      await new Promise((r) => setTimeout(r, 1500))
      say({ step: 'inspector', text: (await js(`document.querySelector('.inspector')?.innerText ?? ''`)).slice(0, 400) })
      const btns = await js(`[...document.querySelectorAll('.inspector button')].map(b => b.textContent.trim()).filter(Boolean).slice(0, 30)`)
      say({ step: 'inspector-buttons', btns })
      say({ step: 'pane-export', clicked: await js(`(() => { const b = [...document.querySelectorAll('.inspector button')].find(b => /^Export/.test(b.textContent.trim())); b?.click(); return b ? b.textContent.trim() : null })()`) })
      const t0 = Date.now(), limit = Number(process.env.NARRATE_TEST_WAIT_MIN ?? 4) * 60000
      for (let i = 0; Date.now() - t0 < limit; i++) {
        await new Promise((r) => setTimeout(r, 2000))
        const t = await js(`document.querySelector('.inspector')?.innerText ?? ''`)
        const top = await js(`[...document.querySelectorAll('button')].map(b => b.textContent.trim()).find(x => /^Exporting|^Preparing/.test(x)) ?? ''`)
        if (/Show in Finder|Error|couldn|failed/i.test(t) && i > 2) { say({ step: 'after', secs: Math.round((Date.now() - t0) / 1000), text: t.slice(t.indexOf('Export master'), t.indexOf('Export master') + 200) }); break }
        if (i % 15 === 0) say({ step: 'progress', secs: Math.round((Date.now() - t0) / 1000), top })
      }
      app.exit(0); return
    }
    const { defaultConfig, defaultPodcast } = await import('../shared/types')
    const cfg = { ...defaultConfig, padding: 0, radius: 0, background: 'ink', outputHeight: 1080, outputFps: 30, podcast: defaultPodcast }
    const out = await win.webContents.executeJavaScript(`window.narrate.exportProject(${JSON.stringify(dir)}, ${JSON.stringify(cfg)}, [], 'test', 'mp4', { zooms: [], speeds: [], masks: [] }).then((f) => 'OK ' + f, (e) => 'ERR ' + e.message)`)
    say({ step: 'export', out })
  } catch (e) { say({ step: 'error', message: (e as Error).message }) }
  app.exit(0)
}

/** NARRATE_TEST_HOMAPOD=quit: with a call open (recorder + call window), app.quit() must actually quit. */
export async function homapodQuit(win: BrowserWindow) {
  if (win.webContents.isLoading()) await new Promise<void>((r) => win.webContents.once('did-finish-load', () => r()))
  await win.webContents.executeJavaScript(`window.narrate.homapodPrepare({ room: 'hptestquit${Date.now() % 100000}', guest: '', host: 'Tassy', mode: 'here' })`)
  await new Promise((r) => setTimeout(r, 8000))
  console.log('HPTEST ' + JSON.stringify({ step: 'quitting', windows: BrowserWindow.getAllWindows().length }))
  app.quit()
  setTimeout(() => { console.log('HPTEST ' + JSON.stringify({ step: 'quit-blocked' })); app.exit(3) }, 8000)
}

/** NARRATE_TEST_HOMAPOD=cutoff: record with a guest, then die without saving (like a crash or a forced quit). */
export async function homapodCutoff(win: BrowserWindow) {
  const js = <T,>(code: string) => win.webContents.executeJavaScript(code) as Promise<T>
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  if (win.webContents.isLoading()) await new Promise<void>((r) => win.webContents.once('did-finish-load', () => r()))
  const room = 'hptest' + Math.random().toString(36).slice(2, 8)
  const gs = session.fromPartition('hptest-guest'); gs.setPermissionRequestHandler((_w, _p, cb) => cb(true))
  const guest = new BrowserWindow({ show: false, webPreferences: { partition: 'hptest-guest', backgroundThrottling: false } })
  guest.webContents.setAudioMuted(true)
  await guest.loadURL(guestLink(room, 'Cutoff Guest') + '&autostart')
  await js(`window.narrate.homapodPrepare({ room: '${room}', guest: '', host: 'Tassy', mode: 'chrome' })`)
  for (let i = 0; i < 30 && !(await js<{ guests: unknown[] }>('window.narrate.homapodStatus()')).guests.length; i++) await wait(1000)
  await js(`window.narrate.homapodRecord({ micLabel: 'default', camLabel: 'default', headphones: true })`)
  await wait(12000)
  // quitting while recording must be refused
  app.quit(); await wait(2000)
  console.log('HPTEST ' + JSON.stringify({ step: 'quit-refused', stillRecording: (await js<{ phase: string }>('window.narrate.homapodStatus()')).phase === 'recording' }))
  console.log('HPTEST ' + JSON.stringify({ step: 'cut-off', room }))
  app.exit(9)   // die without saving
}

/** NARRATE_TEST_HOMAPOD=recover: start up and let the cut-off HomaPod be saved; report what it made. While it is being
 *  saved, a new call must start and record (Tassy, 2026-12-19: recovery once blocked her next call). */
export async function homapodRecover(win: BrowserWindow, hp: { status: () => { phase: string; saved: string | null; message: string | null } }) {
  const js = <T,>(code: string) => win.webContents.executeJavaScript(code) as Promise<T>
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const say = (o: unknown) => console.log('HPTEST ' + JSON.stringify(o))
  if (win.webContents.isLoading()) await new Promise<void>((r) => win.webContents.once('did-finish-load', () => r()))
  for (let i = 0; i < 30 && !/cut off/.test(hp.status().message ?? ''); i++) await wait(500)
  const during = hp.status()
  say({ step: 'recovery-started', message: during.message, phase: during.phase })
  // start a new call and record while the old one is still being saved
  const room = 'hptest' + Math.random().toString(36).slice(2, 8)
  await js(`window.narrate.homapodPrepare({ room: '${room}', guest: '', host: 'Tassy', mode: 'chrome' })`)
  const prepared = hp.status().phase
  await js(`window.narrate.homapodRecord({ micLabel: 'default', camLabel: 'default', headphones: true })`)
  await wait(1500)
  const recPhase = hp.status().phase
  const stillSavingOld = /cut off/.test(hp.status().message ?? '') || !hp.status().saved
  say({ step: 'new-call-during-recovery', prepared, recording: recPhase === 'recording', oldStillSaving: stillSavingOld })
  await wait(6000)
  await js('window.narrate.homapodStop()').catch(() => {})
  for (let i = 0; i < 240 && hp.status().phase !== 'ready'; i++) await wait(500)
  for (let i = 0; i < 240 && !/has been saved|could not be saved/.test(hp.status().message ?? '') && !(hp.status().saved ?? '').length; i++) await wait(1000)
  await wait(8000)
  const s = hp.status()
  const out: Record<string, unknown> = { step: 'recovered', message: s.message, saved: s.saved }
  if (s.saved) { const f = JSON.parse(readFileSync(join(s.saved, 'homapod.json'), 'utf8')) as { tracks: { label: string; kind: string; video: string | null; width: number | null; height: number | null; end: number | null }[] }; out.tracks = f.tracks.map((t) => [t.label, t.kind, t.video, t.width, t.height, t.end]) }
  say(out)
  app.exit(0)
}

/** NARRATE_TEST_HOMAPOD=guestwatch: the guest's video stops reaching the recording mid-call (Clinton James, 19 Dec: his
 *  camera was missing for 22 min). The watchdog must name him on the card, restart his recording by itself, and the saved
 *  HomaPod must have his video to the end. */
export async function homapodGuestWatch(win: BrowserWindow, hp: { muteGuest: () => void; status: () => { phase: string; guestStalled?: string[]; tracks: { key: string; bytes: number }[] } }, ffmpeg: string) {
  const js = <T,>(code: string) => win.webContents.executeJavaScript(code) as Promise<T>
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const say = (o: unknown) => console.log('HPTEST ' + JSON.stringify(o))
  try {
    if (win.webContents.isLoading()) await new Promise<void>((r) => win.webContents.once('did-finish-load', () => r()))
    const room = 'hptest' + Math.random().toString(36).slice(2, 8)
    const gs = session.fromPartition('hptest-guest'); gs.setPermissionRequestHandler((_w, _p, cb) => cb(true))
    const guest = new BrowserWindow({ show: false, webPreferences: { partition: 'hptest-guest', backgroundThrottling: false } })
    guest.webContents.setAudioMuted(true)
    await guest.loadURL(guestLink(room, 'Watch Guest') + '&autostart')
    await js(`window.narrate.homapodPrepare({ room: '${room}', guest: '', host: 'Tassy', mode: 'chrome' })`)
    for (let i = 0; i < 30 && !(await js<{ guests: unknown[] }>('window.narrate.homapodStatus()')).guests.length; i++) await wait(1000)
    await js(`window.narrate.homapodRecord({ micLabel: 'default', camLabel: 'default', headphones: true })`)
    await wait(10000)
    hp.muteGuest(); const mutedAt = Date.now()
    say({ step: 'guest-muted' })
    let alarm: string[] | undefined, alarmAt = 0
    for (let i = 0; i < 40; i++) { await wait(500); const s = hp.status(); if (s.guestStalled?.length) { alarm = s.guestStalled; alarmAt = Date.now(); break } }
    say({ step: 'card-alarm', names: alarm, afterSec: alarm ? +((alarmAt - mutedAt) / 1000).toFixed(1) : null })
    let cleared = 0
    for (let i = 0; i < 40; i++) { await wait(500); if (!hp.status().guestStalled?.length) { cleared = Date.now(); break } }
    say({ step: 'restarted', alarmGoneAfterSec: cleared ? +((cleared - mutedAt) / 1000).toFixed(1) : null, tracks: hp.status().tracks.map((t) => [t.key, t.bytes]) })
    await wait(10000)
    const p = await js<{ dir: string } | null>('window.narrate.homapodStop()')
    if (!p) throw new Error('no project')
    const f = JSON.parse(readFileSync(join(p.dir, 'homapod.json'), 'utf8')) as { tracks: { label: string; kind: string; video: string | null; start: number; end: number | null }[] }
    say({ step: 'saved', dir: p.dir, tracks: f.tracks.map((t) => [t.label, t.kind, t.video, +t.start.toFixed(1), t.end && +t.end.toFixed(1)]) })
    guest.destroy()
  } catch (e) { say({ step: 'error', message: (e as Error).message }) }
  void ffmpeg; app.exit(0)
}

/** NARRATE_TEST_HOMAPOD=crash: the recorder crashes mid-recording; it must restart, keep recording, and save one continuous HomaPod. */
export async function homapodCrash(win: BrowserWindow, hp: { crashRecorder: () => void; status: () => { phase: string; stalled?: boolean; message: string | null } }, ffmpeg: string) {
  const js = <T,>(code: string) => win.webContents.executeJavaScript(code) as Promise<T>
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const say = (o: unknown) => console.log('HPTEST ' + JSON.stringify(o))
  try {
    if (win.webContents.isLoading()) await new Promise<void>((r) => win.webContents.once('did-finish-load', () => r()))
    const room = 'hptest' + Math.random().toString(36).slice(2, 8)
    const gs = session.fromPartition('hptest-guest'); gs.setPermissionRequestHandler((_w, _p, cb) => cb(true))
    const guest = new BrowserWindow({ show: false, webPreferences: { partition: 'hptest-guest', backgroundThrottling: false } })
    guest.webContents.setAudioMuted(true)
    await guest.loadURL(guestLink(room, 'Crash Guest') + '&autostart')
    await js(`window.narrate.homapodPrepare({ room: '${room}', guest: '', host: 'Tassy', mode: 'chrome' })`)
    for (let i = 0; i < 30 && !(await js<{ guests: unknown[] }>('window.narrate.homapodStatus()')).guests.length; i++) await wait(1000)
    await js(`window.narrate.homapodRecord({ micLabel: 'default', camLabel: 'default', headphones: true })`)
    await wait(8000)
    hp.crashRecorder(); say({ step: 'crashed' })
    await wait(2500); say({ step: 'right-after', phase: hp.status().phase, message: hp.status().message })
    await wait(15000)
    const mid = await js<{ tracks: { key: string; bytes: number }[]; stalled?: boolean }>('window.narrate.homapodStatus()'); say({ step: 'recording-again', stalled: mid.stalled, tracks: mid.tracks.map((t) => [t.key, t.bytes]) })
    const p = await js<{ dir: string } | null>('window.narrate.homapodStop()')
    if (!p) throw new Error('no project')
    const f = JSON.parse(readFileSync(join(p.dir, 'homapod.json'), 'utf8')) as { tracks: { label: string; kind: string; video: string | null; start: number; end: number | null }[] }
    say({ step: 'saved', tracks: f.tracks.map((t) => [t.label, t.kind, t.video, +t.start.toFixed(1), t.end && +t.end.toFixed(1)]) })
    const d = (x: string) => spawnSync(ffmpeg.replace(/ffmpeg$/, 'ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(p.dir, x)], { encoding: 'utf8' }).stdout.trim()
    say({ step: 'lengths', screen: d('screen.mp4'), mic: d('mic.wav') })
    guest.destroy()
  } catch (e) { say({ step: 'error', message: (e as Error).message }) }
  app.exit(0)
}
