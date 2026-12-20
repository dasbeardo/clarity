# Playing a set in Clarity

Start with **First Light** for a long held note, **First Light · Full Song** for sections or search **commands** for **Daybreak** for linked controls. The editor text defines the saved instrument and arrangement. A take is a recording of what the player heard, including temporary choices.

## Soundcheck

1. Turn the monitor down, press Play and bring the level up. In First Light, select Horizon. Its first G lasts 16 bars at 100 BPM. Try **+ glass**, hold the comparison button, slide your finger outside the button and release. Expect the original while held and glass on release. Press Cancel. The score and original note should survive.
2. Try the change again and press Keep. Check the keys still play and the beat does not restart. A single editor undo restores both the assignment and the previous set of definitions. Ordinary score edits take effect at the track’s repeat.
3. In Full Song, tap **intro** during playback. The first two rows should repeat as one passage. The clock continues forward. Tap the name again and listen through the next handoff into the verse.
4. Turn on **mute on beat** under **arrange** or **steps**. Tap a speaker twice within the beat to withdraw the change. Mute for a beat, then bring the part back. A sustained chord should play for the remainder of its gate. No text changes.
5. Start a recording with the circle. Play a few keys, change sounds, then tap the square or **stop** by the timer. Save **WAV** and **compressed** if available. Play both files back. Recording uses only the master bus. The file stays in memory until saved, dismissed or the page closes. A recovered partial file may be incomplete.
6. Hold a chord and use the crossed speaker or press Esc twice. Check that the sequence, pending notes, pedal and effect tails clear, then play again. With a controller, try the same note on two different inputs and unplug one. The other note should remain under its own pedal.

Switching apps stops playback and ends the take. Bring Clarity back to the foreground and resume audio if prompted. An interrupted page may be unloaded by the operating system. Save recordings before leaving the page.

## Comparing engines

Open **Plain Lead**, play C4, lift for three seconds and strike C4 again. Check that both attacks sound. Hold the next note and tap **new engine** beside **playing**. Listen for the master filter to change, then lift and strike again. New notes use the selected engine. A held note keeps the oscillators and individual effects it started with. The transport keeps time and the master chain changes for everyone.

The new engine adds slight tuning differences between ordinary oscillators. Kalimba and Aurora keep their own tuning. In Daybreak, move **dawn** and compare the reverb on both engines. In First Light, listen for the beating of two oscillators in a long chord. Match levels before deciding which you prefer. The choice stays on this browser. A score or shared document carries the notes and settings. A saved take captures the sound.

## Learn and pickup

Paste the [Daybreak CC 74 score](daybreak-cc74.txt) into a new instrument. Press play. Move **dawn** with a finger, or turn an absolute knob sending CC 74. The first two beats let you hear the tines alone. When the pad enters, move slowly right and listen to the room recede.

| Dawn | Lantern mallet | Lantern ripple | Mist glow | Room mix |
| ---: | ---: | ---: | ---: | ---: |
| 25 | 25 | 9 | 25 | 25% |
| 49 | 49 | 25 | 49 | 17% |
| 76 | 76 | 43 | 76 | 8% |

- **Choose a control.** Tap a dotted numeric setting name, then pick a global variable or **new control**. Set the output at the low and high ends of the variable. The small graph marks the current position. Read the predicted value before linking, especially when the setting is at a limit. **Swap** reverses this one setting. The tinted span on its slider previews the range. A variable with no written range gains the panel’s suggested bounds.
- **Add MIDI.** Tap **learn** or the CC tag on the shared slider. When a MIDI input is available, turn a knob. Clarity listens to the first eligible CC. You can also drag the calibrated scale or type the number. The scale selects a CC and skips the sustain pedal. The hollow mark on the original slider shows the physical knob’s position. **Link** writes the assignment. **Cancel** or Escape discards the proposal. Each additional CC is another way to play the same variable. Reusing a CC that belongs to another variable requires a second confirmation. Remove just one assignment from its CC tag.
- **Catch the value.** The hollow tick is the physical knob. The solid handle and number are the sound. At 49 in this score, the catch is near MIDI value 60. Start well below it. Nothing changes until you reach it. A fast turn that skips past it catches at the written value and spreads the remaining movement to the endpoints. The endpoints themselves are always reachable.
- **Edit freely.** Link, unlink, move and remove are individual editor undo steps. An undo action also appears briefly after a panel assignment. On phones it appears beside the setting when the editor has scrolled away. Live CC movements write the variable without filling the undo history. Removing a link freezes that setting at its resolved value. Other links continue playing. Edit custom calculations directly in the score.

