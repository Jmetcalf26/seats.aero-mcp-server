/**
 * "Where can I go cheaply?" — cheapest award price per destination.
 *
 * Deliberately built on AVAILABILITY records, never on trips. That single
 * choice is the strongest guardrail in this module: an availability record
 * carries miles, seats and taxes but **no flight numbers and no times**, so a
 * discovery result contains nothing that can be copied into a fake itinerary,
 * and its shape makes obvious that flight detail requires a second, narrower
 * call. It is also an order of magnitude smaller — the incident that prompted
 * this feature involved 880 trip rows exploded from a few hundred availability
 * records.
 *
 * Two rules the aggregation exists to enforce:
 *
 * 1. **A row is attributed from the record's own Route, never from the query.**
 *    A record whose endpoints cannot be resolved is counted and excluded, never
 *    assigned to the nearest plausible destination.
 * 2. **Miles from different programs are never silently summed.** 30k Alaska
 *    out plus 25k Aeroplan back is not 55k of anything, so the round-trip
 *    floor and the cheapest single-program total are reported separately.
 */

import {
  collectAvailability,
  type CollectOptions,
  type CollectResult,
} from '../tools/analysis/collect.js';
import {
  cabinAvailable,
  cabinDirect,
  cabinDirectMiles,
  cabinMiles,
  cabinSeats,
  cabinTaxes,
  type CabinLetter,
  type SeatsAvailability,
} from '../tools/seatsTypes.js';
import { normalizeAirport } from './airports.js';
import { DESTINATION_SET_NAMES, destinationSet } from './destinationSets.js';

/** Wording shared by every renderer, so the two surfaces cannot drift apart. */
export const DISCOVERY_NO_FLIGHT_DETAIL_NOTE =
  'This is availability-level pricing. It contains NO flight numbers, NO departure times and NO arrival times. Do not state any. For actual flights, search a single origin and a single destination.';

export const MIXED_PROGRAM_TOTAL_NOTE =
  'RT is the cheapest each way and may combine two programs; it is only bookable as one award when RT_SAME_PROGRAM matches it. 30k Alaska plus 25k Aeroplan is two bookings, not 55k of anything.';

export const UNPUBLISHED_SEATS_NOTE =
  'A seat count of ? means the program does not publish one (American, for example). It does not mean zero.';

export interface LegQuote {
  readonly origin: string;
  readonly destination: string;
  readonly date: string;
  readonly source: string;
  readonly miles: number;
  /** Price of a nonstop, when one is offered. Not the same as `miles`. */
  readonly directMiles?: number;
  /** undefined when the program does not publish counts (0 upstream). */
  readonly seats?: number;
  /** Minor units, verbatim from upstream: 560 means 5.60. */
  readonly taxes?: number;
  readonly taxesCurrency?: string;
  readonly availabilityId?: string;
}

export interface CurrencyAmount {
  readonly currency: string;
  /** Minor units. Amounts in different currencies are never added. */
  readonly minorUnits: number;
}

export interface DestinationRow {
  readonly destination: string;
  readonly outbound?: LegQuote;
  readonly inbound?: LegQuote;
  /** Cheapest each way, possibly across two programs. Undefined one-way. */
  readonly mixedTotalMiles?: number;
  /** Cheapest round trip bookable within a single program, when one covers both legs. */
  readonly sameProgramTotal?: { readonly source: string; readonly miles: number };
  readonly taxes: readonly CurrencyAmount[];
}

export interface UnexpectedRoute {
  readonly route: string;
  readonly count: number;
}

export interface DestinationBoard {
  /** Ranked cheapest first. Round trips only, when a return was requested. */
  readonly rows: readonly DestinationRow[];
  readonly outboundOnly: readonly DestinationRow[];
  readonly inboundOnly: readonly DestinationRow[];
  /** Requested, zero records, scan complete — a defensible negative. */
  readonly noSpace: readonly string[];
  /** Requested, zero records, scan truncated — absence proves nothing. */
  readonly notReached: readonly string[];
  /** Records whose endpoints could not be resolved. Excluded, never guessed. */
  readonly unattributed: number;
  /** Records for routes nobody asked about. Excluded, but surfaced. */
  readonly unexpected: readonly UnexpectedRoute[];
  readonly requested: readonly string[];
  readonly origins: readonly string[];
  readonly outboundComplete: boolean;
  readonly inboundComplete: boolean;
  /** Dearest attributed price; coverage is only complete below it. */
  readonly cutoffMiles?: number;
  readonly roundTrip: boolean;
}

