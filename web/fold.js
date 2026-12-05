// Where the fold of a folding phone lies across the screen, and where a floating card goes so the
// fold does not cut it. No page in here, so the tests run it.
//
// The fold is the browser's own word where it gives one: two viewport segments side by side
// (Chrome on Android; Safari on iPhone Duo only with its two feature flags on). Where it gives
// none, a screen as wide as an opened folding phone's (641 to 1080) is taken to fold down its
// middle, with the same gutter the page's layout leaves there. A phone, a closed folding phone
// and a desktop have no fold.
export const GUTTER = 26;
export function foldOf(segments, width) {
  const s = [...(segments || [])];
  if (s.length === 2 && s[0].top === s[1].top && s[0].right <= s[1].left + 0.5) return { left: s[0].right, right: Math.max(s[1].left, s[0].right), known: true };
  if (s.length < 2 && width > 640 && width <= 1080) return { left: width / 2 - GUTTER / 2, right: width / 2 + GUTTER / 2, known: false };
  return null;
}

// The left edge of a card `w` wide shown beside a point at `x`, kept on the screen and, where
// there is a fold, wholly on the point's side of it. A card too wide for its side stays where the
// screen alone would put it.
export function besideFold(x, w, gap, width, fold) {
  const plain = Math.max(8, Math.min(x + gap, width - w - 8));
  if (!fold || plain + w <= fold.left || plain >= fold.right) return plain;
  if (x < (fold.left + fold.right) / 2) return fold.left - w >= 8 ? Math.max(8, Math.min(plain, fold.left - w)) : plain;
  return fold.right + w <= width - 8 ? Math.max(fold.right, Math.min(x + gap, width - w - 8)) : plain;
}

// The fold of the screen the page is on now.
export const foldNow = () => foldOf(globalThis.viewport?.segments || globalThis.visualViewport?.segments, globalThis.innerWidth);

// A map (the passive tree) in a box that changes size, as when a folding phone is opened: the
// point that was in the middle stays in the middle, and the map grows as the box's area does, so
// that closing the phone again puts it back exactly as it was. `view` is the map's scale and
// offset in the old box `was`; the answer is the same for the new box `now`.
export function keepView(view, was, now) {
  if (!was?.width || !was?.height || !now?.width || !now?.height) return { scale: view.scale, x: view.x, y: view.y };
  const cx = (was.width / 2 - view.x) / view.scale; const cy = (was.height / 2 - view.y) / view.scale;
  const scale = view.scale * Math.sqrt((now.width * now.height) / (was.width * was.height));
  return { scale, x: now.width / 2 - cx * scale, y: now.height / 2 - cy * scale };
}
