# Writing music in Clarity

## Your first loop

Play a little tune, leave a gap, then let the last note ring. You can write the whole bar before you know how to play it.

```clarity
loop window
  step 1/8
  note c4
  rest
  note e4
  note g4
  note d4 for 4

master
  tempo 96

oscillator felt
  wave triangle
  volume 22
```

In **Help → Music Guide**, choose **open in editor** to try a complete score. Clarity keeps your work before switching. Choose **copy score** to take just the text.

Press **play**. Count **one and two and three and four and**. C lands on one. Leave the next “and” empty. E and G share beat two. D lasts all the way through beats three and four.

### Read down, then in

Start a section at the left edge. Indent its contents by two spaces. Lines at the same depth belong together. Here, `loop window` holds the music, `master` sets the pace and `oscillator felt` makes the sound. You can change one without rewriting the others.

`window` and `felt` are names you choose. The short words before them tell Clarity what each name means. Type `#` after a space to leave a comment. Blank lines give your eye a break. Use `rest` to leave a step without a new attack.

### Write with the keys

Choose **+ loop** to begin in a document that already has a sound. **Try** lets you play along. **Write** stops playback and adds one step per press, however long you hold the key. Tap **rest** for a gap or **extend** to lengthen the selected note. Tap a note in the strip to find its line and, while stopped, hear it. **Undo** takes back a strip edit.

With the piano focused, **Space** starts or stops playback. **Esc** takes you back to the editor. On a phone, look under **steps** for the actions called **arrange** on a larger screen.

> Change `rest` to `note c4`. Then replace both opening notes with one `note c4 for 2`. The bar lasts just as long. Listen for two attacks becoming one.

## Hear selection

Pick out a few lines of music and hear them once. The rest of the score stays quiet.

Open **starters → Wire**. Stop playback, choose **try** and find the first `note g4 for 2` under `track melody`.

### Two notes, five steps

Select three whole lines, starting with `note g4 for 2`, including the `rest` and ending with `note a4 for 2`. Choose **hear 5 steps** beside your selection. On a phone, look beside **play**. You can also press **Cmd/Ctrl + Shift + Enter** in the editor.

Count **G, hold, gap, A, hold**. The button counts time, so two notes and a rest take five steps. The underline follows the music. The last string can still ring after the preview ends. Press **Esc** to stop early.

### When the button stays hidden

Select whole note and rest lines in one unmuted track with its volume above zero. Include at least one note. Close any sound or Parts preview first. A chord written on a note line works. For tracks with named phrases or passages with chord changes indented under a note, use the regular player.

> Select just the G line. Hear its two steps, then extend the selection through the rest. Listen for the extra space before you play it again.

## Time and pitch

A **beat** is the pulse you tap with your foot. A **step** is how finely you divide the music. A **bar** holds four beats. At 100 beats per minute a beat lasts 0.6 seconds.

```clarity
loop skip
  step 1/8
  note d4 for 3
  note f#4
  note a4 for 2
  rest for 2

oscillator reed
  wave triangle
  volume 24
```

### Count the steps

`for` counts steps here. Keeping the length next to the note means you can move a line and its rhythm travels with it. The four lines take 3 + 1 + 2 + 2 steps. That makes one bar of eighth notes. A note, chord or rest with no length takes one step. A length must be a positive whole number.

**One bar** takes one step at `1/1`, two at `1/2`, four at `1/4`, eight at `1/8`, sixteen at `1/16` or thirty-two at `1/32`. The default is `1/8`. A loop repeats as soon as its last step ends. A five-step pattern needs no padding.

**Tempo** sets the speed of the entire piece. Write `tempo 100` under `master` or change **bpm** in the strip. The range is 40 to 240. The default is 100. If a variable or calculation sets tempo, edit its source. The bpm field shows the result.

### Place a note

`c4` is middle C. A pitch needs its octave. `f#4` and `gb4` are the same key. The range runs from `c-1` to `g9`. A high chord needs room above its root too.

Indentation gives `note` its job. Inside a loop, `note d4` schedules a sound. At the left edge, `note d4` opens a section for how that key behaves when played live.