export interface LegRecords {
  readonly records: readonly SeatsAvailability[];
  /** From CollectResult.hasMore — true means the scan stopped early. */
  readonly hasMore: boolean;
}

export interface DestinationBoardInput {
  readonly outbound: LegRecords;
  readonly inbound?: LegRecords;
  readonly origins: readonly string[];
  readonly requested: readonly string[];
  readonly cabin: CabinLetter;
  readonly minSeats?: number;
}

interface Attribution {
  readonly quotes: Map<string, LegQuote>;
  unattributed: number;
  readonly unexpected: Map<string, number>;
  maxMiles: number;
}

/**
 * Cheapest qualifying quote per destination for one direction.
 *
 * `keyBy` says which end of the route identifies the destination: on the
 * outbound it is the arrival airport, on the return the departure airport.
 */
function attribute(
  leg: LegRecords,
  keyBy: 'destination' | 'origin',
  requested: ReadonlySet<string>,
  cabin: CabinLetter,
  minSeats: number
): Attribution {
  const state: Attribution = {
    quotes: new Map(),
    unattributed: 0,
    unexpected: new Map(),
    maxMiles: 0,
  };

  for (const record of leg.records) {
    const origin = normalizeAirport(record.Route?.OriginAirport);
    const destination = normalizeAirport(record.Route?.DestinationAirport);

    // Either endpoint unresolvable: count it and drop it. Guessing from the
    // query is exactly the mis-attribution this module exists to prevent.
    if (origin === undefined || destination === undefined) {
      state.unattributed += 1;
      continue;
    }

    const key = keyBy === 'destination' ? destination : origin;
    if (!requested.has(key)) {
      const route = `${origin}-${destination}`;
      state.unexpected.set(route, (state.unexpected.get(route) ?? 0) + 1);
      continue;
    }

    if (!cabinAvailable(record, cabin)) {
      continue;
    }
    const miles = cabinMiles(record, cabin);
    if (miles === undefined) {
      continue;
    }

    const rawSeats = cabinSeats(record, cabin);
    // 0 upstream means "not published", not "no seats" — the same rule
    // filterItineraries applies. Dropping those would delete every American
    // result.
    const seats = rawSeats && rawSeats > 0 ? rawSeats : undefined;
    if (seats !== undefined && seats < minSeats) {
      continue;
    }

    state.maxMiles = Math.max(state.maxMiles, miles);

    const existing = state.quotes.get(key);
    if (existing !== undefined && existing.miles <= miles) {
      continue;
    }

    state.quotes.set(key, {
      origin,
      destination,
      date: record.Date ?? '',
      source: record.Source ?? '',
      miles,
      directMiles: cabinDirect(record, cabin)
        ? (cabinDirectMiles(record, cabin) ?? undefined)
        : undefined,
      seats,
      taxes: cabinTaxes(record, cabin),
      taxesCurrency: record.TaxesCurrency,
      availabilityId: record.ID,
    });
  }

  return state;
}

/**
 * Cheapest round trip bookable within one program.
 *
 * Separate from the mixed-program floor because only this number is payable as
 * a single award. `undefined` when no program has space in both directions,
 * which is itself worth knowing.
 */
function sameProgramTotal(
  outboundRecords: readonly LegQuote[],
  inboundRecords: readonly LegQuote[]
): { source: string; miles: number } | undefined {
  let best: { source: string; miles: number } | undefined;
  for (const out of outboundRecords) {
    for (const back of inboundRecords) {
      if (out.source !== back.source) {
        continue;
      }
      const miles = out.miles + back.miles;
      if (best === undefined || miles < best.miles) {
        best = { source: out.source, miles };
      }
    }
  }
  return best;
}

