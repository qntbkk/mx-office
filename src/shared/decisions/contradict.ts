// Answers that contradict each other (live, Dec 2026): an agent's reply repeated the three options of its
// own escalation as list items, they were filed as cards beside it ("Approve the shim", "End the processes
// and restart", "Not now"), and one answer to the card approved all of them at once. Two rules, both pure
// (the page and the server's reply asks import them):
//   - repeatsOption: an item that is one of an escalation's options (or its recommendation) in other
//     words: the same words with brackets out ("Not now (tell me when)" is "not now"), or every word of the
//     shorter one in the longer one, three words at least, plurals as one; an item's lead before a colon
//     counts too ("Approve the launcher shim: it needs no restart"). Never most of the words: "Approve the
//     shim …" and "Remove the shim …", or the same step on the test and the production database, share
//     three quarters of their words and are different asks (review, Dec 2026);
//   - answerConflicts: before one answer goes to every escalation a card folds, the ones it contradicts:
//     another of the card's options than the one picked, or a "not now" beside a go-ahead. The page asks
//     before sending (Separate them to answer each on its own).

/** Words that say nothing about which option it is. */
const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'its', 'you', 'your', 'are', 'was', 'has', 'have', 'from', 'into', 'still', 'can', 'not', 'but', 'all', 'one', 'now', 'will', 'then']);

/** Plain words, lower case, markdown and what's in brackets out. */
const bareText = (s: string) =>
  s
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{N}#]+/gu, ' ')
    .trim();

/** One word for a plural and its singular: "ends" is "end", "processes" is "process", "process" stays. */
const single = (w: string) => (w.length > 3 ? w.replace(/(ss|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1') : w);

/** The words it is about: three letters or a digit at least, stop words out, plurals as one ("ends" is "end"). */
function wordsOf(s: string): Set<string> {
  const out = new Set<string>();
  for (const raw of s.toLowerCase().split(/[^\p{L}\p{N}#_./-]+/u)) {
    const w = raw.replace(/^[./-]+|[./-]+$/g, '');
    if (!w || STOP.has(w) || (w.length < 3 && !/\d/.test(w))) continue;
    out.add(single(w));
  }
  return out;
}

/** Every word of the shorter in the longer, three words at least. */
function within(a: string, b: string): boolean {
  const x = wordsOf(a);
  const y = wordsOf(b);
  const [few, many] = x.size <= y.size ? [x, y] : [y, x];
  if (few.size < 3) return false;
  for (const w of few) if (!many.has(w)) return false;
  return true;
}

/** An item that repeats an option (or a recommendation) in other words: the item whole, or its lead before a colon. */
export function repeatsOption(option: string, item: string): boolean {
  const a = bareText(option);
  if (!a) return false;
  if (a === bareText(item)) return true;
  const lead = /^([^:]{8,}?):\s/.exec(item)?.[1];
  return within(option, item) || (!!lead && within(option, lead));
}

/** The same option word for word, brackets and punctuation out ("Not now (tell me when)" is "Not now"). */
export const sameOption = (option: string, item: string) => !!bareText(option) && bareText(option) === bareText(item);

/** Putting it off: "Not now", "Not yet", "Later", "Cannot do it now". */
const LATER = /^\W*(go with:\s*)?(not now|not yet|later|can'?t do it now|cannot do it now|can'?t now|hold off|wait)\b/i;
export const putsOff = (s: string) => LATER.test(s.trim());

/**
 * The other escalations' titles one answer contradicts: another of the card's options than the one the
 * answer picks, or a "not now" when the answer goes ahead. A rejection contradicts nothing (it agrees to
 * none of them).
 */
export function answerConflicts(answer: { verdict: string; text: string }, options: readonly string[], others: readonly string[]): string[] {
  if (answer.verdict === 'reject' || answer.verdict === 'dismiss') return [];
  const said = answer.text.replace(/^\s*go with:\s*/i, '');
  const picked = said ? options.find((o) => repeatsOption(o, said)) : undefined;
  // In your own words nothing is known to be picked: only a "not now" beside a go-ahead is told.
  const rest = picked ? options.filter((o) => o !== picked) : [];
  const later = !!said && putsOff(said);
  return others.filter((t) => {
    if (picked && repeatsOption(picked, t)) return false;
    if (putsOff(t)) return !later;
    return rest.some((o) => repeatsOption(o, t));
  });
}
