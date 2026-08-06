import { z } from 'zod';

import {
  describeDestinationSets,
  DESTINATION_SET_NAMES,
} from './core/destinationSets.js';

export const CABIN_CLASSES = [
  'economy',
  'premium',
  'business',
  'first',
] as const;

export const SOURCES = [
  'eurobonus',
  'virginatlantic',
  'aeromexico',
  'american',
  'delta',
  'etihad',
  'united',
  'emirates',
  'aeroplan',
  'alaska',
  'velocity',
  'qantas',
  'connectmiles',
  'azul',
  'smiles',
  'flyingblue',
  'jetblue',
  'qatar',
  'turkish',
  'singapore',
  'ethiopian',
  'saudia',
  'finnair',
  'lufthansa',
  'frontier',
  'spirit',
] as const;

export const REGIONS = [
  'North America',
  'South America',
  'Africa',
  'Asia',
  'Europe',
  'Oceania',
] as const;

const date = z
  .string()
  .regex(
    /^\d{4}-(0[1-9]|1[012])-(0[1-9]|[12][0-9]|3[01])$/,
    'Expected a date in YYYY-MM-DD format'
  );

const airportList = z
  .string()
  .regex(
    /^[A-Za-z]{3}(,[A-Za-z]{3})*$/,
    'Expected one or more comma-delimited three-letter airport codes'
  );

const airportCode = z
  .string()
  .regex(/^[A-Za-z]{3}$/, 'Expected a three-letter airport code');

const cabinList = z
  .string()
  .regex(
    /^(economy|premium|business|first)(,(economy|premium|business|first))*$/,
    'Expected one or more comma-delimited cabin names'
  );

const sourceList = z.string().refine(
  (value) =>
    value
      .split(',')
      .every((source) => (SOURCES as readonly string[]).includes(source)),
  'Expected one or more supported, comma-delimited mileage program sources'
);

const timeOfDay = z
  .string()
  .regex(
    /^([01]\d|2[0-3]):[0-5]\d$/,
    'Expected a local time in HH:MM 24-hour format'
  );

const currencyCode = z
  .string()
  .regex(/^[A-Za-z]{3}$/, 'Expected a three-letter currency code');

/**
 * Output controls shared by every tool that renders a compact table.
 * Spread these into the schema rather than redeclaring them.
 */
/** Inclusive day span check for an optional end date. */
function withinDays(start?: string, end?: string, max = 4): boolean {
  if (!start || !end) {
    return true;
  }
  const days = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000;
  return Number.isFinite(days) && days >= 0 && days <= max;
}

export const outputControlFields = {
  raw: z
    .boolean()
    .optional()
    .describe(
      'Return the full unprojected Seats.aero JSON instead of the compact table. This can be tens of thousands of tokens and is capped at 60,000 characters; only use it when a specific field is missing from the compact output.'
    ),
  maxRows: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe(
      'Maximum rows to render in the compact table (default 25). Ignored when raw is true.'
    ),
  rawMaxChars: z
    .number()
    .int()
    .nonnegative()
    .max(500_000)
    .optional()
    .describe(
      'Character cap applied when raw is true (default 60000). Set to 0 to disable the cap.'
    ),
} as const;

