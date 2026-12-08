// The checking loop, kept apart from the browser APIs so it can be tested.

// Answers that are a normal part of checking a list. Anything else stops the run.
export const EXPECTED = new Set(["valid", "redeemed", "invalid"]);

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
  });
}

// Bandcamp's answers for a code it doesn't have: "invalid.promo_not_found", or a bare "invalid"
// (seen for a real code with one character misread).
const NOT_FOUND = new Set(["invalid.promo_not_found", "invalid"]);

async function ask(check, code) {
  try {
    const answer = await check(code);
    return { status: answer.status, reason: answer.reason ?? null };
  } catch (err) {
    return { status: "unexpected", reason: String(err?.message ?? err) };
  }
}

const notFound = (answer) => answer.status === "invalid" && NOT_FOUND.has(answer.reason);

// In mode "all", a problem with one code (a timeout, Bandcamp's "unknown error") is noted and
// the run goes on; these still end it: the Bandcamp tab can't check anything, or this many
// problems in a row, which usually means Bandcamp is refusing for a while.
const MAX_PROBLEMS_IN_A_ROW = 3;
const fatal = (result) => result.status === "unavailable";

/**
 * Checks codes one at a time with `check(code)`, waiting `delayMs` between checks.
 * mode "first" stops at the first valid code; mode "all" checks every code, going on past a
 * code whose answer was a problem (see MAX_PROBLEMS_IN_A_ROW).
 * When `variants(code)` is given, the codes Bandcamp has no such code for are tried again
 * afterwards, once every code on the list has been checked: each look-alike in turn (likely
 * OCR misreads) until Bandcamp knows one.
 * Stops early on an unexpected answer (in mode "all": on "unavailable" or three problems in a
 * row), or when `signal` aborts.
 * `onResult(result)` reports each code's first answer; `onUpdate(result)` reports it again
 * after its look-alikes were tried. `onProgress(code, original)` says what is being checked,
 * with `original` set when `code` is a look-alike of it.
 * Returns { results, stopped }: one result per code, { code, status, reason, actual, tried },
 * where `actual` is the look-alike that Bandcamp knew, if any, and `tried` counts the
 * look-alikes tried; `stopped` says why the run ended early, or is null.
 */
export async function runChecks({ codes, mode, check, delayMs, signal, onResult, onUpdate, onProgress, variants, wait = sleep }) {
  const results = [];
  let first = true;
  let problems = 0; // in a row
  // After a result: true when the run should end here because of it.
  const stopsHere = (result) => {
    if (EXPECTED.has(result.status)) { problems = 0; return false; }
    if (mode !== "all" || fatal(result)) return true;
    return ++problems >= MAX_PROBLEMS_IN_A_ROW;
  };
  const next = async (code, original = null) => {
    if (!first) await wait(delayMs, signal);
    first = false;
    if (signal?.aborted) return null;
    onProgress?.(code, original);
    return ask(check, code);
  };

  // First every code as written.
  const retry = [];
  for (const code of codes) {
    const answer = await next(code);
    if (!answer) return { results, stopped: "stopped" };
    const result = { code, ...answer, actual: null, tried: 0 };
    results.push(result);
    onResult?.(result);
    if (stopsHere(result)) return { results, stopped: "unexpected" };
    if (result.status === "valid" && mode === "first") return { results, stopped: null };
    if (variants && notFound(result)) retry.push(result);
  }

  // Then the codes Bandcamp didn't know, which were likely misread: try their look-alikes.
  for (const result of retry) {
    let aborted = false;
    for (const variant of variants(result.code)) {
      const answer = await next(variant, result.code);
      if (!answer) { aborted = true; break; }
      result.tried++;
      if (notFound(answer)) continue;
      Object.assign(result, answer, { actual: variant });
      break;
    }
    if (result.tried) onUpdate?.(result);
    if (aborted) return { results, stopped: "stopped" };
    if (result.tried && stopsHere(result)) return { results, stopped: "unexpected" };
    if (result.status === "valid" && mode === "first") return { results, stopped: null };
  }
  return { results, stopped: null };
}

/**
 * The list to keep after a run: drops codes found to be redeemed or invalid, and replaces
 * a misread code with the look-alike Bandcamp accepted.
 */
export function remainingCodes(codes, results) {
  const byCode = new Map(results.map((r) => [r.code, r]));
  return codes.flatMap((c) => {
    const r = byCode.get(c);
    if (!r) return [c];
    if (r.status === "redeemed" || r.status === "invalid") return [];
    return [r.actual ?? c];
  });
}

const REASONS = {
  "invalid.already_redeemed": "Already redeemed",
  "invalid.promo_not_found": "Invalid code",
  "invalid": "Invalid code",
  "invalid.bad_format": "Invalid code",
  "invalid.item_deleted": "The download was deleted",
  "invalid.demo_code": "Invalid code",
};

/** A short sentence for a result. */
export function describe(result) {
  const text = describeStatus(result);
  if (result.actual) return `${text}, as ${result.actual} (a look-alike of the code read)`;
  if (result.tried) return `${text} (also tried ${result.tried} look-alike${result.tried === 1 ? "" : "s"})`;
  return text;
}

function describeStatus(result) {
  switch (result.status) {
    case "valid": return "Valid, not redeemed yet";
    case "redeemed": return "Already redeemed";
    case "invalid": return REASONS[result.reason] ?? `Not accepted (${result.reason})`;
    case "timeout": return `No answer from Bandcamp (${result.reason})`;
    case "unavailable": return `Redeem page not ready: ${result.reason}`;
    default: return `Unexpected answer: ${result.reason ?? result.status}`;
  }
}