The text maps a CC number across all inputs and channels. Each physical input, channel and CC has its own pickup position. Moving a slider or another controller makes the first knob catch again when the value changes. Unplugging a device, resetting its channel or leaving the page clears the corresponding pickup state. A learned link travels with the score. Device identities and physical positions stay local to the performance.

Use a 7-bit absolute knob or fader. Relative encoders and paired 14-bit controls have no special decoding. Learn skips sustain (64) and channel mode (120–127). Web MIDI input needs browser support and permission. With no connected input, use the panel or enter a CC to play later. Clarity receives these messages. It sends no controller assignments back to hardware.

## Controller and screen checks

On a controller, sustain a chord and change a preset while a second part plays. Check what your controller actually sends. The [MIDI Association message summary](https://midi.org/summary-of-midi-1-0-messages) identifies the channel messages. Clarity uses the following behavior.

| Message | What to expect |
| --- | --- |
| All Notes Off (CC 123) | Keys on that input and channel lift. The sustain pedal can keep them sounding. |
| All Sound Off (CC 120) | Those keys and release tails fade immediately, including notes held by sustain. The shared reverb and other parts continue. |
| Reset All Controllers (CC 121) | Release that pedal and centre the master bend if that channel moved it last. Written variables keep their values. |

Turn a mapped knob after inserting a line at the top of the document. The intended variable should still change. A subsequent edit before the next frame takes priority over a queued knob message. The app skips knob writes during an incomplete parse. Move the knob again once the score is valid.

Leave the screen untouched past its usual auto-lock time during a recording. Stop the sequence while recording continues. The [screen wake lock](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API) lasts until both activities end, subject to browser and battery policy. If the screen warning appears, check auto-lock on the device. The warning yields space to editor errors and document actions. Returning from the background never restarts a performance. Start the next pass deliberately.

## Timing and ownership

| Concern | Owner | What to preserve |
| --- | --- | --- |
| Text and undo | `instrument-choice.js` and `sequencer.js` | A template is parsed in a private store. Keep promotes the sounding part and dispatches one isolated edit. An intervening edit discards the preview and its line offsets. |
| A/B comparison | `track-player.js` and `loop-player.js` | The selected part alone gets a second schedule. Both follow the same clock. Compare fades their outputs over 8 ms before the shared effects. Keys already held own their original patch. |
| Beat mutes | `LoopPlayer` | The gain change or returning note is booked against the audio clock. The UI follows the audible boundary. A muted track retires its voices. |
| Repeats | `song-clock.js` | Extra beats accumulate in the take. The score position wraps over the current run of equally labelled rows, or one unlabelled row. An arrangement edit remains pending until the next Play. |
| Keys | `held-keys.js` and `midi-keys.js` | Physical and touch presses share key ownership. A MIDI note remembers its input, channel and route until released, even if a pad is edited. |
| Recovery | `audio-recovery.js` and `audio-controls.js` | Resume attempts are shared. An explicit gesture can retry a blocked request. Silence retires the entire old bus and clears the player’s gates. The recorder remains connected to master gain. |

If the scheduler misses an attack inside a running part, a sustained note can still enter with its original end time. It needs at least one beat left before its release, a mute, an edit or a repeat. Short missed hits stay out. A freeze can still interrupt sound, and the transport continues on the original grid.

The audio clock schedules notes ahead. The display reads the current position. Animations, scroll events and the recording timer must never schedule sound. At the voice limit the engine can reclaim inaudible comparison voices. Returning to that part may then require a fresh attack for the remaining gate.

## Regression checks

Run `npm run check`, then `npm run dev`. In Chrome and Safari or WebKit, open both `/test/playback.html?engine=classic` and `/test/playback.html?engine=new` on the local server. Each should identify its engine and report ten passes. The page renders into memory. Without a query it uses classic. An explicit new-engine test fails if its audio module cannot load.

The sample comparisons hold oscillator drift constant during voice creation. The other tests use normal tuning. The last short check plays Plain Lead through a real master filter, waits through a rest and creates a second voice only after the first has ended. Check for two audible levels with silence in between.

For a longer check open `/test/playback.html?engine=new&rehearsal`. The optional eleventh check renders 500 bars of First Light into memory at 100 BPM. It checks the position of every bar, mutes and returns, switching sounds, the output level, quiet intervals and a clean stop. This 20-minute score renders faster than real time. The 16 kHz mono buffer uses about 77 MB, so run this test on a desktop. It measures continuity and timing. Test latency and full-bandwidth sound on the target device.

For a release, also perform the soundcheck on the intended physical phone, wired audio path and controller. Simulator coverage cannot measure stage latency, thermal throttling or hardware reconnects. Keep the stage device awake and save a short test file before the set.
