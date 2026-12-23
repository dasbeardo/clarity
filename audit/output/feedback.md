# Keep the delay feedback cap during live edits

On 1788b75, set a variable to 100, use it as delay feedback, and leave the limiter off. The delay starts at 95%. Reapplying the identical document scheduled 100%, because live updates scaled the reference without the cap used at construction. The expression `(99)` similarly reached 99%.

Use the same destination clamp at construction and after scaling a live value. The delay owns its range. The general refresh loop has no delay-specific rules. With the limiter on, 100% remains available. The ten-second delay range is unchanged.

Run `npm test -- test/wiring.test.js`. This JS change is independent of the master limiter implementation. A separate follow-up covers switching limiter state while an oscillator’s delay keeps ringing.
