// Finding Bandcamp download codes in text. A code is four letters or digits, a dash, and four
// more, e.g. "lanz-gh9h". Bandcamp prints them in lowercase.

// Allows one space on either side of the dash and any dash-like character, since OCR often
// reads "-" as "–" or "—".
const CODE_RE = /(?<![A-Za-z0-9])([A-Za-z0-9]{4})[ \t]?[\p{Pd}~][ \t]?([A-Za-z0-9]{4})(?![A-Za-z0-9])/gu;
const BARE_CODE_LINE = /^[A-Za-z0-9]{8}$/;

// Characters that OCR often mixes up with each other.
const LOOKALIKES = /[l1io0]/;

/** All codes in `text`, lowercased, without duplicates, in the order they appear. */
export function extractCodes(text) {
  const codes = [];
  for (const line of String(text).split(/\r?\n/)) {
    const bare = line.trim();
    if (BARE_CODE_LINE.test(bare)) {
      codes.push(`${bare.slice(0, 4)}-${bare.slice(4)}`.toLowerCase());
      continue;
    }
    for (const m of line.matchAll(CODE_RE)) codes.push(`${m[1]}-${m[2]}`.toLowerCase());
  }
  return [...new Set(codes)];
}

/** Codes from `a` then `b`, without duplicates. */
export function mergeCodes(a, b) {
  return [...new Set([...a, ...b])];
}

/** Whether the code has characters OCR often misreads, so a person should look at it. */
export function hasLookalikes(code) {
  return LOOKALIKES.test(code);
}

// Characters OCR mistook for each other on test sheets, most likely first.
const SWAPS = {
  l: "i1", i: "l1", 1: "li",
  o: "0", 0: "o",
  s: "5", 5: "s",
  g: "q96", q: "g9", 9: "gq",
  d: "4", 4: "d",
  t: "7f", 7: "t", f: "t",
  6: "gb", b: "6",
  u: "v", v: "u",
  z: "2", 2: "z",
  e: "c", c: "e",
};

/**
 * Codes that differ from `code` in one character that OCR often misreads, at most `limit`.
 * Used when Bandcamp does not know a code: a real code one character away is likely.
 */
export function lookalikeVariants(code, limit = 10) {
  const variants = [];
  // First the most common confusions at every position, then the rest.
  for (let rank = 0; rank < 3; rank++) {
    for (let i = 0; i < code.length; i++) {
      const alt = SWAPS[code[i]]?.[rank];
      if (alt) variants.push(code.slice(0, i) + alt + code.slice(i + 1));
    }
  }
  return variants.slice(0, limit);
}
