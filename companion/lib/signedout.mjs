// When Path of Building is signed out, only signing it in again helps: its sign-in ran out, or it
// could not be renewed. The companion then stops starting reads by itself (each one starts Path of
// Building, about three cores for half a minute, for nothing), tries one again every six hours,
// and still tries whenever Sync is pressed on the page.
export const SIGNED_OUT = /signing in again|not authenticated/i;
export const SIGNED_OUT_RETRY_MS = 6 * 60 * 60_000;

// Whether a read the companion would start by itself is held off: `at` is when a read last failed
// because Path of Building was signed out (null when it is not).
export const holdsOff = (at, now = Date.now()) => Boolean(at) && now - Date.parse(at) < SIGNED_OUT_RETRY_MS;
