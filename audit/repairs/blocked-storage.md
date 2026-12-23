# Opening an instrument with site storage disabled

A browser can throw SecurityError while reading the localStorage property. Default function arguments read it before the existing guards inside the library and MIDI helpers ran. In particular, creating the instrument library during module initialization could prevent the keyboard from appearing.

Guard the property lookup as well as the individual operations. Explicit stores still work. With persistence disabled an unsaved custom patch still blocks a switch if it cannot be kept. This change adds no storage keys and does not change the DSP.

Run `npm test -- test/blocked-storage.test.js test/instruments.test.js test/midi-inputs.test.js` to reproduce the denied getter and check the normal path.