export const GetFlightsSchema = z.object({
  originAirport: airportList.describe(
    'Origin airport codes, comma-delimited when searching multiple airports (for example, SFO,LAX).'
  ),
  destinationAirport: airportList.describe(
    'Destination airport codes, comma-delimited when searching multiple airports (for example, FRA,LHR).'
  ),
  startDate: date
    .optional()
    .describe('Earliest departure date, in YYYY-MM-DD format.'),
  endDate: date
    .optional()
    .describe('Latest departure date, in YYYY-MM-DD format.'),
  departureDate: date
    .optional()
    .describe(
      'Deprecated single-date alias. When startDate or endDate is omitted, this value is used for that bound.'
    ),
  cabins: cabinList
    .optional()
    .describe(
      'Cabins that must be available, comma-delimited when specifying multiple cabins.'
    ),
  cabinClass: z
    .enum(CABIN_CLASSES)
    .optional()
    .describe('Deprecated single-cabin alias for cabins.'),
  cursor: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('Opaque cursor returned by the first page of this search.'),
  take: z
    .number()
    .int()
    .min(10)
    .max(1000)
    .optional()
    .describe('Maximum results to return (10-1000; default 100).'),
  order_by: z
    .literal('lowest_mileage')
    .optional()
    .describe('Set to lowest_mileage to return the cheapest results first.'),
  skip: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('Number of already-retrieved results to skip.'),
  include_trips: z
    .boolean()
    .optional()
    .describe('Include flight-level trip details in each availability result.'),
  only_direct_flights: z
    .boolean()
    .optional()
    .describe('Only return results with a direct flight available.'),
  carriers: z
    .string()
    .regex(/^[A-Za-z0-9]{2}(,[A-Za-z0-9]{2})*$/)
    .optional()
    .describe('Two-character carrier codes, comma-delimited (for example, DL,AA).'),
  sources: sourceList
    .optional()
    .describe('Mileage program sources, comma-delimited when specifying multiple.'),
  include_filtered: z
    .boolean()
    .optional()
    .describe('Include raw results normally removed by dynamic-price filters.'),
  minify_trips: z
    .boolean()
    .optional()
    .describe('Return fewer trip fields when include_trips is enabled.'),
  ...outputControlFields,
});

export const GetBulkAvailSchema = z.object({
  source: z.enum(SOURCES).describe('Mileage program source to retrieve.'),
  cabinClass: z
    .enum(CABIN_CLASSES)
    .optional()
    .describe('Only return results with this cabin available.'),
  startDate: date
    .optional()
    .describe('Earliest departure date, in YYYY-MM-DD format.'),
  endDate: date
    .optional()
    .describe('Latest departure date, in YYYY-MM-DD format.'),
  originRegion: z
    .enum(REGIONS)
    .optional()
    .describe('Only return results originating in this region.'),
  destinationRegion: z
    .enum(REGIONS)
    .optional()
    .describe('Only return results arriving in this region.'),
  take: z
    .number()
    .int()
    .min(10)
    .max(1000)
    .optional()
    .describe('Maximum results to return (10-1000; default 100).'),
  skip: z.number().int().nonnegative().optional(),
  cursor: z.number().int().nonnegative().optional(),
  include_filtered: z
    .boolean()
    .optional()
    .describe('Include raw results normally removed by dynamic-price filters.'),
  ...outputControlFields,
});

export const GetRoutesSchema = z.object({
  source: z.enum(SOURCES).describe('Mileage program source to list routes for.'),
  ...outputControlFields,
});

export const GetTripsSchema = z.object({
  id: z.string().min(1).describe('ID of an Availability object.'),
  include_filtered: z
    .boolean()
    .optional()
    .describe('Include dynamically-priced trips that are normally filtered out.'),
  ...outputControlFields,
});

export const LiveSearchSchema = z.object({
  originAirport: airportCode.describe('Origin airport code.'),
  destinationAirport: airportCode.describe('Destination airport code.'),
  departureDate: date.describe('Departure date, in YYYY-MM-DD format.'),
  source: z.enum(SOURCES).describe('Mileage program source to search.'),
  disable_filters: z
    .boolean()
    .optional()
    .describe('Disable dynamic-pricing and mismatched-airport filters.'),
  show_dynamic_pricing: z
    .boolean()
    .optional()
    .describe('Include dynamic pricing while retaining mismatched-airport filters.'),
  seat_count: z
    .number()
    .int()
    .min(1)
    .max(9)
    .optional()
    .describe('Number of adult passengers to search for (1-9; default 1).'),
  ...outputControlFields,
});

const maxPages = (max: number, fallback: number) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .optional()
    .describe(
      `Upstream pages to fetch (1-${max}; default ${fallback}). Each page is one Seats.aero API call against the ~1,000/day quota.`
    );

