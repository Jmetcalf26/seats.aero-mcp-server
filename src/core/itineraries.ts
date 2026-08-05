/**
 * Itinerary filtering and ranking.
 *
 * `filterItineraries` is pure and does not truncate — callers decide how many
 * rows to show. `searchItineraries` adds collection and owns the translation
 * from filter fields to upstream query parameters.
 */

import {
  collectTrips,
  type CollectedTrip,
  type CollectOptions,
  type CollectResult,
} from '../tools/analysis/collect.js';
import { inTimeWindow } from '../tools/format.js';
import {
  CABIN_LETTER_NAMES,
  type CabinLetter,
} from '../tools/seatsTypes.js';

export type ItinerarySort = 'mileage' | 'duration' | 'departure';

export interface ItineraryFilter {
  readonly cabin: CabinLetter;
  /** Local times at the relevant airport, HH:MM. */
  readonly departAfter?: string;
  /** When earlier than departAfter the window wraps past midnight. */
  readonly departBefore?: string;
  readonly arriveAfter?: string;
  readonly arriveBefore?: string;
  readonly maxStops?: number;
  readonly minSeats?: number;
  readonly maxDurationMinutes?: number;
  readonly sortBy?: ItinerarySort;
}

export interface ItineraryResult {
  /** Filtered and sorted. Not truncated. */
  readonly matches: readonly CollectedTrip[];
  readonly considered: number;
  readonly sortBy: ItinerarySort;
}

export function filterItineraries(
  trips: readonly CollectedTrip[],
  filter: ItineraryFilter
): ItineraryResult {
  const {
    cabin,
    departAfter,
    departBefore,
    arriveAfter,
    arriveBefore,
    maxStops,
    minSeats = 1,
    maxDurationMinutes,
    sortBy = 'mileage',
  } = filter;

  const matches = trips.filter((trip) => {
    if (trip.cabin !== cabin) {
      return false;
    }
    // Some programs (American among them) report 0 rather than publishing a
    // seat count. Treat 0 as "not reported" so minSeats does not silently
    // discard every result from those programs.
    if (trip.seats > 0 && trip.seats < minSeats) {
      return false;
    }
    if (maxStops !== undefined && trip.stops > maxStops) {
      return false;
    }
    if (
      maxDurationMinutes !== undefined &&
      trip.durationMinutes !== undefined &&
      trip.durationMinutes > maxDurationMinutes
    ) {
      return false;
    }
    if (departAfter || departBefore) {
      if (
        trip.departMinutes === undefined ||
        !inTimeWindow(trip.departMinutes, departAfter, departBefore)
      ) {
        return false;
      }
    }
    if (arriveAfter || arriveBefore) {
      if (
        trip.arriveMinutes === undefined ||
        !inTimeWindow(trip.arriveMinutes, arriveAfter, arriveBefore)
      ) {
        return false;
      }
    }
    return true;
  });

  const sorted = [...matches].sort((a, b) => {
    if (sortBy === 'duration') {
      return (
        (a.durationMinutes ?? Number.POSITIVE_INFINITY) -
        (b.durationMinutes ?? Number.POSITIVE_INFINITY)
      );
    }
    if (sortBy === 'departure') {
      return (
        (a.departMinutes ?? Number.POSITIVE_INFINITY) -
        (b.departMinutes ?? Number.POSITIVE_INFINITY)
      );
    }
    return a.miles - b.miles;
  });

  return { matches: sorted, considered: trips.length, sortBy };
}

export interface ItinerarySearch extends ItineraryFilter {
  readonly originAirport: string;
  readonly destinationAirport: string;
  readonly startDate: string;
  readonly endDate?: string;
  readonly sources?: string;
  readonly carriers?: string;
  readonly maxPages?: number;
}

export async function searchItineraries(
  search: ItinerarySearch
): Promise<ItineraryResult & { collection: CollectResult<CollectedTrip> }> {
  const options: CollectOptions = {
    originAirport: search.originAirport,
    destinationAirport: search.destinationAirport,
    startDate: search.startDate,
    endDate: search.endDate ?? search.startDate,
    cabins: CABIN_LETTER_NAMES[search.cabin],
    sources: search.sources,
    carriers: search.carriers,
    // Nonstop-only can be pushed upstream; anything else is filtered locally.
    onlyDirect: search.maxStops === 0 ? true : undefined,
    maxPages: search.maxPages ?? 1,
  };

  const collection = await collectTrips(options);

  return { ...filterItineraries(collection.items, search), collection };
}