> Change only `step 1/8` to `step 1/16`. The figure now plays twice per bar. Change it back and shorten the last rest to one step. Now the figure starts an eighth note earlier on every pass against a steady four-beat count.

## Chords and holds

To change the harmony under a held note, put the chord changes underneath one root. To hear a fresh attack, write the root again.

```clarity
loop resolve
  step 1/8
  note g3
    chord sus4 for 2
    chord dominant7 for 2
  note c4 chord major7 for 4

master
  tempo 80
  release 160

oscillator glass
  wave triangle
  volume 18
```

### What stays down

Count two steps of G suspended, two of G seventh and four of C major seventh. The bare `note g3` adds no extra step. Its children supply the whole length. G and D carry through the first change. C falls to B and F joins. C major seventh gets a fresh attack.

Write `note g3 chord sus4 for 2` and `note g3 chord dominant7 for 2` as separate lines to strike G and D twice. A hold only connects identical pitches in consecutive chords under the same root.

### Choose the harmony

Use a chord name in a sequence. Start with `major`, `minor`, `sus2` or `sus4`. Try `major7`, `minor7`, `dominant7`, `add9` or `minor9` for more colour. The other names are `diminished`, `augmented`, `minor7b5`, `diminished7`, `major6`, `minor6` and `major9`. The interval list in a live key definition such as `chord 0 4 7` belongs to the keyboard. A plain sequence note plays one pitch, even if the live keyboard plays chords.

Under `master`, `voicing` changes the spacing of the chord. Try `voicing open`, `drop2` or `spread` in place of `close`. `leading on` favours nearby pitches from one chord to the next. Common pitches still need a shared root line to stay held. Live strumming, arpeggios and automatic bass leave the written rhythm alone.

> Open **Dusk** and watch the last G. The long stroke follows the root. The shorter strokes show where the harmony changes. In Write, hold a key assigned a named chord before pressing its root to enter the whole chord in one step.

## Tracks

Give each part its own length. A high note can last two bars while the bass plays twice and a little three-step figure slips across the beat.

```clarity
loop crossing
  step 1/8
  track sky
    volume 32
    note g4 for 16
  track bass
    note c3 for 4
    note f2 for 4
  track tick
    step 1/16
    volume 56
    note d4
    rest for 2

oscillator wood
  wave triangle
  volume 25
```

### Three lengths, one pulse

All three tracks start together. `sky` holds G for sixteen eighth notes. `bass` lasts eight eighth notes, so it comes back halfway through the G. `tick` takes three sixteenths. The three parts first return to their starting points together after six bars.

Put a shared `step` before the first track. A step inside a track replaces it there. This lets a fast detail move around a slow part without forcing you to count the slow notes in sixteenths.

### Add or change a part

Choose **+ track**. Any notes you already wrote directly inside the loop move into a track called `main`. Once you have tracks, put every note and rest inside one. The document holds one loop with up to eight tracks. A single sequence can run for up to 256 steps, including rests and holds.

Select a part by its name in the strip or by placing the cursor in its lines. The large ruler and keyboard follow that part. **Track volume** is a whole number from 0 to 100, starting at 100. It controls how hard the notes are played. A softer touch can change the tone. Use `volume` under `master` to lower the finished mix.

> Change `rest for 2` to `rest for 3`. The tick now lands on each beat. Tap its speaker to take it out and bring it back. The text stays the same.

## Instruments

A track tells you what to play. An instrument tells you how it sounds. Name the sound once and you can play it from several parts.

```clarity
loop landing
  track bass
    instrument pluck
    note c3 for 2
    rest
    note g2
  track high
    note g4 for 8

instrument pluck
  attack 4
  decay 180
  sustain 24
  release 90
  oscillator string
    wave triangle
    volume 34

oscillator air
  wave sine
  volume 12
```

### Follow the name

At the left edge `instrument pluck` defines the sound. Inside `track bass` the same words choose it. The high part uses the global patch, the oscillator named `air` outside any instrument. If a document only contains named sounds, assign one to each track you want to hear.

