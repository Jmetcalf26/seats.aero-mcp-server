/**
 * Domain projections that turn Seats.aero payloads into compact tables.
 *
 * The raw payloads are large enough to overflow a model context window on a
 * single call, so every renderer here selects a useful field subset, caps the
 * row count, and surfaces the continuation cursor as readable text.
 */

import {
  compactResult,
  dayOffset,
  formatDuration,
  formatMiles,
  formatMoney,
  paginationNote,
  parseLocal,
  renderTable,
  type Column,
  type ToolResult,
} from './format.js';
import {
  asSearchPage,
  asTripList,
  cabinAirlines,
  cabinAvailable,
  cabinDirect,
  cabinMiles,
  cabinSeats,
  cabinTaxes,
  CABIN_LETTER_NAMES,
  CABIN_LETTER_ORDER,
  cabinLetterFor,
  tripAircraft,
  tripArrivesAt,
  tripConnections,
  tripDepartsAt,
  tripFlightNumbers,
  tripMiles,
  tripStops,
  type CabinLetter,
  type SeatsAvailability,
  type SeatsTrip,
} from './seatsTypes.js';

export interface RenderOptions {
  readonly maxRows: number;
}

function routeLabel(availability: SeatsAvailability): string {
  const origin = availability.Route?.OriginAirport ?? '???';
  const destination = availability.Route?.DestinationAirport ?? '???';
  return `${origin}-${destination}`;
}

/** `35.0k/2D` — miles, remaining seats, and D when a nonstop is available. */
function cabinCell(
  availability: SeatsAvailability,
  cabin: CabinLetter
): string {
  if (!cabinAvailable(availability, cabin)) {
    return '-';
  }

  const miles = formatMiles(cabinMiles(availability, cabin));
  const seats = cabinSeats(availability, cabin);
  const seatPart = seats && seats > 0 ? `/${seats}` : '';
  const directPart = cabinDirect(availability, cabin) ? 'D' : '';

  return `${miles}${seatPart}${directPart}`;
}

export function renderAvailabilitySearch(
  payload: unknown,
  options: RenderOptions & { label: string; toolName: string }
): ToolResult {
  const page = asSearchPage(payload);
  const all = page.data ?? [];
  const rows = all.slice(0, options.maxRows);

  const cabins = CABIN_LETTER_ORDER.filter((cabin) =>
    rows.some((row) => cabinAvailable(row, cabin))
  );

  const columns: Column<SeatsAvailability>[] = [
    { header: 'DATE', value: (row) => row.Date ?? '-' },
    { header: 'ROUTE', value: routeLabel },
    { header: 'PROGRAM', value: (row) => row.Source ?? '-' },
    ...cabins.map((cabin) => ({
      header: cabin,
      value: (row: SeatsAvailability) => cabinCell(row, cabin),
    })),
    {
      header: 'TAXES',
      align: 'right' as const,
      value: (row) => {
        const cabin = cabins.find((candidate) => cabinAvailable(row, candidate));
        return cabin
          ? formatMoney(cabinTaxes(row, cabin), row.TaxesCurrency)
          : '-';
      },
    },
    {
      header: 'CARRIERS',
      value: (row) => {
        const codes = new Set(
          cabins.flatMap((cabin) => cabinAirlines(row, cabin))
        );
        return codes.size > 0 ? [...codes].join(',') : '-';
      },
    },
    { header: 'ID', value: (row) => row.ID ?? '-' },
  ];

  const legend = cabins
    .map((cabin) => `${cabin}=${CABIN_LETTER_NAMES[cabin]}`)
    .join(', ');

  return compactResult({
    label: options.label,
    body: renderTable(rows, columns),
    shown: rows.length,
    total: page.count ?? all.length,
    unit: 'availability records',
    headerNotes: [
      `Cabin cells are miles/seats, D = nonstop available, - = cabin unavailable. ${legend}.`,
      'TAXES is for the cheapest listed cabin and is charged in the currency shown.',
    ],
    footerNotes: [
      paginationNote(options.toolName, page),
      'Next: get_trips <ID> for flight-level detail, or find_itineraries to filter by departure time.',
      'Pass raw: true for the full Seats.aero JSON.',
    ],
  });
}

function tripColumns(includeDate: boolean): Column<SeatsTrip>[] {
  const departure = (trip: SeatsTrip) => parseLocal(tripDepartsAt(trip));
  const arrival = (trip: SeatsTrip) => parseLocal(tripArrivesAt(trip));

  const columns: Column<SeatsTrip>[] = [
    { header: '#', align: 'right', value: (_trip, index) => String(index + 1) },
  ];

  if (includeDate) {
    columns.push({
      header: 'DATE',
      value: (trip) => departure(trip)?.date ?? '-',
    });
  }

  columns.push(
    { header: 'DEPART', value: (trip) => departure(trip)?.time ?? '-' },
    {
      header: 'ARRIVE',
      value: (trip) => {
        const from = departure(trip);
        const to = arrival(trip);
        if (!to) {
          return '-';
        }
        const offset = from ? dayOffset(from.date, to.date) : 0;
        return offset > 0 ? `+${offset} ${to.time}` : to.time;
      },
    },
    {
      header: 'DUR',
      align: 'right',
      value: (trip) => formatDuration(trip.TotalDuration),
    },
    {
      header: 'STOPS',
      value: (trip) => {
        const stops = tripStops(trip);
        if (stops === 0) {
          return '0';
        }
        const connections = tripConnections(trip);
        return connections.length > 0
          ? `${stops} ${connections.join(',')}`
          : String(stops);
      },
    },
    { header: 'FLIGHTS', value: (trip) => tripFlightNumbers(trip).join(',') || '-' },
    { header: 'AIRCRAFT', value: (trip) => tripAircraft(trip).join(',') || '-' },
    {
      header: 'CABIN',
      value: (trip) =>
        (trip.Cabin && cabinLetterFor(trip.Cabin)) ?? trip.Cabin ?? '-',
    },
    {
      header: 'MILES',
      align: 'right',
      value: (trip) => formatMiles(tripMiles(trip)),
    },
    {
      header: 'TAXES',
      align: 'right',
      value: (trip) => formatMoney(trip.TotalTaxes, trip.TaxesCurrency),
    },
    {
      // 0 upstream means the program does not publish counts, not zero seats.
      header: 'SEATS',
      align: 'right',
      value: (trip) =>
        trip.RemainingSeats && trip.RemainingSeats > 0
          ? String(trip.RemainingSeats)
          : '?',
    }
  );

  return columns;
}

