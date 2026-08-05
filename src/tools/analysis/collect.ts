/**
 * Paging helpers shared by the analysis tools.
 *
 * These are the only place in the server that issues more than one upstream
 * request, so every `CollectResult` reports the number of pages it consumed
 * against the ~1,000 calls/day partner quota.
 */

import { dayOffset, parseLocal } from '../format.js';
import { requestSeatsApi } from '../seatsApi.js';
import {
  asSearchPage,
  cabinLetterFor,
  extractInlineTrips,
  tripAircraft,
  tripArrivesAt,
  tripCarriers,
  tripConnections,
  tripDepartsAt,
  tripFlightNumbers,
  tripMiles,
  tripStops,
  type CabinLetter,
  type SeatsAvailability,
} from '../seatsTypes.js';

const PAGE_SIZE = 1000;

export interface CollectOptions {
  readonly originAirport: string;
  readonly destinationAirport: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly cabins?: string;
  readonly sources?: string;
  readonly carriers?: string;
  readonly onlyDirect?: boolean;
  readonly includeTrips?: boolean;
  readonly maxPages: number;
}

export interface CollectResult<T> {
  readonly items: T[];
  /** Upstream requests issued — one per page, each counting against the quota. */
  readonly pages: number;
  readonly scanned: number;
  readonly duplicates: number;
  readonly hasMore: boolean;
  readonly cursor?: number | string;
  readonly warnings: string[];
}

async function collectPages(
  options: CollectOptions
): Promise<CollectResult<SeatsAvailability>> {
  const byId = new Map<string, SeatsAvailability>();
  const warnings: string[] = [];

  let pages = 0;
  let scanned = 0;
  let duplicates = 0;
  let hasMore = false;
  let cursor: number | string | undefined;

  for (let page = 0; page < options.maxPages; page += 1) {
    const payload = await requestSeatsApi('search', {
      query: {
        origin_airport: options.originAirport,
        destination_airport: options.destinationAirport,
        start_date: options.startDate,
        end_date: options.endDate,
        cabins: options.cabins,
        sources: options.sources,
        carriers: options.carriers,
        only_direct_flights: options.onlyDirect,
        // minify_trips is deliberately NOT set: it strips DepartsAt, ArrivesAt,
        // FlightNumbers, Connections and Aircraft, which the analysis tools need.
        include_trips: options.includeTrips,
        take: PAGE_SIZE,
        order_by: 'lowest_mileage',
        cursor,
      },
    });

    pages += 1;

    const parsed = asSearchPage(payload);
    const records = parsed.data ?? [];
    scanned += records.length;

    for (const record of records) {
      const id = record.ID;
      if (!id) {
        continue;
      }
      if (byId.has(id)) {
        duplicates += 1;
        continue;
      }
      byId.set(id, record);
    }

    hasMore = parsed.hasMore === true;
    cursor = parsed.cursor;

    if (!hasMore || records.length === 0 || cursor === undefined) {
      break;
    }
  }

  return {
    items: [...byId.values()],
    pages,
    scanned,
    duplicates,
    hasMore,
    cursor,
    warnings,
  };
}

export async function collectAvailability(
  options: CollectOptions
): Promise<CollectResult<SeatsAvailability>> {
  return collectPages({ ...options, includeTrips: false });
}

export interface CollectedTrip {
  readonly availabilityId: string;
  readonly source: string;
  readonly date: string;
  readonly origin: string;
  readonly destination: string;
  readonly cabin: CabinLetter;
  readonly miles: number;
  readonly taxes?: number;
  readonly taxesCurrency?: string;
  readonly seats: number;
  readonly stops: number;
  readonly connections: string[];
  readonly flightNumbers: string[];
  readonly aircraft: string[];
  readonly carriers: string[];
  readonly departTime?: string;
  readonly arriveTime?: string;
  readonly departMinutes?: number;
  readonly arriveMinutes?: number;
  readonly arriveDayOffset: number;
  readonly durationMinutes?: number;
  /** Grouping key for compare_programs: the same physical flight on the same day. */
  readonly signature: string;
}

export async function collectTrips(
  options: CollectOptions
): Promise<CollectResult<CollectedTrip>> {
  const page = await collectPages({ ...options, includeTrips: true });

  const trips: CollectedTrip[] = [];
  let withInlineTrips = 0;

  for (const availability of page.items) {
    const inline = extractInlineTrips(availability);
    if (!inline) {
      continue;
    }
    withInlineTrips += 1;

    for (const trip of inline) {
      const cabin = cabinLetterFor(trip.Cabin ?? '');
      const miles = tripMiles(trip);
      if (!cabin || miles === undefined) {
        continue;
      }

      const departure = parseLocal(tripDepartsAt(trip));
      const arrival = parseLocal(tripArrivesAt(trip));
      const date = departure?.date ?? availability.Date ?? '';
      const flightNumbers = tripFlightNumbers(trip);

      trips.push({
        availabilityId: availability.ID ?? '',
        source: trip.Source ?? availability.Source ?? '',
        date,
        origin:
          (trip.OriginAirport as string | undefined) ??
          availability.Route?.OriginAirport ??
          '',
        destination:
          (trip.DestinationAirport as string | undefined) ??
          availability.Route?.DestinationAirport ??
          '',
        cabin,
        miles,
        taxes: trip.TotalTaxes,
        taxesCurrency: trip.TaxesCurrency ?? availability.TaxesCurrency,
        seats: trip.RemainingSeats ?? 0,
        stops: tripStops(trip),
        connections: tripConnections(trip),
        flightNumbers,
        aircraft: tripAircraft(trip),
        carriers: tripCarriers(trip),
        departTime: departure?.time,
        arriveTime: arrival?.time,
        departMinutes: departure?.minutes,
        arriveMinutes: arrival?.minutes,
        arriveDayOffset:
          departure && arrival ? dayOffset(departure.date, arrival.date) : 0,
        durationMinutes: trip.TotalDuration,
        signature: `${date}|${flightNumbers.join('>')}`,
      });
    }
  }

  const warnings = [...page.warnings];
  if (page.items.length > 0 && withInlineTrips === 0) {
    warnings.push(
      'Upstream returned no inline trips for these results. Fall back to get_trips per availability ID.'
    );
  }

  return { ...page, items: trips, warnings };
}

/** Shared footer line so every analysis tool reports its own quota cost identically. */
export function scanNote(
  result: CollectResult<unknown>,
  scannedUnit: string
): string {
  const parts = [
    `${result.scanned} ${scannedUnit} scanned across ${result.pages} API ${
      result.pages === 1 ? 'call' : 'calls'
    }`,
  ];

  if (result.duplicates > 0) {
    parts.push(`${result.duplicates} duplicates dropped`);
  }
  if (result.hasMore) {
    parts.push('more pages exist — raise maxPages for wider coverage');
  }

  return `${parts.join('; ')}.`;
}