The numbers under `pluck` shape each note. Attack, decay and release use milliseconds. Sustain is a percentage. An oscillator can set its own stages. Missing stages inherit from the instrument and then the master. Keep component names unique across the score. The master effect is shared across the mix.

### Share or make a copy

Select **high** and choose **pluck** under **sound**. Try the change with the loop playing. Hold the original sound to compare. The notes and timing stay in place. **Keep** writes the choice. Both parts now refer to one sound, so editing `string` changes both.

A choice with a **+** creates an independent starter sound when you keep it. One undo removes both the assignment and the added definition. **Cancel**, editing the text or switching tracks ends a trial. Notes already under your fingers keep their original sound.

During a trial with the piano focused, use Left and Right to browse sounds, hold **Shift** to compare, **Enter** to keep and **Esc** to cancel. Use **edit** beside the sound to find its definition.

> In **First Light**, select **horizon** and try **+ glass** while the high G is sounding. Compare before the next attack. Then cancel and listen to the original note continue.

## Parts

Try a riff with your own sound, or hear your notes on another instrument. The selected track is where the change will land.

### Compare two versions

Open **starters → First Light · Wire**, select **melody** and pick **parts…** in the **sound** menu. You can also search for **Browse Parts** in commands. Choose **sound** and turn the dial to **tines**. With playback stopped you hear a single note. Press **play** to hear the pattern in the mix. Press **hold original** to compare. Release to hear the new sound again.

**Sound** keeps your notes. **Notes** brings the source notes, rests, lengths and step size to your instrument. **Both** brings the pattern and the sound together. Your track level, master effects and tempo stay in place.

**Keep** writes the change into the score. **Cancel** restores the original. Keep a trial before switching tracks or opening the expanded keys. With the dial focused, use the arrow keys to browse, hold **Shift** to compare and press **Enter** to keep a preview or **Esc** to cancel.

### Save a riff

Select the note and rest lines you want in a track with a named instrument. Clear the selection to save the whole track. Choose **parts → saved**. Check the track, step count and sound, then choose **save part**. The copy includes the instrument and the definitions it needs.

There is one saved part in this browser. **Replace saved part** swaps it out. **Undo replacement** brings the previous copy back while the dialog is open. Use **copy score** to keep a separate text copy or send it to someone.

### Bring the riff into a different score

Select the receiving track and open **parts → saved**. Check any new names for the sound. If you chose the melody track, tap **try on melody**. Compare the choices and press **keep** when it fits. The saved copy stays available for another track.

To borrow notes, use a loop track with at least one event and no song, named phrases or nested chord changes. For a more complex arrangement, try **sound** or copy the lines by hand. See **Save and share** for moving a phrase.

> Save a few notes from Wire. Use **commands** to open **Daybreak** and try them on melody with **notes**. Listen to Kalimba play the riff, then choose **both** to hear Wire play it in the same mix.

## Songs

A song is a list of entrances and exits. Read each row from left to right. How long does this passage last? Which players should we hear?

```clarity
song
  1 bar sky
  2 bars sky pulse
  2 beats pulse
  2 beats sky pulse

loop tide
  track sky
    step 1/1
    note g4 for 4
  track pulse
    step 1/4
    note c3
    note e3
    rest

oscillator felt
  wave triangle
  volume 22
```

### Follow the four bars

**Bar 1** has only the high G. **Bars 2 and 3** add the pulse. G continues through that row boundary. In **bar 4**, G leaves for two beats, then returns for the remaining two. Leaving a track out releases its notes at that boundary. You can still hear a release or reverb tail.

Listen to the first bass note. It is E. A plain track keeps counting while it is out of the mix. Four beats have passed in its three-beat pattern of C, E, silence, so the fifth beat lands on E. When a track comes back during a longer note, it plays just the remainder.

### Arrange by ear

Choose **+ song** after making named tracks. Write `song` alone at the left edge, above or below the loop. Only the loop needs a name. Use whole numbers of bars or beats in each row. One beat always means a quarter note, even when two tracks use different step sizes.

