/**
 * Shapes returned by the Seats.aero partner API, plus tolerant accessors.
 *
 * Every field is optional on purpose: the upstream is not under our control,
 * `Connections` is documented as sometimes absent, and per-cabin values arrive
 * as prefixed keys (`YMileageCost`, `JRemainingSeats`, …) rather than nested
 * objects. Read through the accessors rather than indexing directly.
 */

export type CabinLetter = 'Y' | 'W' | 'J' | 'F';

export const CABIN_LETTERS = {
  economy: 'Y',
  premium: 'W',
  business: 'J',
  first: 'F',
} as const satisfies Record<string, CabinLetter>;

export const CABIN_LETTER_ORDER: readonly CabinLetter[] = ['Y', 'W', 'J', 'F'];

export const CABIN_LETTER_NAMES: Record<CabinLetter, string> = {
  Y: 'economy',
  W: 'premium',
  J: 'business',
  F: 'first',
};

export function cabinLetterFor(cabin: string): CabinLetter | undefined {
  return (CABIN_LETTERS as Record<string, CabinLetter>)[cabin];
}

export interface SeatsRoute {
  ID?: string;
  OriginAirport?: string;
  DestinationAirport?: string;
  OriginRegion?: string;
  DestinationRegion?: string;
  NumDaysOut?: number;
  Distance?: number;
  Source?: string;
}

export interface SeatsAvailability {
  ID?: string;
  RouteID?: string;
  Route?: SeatsRoute;
  Date?: string;
  Source?: string;
  TaxesCurrency?: string;
  CreatedAt?: string;
  UpdatedAt?: string;
  OptionalPricing?: Record<string, Record<string, number | string>>;
  AvailabilityTrips?: SeatsTrip[] | null;
  [key: string]: unknown;
}

export interface SeatsSegment {
  FlightNumber?: string;
  OriginAirport?: string;
  DestinationAirport?: string;
  DepartsAt?: string;
  ArrivesAt?: string;
  AircraftName?: string;
  AircraftCode?: string;
  Cabin?: string;
  Distance?: number;
  Duration?: number;
  FareClass?: string;
  Order?: number;
}

export interface SeatsTrip {
  ID?: string;
  AvailabilityID?: string;
  AvailabilitySegments?: SeatsSegment[];
  TotalDuration?: number;
  Stops?: number;
  Carriers?: string;
  RemainingSeats?: number;
  MileageCost?: number | string;
  TotalTaxes?: number;
  TaxesCurrency?: string;
  Connections?: string[] | string;
  Aircraft?: string[];
  FlightNumbers?: string;
  DepartsAt?: string;
  ArrivesAt?: string;
  Cabin?: string;
  Source?: string;
  OptionalPrices?: unknown;
  [key: string]: unknown;
}

export interface SeatsSearchPage {
  data?: SeatsAvailability[];
  count?: number;
  hasMore?: boolean;
  cursor?: number | string;
}

export interface SeatsTripsResponse {
  data?: SeatsTrip[];
  booking_links?: unknown;
  carriers?: unknown;
  origin_coordinates?: unknown;
  destination_coordinates?: unknown;
}

function numeric(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** Prefers the numeric `*Raw` field; falls back to the string form. Zero means "not priced". */
export function cabinMiles(
  availability: SeatsAvailability,
  cabin: CabinLetter
): number | undefined {
  const raw =
    numeric(availability[`${cabin}MileageCostRaw`]) ??
    numeric(availability[`${cabin}MileageCost`]);

  return raw === undefined || raw <= 0 ? undefined : raw;
}

export function cabinDirectMiles(
  availability: SeatsAvailability,
  cabin: CabinLetter
): number | undefined {
  const raw =
    numeric(availability[`${cabin}DirectMileageCostRaw`]) ??
    numeric(availability[`${cabin}DirectMileageCost`]);

  return raw === undefined || raw <= 0 ? undefined : raw;
}

export function cabinAvailable(
  availability: SeatsAvailability,
  cabin: CabinLetter
): boolean {
  return availability[`${cabin}Available`] === true;
}

export function cabinSeats(
  availability: SeatsAvailability,
  cabin: CabinLetter
): number | undefined {
  return numeric(availability[`${cabin}RemainingSeats`]);
}

export function cabinDirect(
  availability: SeatsAvailability,
  cabin: CabinLetter
): boolean {
  return availability[`${cabin}Direct`] === true;
}

export function cabinTaxes(
  availability: SeatsAvailability,
  cabin: CabinLetter
): number | undefined {
  return numeric(availability[`${cabin}TotalTaxes`]);
}

export function cabinAirlines(
  availability: SeatsAvailability,
  cabin: CabinLetter
): string[] {
  const value = availability[`${cabin}Airlines`];
  if (typeof value !== 'string' || value.trim() === '') {
    return [];
  }
  return value
    .split(',')
    .map((code) => code.trim())
    .filter(Boolean);
}

function splitList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((entry) => String(entry).trim()).filter(Boolean);
  }
  if (typeof value === 'string' && value.trim() !== '') {
    return value
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  return [];
}

