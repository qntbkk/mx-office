// The 3D view's ways back to the 2D Office view of the same floor. Back to 2D on its top bar (here, not in
// ui/viewpick.ts, so the 1D and 2D views' bundles don't carry a button only this page shows). And its way
// out (office3d.html #o3d-fallback): why it isn't drawing, a link to the 2D Office view, and that view
// opening by itself a moment later. An inline notice the page shows in the canvas's place (role="alert"),
// not a window, so the page is never left blank and nothing needs closing.

import { h } from '../ui/dom';
import { bootWait } from '../ui/loading/boot';
import { officeUrl } from '../ui/viewpick';
import { FALLBACK_DELAY_MS, FALLBACK_WORDS, fallbackUrl, type FallbackReason } from './fallback';

let shown = false;

/** Shows the notice for `reason` and opens the 2D Office view of `floor` after a moment; once only. */
export function showFallback(reason: FallbackReason, floor: string | null | undefined) {
  if (shown) return;
  shown = true;
  const url = fallbackUrl(floor);
  const box = document.getElementById('o3d-fallback');
  // The loading screen steps aside: the notice is what there is to see.
  bootWait(true);
  document.body.classList.add('o3d-off');
  if (box) {
    box.querySelector('.o3d-why')!.textContent = FALLBACK_WORDS[reason];
    box.querySelector<HTMLAnchorElement>('.o3d-go')!.href = url;
    box.hidden = false;
  }
  setTimeout(() => location.replace(url), FALLBACK_DELAY_MS);
}

/** The top bar's Back to 2D: the 2D Office view of the project you're on (`floor()` asked at the click). */
export function backTo2dButton(floor: () => string | null | undefined): HTMLElement {
  return h(
    'button.btn.vp-go.vp-2d',
    { type: 'button', title: "Back to 2D: the project's office from above, in pixel art", 'aria-label': 'Back to 2D', onclick: () => location.assign(officeUrl(floor())) },
    h('span.ao-emo.vp-ico', { 'aria-hidden': 'true' }, '🗺️'),
    h('span.vp-label', {}, 'Back to 2D'),
    h('span.vp-short', { 'aria-hidden': 'true' }, '2D'),
  );
}