List each part you want once per row. A row needs at least one track. For a complete break, give a track a rest and list it alone. A document can hold one song of up to 4,096 bars. The last row ends the performance and lets the tails ring. Remove the song to loop freely.

Tap the small map to find a row in the editor. It leaves the playhead alone. The width of each section shows its duration. The lanes run in track order.

> Move the bottom row above `2 beats pulse`. The song still lasts four bars. Now the G leaves at the end instead of returning for the last two beats. Stop and play again to hear the new arrangement.

## Named phrases

A verse and chorus can share a sound and play different notes. Give the notes names inside their track. A section label can then call the right music from several players at once.

```clarity
song
  2 bars verse: keys air
  2 bars chorus: keys air
  1 bar chorus: keys.lift air

loop light
  track keys
    step 1/4
    phrase verse
      note a3 chord minor for 3
      rest
    phrase chorus
      note c4 chord major for 2
      note g3 chord major for 2
    phrase lift
      note e4
      note g4
      note c5 for 2
  track air
    step 1/1
    note e5 for 5
    volume 26

oscillator soft
  wave triangle
  volume 18
```

### Read the last row

`1 bar` sets its length. `chorus:` names the section. `keys.lift` chooses a special ending for one player. `air` keeps the high E going. The five-bar note has one attack, even as the harmony changes underneath.

**A dot wins.** `keys.lift` explicitly asks the keys for `phrase lift`. **A label comes next.** In `2 bars verse: keys air` the keys look for `phrase verse`. Without either instruction, the first phrase on the track plays. A plain track like `air` ignores section labels.

A missing phrase produces a line error. If the track has only a verse and you want it in the chorus, write `keys.verse` on that chorus row. The word before the dot is the track. The word after it belongs to that track.

### Where a phrase starts

A named phrase starts at its first step when it enters. It repeats to fill the time and starts fresh after a gap. Keeping the same phrase on adjoining rows lets it continue, even across a label change. Use a plain track for a pulse that should keep counting in silence. Use a phrase for a riff that should start on cue.

**+ phrase** puts existing notes into `verse` and prepares a chorus. Keep all notes on that track inside phrases. Each can have up to 256 steps. The track supplies one step size, volume and instrument for all its phrases. Without a song, pick the phrases you want to loop while stopped.

> In the previous song, put `phrase entry` under `track pulse` alongside its step setting. Indent the two notes and rest one level deeper under the phrase. The first bass note in bar two is now C. The pulse starts when you invite it in.

## Arranging a song

Open **starters → First Light · Full Song**. Start with the ten lines under `song`. They describe 48 bars. At 100 bpm, that is 1 minute 55.2 seconds before the final sound fades.

### Listen for the entrances

**Bars 1–4 · Intro.** The keys play `keys.verse` under an intro label. The bass uses `bass.pickup` for the last two bars. The song can introduce a familiar figure early without duplicating its notes.

**Bars 5–12 · Verse.** The melody joins. Horizon has held G since the opening beat. Watch it continue into the chorus. It holds for sixteen bars in all, or 38.4 seconds.

**Bars 13–20 · Chorus.** Glints joins on beat two with a G an octave below the melody’s G. Listen to the change in brightness when you mute just that track. Turn it back on before the next verse.

**Bars 21–28 · Second verse.** Two four-bar rows share the label `verse:`. `melody.reply` and `glints.echo` change the first half. `melody.turn` changes the second. Keys continue across the join. The bass returns in bar 25 as Glints drops out.

**Bars 29–36 · Bridge.** The bass waits four bars, then returns. The two bridge rows tell you exactly where it enters. Moving a track name between rows changes the arrangement without deleting any notes.

**Bars 37–48 · Last chorus and coda.** `melody.lift` raises the lead over familiar backing. All five tracks appear in the coda. Listen for the space Glints leaves in its first two bars and the high G it plays over Horizon’s E in the last bar.

### Make a second ending