function sortTrips(trips: readonly SeatsTrip[]): SeatsTrip[] {
  return [...trips].sort((a, b) => {
    const milesA = tripMiles(a) ?? Number.POSITIVE_INFINITY;
    const milesB = tripMiles(b) ?? Number.POSITIVE_INFINITY;
    if (milesA !== milesB) {
      return milesA - milesB;
    }
    return (
      (a.TotalDuration ?? Number.POSITIVE_INFINITY) -
      (b.TotalDuration ?? Number.POSITIVE_INFINITY)
    );
  });
}

const LOCAL_TIME_NOTE =
  'All times are LOCAL to the airport shown (+1 = next day). Sorted by mileage, then duration.';

export function renderTripsResponse(
  payload: unknown,
  options: RenderOptions & { availabilityId: string }
): ToolResult {
  const all = sortTrips(asTripList(payload));
  const rows = all.slice(0, options.maxRows);
  const multipleDates =
    new Set(rows.map((trip) => parseLocal(tripDepartsAt(trip))?.date)).size > 1;

  return compactResult({
    label: `Trips for availability ${options.availabilityId}`,
    body: renderTable(rows, tripColumns(multipleDates)),
    shown: rows.length,
    total: all.length,
    unit: 'trips',
    headerNotes: [LOCAL_TIME_NOTE],
    footerNotes: [
      'Booking links, coordinates, and per-segment fare classes are omitted — pass raw: true for the full response.',
    ],
  });
}

export function renderLiveSearch(
  payload: unknown,
  options: RenderOptions & { label: string }
): ToolResult {
  const all = sortTrips(asTripList(payload));
  const rows = all.slice(0, options.maxRows);

  return compactResult({
    label: options.label,
    body: renderTable(rows, tripColumns(false)),
    shown: rows.length,
    total: all.length,
    unit: 'live results',
    headerNotes: [LOCAL_TIME_NOTE],
    footerNotes: [
      'Live-search IDs are not usable with get_trips. Pass raw: true for the full response.',
    ],
  });
}

interface RouteRecord {
  OriginAirport?: string;
  DestinationAirport?: string;
  OriginRegion?: string;
  DestinationRegion?: string;
  Distance?: number;
  NumDaysOut?: number;
  [key: string]: unknown;
}

export function renderRoutes(
  payload: unknown,
  options: RenderOptions & { source: string }
): ToolResult {
  const all: RouteRecord[] = Array.isArray(payload)
    ? (payload as RouteRecord[])
    : Array.isArray((payload as { data?: unknown })?.data)
      ? ((payload as { data: RouteRecord[] }).data)
      : [];

  // The routes endpoint is absent from the published docs, so its shape is not
  // guaranteed. Fall back to bounded raw JSON rather than rendering nonsense.
  if (all.length === 0) {
    return compactResult({
      label: `Routes for ${options.source}`,
      body: JSON.stringify(payload).slice(0, 2000),
      shown: 0,
      unit: 'routes',
      headerNotes: [
        'Response was not a recognisable route list; showing a bounded excerpt instead.',
      ],
      footerNotes: ['Pass raw: true for the full response.'],
    });
  }

  const rows = all.slice(0, options.maxRows);
  const pairs = new Map<string, number>();
  for (const route of all) {
    const key = `${route.OriginRegion ?? '?'} -> ${route.DestinationRegion ?? '?'}`;
    pairs.set(key, (pairs.get(key) ?? 0) + 1);
  }

  const summary = [...pairs.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([pair, count]) => `${pair} (${count})`)
    .join(', ');

  return compactResult({
    label: `Routes tracked by ${options.source}`,
    body: renderTable(rows, [
      { header: 'ORIGIN', value: (row) => row.OriginAirport ?? '-' },
      { header: 'DEST', value: (row) => row.DestinationAirport ?? '-' },
      { header: 'ORIGIN REGION', value: (row) => row.OriginRegion ?? '-' },
      { header: 'DEST REGION', value: (row) => row.DestinationRegion ?? '-' },
      {
        header: 'DISTANCE',
        align: 'right',
        value: (row) => (row.Distance === undefined ? '-' : String(row.Distance)),
      },
    ]),
    shown: rows.length,
    total: all.length,
    unit: 'routes',
    footerNotes: [
      summary ? `Region pairs covered: ${summary}.` : undefined,
      'Raise maxRows to see more, or pass raw: true for the full list.',
    ],
  });
}
