// The full performance, in the same notation as the editor.
export const FIRST_LIGHT = `song
  2 bars intro: keys.verse horizon
  2 bars intro: keys.verse horizon bass.pickup
  8 bars verse: keys horizon bass melody
  8 bars chorus: keys horizon bass melody glints
  4 bars verse: keys horizon melody.reply glints.echo
  4 bars verse: keys horizon bass melody.turn
  4 bars bridge: keys horizon melody glints
  4 bars bridge: keys horizon bass melody glints
  8 bars chorus: keys horizon bass melody.lift glints
  4 bars coda: keys horizon bass melody glints

loop first-light
  step 1/8
  track keys
    instrument tines
    volume 43
    phrase verse
      note a3 chord minor for 6
      rest for 2
      note g3 chord major for 4
      rest for 2
      note g3 chord major for 2
      note c4 chord major for 6
      rest for 2
      note f3 chord major for 4
      rest for 2
      note g3 chord dominant7 for 2
    phrase chorus
      note c4 chord add9 for 3
      rest
      note c4 chord major for 2
      rest
      note g3 chord major
      rest for 2
      note g3 chord major for 3
      rest
      note d4 chord sus4 for 2
      note a3 chord minor7 for 3
      rest
      note c4 chord major for 3
      rest
      note e3 chord minor for 4
      rest
      note g3 chord major for 2
      rest
      note a3 chord minor7 for 3
      rest
      note a3 chord minor for 2
      rest
      note c4 chord major
      rest for 2
      note c4 chord major for 3
      rest
      note g3 chord major for 2
      note d4 chord minor7 for 3
      rest
      note f3 chord major for 3
      rest
      note g3 chord sus4 for 4
      note g3 chord major for 2
      rest for 2
    phrase bridge
      note d4 chord minor7 for 8
      note bb3 chord major7 for 6
      rest for 2
      note f3 chord major for 4
      rest
      note a3 chord minor for 3
      note g3 chord sus4 for 4
      note c4 chord major for 3
      rest
      note f3 chord major for 3
      rest
      note d4 chord minor for 2
      rest for 2
      note e3 chord minor for 2
      note a3 chord minor for 4
      rest for 2
      note bb3 chord major7 for 6
      rest for 2
      note g3 chord sus4 for 4
      note g3 chord dominant7 for 2
      rest for 2
    phrase coda
      note a3 chord minor for 6
      rest for 2
      note g3 chord sus4 for 4
      note g3 chord major for 2
      rest for 2
      note c4 chord add9 for 8
      rest for 8
  track horizon
    instrument haze
    step 1/1
    volume 22
    note g4 for 16
    note e4 for 2
    note d4 for 2
    note g4 for 7
    rest
    note a4 for 3
    note g4
    note f4
    note e4
    note d4
    rest
    note g4 for 4
    note e4 for 2
    note d4 for 2
    note g4 for 2
    note e4 for 2
  track bass
    instrument round
    volume 92
    phrase verse
      note f2 for 3
      note c3
      rest
      note f2 for 2
      note e2
      note e2 for 3
      rest
      note b2
      note e2 for 2
      rest
      note a1 for 3
      note e2
      rest
      note a2
      note a1 for 2
      note g1 for 4
      rest
      note d2
      note g2
      rest
    phrase pickup
      note a1 for 4
      rest for 2
      note e2 for 2
      note g1 for 4
      rest
      note d2
      note g2
      rest
    phrase chorus
      note c2 for 3
      note g2
      rest
      note c3 for 2
      note c2
      note b1 for 3
      note d2
      note g2 for 2
      rest
      note b1
      note a1 for 3
      note e2
      rest
      note a2 for 2
      note a1
      note g1 for 3
      note b1
      note e2 for 2
      rest
      note g2
      note f2 for 3
      note c3
      rest
      note f2 for 2
      note g2
      note e2 for 3
      note g2
      note c3 for 2
      rest
      note e2
      note d2 for 3
      note a2
      rest
      note d3 for 2
      note f2
      note g1 for 3
      note d2
      note g2 for 2
      rest for 2
    phrase bridge
      note d2 for 4
      rest
      note a2 for 2
      note d2
      note c2 for 4
      note e2 for 2
      note a2 for 2
      note bb1 for 3
      note f2
      rest
      note bb2 for 2
      note a2
      note g2 for 2
      note d2 for 2
      note g1 for 2
      rest for 2
    phrase coda
      note f2 for 4
      rest
      note c3 for 2
      rest
      note g2 for 4
      note d2 for 2
      note b1 for 2
      note c2 for 8
      rest for 8
  track melody
    instrument reed
    step 1/16
    volume 82
    phrase verse
      rest for 2
      note g4 for 2
      rest
      note a4 for 2
      rest
      note c5 for 3
      note e5 for 5
      rest for 2
      note d5 for 2
      rest
      note b4 for 2
      rest
      note g4 for 6
      rest for 4
      note g4 for 2
      rest
      note a4 for 2
      rest
      note c5 for 3
      note e5 for 3
      note g5 for 6
      rest for 2
      note e5 for 2
      note d5 for 3
      note c5 for 5
      rest for 2
      note g4 for 2
      rest
      note a4 for 2
      rest
      note c5 for 3
      note e5 for 5
      rest for 2
      note d5 for 3
      note b4 for 3
      rest for 2
      note a4 for 2
      note g4 for 4
      rest for 2
      note g4 for 2
      rest
      note a4 for 2
      rest
      note c5 for 3
      note e5 for 3
      note g5 for 2
      rest for 2
      note e5 for 2
      note d5 for 3
      note c5 for 3
      rest for 4
      note b4 for 2
    phrase chorus
      note e5 for 3
      note g5 for 2
      rest
      note a5 for 4
      note g5 for 3
      rest
      note e5 for 2
      note d5 for 5
      rest
      note b4 for 2
      note a4 for 2
      note g4 for 2
      rest for 2
      note d5 for 2
      note e5 for 6
      rest for 2
      note a4 for 2
      note c5 for 2
      note e5 for 3
      rest
      note b4 for 6
      rest for 2
      note d5 for 3
      note g5 for 3
      rest for 2
      note a5 for 3
      note g5 for 2
      rest
      note e5 for 4
      note c5 for 3
      rest
      note d5 for 2
      note e5 for 5
      rest
      note g5 for 2
      rest for 2
      note e5 for 2
      note d5 for 2
      note c5 for 2
      note f5 for 5
      rest
      note e5 for 2
      note d5 for 4
      rest for 2
      note a4 for 2
      note c5 for 6
      note b4 for 2
      note g4 for 5
      rest for 3
    phrase reply
      rest for 4
      note g4 for 2
      note a4 for 2
      note c5 for 6
      rest for 2
      note b4 for 6
      rest for 2
      note g4 for 4
      rest for 4
      rest for 2
      note e4 for 2
      note g4 for 2
      note a4 for 2
      note c5 for 6
      rest for 2
      note d5 for 3
      note c5 for 3
      rest for 2
      note b4 for 4
      rest for 4
    phrase turn
      rest for 2
      note g4 for 2
      rest
      note a4 for 2
      rest
      note c5 for 3
      note e5 for 5
      rest for 2
      note d5 for 2
      rest
      note b4 for 2
      rest
      note g4 for 6
      rest for 2
      note c5 for 3
      note b4 for 3
      note a4 for 6
      rest for 2
      note e5 for 2
      note f5 for 4
      note e5 for 3
      note d5 for 3
      note c5 for 2
      rest for 4
    phrase bridge
      note a4 for 10
      rest for 2
      note f4 for 4
      note d4 for 6
      note f4 for 2
      note a4 for 6
      rest for 2
      note c5 for 6
      note a4 for 2
      rest for 2
      note g4 for 2
      note f4 for 4
      note e4 for 10
      rest for 6
      rest for 2
      note f4 for 2
      note a4 for 3
      rest
      note c5 for 6
      rest for 2
      note b4 for 5
      note a4 for 3
      note e5 for 6
      rest for 2
      note d5 for 4
      rest for 2
      note f5 for 4
      note e5 for 2
      note d5 for 4
      note c5 for 4
      note d5 for 4
      note b4 for 3
      rest for 3
      note d5 for 2
    phrase lift
      note e5 for 3
      note g5 for 2
      rest
      note a5 for 4
      note g5 for 3
      rest
      note e5 for 2
      note d5 for 5
      rest
      note b4 for 2
      note a4 for 2
      note g4 for 2
      rest for 2
      note d5 for 2
      note e5 for 4
      note g5 for 2
      note a5 for 4
      note c6 for 3
      note b5 for 3
      note g5 for 8
      rest for 2
      note e5 for 2
      note d5 for 2
      note b4 for 2
      note a5 for 3
      note g5 for 2
      rest
      note e5 for 4
      note c5 for 3
      rest
      note d5 for 2
      note e5 for 5
      rest
      note g5 for 2
      rest for 2
      note e5 for 2
      note d5 for 2
      note c5 for 2
      note f5 for 5
      rest
      note e5 for 2
      note d5 for 3
      note c5 for 3
      note a4 for 2
      note c5 for 6
      note d5 for 2
      note b4 for 4
      note g4 for 2
      rest for 2
    phrase coda
      rest for 2
      note g4 for 2
      rest
      note a4 for 2
      rest
      note c5 for 3
      note e5 for 5
      note d5 for 5
      rest
      note c5 for 2
      note b4 for 5
      rest for 3
      note c5 for 12
      rest for 4
      rest for 16
  track glints
    instrument glass
    volume 35
    phrase chorus
      rest for 2
      note g4
      rest for 2
      note e5
      rest
      note g4
      rest for 2
      note d5
      rest for 2
      note b4
      rest
      note d5
      rest for 2
      note e5
      rest for 2
      note c5
      rest
      note e5
      rest for 2
      note b4
      rest for 2
      note g4
      rest
      note b4
      rest for 2
      note c5
      rest for 2
      note a4
      rest
      note e5
      rest for 2
      note g4
      rest for 2
      note c5
      rest
      note e5
      rest for 2
      note a4
      rest for 2
      note f5
      rest
      note d5
      rest for 2
      note g4
      rest
      note d5
      rest
      note b4
      note d5
    phrase echo
      rest for 6
      note e5
      note g5
      rest for 5
      note d5
      note b4
      note g4
      rest for 6
      note e5
      note g5
      rest for 5
      note d5
      rest
      note b4
    phrase bridge
      rest for 5
      note e5
      rest
      note c5
      rest for 5
      note d5
      note f5
      rest
      rest for 4
      note c5
      rest
      note a4
      rest
      rest for 4
      note g4
      note c5
      note e5
      rest
      rest for 6
      note a4
      note c5
      rest for 6
      note e5
      note g5
      rest for 4
      note d5
      note f5
      note a5
      rest
      rest for 8
    phrase coda
      rest for 8
      rest for 8
      rest for 4
      note g4
      rest
      note e5
      rest
      note g5 for 2
      rest for 6`;