In the last chorus row change `melody.lift` to `melody`. Play again. The chorus label now calls the earlier melody. Undo once to restore the lift. Move the last chorus row to the top to try it as an opening. Listen to Horizon. The G at bar 37 normally lasts four bars. As an opening, the chorus now sits over a much longer G.

Select complete lines and use **Alt/Option + Up or Down** to move them. Add **Shift** to duplicate them. On touch, cut and paste the row in the text. Keep its indentation. Moving a row changes time. Moving a track definition changes the order of the lanes.

> During playback tap the bridge label beside the map. Both four-bar rows repeat together. Tap again to leave at the end of the pass. You can rehearse a transition without writing any extra bars.

## Wire

Play a low note and keep holding it. Wire gives you four controls. Two change the next strike. The other two work on the strings already ringing.

```clarity
instrument cedar
  voice wire
    point 41
    hardness 68
    damp 8
    pair 86

loop wood
  track pluck
    instrument cedar
    step 1/8
    note c3 for 6
    rest for 2

master
  tempo 100
  volume 70
  limiter on
```

### Next pluck

**Point** moves the pick from near the bridge toward the middle. **Hardness** gives the attack more bite as you turn it up. The drawing follows your settings immediately. Play another note to hear the new attack.

Tap near the top of a piano key or pad for a soft pluck, near the bottom for a stronger one. In **try**, slide across the piano keys to brush the strings. For two different starting sounds, try **+ muted** or **+ bridge** under **sound**.

### While ringing

**Damp** shortens the ring. Raise it to quiet the string, then lower it again. Pluck again to hear the longer ring. **Pair** brings in a second, slightly detuned string. Hold a note and raise pair slowly to hear the two strings beating together.

All four controls take values from 0 to 100. They also accept a variable or a calculation. The expanded keyboard shows damp and pair. If either follows a variable, change that variable in the editor.

> Set pair to 0 and damp to 8. Play the loop. Raise pair during the first C, then raise damp during the next. Listen for the difference between a wider sound and a shorter note.

## Kalimba and Aurora

Search **commands** for **Daybreak**. This original Clarity starter uses two experimental voices based on Jake Handy’s h1 firmware for the M-VAVE FM-1. A score that uses either voice offers both in the sound menu. Opening a standard score brings back the usual choices.

In **Daybreak**, press **play** and move **dawn** to change the plucked melody and swelling chord together. Here is a smaller duet. Listen for three short attacks and one sustained note underneath them.

```clarity
instrument lantern
  voice kalimba
    mallet 62
    ripple 25
    linger 57
    sink 7

instrument mist
  voice aurora
    glow 56
    halo 37
    drift 30
    surge 43

loop duet
  track melody
    instrument lantern
    note d5 for 2
    note a4 for 2
    note f#5 for 4
  track sky
    instrument mist
    note d3 for 8
```

### Name the sound you made

`lantern` is your name for the patch. `kalimba` identifies the kind of voice it uses. To rename the patch, change `lantern` in both places. Keep `voice kalimba` intact. That separation lets you have several kalimbas with different personalities in one document.

Use one voice inside a named instrument in place of its oscillators. To layer two voices, give each its own instrument and track. With named instruments and no loop, choose one in the **keys** menu to play it freely.

### Shape a pluck

**Mallet** changes the hardness of the strike. **Ripple** changes the beating between its ringing tones. **Linger** sets how long they ring. **Sink** adds a downward pitch bend. Try increasing sink while you play the same high note several times.

### Shape a swell

**Glow** brightens the tone. **Halo** increases resonance. **Drift** detunes the oscillators against one another. **Surge** adds a swell. Hold a low note while you move each setting so you can hear the difference between movement and brightness.

These two voices use h1 by Jake Handy. The numbers in this score are the defaults. Each control accepts a value from 0 to 100, a variable or a calculation. Leave a line out to use its default. Both voices have their own envelopes. You can shape them further with instrument stages and the shared master effects.

> Set `linger 90` and change the second melody note to `rest for 2`. The rest makes room for the tail of the first pluck. A rest schedules no new note. An earlier sound can still ring into it.

## Linked controls