export function tripSegments(trip: SeatsTrip): SeatsSegment[] {
  const segments = trip.AvailabilitySegments;
  if (!Array.isArray(segments)) {
    return [];
  }
  return [...segments].sort((a, b) => (a.Order ?? 0) - (b.Order ?? 0));
}

/** Segments are the most reliable source; `Stops` and `Connections` are fallbacks. */
export function tripStops(trip: SeatsTrip): number {
  if (typeof trip.Stops === 'number' && Number.isFinite(trip.Stops)) {
    return trip.Stops;
  }

  const segments = tripSegments(trip);
  if (segments.length > 0) {
    return segments.length - 1;
  }

  return splitList(trip.Connections).length;
}

/** Intermediate airports. Falls back to `Connections` only when segments are missing. */
export function tripConnections(trip: SeatsTrip): string[] {
  const segments = tripSegments(trip);
  if (segments.length > 1) {
    return segments
      .slice(1)
      .map((segment) => segment.OriginAirport)
      .filter((code): code is string => Boolean(code));
  }
  if (segments.length === 1) {
    return [];
  }
  return splitList(trip.Connections);
}

export function tripFlightNumbers(trip: SeatsTrip): string[] {
  const segments = tripSegments(trip);
  if (segments.length > 0) {
    const numbers = segments
      .map((segment) => segment.FlightNumber)
      .filter((value): value is string => Boolean(value));
    if (numbers.length > 0) {
      return numbers;
    }
  }
  return splitList(trip.FlightNumbers);
}

export function tripAircraft(trip: SeatsTrip): string[] {
  const segments = tripSegments(trip);
  if (segments.length > 0) {
    const names = segments
      .map((segment) => segment.AircraftName ?? segment.AircraftCode)
      .filter((value): value is string => Boolean(value));
    if (names.length > 0) {
      return names;
    }
  }
  return splitList(trip.Aircraft);
}

export function tripCarriers(trip: SeatsTrip): string[] {
  return [...new Set(splitList(trip.Carriers))];
}

/** Trip-level stamp when present, else the first segment's departure. */
export function tripDepartsAt(trip: SeatsTrip): string | undefined {
  if (trip.DepartsAt) {
    return trip.DepartsAt;
  }
  return tripSegments(trip)[0]?.DepartsAt;
}

/** Trip-level stamp when present, else the last segment's arrival. */
export function tripArrivesAt(trip: SeatsTrip): string | undefined {
  if (trip.ArrivesAt) {
    return trip.ArrivesAt;
  }
  const segments = tripSegments(trip);
  return segments[segments.length - 1]?.ArrivesAt;
}

export function tripMiles(trip: SeatsTrip): number | undefined {
  const miles = numeric(trip.MileageCost);
  return miles === undefined || miles <= 0 ? undefined : miles;
}

/**
 * Trips embedded in an availability record when `include_trips` is enabled.
 * `AvailabilityTrips` is the observed field name; the others are defensive.
 */
export function extractInlineTrips(
  availability: SeatsAvailability
): SeatsTrip[] | undefined {
  for (const key of ['AvailabilityTrips', 'Trips', 'trips'] as const) {
    const value = availability[key];
    if (Array.isArray(value) && value.length > 0) {
      return value as SeatsTrip[];
    }
  }
  return undefined;
}

export function asSearchPage(payload: unknown): SeatsSearchPage {
  if (!payload || typeof payload !== 'object') {
    return {};
  }
  return payload as SeatsSearchPage;
}

/** Trips endpoints sometimes return a bare array rather than `{ data: [...] }`. */
export function asTripList(payload: unknown): SeatsTrip[] {
  if (Array.isArray(payload)) {
    return payload as SeatsTrip[];
  }
  if (payload && typeof payload === 'object') {
    const data = (payload as SeatsTripsResponse).data;
    if (Array.isArray(data)) {
      return data;
    }
  }
  return [];
}