export const PriceCalendarSchema = z.object({
  originAirport: airportList.describe(
    'Origin airport codes, comma-delimited when searching multiple airports.'
  ),
  destinationAirport: airportList.describe(
    'Destination airport codes, comma-delimited when searching multiple airports.'
  ),
  startDate: date.describe('First date of the range, in YYYY-MM-DD format.'),
  endDate: date.describe('Last date of the range, in YYYY-MM-DD format.'),
  cabins: cabinList
    .optional()
    .describe('Cabins to price, comma-delimited. Defaults to economy,business.'),
  sources: sourceList
    .optional()
    .describe('Mileage programs to include. Omit to include every program.'),
  carriers: z
    .string()
    .regex(/^[A-Za-z0-9]{2}(,[A-Za-z0-9]{2})*$/)
    .optional()
    .describe('Two-character carrier codes, comma-delimited (for example, DL,AA).'),
  onlyDirect: z
    .boolean()
    .optional()
    .describe('Only consider dates with a nonstop award available.'),
  maxPages: maxPages(5, 2),
  ...outputControlFields,
});

export const ExploreDestinationsSchema = z
  .object({
    originAirport: airportList.describe(
      'Origin airport codes, comma-delimited. Use every airport the traveller would actually fly from — DCA alone has almost no long-haul partner space, while IAD carries it.'
    ),
    destinations: airportList
      .optional()
      .describe('Explicit destination candidates, comma-delimited. Mutually exclusive with region.'),
    region: z
      .enum(DESTINATION_SET_NAMES)
      .optional()
      .describe(`Named candidate set. One of: ${describeDestinationSets()}`),
    outboundDate: date.describe('Departure date, YYYY-MM-DD.'),
    outboundEndDate: date
      .optional()
      .describe('Latest departure date. Defaults to outboundDate. At most 4 days after it.'),
    returnDate: date
      .optional()
      .describe('Return date. Omit for one-way discovery. Adds one API call.'),
    returnEndDate: date
      .optional()
      .describe('Latest return date. Defaults to returnDate. At most 4 days after it.'),
    cabin: z.enum(CABIN_CLASSES).describe('Cabin to price.'),
    minSeats: z
      .number()
      .int()
      .min(1)
      .max(9)
      .optional()
      .describe('Minimum published seats. Programs that publish none are never filtered out.'),
    sources: sourceList
      .optional()
      .describe('Mileage programs to include. Omit to include every program.'),
    maxDestinations: z
      .number()
      .int()
      .min(1)
      .max(40)
      .optional()
      .describe('Cap on candidates searched (default 25). Anything cut is named in the result.'),
    maxPages: maxPages(2, 1),
    ...outputControlFields,
  })
  .refine((value) => Boolean(value.destinations) !== Boolean(value.region), {
    message: 'Provide exactly one of destinations or region.',
  })
  .refine((value) => withinDays(value.outboundDate, value.outboundEndDate, 4), {
    message: 'outboundEndDate must be on or after outboundDate, and at most 4 days later.',
  })
  .refine((value) => withinDays(value.returnDate, value.returnEndDate, 4), {
    message: 'returnEndDate must be on or after returnDate, and at most 4 days later.',
  });

export const FindItinerariesSchema = z.object({
  originAirport: airportList.describe('Origin airport codes, comma-delimited.'),
  destinationAirport: airportList.describe(
    'Destination airport codes, comma-delimited.'
  ),
  startDate: date.describe('Earliest departure date, in YYYY-MM-DD format.'),
  endDate: date
    .optional()
    .describe('Latest departure date. Defaults to startDate.'),
  cabin: z
    .enum(CABIN_CLASSES)
    .describe('Cabin to rank. Seat counts and mileage are read for this cabin.'),
  departAfter: timeOfDay
    .optional()
    .describe('Earliest local departure time at the origin, HH:MM.'),
  departBefore: timeOfDay
    .optional()
    .describe(
      'Latest local departure time at the origin, HH:MM. When earlier than departAfter the window wraps past midnight.'
    ),
  arriveAfter: timeOfDay
    .optional()
    .describe('Earliest local arrival time at the destination, HH:MM.'),
  arriveBefore: timeOfDay
    .optional()
    .describe('Latest local arrival time at the destination, HH:MM.'),
  maxStops: z
    .number()
    .int()
    .min(0)
    .max(3)
    .optional()
    .describe('Maximum stops. Zero also restricts the upstream query to nonstops.'),
  minSeats: z
    .number()
    .int()
    .min(1)
    .max(9)
    .optional()
    .describe('Minimum remaining award seats required (default 1).'),
  maxDurationMinutes: z
    .number()
    .int()
    .min(60)
    .max(2880)
    .optional()
    .describe('Maximum total trip duration in minutes.'),
  sortBy: z
    .enum(['mileage', 'duration', 'departure'])
    .optional()
    .describe('Ranking order (default mileage).'),
  sources: sourceList.optional().describe('Mileage programs to include.'),
  carriers: z
    .string()
    .regex(/^[A-Za-z0-9]{2}(,[A-Za-z0-9]{2})*$/)
    .optional()
    .describe('Two-character carrier codes, comma-delimited.'),
  maxPages: maxPages(3, 1),
  ...outputControlFields,
});