/** Per-program cheapest quotes, needed to find a single-program round trip. */
function bySource(
  leg: LegRecords,
  keyBy: 'destination' | 'origin',
  requested: ReadonlySet<string>,
  cabin: CabinLetter,
  minSeats: number
): Map<string, LegQuote[]> {
  const perDestination = new Map<string, Map<string, LegQuote>>();

  for (const record of leg.records) {
    const origin = normalizeAirport(record.Route?.OriginAirport);
    const destination = normalizeAirport(record.Route?.DestinationAirport);
    if (origin === undefined || destination === undefined) {
      continue;
    }
    const key = keyBy === 'destination' ? destination : origin;
    if (!requested.has(key) || !cabinAvailable(record, cabin)) {
      continue;
    }
    const miles = cabinMiles(record, cabin);
    if (miles === undefined) {
      continue;
    }
    const rawSeats = cabinSeats(record, cabin);
    const seats = rawSeats && rawSeats > 0 ? rawSeats : undefined;
    if (seats !== undefined && seats < minSeats) {
      continue;
    }

    const source = record.Source ?? '';
    let sources = perDestination.get(key);
    if (!sources) {
      sources = new Map();
      perDestination.set(key, sources);
    }
    const existing = sources.get(source);
    if (existing === undefined || miles < existing.miles) {
      sources.set(source, {
        origin,
        destination,
        date: record.Date ?? '',
        source,
        miles,
        seats,
        taxes: cabinTaxes(record, cabin),
        taxesCurrency: record.TaxesCurrency,
        availabilityId: record.ID,
      });
    }
  }

  const out = new Map<string, LegQuote[]>();
  for (const [key, sources] of perDestination) {
    out.set(key, [...sources.values()]);
  }
  return out;
}

/** Groups taxes by currency. Amounts in different currencies are never added. */
function combineTaxes(legs: readonly (LegQuote | undefined)[]): CurrencyAmount[] {
  const totals = new Map<string, number>();
  for (const leg of legs) {
    if (leg?.taxes === undefined) {
      continue;
    }
    const currency = leg.taxesCurrency ?? '?';
    totals.set(currency, (totals.get(currency) ?? 0) + leg.taxes);
  }
  return [...totals.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([currency, minorUnits]) => ({ currency, minorUnits }));
}

export function buildDestinationBoard(
  input: DestinationBoardInput
): DestinationBoard {
  const minSeats = input.minSeats ?? 1;
  const requested = new Set(input.requested);
  const roundTrip = input.inbound !== undefined;

  const out = attribute(input.outbound, 'destination', requested, input.cabin, minSeats);
  const back = input.inbound
    ? attribute(input.inbound, 'origin', requested, input.cabin, minSeats)
    : undefined;

  const outBySource = bySource(input.outbound, 'destination', requested, input.cabin, minSeats);
  const backBySource = input.inbound
    ? bySource(input.inbound, 'origin', requested, input.cabin, minSeats)
    : undefined;

  const rows: DestinationRow[] = [];
  const outboundOnly: DestinationRow[] = [];
  const inboundOnly: DestinationRow[] = [];
  const noSpace: string[] = [];
  const notReached: string[] = [];

  for (const destination of input.requested) {
    const outbound = out.quotes.get(destination);
    const inbound = back?.quotes.get(destination);

    if (outbound === undefined && inbound === undefined) {
      // Absence only means "no space" when the scan actually finished. With a
      // truncated page, everything unseen is merely dearer than what we saw.
      const complete =
        !input.outbound.hasMore && (input.inbound ? !input.inbound.hasMore : true);
      (complete ? noSpace : notReached).push(destination);
      continue;
    }

    const taxes = combineTaxes([outbound, inbound]);

    if (outbound !== undefined && inbound !== undefined) {
      rows.push({
        destination,
        outbound,
        inbound,
        mixedTotalMiles: outbound.miles + inbound.miles,
        sameProgramTotal: sameProgramTotal(
          outBySource.get(destination) ?? [],
          backBySource?.get(destination) ?? []
        ),
        taxes,
      });
    } else if (outbound !== undefined) {
      // Never given a total and never ranked with the round trips: merging a
      // one-way price into a round-trip ranking is how a one-way number gets
      // read as a round trip.
      outboundOnly.push({ destination, outbound, taxes });
    } else {
      inboundOnly.push({ destination, inbound, taxes });
    }
  }

  rows.sort(
    (a, b) =>
      (a.mixedTotalMiles ?? a.outbound?.miles ?? 0) -
      (b.mixedTotalMiles ?? b.outbound?.miles ?? 0)
  );
  outboundOnly.sort((a, b) => (a.outbound?.miles ?? 0) - (b.outbound?.miles ?? 0));
  inboundOnly.sort((a, b) => (a.inbound?.miles ?? 0) - (b.inbound?.miles ?? 0));

  const unexpected = new Map<string, number>(out.unexpected);
  for (const [route, count] of back?.unexpected ?? []) {
    unexpected.set(route, (unexpected.get(route) ?? 0) + count);
  }

  const truncated = input.outbound.hasMore || (input.inbound?.hasMore ?? false);
  const maxMiles = Math.max(out.maxMiles, back?.maxMiles ?? 0);

  return {
    rows,
    outboundOnly,
    inboundOnly,
    noSpace,
    notReached,
    unattributed: out.unattributed + (back?.unattributed ?? 0),
    unexpected: [...unexpected.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([route, count]) => ({ route, count })),
    requested: input.requested,
    origins: input.origins,
    outboundComplete: !input.outbound.hasMore,
    inboundComplete: input.inbound ? !input.inbound.hasMore : true,
    // Derived from data actually received, never assumed from the sort order.
    cutoffMiles: truncated && maxMiles > 0 ? maxMiles : undefined,
    roundTrip,
  };
}

