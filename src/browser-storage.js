// The property getter itself can throw in browsers that block site storage.
// Consumers already treat a missing store as unavailable.
export function browserStorage() {
  try { return globalThis.localStorage ?? null; }
  catch { return null; }
}