export const CompareProgramsSchema = z.object({
  originAirport: airportList.describe('Origin airport codes, comma-delimited.'),
  destinationAirport: airportList.describe(
    'Destination airport codes, comma-delimited.'
  ),
  startDate: date.describe('Earliest departure date, in YYYY-MM-DD format.'),
  endDate: date
    .optional()
    .describe('Latest departure date. Defaults to startDate.'),
  cabin: z.enum(CABIN_CLASSES).describe('Cabin to compare.'),
  minSeats: z
    .number()
    .int()
    .min(1)
    .max(9)
    .optional()
    .describe('Minimum remaining award seats required (default 1).'),
  flightNumbers: z
    .string()
    .regex(
      /^[A-Za-z0-9]{2}\d{1,4}(,[A-Za-z0-9]{2}\d{1,4})*$/,
      'Expected comma-delimited flight numbers such as AA1233 or UA930,UA1705'
    )
    .optional()
    .describe('Only compare itineraries built from these flight numbers.'),
  includeSingleProgram: z
    .boolean()
    .optional()
    .describe(
      'Also show flights sold by only one program (default false, which hides them).'
    ),
  sources: sourceList.optional().describe('Mileage programs to include.'),
  maxPages: maxPages(3, 1),
  ...outputControlFields,
});

const amountBasis = z
  .enum(['per_passenger', 'total'])
  .describe('Whether the amount is per passenger or the total for all passengers.');

export const ValueAwardSchema = z.object({
  cashPrice: z
    .number()
    .positive()
    .describe('Cash price of the equivalent revenue ticket.'),
  cashPriceBasis: amountBasis
    .optional()
    .describe('Basis of cashPrice (default per_passenger).'),
  cashCurrency: currencyCode
    .optional()
    .describe('Currency of cashPrice (default USD).'),
  passengers: z
    .number()
    .int()
    .min(1)
    .max(9)
    .optional()
    .describe('Number of passengers the redemption must cover (default 1).'),
  targetCpm: z
    .number()
    .positive()
    .optional()
    .describe(
      'Your baseline valuation in cents per mile (for example 1.4) to compare each award against.'
    ),
  awards: z
    .array(
      z.object({
        label: z
          .string()
          .max(60)
          .optional()
          .describe('Short identifier, for example "alaska J AS6".'),
        source: z
          .enum(SOURCES)
          .optional()
          .describe('Mileage program for this award.'),
        miles: z.number().positive().describe('Mileage cost of the award.'),
        milesBasis: amountBasis
          .optional()
          .describe('Basis of miles (default per_passenger).'),
        taxes: z
          .number()
          .nonnegative()
          .optional()
          .describe('Cash taxes and surcharges for the award (default 0).'),
        taxesBasis: amountBasis
          .optional()
          .describe('Basis of taxes (default per_passenger).'),
        taxesCurrency: currencyCode
          .optional()
          .describe(
            'Currency of taxes. If it differs from cashCurrency the taxes are excluded rather than converted, and the row is flagged.'
          ),
      })
    )
    .min(1)
    .max(20)
    .describe(
      'Candidate awards to value, typically copied from find_itineraries or compare_programs output.'
    ),
});

export type CabinClass = (typeof CABIN_CLASSES)[number];
export type Source = (typeof SOURCES)[number];
