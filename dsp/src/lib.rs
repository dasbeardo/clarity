//! Clarity's own signal processing, in one place for every platform.
//!
//! The web app runs it as WebAssembly inside its AudioWorklet
//! (`src/engine/dsp/worklet.js`); native apps link it as a static library.
//! Both reach it through the C functions in `ffi`.
//!
//! - `filter`: a zero-delay-feedback state-variable filter with a gently
//!   saturating band state
//! - `reverb`: an eight-line feedback delay network with input diffusion
//! - `drive`: the distortion curve at four times the sample rate
//!
//! Everything is allocated when a processor is made; processing a block
//! allocates nothing.

pub mod drive;
pub mod ffi;
pub mod filter;
pub mod reverb;

pub use drive::{drive_curve, Drive};
pub use filter::{resonance_to_q, soft_clip, Mode, SvFilter};
pub use reverb::FdnReverb;