// ------------------------------------------------------------- resolution

export interface ResolvedDestinations {
  readonly airports: readonly string[];
  /** Preset name, when one was used. */
  readonly setName?: string;
  /** Airports cut by maxDestinations, named so the omission is visible. */
  readonly dropped: readonly string[];
}

/**
 * Resolves a preset name or explicit list into a sorted candidate list.
 *
 * Sorted because `apiCache` keys on the serialised CollectOptions: without a
 * canonical order, `MCO,MIA` and `MIA,MCO` are two cache entries and two API
 * calls for one question.
 */
export function resolveDestinations(options: {
  readonly destinations?: readonly string[];
  readonly region?: string;
  readonly origins: readonly string[];
  readonly maxDestinations?: number;
}): ResolvedDestinations {
  const origins = new Set(options.origins);
  let source: readonly string[];
  let setName: string | undefined;

  if (options.destinations && options.destinations.length > 0) {
    source = options.destinations;
  } else if (options.region) {
    const set = destinationSet(options.region);
    if (!set) {
      throw new Error(
        `Unknown destination set "${options.region}". Choose one of: ${DESTINATION_SET_NAMES.join(', ')}.`
      );
    }
    source = set.airports;
    setName = set.name;
  } else {
    throw new Error('Provide either destinations or region.');
  }

  const seen = new Set<string>();
  for (const raw of source) {
    const code = normalizeAirport(raw);
    // An origin in the destination list would produce a same-airport "route".
    if (code !== undefined && !origins.has(code)) {
      seen.add(code);
    }
  }

  const all = [...seen].sort();
  const limit = options.maxDestinations ?? all.length;
  return {
    airports: all.slice(0, limit),
    setName,
    dropped: all.slice(limit),
  };
}

// ------------------------------------------------------------ orchestrator

export interface DestinationSearch {
  readonly origins: readonly string[];
  readonly destinations: readonly string[];
  readonly outboundDate: string;
  readonly outboundEndDate?: string;
  readonly returnDate?: string;
  readonly returnEndDate?: string;
  readonly cabin: CabinLetter;
  readonly cabinName: string;
  readonly minSeats?: number;
  readonly sources?: string;
  readonly maxPages?: number;
}

/**
 * Fetches both directions and builds the board. **MCP only** — the web app has
 * its own cached collector, and calling this from there would bypass the
 * quota ledger.
 */
export async function fetchDestinationBoard(search: DestinationSearch): Promise<{
  board: DestinationBoard;
  outbound: CollectResult<SeatsAvailability>;
  inbound?: CollectResult<SeatsAvailability>;
}> {
  const base: Omit<CollectOptions, 'originAirport' | 'destinationAirport'> = {
    startDate: search.outboundDate,
    endDate: search.outboundEndDate ?? search.outboundDate,
    cabins: search.cabinName,
    sources: search.sources,
    maxPages: search.maxPages ?? 1,
  };

  const outbound = await collectAvailability({
    ...base,
    originAirport: search.origins.join(','),
    destinationAirport: search.destinations.join(','),
  });

  // Orientation swapped, and the return dates are their own range.
  const inbound = search.returnDate
    ? await collectAvailability({
        ...base,
        startDate: search.returnDate,
        endDate: search.returnEndDate ?? search.returnDate,
        originAirport: search.destinations.join(','),
        destinationAirport: search.origins.join(','),
      })
    : undefined;

  const board = buildDestinationBoard({
    outbound: { records: outbound.items, hasMore: outbound.hasMore },
    inbound: inbound
      ? { records: inbound.items, hasMore: inbound.hasMore }
      : undefined,
    origins: search.origins,
    requested: search.destinations,
    cabin: search.cabin,
    minSeats: search.minSeats,
  });

  return { board, outbound, inbound };
}