Give one musical gesture a name. In this example, raising **dawn** hardens the attack, brightens a held sound and brings both players closer by reducing the reverb.

```clarity
variable dawn = 49 [25, 76]

instrument lantern
  voice kalimba
    mallet dawn
    ripple 9 + (dawn - 25) * 34 / 51

instrument mist
  voice aurora
    glow dawn

master
  tempo 92
  effect room

reverb room
  mix 25 - (dawn - 25) * 17 / 51
  decay 2100

loop morning
  track melody
    instrument lantern
    note d5 for 2
    note a4
    rest
  track sky
    instrument mist
    note d3 chord major for 16
```

### Read the gesture

`49` is the current value. `[25, 76]` sets the ends of the slider. Both `mallet dawn` and `glow dawn` use it directly. One number written in one place keeps both controls together.

The distance from 25 to 76 is 51. Subtract 25 and divide by 51 to get the fraction of the journey so far. Ripple travels up by 34 from a starting value of 9. Room mix travels down by 17 from a starting value of 25. The subtraction lets one hand make two opposite moves.

**At 25** the ripple is 9 and the room is 25%. **At 49** they are 25 and 17%. **At 76** they are 43 and 8%. The room decay stays at 2,100 milliseconds throughout.

### Make the links by touch

Open **Daybreak**. Mallet and glow already follow dawn. Tap the dotted **ripple** label and choose **dawn**. Set its ends to 9 and 43. Check the predicted value and choose **link**. Link the room’s **mix** from 25 to 8. **Swap** reverses the ends. **Apply** saves an adjustment to an existing range.

Choose **new control** to name your own gesture. Choose **unlink** on one destination to write its current value there. The other settings still follow the variable. Edit a custom calculation in the score. The panel handles straight moves between two endpoints.

> Leave dawn at 49, unlink glow and then move dawn. The pluck and room still change. The held voice keeps its brightness. You can use this to keep one part steady through a transition.

## MIDI and pickup

A controller number identifies a knob. Its position tells Clarity how far to move the sound. You can change the knob you use without rewriting any of the settings that follow it.

```clarity
variable distance = 50 [0, 100]

cc 74
  controls distance

oscillator bell
  wave sine
  volume distance

master
  volume 42
  effect room

reverb room
  mix 60 - distance * 50 / 100

loop bell
  note e4 for 2
  rest
  note b4
  rest for 4
```

### Learn a knob

`cc 74` listens for MIDI Control Change number 74. `controls distance` sends its movement to the named variable. Turn it up to make the bell louder and drier. At 50 the room mix is 35%. To use a different knob, change the number after `cc`.

For live input, connect a controller and allow MIDI in a browser that supports it. On a variable with no assignment, choose **learn** and turn an absolute knob or fader. The first eligible CC appears. You can also drag the scale or type its number without hardware. The scale chooses the controller number. **Link** writes the mapping to the score.

Learn accepts 0 through 119 except 64, the sustain pedal. It skips channel commands. If a number already belongs to another variable, confirm **move** to reassign it. Tap a CC label and choose **remove cc** with its number to drop that assignment. The variable and its sound remain.

### Catch the current value

The hollow mark shows the hardware position. The solid handle shows the sound. Move toward the handle until the two meet. This is **pickup**. It keeps a knob parked at zero from pulling a carefully set sound down the moment you touch it.

The number in the score is shared across inputs and channels. Each physical knob catches the setting independently. Moving a slider or using another controller can give the first knob a new value to catch.

> In **Daybreak**, learn CC 74 on dawn. With dawn at 49 on its 25–76 range, a 7-bit knob catches near position 60 of 127. Start below it and turn slowly. The first part of the turn leaves the sound steady.

## Fourths

Tap the grid icon beside the piano and choose **fourths**. One pad right moves up a semitone. One row up moves five semitones, a perfect fourth. Try going straight up from C to F.

### Play a chord

In the guide, tap a chord name to see where your fingers go. On the playing grid, use the octave buttons to put C3 at the bottom left. Hold C3 and E3 on the bottom row, then add G3 from the row above. That’s C major. Tap near the bottom of a pad for a stronger note.

