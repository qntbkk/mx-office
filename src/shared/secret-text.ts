// Secrets typed into a reply (an escalation's answer, I've done it's words, Can't now, a question for the lead, a team
// phone message): a Project Manager once answered an agent's card with the database password, and it was then kept in
// plain text in the roster, the team chat, the dispatch record, the task record and the hash-chained audit log, and
// typed to the agent.
// The office keeps credentials in 🔌 Connections, so a reply's secret-looking values are taken out before anything
// stores or sends it, and replaced by SECRET_NOTE, which says where they belong. The page uses the same rule to warn
// while the person types and to offer "Set it in Connections" instead (ui/pg-connection/guard.ts).
//
// What counts: well-known token shapes (GitHub, Anthropic, Slack, AWS, a Bearer header, a private key block), the
// password in a URL (postgres://user:pass@host), and a value given for a secret's name ("password: x", "the postgres
// password is x", "the password for postgres is now x", "PGPASSWORD=x", "user mendix, password x", "set the password
// to x"), however short: a one-character password is still a password. Talk about passwords is left alone: a value
// counts when it is quoted, looks like one (a digit, a symbol, a capital inside it) or ends its clause, so "the password
// is wrong", "the password should be hashed with BCrypt" and "the token was revoked yesterday" reach the agent as they
// were typed. A value after "=" always counts. Pure, no Node imports.

export const SECRET_NOTE = '[secret removed: the office keeps passwords and tokens in 🔌 Connections]';

const TOKENS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bgithub_pat_[A-Za-z0-9_]{10,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{16,}/g,
  /\bsk-[A-Za-z0-9_-]{12,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
];

/** postgres://user:secret@host — the part between the colon and the @. */
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:)([^\s@/]+)(@)/gi;

const NAME = String.raw`PGPASSWORD|MX_PAT|pass(?:words?|wd|phrase)|(?:db|database|postgres|pg|sql|admin|superuser|user)\s+pass|pwd|pw|secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key|client[ _-]?secret`;
/** Names a bare value may follow with only a space ("password x", "PGPASSWORD x"): the password-like ones only. */
const BARE_NAME = String.raw`PGPASSWORD|pass(?:words?|wd|phrase)|pwd`;
// "password: x", "password = x", "password → x", "password is x", "password was: x", "password should be x", "password
// is now x", with an optional "for <role>" first ("the password for postgres is x").
const FOR = String.raw`(?:\s+for\s+[\w.@$-]+)?`;
const SEP = String.raw`\s*(?:=|:|→|->)\s*|\s+(?:is|was|should be)(?:\s+(?:now|still|actually|currently|just))?(?:\s*:)?\s+`;
const VALUE = String.raw`"[^"\n]{1,200}"|'[^'\n]{1,200}'|“[^”\n]{1,200}”|‘[^’\n]{1,200}’|\x60[^\x60\n]{1,200}\x60|[^\s"'“”‘’\x60,;]+`;
const NAMED = new RegExp(String.raw`\b(${NAME})(${FOR})(${SEP})(${VALUE})`, 'gi');
// "user mendix, password x", "PGPASSWORD x" (not "password authentication failed", "the password field is empty").
const BARE = new RegExp(String.raw`\b(${BARE_NAME})(\s+)(?!(?:is|was|for|of|should|to|and|or)\b)(${VALUE})`, 'gi');
// "set the postgres password to x", "changed PGPASSWORD to x" (not "send the token to Ada").
const SET_TO = new RegExp(String.raw`\b((?:set|change|changed|reset|update|updated)\s+(?:the\s+)?(?:[\w-]+\s+)?(?:${NAME})\s+to\s+)(${VALUE})`, 'gi');

/** Words that follow "is" or "to" in talk about a password, not a password: "the password is wrong", "send the token to Ada". */
const PLAIN = new Set(
  'wrong right correct incorrect set unset saved stored empty blank missing required needed fine ok okay valid invalid expired changed same different there here now not still already in on at a the an and or your my our their its this that what which being been ignored used known unknown enough too also only just for from of by with without below above it rejected refused accepted working broken reset fixed done connections settings default you me him her them us someone everyone agents please again today tomorrow yesterday later soon first thanks no yes none'.split(' '),
);

const QUOTED = /^["'“‘\x60]/;
/** A value that looks like a password, not a word: a digit or a symbol in it, or a capital after its first letter. */
const SHAPED = (core: string) => /[^\p{L}'’-]/u.test(core) || /\p{Lu}/u.test(core.slice(1));
/** What follows a value that ends its clause: nothing, a comma or a stop, or "then …"/"please"/"thanks". */
const CLAUSE_END = /^(?:\s*$|\s*[,;:\n]|\s+(?:then|please|thanks|thank)\b)/i;

/** Whether `value`, found at `end` in `text` after a secret's name, is the secret itself rather than talk about it. */
function isSecret(value: string, text: string, end: number, strict: boolean): boolean {
  if (value.startsWith('[')) return false; // already taken out
  if (strict || QUOTED.test(value)) return true;
  const core = value.replace(/[.!?)]+$/, '');
  if (!core || PLAIN.has(core.toLowerCase())) return false;
  if (SHAPED(core)) return true;
  // A plain word: a password only when nothing more is said about it ("the postgres password is x", "password: x.").
  return core !== value || CLAUSE_END.test(text.slice(end));
}

/** `fn` run on the parts of `text` outside the notes already in it, so a note's own words ("passwords and tokens in") are never read as a value. */
function outsideNotes(text: string, fn: (part: string) => string): string {
  return text.split(SECRET_NOTE).map(fn).join(SECRET_NOTE);
}

/** The reply with its secret-looking values replaced by SECRET_NOTE, and how many were. */
export function redactSecrets(text: string): { text: string; redacted: number } {
  let n = 0;
  let out = text;
  for (const re of TOKENS) out = out.replace(re, () => (n++, SECRET_NOTE));
  out = out.replace(URL_PASSWORD, (_m, a: string, _p: string, b: string) => (n++, `${a}${SECRET_NOTE}${b}`));
  out = outsideNotes(out, (part) =>
    part.replace(NAMED, (m, name: string, forWho: string, sep: string, value: string, at: number, all: string) =>
      isSecret(value, all, at + m.length, sep.trim() === '=') ? (n++, `${name}${forWho}${sep}${SECRET_NOTE}`) : m,
    ),
  );
  out = outsideNotes(out, (part) => part.replace(SET_TO, (m, lead: string, value: string, at: number, all: string) => (isSecret(value, all, at + m.length, false) ? (n++, `${lead}${SECRET_NOTE}`) : m)));
  out = outsideNotes(out, (part) => part.replace(BARE, (m, name: string, gap: string, value: string, at: number, all: string) => (isSecret(value, all, at + m.length, false) ? (n++, `${name}${gap}${SECRET_NOTE}`) : m)));
  return { text: out, redacted: n };
}

/** Whether a reply looks like it holds a credential (the page warns and offers Connections instead). */
export const looksLikeSecret = (text: string): boolean => redactSecrets(text).redacted > 0;
