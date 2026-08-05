/**
 * Grouping the same physical flight across mileage programs.
 *
 * Identity is `CollectedTrip.signature` (`date|flightNumbers`), which
 * deliberately omits source and cabin — grouping *across* programs is the
 * whole point. Storage keys that need per-program identity are a different
 * thing and must not reuse this.
 */

import {
  collectTrips,
  type CollectedTrip,
  type CollectOptions,
  type CollectResult,
} from '../tools/analysis/collect.js';
import {
  CABIN_LETTER_NAMES,
  type CabinLetter,
} from '../tools/seatsTypes.js';

export interface ProgramOffer {
  readonly source: string;
  readonly trip: CollectedTrip;
  /** Fraction above the cheapest offer for this flight; 0 for the cheapest. */
  readonly premiumOverCheapest: number;
}

export interface FlightComparison {
  readonly signature: string;
  readonly sample: CollectedTrip;
  /** Miles ascending. */
  readonly offers: readonly ProgramOffer[];
  readonly cheapestMiles: number;
  readonly dearestMiles: number;
  /** Fractional spread between dearest and cheapest; 0 for a single offer. */
  readonly spread: number;
}

export interface ComparisonResult {
  /** Cheapest first, already filtered by includeSingleProgram. */
  readonly flights: readonly FlightComparison[];
  /** Distinct flights seen BEFORE the single-program filter. */
  readonly distinctFlights: number;
  readonly considered: number;
  readonly widest?: FlightComparison;
}

export interface CompareOptions {
  readonly cabin: CabinLetter;
  readonly minSeats?: number;
  /** Already split and uppercased. */
  readonly flightNumbers?: readonly string[];
  readonly includeSingleProgram?: boolean;
}

export function compareProgramOffers(
  trips: readonly CollectedTrip[],
  options: CompareOptions
): ComparisonResult {
  const {
    cabin,
    minSeats = 1,
    flightNumbers,
    includeSingleProgram = false,
  } = options;

  const wanted = flightNumbers ? new Set(flightNumbers) : undefined;

  const groups = new Map<
    string,
    { sample: CollectedTrip; offers: Map<string, CollectedTrip> }
  >();

  for (const trip of trips) {
    if (trip.cabin !== cabin) {
      continue;
    }
    // 0 means "not reported" on programs that do not publish seat counts.
    if (trip.seats > 0 && trip.seats < minSeats) {
      continue;
    }
    if (trip.flightNumbers.length === 0) {
      continue;
    }
    if (
      wanted &&
      !trip.flightNumbers.some((flight) => wanted.has(flight.toUpperCase()))
    ) {
      continue;
    }

    let group = groups.get(trip.signature);
    if (!group) {
      group = { sample: trip, offers: new Map() };
      groups.set(trip.signature, group);
    }

    const existing = group.offers.get(trip.source);
    if (!existing || trip.miles < existing.miles) {
      group.offers.set(trip.source, trip);
    }
  }

  const flights: FlightComparison[] = [...groups.entries()]
    .filter(([, group]) => includeSingleProgram || group.offers.size > 1)
    .map(([signature, group]) => {
      const ordered = [...group.offers.values()].sort(
        (a, b) => a.miles - b.miles
      );
      const cheapestMiles = (ordered[0] as CollectedTrip).miles;
      const dearestMiles = (ordered[ordered.length - 1] as CollectedTrip).miles;

      return {
        signature,
        sample: group.sample,
        offers: ordered.map((trip) => ({
          source: trip.source,
          trip,
          premiumOverCheapest: (trip.miles - cheapestMiles) / cheapestMiles,
        })),
        cheapestMiles,
        dearestMiles,
        spread:
          ordered.length > 1 ? (dearestMiles - cheapestMiles) / cheapestMiles : 0,
      };
    })
    .sort((a, b) => a.cheapestMiles - b.cheapestMiles);

  let widest: FlightComparison | undefined;
  for (const flight of flights) {
    if (flight.offers.length > 1 && (!widest || flight.spread > widest.spread)) {
      widest = flight;
    }
  }

  return {
    flights,
    distinctFlights: groups.size,
    considered: trips.length,
    widest,
  };
}

export interface ComparisonSearch extends CompareOptions {
  readonly originAirport: string;
  readonly destinationAirport: string;
  readonly startDate: string;
  readonly endDate?: string;
  readonly sources?: string;
  readonly maxPages?: number;
}

export async function fetchProgramComparison(
  search: ComparisonSearch
): Promise<{
  comparison: ComparisonResult;
  collection: CollectResult<CollectedTrip>;
}> {
  const options: CollectOptions = {
    originAirport: search.originAirport,
    destinationAirport: search.destinationAirport,
    startDate: search.startDate,
    endDate: search.endDate ?? search.startDate,
    cabins: CABIN_LETTER_NAMES[search.cabin],
    sources: search.sources,
    maxPages: search.maxPages ?? 1,
  };

  const collection = await collectTrips(options);

  return {
    comparison: compareProgramOffers(collection.items, search),
    collection,
  };
}