Keep C3 and G3 still. Move E3 one pad left to E♭3 for C minor. To play D major, start again with the C major shape and shift all three fingers two pads right. The distance between the notes stays the same.

### Play with a track

Open **starters → First Light · Wire**. Tap the grid icon, press **play** and choose **melody**, **chords** or **bass** to play that track’s instrument. Change **damp** or **pair** while holding a pad. The note names below the grid show what you’re holding.

The expanded **piano** and **fourths** both stay in **try**. The keys leave your written notes alone. Moving damp, pair or tempo edits the score. Keep a Parts preview before opening the expanded keys.

### Find your way back

Changing octave releases the pads you’re holding. F3 and F♯3 each appear twice in the bottom two rows. You can reach the same pitch from either row. Each finger has its own release.

On a computer, open **Play in Fourths** from the command palette. Press **Tab** until a pad has focus. Move with the arrow keys. Hold **Space** or **Enter** to play it. Choose **back to score** or press **Esc** to return to your place in the editor. Tap the Clarity logo to open Help from either layout.

> Play C3, E3 and G3 one after another. Let each one ring as you add the next. Lift just E3, then try E♭3 in its place.

## Playing live

Decide what belongs in every performance and what you want to decide on stage. Write entrances into `song`. Use the speaker buttons and repeat control for choices you want to make in the moment.

### Play over the piece

In **First Light**, choose **melody** and leave the keyboard in **Try**. The piano plays the selected track’s sound. Dots mark the roots in its phrase across octaves. On a phone, the arrows change register. Scroll above the transport to reach the score, controls and display.

Play a note the sequencer is already holding. Lift your finger. The written note continues because the two presses have their own releases. You can also hold one key and move a slider with another finger.

### Take a part out

The track name selects it. The speaker mutes it. In **arrange** or **steps**, turn on **mute on beat** to line up the change with the next beat. A coloured line marks a queued change. Tap again before the beat to withdraw it. When you bring a part back, it rejoins the current position.

Tap the current section name to repeat it. Neighbouring rows with the same label form one passage. For an unlabelled row, tap **repeat**. The map follows the written bars while the elapsed time includes the extra passes.

### When an edit lands

**Sound controls** can move while a note rings. A setting that shapes the attack is easiest to hear on the next note. **Written notes, step size and track volume** change on that part’s next repeat. A typed instrument assignment also waits for that boundary. The sound chooser lets you compare it sooner.

**Tempo** changes at the next wrap for a single sequence and the next bar for a loop of named tracks. In a song, edits to tempo, arrangement or the set of tracks wait for the next Play. Adding a track or phrase with the strip stops playback for writing.

If a line is incomplete, the last valid music can keep playing. Read the underline, correct the line and let the part come around. **Stop** ends the sequence. For silence now, tap the crossed speaker or press **Esc** twice. That clears playing notes, pedal holds and effect tails too.

> Rehearse one transition. Repeat the chorus, take the bass out for a pass, bring it back on a beat, then release the repeat. Record that performance if you want to keep the timing of your decisions.

## Terrain and Trace

Tap the visualizer to switch views. **Terrain** shows how the spectrum changes over roughly 1.6 seconds. **Trace** shows a steadier waveform and 64 frequency bands with peak marks.

```clarity
display
  front pink
  slices blue yellow green

loop colour
  step 1/8
  note a2 for 3
  rest
  note a4 for 3
  rest

oscillator line
  wave triangle
  volume 20
```

### Read the picture

Each ridge in Terrain is a moment in the sound. Low frequencies sit on the left and high frequencies on the right. Watch A move two octaves up. Its lowest strong frequency moves to four times the frequency of the low A. In Trace, try changing `wave triangle` to `wave square` and watch the higher bands.

### Give time a colour

`front` fills the newest slice. `slices` gives each new ridge a colour that travels back with it. Write `slices plain` for one ink or `slices colors` to cycle the whole palette. You can also list colours in order using `yellow`, `blue`, `green`, `red`, `pink` and `orange`.

