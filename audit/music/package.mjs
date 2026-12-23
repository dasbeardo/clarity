// Convert the listening template to one offline file. No network or media server.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const [masters, destination] = process.argv.slice(2)
assert.ok(masters && destination, 'Pass the MP3 directory and destination HTML file')
const root = new URL('../oscillators/runs/music/', import.meta.url)
const results = JSON.parse(readFileSync(new URL('results.json', root), 'utf8'))
const catalog = [
  ['filament', 'Filament', 'The pulse rises an octave on the repeat. Listen to the edge of the high notes as their width changes.'],
  ['lift', 'First Light · Lift', 'Four bars of the last chorus on Plain Lead, raised two octaves. Listen for a whistle moving against the melody.'],
  ['linden', 'Linden', 'A soft broken chord returns with a harder strike. Follow the short contact sound into the ring.'],
  ['wire', 'Wire Native', 'Follow the upper strings as the arpeggio climbs. This patch uses Hot Mix oscillators throughout.'],
  ['shoal', 'Shoal', 'Hold the chord in your ear as the next one enters. Listen for motion in the reed and the stereo spread.'],
  ['hull', 'Hull', 'A short bass figure with spaces between the notes. Listen for the pick and the weight of the octave.'],
]
const assets = []
const items = catalog.map(([name, title, hint]) => {
  const { seconds, identicalWav } = results.find(r => r.name === name)
  const takes = ['stock', 'current'].map(label => readFileSync(new URL(name + '-' + label + '.wav', root)))
  assert.equal(takes[0].equals(takes[1]), identicalWav)
  const ids = takes.map((wav, i) => {
    const id = name + (identicalWav ? 0 : i)
    if (!i || !identicalWav) assets.push('<script type="application/octet-stream" id="' + id + '">' +
      wav.toString('base64') + '</script>')
    return id
  })
  const pcm = takes[1]
  const samples = seconds * 48000 * 2
  assert.equal(pcm.length, 44 + samples * 2)
  const bars = Array.from({ length: 150 }, (_, i) => {
    let peak = 0
    for (let j = Math.floor(i * samples / 150); j < Math.floor((i + 1) * samples / 150); j++) {
      peak = Math.max(peak, Math.abs(pcm.readInt16LE(44 + j * 2)))
    }
    return peak
  })
  const max = Math.max(...bars)
  const peaks = bars.map(h => Math.max(0.75, Math.round(38 * h / max)))
  return { title, hint, seconds, ids, peaks }
})
const songs = [
  ['First-Light-Crossing', 'First Light · Crossing', '650 of 650 note starts in Rust · Five new instrument assignments'],
  ['First-Light', 'First Light · Original', '78 of 650 note starts in Rust · The other 572 use the browser graph'],
  ['Night-Ferry', 'Night Ferry', '768 of 768 note starts in Rust · Six instruments'],
].map(([file, title, explanation]) => {
  const mp3 = readFileSync(join(masters, file + '.mp3')).toString('base64')
  return '<div class="song"><div><strong>' + title + '</strong><small>' + explanation +
    '</small></div><audio controls preload="none" aria-label="' + title + '" src="data:audio/mpeg;base64,' + mp3 + '"></audio></div>'
})
const page = readFileSync(new URL('listen.template.html', import.meta.url), 'utf8')
  .replace('<!--assets-->', () => assets.join('\n'))
  .replace('/*catalog*/[]', () => JSON.stringify(items))
  .replace('<!--songs-->', () => songs.join('\n'))
writeFileSync(destination, page)
