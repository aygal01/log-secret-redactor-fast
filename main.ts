import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';

// Fastest log secret redactor.
//
// The three replacements run in the brief's exact order, each pass seeing
// what the earlier passes wrote:
//   1. API keys   /(sk|pk|mfk)_[A-Za-z0-9_-]{12,}/g            -> [KEY]
//   2. emails     /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g -> [EMAIL]
//   3. cards      /\b(?:\d{4}[- ]?){3}\d{4}\b/g                 -> [CARD]
//
// The file is read and written as latin1, so every byte maps to exactly one
// character and back: non-ASCII UTF-8 bytes pass through untouched, and the
// patterns (pure ASCII; \b and \d are ASCII-only without the u flag) match
// exactly as they would on the decoded text. A one-byte string is also much
// cheaper for the regex engine and the encoder than a two-byte UTF-8 decode.
//
// Passes 1 and 3 are the brief's regexes (pass 1 with {12,} spelled
// {12}...*, pass 3 with the {3} group unrolled; both spellings match the
// same strings). Pass 2 is the expensive one as a regex -- it retries the
// local-part class at every word character -- so it is done by anchoring on
// '@' instead, which is equivalent:
//   * A match's local part is the maximal run of local-part characters
//     ending at its '@' (the class excludes '@', so greedy matching plus
//     leftmost search always takes the whole run, bounded by the end of
//     the previous match), and the first '@' that can complete a match
//     gives the leftmost match.
//   * For that '@', the domain part [A-Za-z0-9.-]+\.[A-Za-z]{2,} with
//     greedy backtracking ends at the rightmost dot in the domain run that
//     has at least one domain character before it and at least two letters
//     after it; the match then runs to the end of those letters.
// So scanning '@' positions with indexOf and checking the runs around each
// one reproduces the regex replace byte for byte, in one linear pass.

const LOCAL = 1;
const DOMAIN = 2;
const LETTER = 4;
const FLAGS = new Uint8Array(256);
for (let c = 0; c < 256; c++) {
  const alnum =
    (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  if (alnum || c === 46 || c === 95 || c === 37 || c === 43 || c === 45) {
    FLAGS[c] |= LOCAL; // A-Za-z0-9 . _ % + -
  }
  if (alnum || c === 46 || c === 45) {
    FLAGS[c] |= DOMAIN; // A-Za-z0-9 . -
  }
  if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
    FLAGS[c] |= LETTER; // A-Za-z
  }
}

function redactEmails(text) {
  const n = text.length;
  let parts = null;
  let last = 0; // end of the previous match; output is copied from here
  let pos = 0; // search for the next '@' from here
  for (;;) {
    const at = text.indexOf('@', pos);
    if (at < 0) break;
    pos = at + 1;
    // Need at least one local-part character right before the '@'.
    if (at === last || !(FLAGS[text.charCodeAt(at - 1)] & LOCAL)) continue;
    // Scan the domain run, remembering the rightmost dot that can end the
    // match: one or more domain characters before it, two or more letters
    // after it. charCodeAt past the end is NaN, and FLAGS[NaN] is undefined,
    // so the flag tests simply fail there.
    let i = at + 1;
    let dot = -1;
    while (i < n) {
      const c = text.charCodeAt(i);
      if (!(FLAGS[c] & DOMAIN)) break;
      if (
        c === 46 &&
        i >= at + 2 &&
        FLAGS[text.charCodeAt(i + 1)] & LETTER &&
        FLAGS[text.charCodeAt(i + 2)] & LETTER
      ) {
        dot = i;
      }
      i++;
    }
    if (dot < 0) continue;
    // The match ends after the letters following that dot.
    let end = dot + 1;
    while (end < n && FLAGS[text.charCodeAt(end)] & LETTER) end++;
    // And starts at the beginning of the local-part run before the '@',
    // never reaching back into the previous match.
    let start = at;
    while (start > last && FLAGS[text.charCodeAt(start - 1)] & LOCAL) start--;
    if (parts === null) parts = [];
    parts.push(text.slice(last, start), '[EMAIL]');
    last = end;
    pos = end;
  }
  if (parts === null) return text;
  parts.push(text.slice(last));
  return parts.join('');
}

const files = readdirSync('/input');
const name = files.find((f) => f.endsWith('.in')) || files[0];
let text = readFileSync('/input/' + name, 'latin1');
text = text.replace(/(?:sk|pk|mfk)_[A-Za-z0-9_-]{12}[A-Za-z0-9_-]*/g, '[KEY]');
text = redactEmails(text);
text = text.replace(/\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/g, '[CARD]');
const out =
  '/output/' + (name.endsWith('.in') ? name.slice(0, -3) : name) + '.out';
// /output normally exists; only pay for mkdir if the first write fails.
try {
  writeFileSync(out, text, 'latin1');
} catch {
  mkdirSync('/output', { recursive: true });
  writeFileSync(out, text, 'latin1');
}