The document carries the colour instructions. Tapping to choose a view is a local preference. The picture follows the finished mix, so try muting a track to see which peaks came from it.

> Add `master` at the left edge and indent `release 900` beneath it. Watch the old ridge recede while the sound lingers. The rows measure time, so they keep moving even when the song slows down.

## Save and share

Save a score when you want to change the music later. Save a take when you want someone to hear one particular performance.

### Keep the score

The current document autosaves in this browser. Use **Save Instrument** with **Cmd/Ctrl + S** to name the whole document, including its loop and song. Use **Save Instrument As** for a second version and **Open Instrument** to return. Type `/` on an empty line or press **Cmd/Ctrl + P** to find commands.

**Share** or **Copy Share Link** puts the written document into the link. Anyone with the link can read the music and edit their own copy. Keep a sound trial first if you want it included. Mutes, extra repeats and a knob’s physical position stay with the performance. A written CC assignment travels with the score.

Use a version of Clarity with the same voice names. Wire, Kalimba and Aurora need a supported browser on HTTPS or localhost. A link opened over a draft keeps the previous work in the browser library. Use **go back** in the notice to return when offered. Keep a text copy somewhere else for music you cannot afford to lose.

### Save one part

Use **parts → saved** for one local copy of a track or a selection with its instrument. **Copy score** there gives you the text of just that part. The saved slot stays in this browser when you share a link. See **Parts** for how to try it in another score.

### Reuse a part by hand

To move a riff to another score, copy its note and rest lines into the destination track or phrase. Check both step sizes first. Eight steps fill a bar at `1/8` and only half a bar at `1/16`. Preserve the original step on a new track if the timing matters.

For the sound too, take its left-edge `instrument` definition and any variables, filters or modulators it refers to. Check every name at the destination. If both documents use `dawn` for different things, choose a fresh name and update the copied references together. Keep a shared variable once if two copied instruments should move together. Check the master effect separately because it affects the whole mix.

### Keep the performance

Tap the record circle before **play**. The recording hears the master output, including comparisons, mutes and effects. Stop the sequence and let the tail fade. Tap the square or **stop** beside the recording timer. The recording ends immediately, even if the loop keeps playing.

Choose **WAV** to edit the take or **compressed** to send a smaller file. You can save both when available. Save or dismiss the take before starting another. Switching apps ends recording. Save your files before leaving the page.

> Make two takes of the same short score. In the second, extend the chorus live and turn a linked control. Send the score to someone who wants to play it and the take to someone who wants to hear your version.

## Finding mistakes

Start with the first underlined line. One name in the wrong place can make several later lines look wrong. If the old music is still playing, stop it while you read.

### The line looks right

**Check the left edge.** A `loop` holds either a single sequence or a set of tracks. Indent `track` under `loop`, `phrase` under `track`, then the notes under that phrase. Put `step`, `instrument` and `volume` alongside the phrase names. Bring `master`, instrument definitions and `song` back to the left edge.

**Check the name.** Match spelling and case. For names that work throughout a document, start with a letter and use letters, numbers and underscores. Loop, track, phrase and section names can also contain hyphens. Keep each track name unique. Several players can each have a `phrase verse` because each looks up its own music.

**Check the unit.** `for 2` gives a note two steps. `2 beats` gives a song row two quarter notes. `release 200` lets the sound fade for 200 milliseconds. Changing tempo stretches the first two durations together while the release stays the same.

### A part is missing

Check its speaker, volume and instrument. Then read the current song row. A track needs to appear in the row to play. If a label says `bridge:`, every listed track with named phrases needs a bridge or an explicit choice like `keys.verse`. A phrase containing only rests really is silent.

If the keys work but your new song row has no effect, stop and press **play**. If a new voice needs to load, wait for it to become available or use the retry action. For all the available settings and shortcuts, open **Syntax Cheatsheet** from the command palette.

> Read `2 bars chorus: keys melody.lift` aloud. For eight beats the keys play their chorus, and the melody plays its lift. To make the lift arrive on the second bar, split the row in two and give only the second row the override.
