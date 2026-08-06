/**
 * Airport-code handling, in one place.
 *
 * Upstream endpoints are inconsistent about where the route lives, and
 * `collectTrips` falls back to `''` when it cannot find one. An empty airport
 * code that reaches a renderer becomes a blank cell, and a reader — human or
 * model — fills a blank cell from the query header. When the query header says
 * `DCA -> MCO,MIA,ATL`, that guess is a fabrication.
 *
 * So: resolve strictly, and when resolution fails say so visibly.
 */

const CODE = /^[A-Z]{3}$/;

/** A real 3-letter code, or undefined. Never a guess and never an empty string. */
export function normalizeAirport(value?: string | null): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const upper = value.trim().toUpperCase();
  return CODE.test(upper) ? upper : undefined;
}

/** Parses a comma-delimited airport list, dropping anything unresolvable. */
export function normalizeAirports(value?: string | null): string[] {
  if (typeof value !== 'string') {
    return [];
  }
  const seen = new Set<string>();
  for (const part of value.split(',')) {
    const code = normalizeAirport(part);
    if (code !== undefined) {
      seen.add(code);
    }
  }
  return [...seen];
}

/** Placeholder for an endpoint that could not be resolved. */
export const UNKNOWN_AIRPORT = '???';

/**
 * `LAX-DCA` for a row that knows its own route, with `???` standing in for a
 * missing endpoint. Matches the convention `routeLabel()` already uses for
 * availability rows, so every table in the server reads the same way.
 */
export function routeOf(leg: {
  readonly origin?: string;
  readonly destination?: string;
}): string {
  const origin = normalizeAirport(leg.origin) ?? UNKNOWN_AIRPORT;
  const destination = normalizeAirport(leg.destination) ?? UNKNOWN_AIRPORT;
  return `${origin}-${destination}`;
}
