import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { GetBulkAvailSchema, LiveSearchSchema } from '../build/schema.js';
import { getBulkAvailTool } from '../build/tools/flights/getBulkAvail.js';
import { getFlightsTool } from '../build/tools/flights/getFlights.js';
import { getTripsTool } from '../build/tools/flights/getTrips.js';
import { liveSearchTool } from '../build/tools/flights/liveSearch.js';

const originalFetch = globalThis.fetch;
const originalApiKey = process.env.SEATS_API_KEY;

afterEach(() => {
  globalThis.fetch = originalFetch;

  if (originalApiKey === undefined) {
    delete process.env.SEATS_API_KEY;
  } else {
    process.env.SEATS_API_KEY = originalApiKey;
  }
});

function mockJsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('cached search uses documented parameters and defaults', async () => {
  process.env.SEATS_API_KEY = 'test-key';
  let request;
  globalThis.fetch = async (...args) => {
    request = args;
    return mockJsonResponse({ data: [] });
  };

  const result = await getFlightsTool({
    originAirport: 'SFO,LAX',
    destinationAirport: 'FRA,LHR',
    departureDate: '2026-10-12',
    cabins: 'economy,business',
    cursor: 123456,
    order_by: 'lowest_mileage',
    include_filtered: true,
  });

  assert.equal(result.isError, undefined);
  const [input, init] = request;
  const url = new URL(input);
  assert.equal(url.pathname, '/partnerapi/search');
  assert.equal(url.searchParams.get('origin_airport'), 'SFO,LAX');
  assert.equal(url.searchParams.get('destination_airport'), 'FRA,LHR');
  assert.equal(url.searchParams.get('start_date'), '2026-10-12');
  assert.equal(url.searchParams.get('end_date'), '2026-10-12');
  assert.equal(url.searchParams.has('departure_date'), false);
  assert.equal(url.searchParams.get('cabins'), 'economy,business');
  assert.equal(url.searchParams.get('cursor'), '123456');
  assert.equal(url.searchParams.get('take'), '100');
  assert.equal(url.searchParams.get('order_by'), 'lowest_mileage');
  assert.equal(url.searchParams.get('include_filtered'), 'true');
  assert.equal(init.headers['Partner-Authorization'], 'test-key');
});

test('bulk availability supports regions, filtered results, and the 100-result default', async () => {
  process.env.SEATS_API_KEY = 'test-key';
  let request;
  globalThis.fetch = async (...args) => {
    request = args;
    return mockJsonResponse({ data: [] });
  };

  await getBulkAvailTool({
    source: 'finnair',
    originRegion: 'North America',
    destinationRegion: 'Europe',
    include_filtered: true,
  });

  const url = new URL(request[0]);
  assert.equal(url.pathname, '/partnerapi/availability');
  assert.equal(url.searchParams.get('source'), 'finnair');
  assert.equal(url.searchParams.get('origin_region'), 'North America');
  assert.equal(url.searchParams.get('destination_region'), 'Europe');
  assert.equal(url.searchParams.get('include_filtered'), 'true');
  assert.equal(url.searchParams.get('take'), '100');
  assert.equal(url.searchParams.get('skip'), '0');
});

test('get trips encodes the availability ID and forwards include_filtered', async () => {
  process.env.SEATS_API_KEY = 'test-key';
  let request;
  globalThis.fetch = async (...args) => {
    request = args;
    return mockJsonResponse({ data: [] });
  };

  await getTripsTool({ id: 'availability/id', include_filtered: true });

  const url = new URL(request[0]);
  assert.equal(url.pathname, '/partnerapi/trips/availability%2Fid');
  assert.equal(url.searchParams.get('include_filtered'), 'true');
});

test('live search sends the documented JSON request body', async () => {
  process.env.SEATS_API_KEY = 'test-key';
  let request;
  globalThis.fetch = async (...args) => {
    request = args;
    return mockJsonResponse({ results: [], success: true });
  };

  await liveSearchTool({
    originAirport: 'SFO',
    destinationAirport: 'LHR',
    departureDate: '2026-11-03',
    source: 'lufthansa',
    show_dynamic_pricing: true,
    seat_count: 2,
  });

  const [input, init] = request;
  const url = new URL(input);
  assert.equal(url.pathname, '/partnerapi/live');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['content-type'], 'application/json');
  assert.deepEqual(JSON.parse(init.body), {
    origin_airport: 'SFO',
    destination_airport: 'LHR',
    departure_date: '2026-11-03',
    source: 'lufthansa',
    disable_filters: false,
    show_dynamic_pricing: true,
    seat_count: 2,
  });
});

test('schemas include current sources and enforce documented live seat counts', () => {
  assert.equal(
    GetBulkAvailSchema.safeParse({ source: 'spirit' }).success,
    true
  );
  assert.equal(
    LiveSearchSchema.safeParse({
      originAirport: 'SFO',
      destinationAirport: 'LHR',
      departureDate: '2026-11-03',
      source: 'aeroplan',
      seat_count: 10,
    }).success,
    false
  );
});

test('missing credentials return an MCP tool error without making a request', async () => {
  delete process.env.SEATS_API_KEY;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return mockJsonResponse({});
  };

  const result = await getTripsTool({ id: 'availability-id' });

  assert.equal(called, false);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /SEATS_API_KEY/);
});

test('Seats.aero HTTP failures are returned as MCP tool errors', async () => {
  process.env.SEATS_API_KEY = 'test-key';
  globalThis.fetch = async () => mockJsonResponse({ error: 'bad request' }, 400);

  const result = await getFlightsTool({
    originAirport: 'SFO',
    destinationAirport: 'LHR',
  });

  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Seats\.aero API \(400\)/);
});

const tripsFixture = {
  data: [
    {
      // Nonstop, and deliberately missing the Connections field entirely.
      ID: 'trip-nonstop',
      AvailabilitySegments: [
        {
          FlightNumber: 'AC85',
          OriginAirport: 'SFO',
          DestinationAirport: 'LHR',
          DepartsAt: '2026-10-01T16:35:00Z',
          ArrivesAt: '2026-10-02T11:05:00Z',
          AircraftName: '789',
          Order: 0,
        },
      ],
      TotalDuration: 630,
      Stops: 0,
      Carriers: 'AC',
      RemainingSeats: 2,
      MileageCost: 70000,
      TotalTaxes: 21000,
      TaxesCurrency: 'GBP',
      Cabin: 'business',
    },
    {
      ID: 'trip-connecting',
      AvailabilitySegments: [
        {
          FlightNumber: 'AC758',
          OriginAirport: 'SFO',
          DestinationAirport: 'YYZ',
          DepartsAt: '2026-10-01T13:20:00Z',
          ArrivesAt: '2026-10-01T21:30:00Z',
          AircraftName: '321',
          Order: 0,
        },
        {
          FlightNumber: 'AC848',
          OriginAirport: 'YYZ',
          DestinationAirport: 'LHR',
          DepartsAt: '2026-10-01T22:40:00Z',
          ArrivesAt: '2026-10-02T12:40:00Z',
          AircraftName: '77W',
          Order: 1,
        },
      ],
      TotalDuration: 860,
      Stops: 1,
      Carriers: 'AC,AC',
      RemainingSeats: 4,
      MileageCost: 70000,
      TotalTaxes: 22000,
      TaxesCurrency: 'GBP',
      Cabin: 'business',
    },
    {
      // No segments at all — must fall back to the Connections string.
      ID: 'trip-no-segments',
      TotalDuration: 950,
      Stops: 1,
      Connections: 'EWR',
      FlightNumbers: 'UA523,UA934',
      Aircraft: ['73J', '764'],
      Carriers: 'UA,UA',
      RemainingSeats: 6,
      MileageCost: 35000,
      TotalTaxes: 560,
      TaxesCurrency: 'USD',
      Cabin: 'economy',
      DepartsAt: '2026-10-01T09:15:00Z',
      ArrivesAt: '2026-10-02T09:05:00Z',
    },
  ],
  booking_links: [{ label: 'Book via Aeroplan', link: 'https://example.test' }],
  carriers: { AC: 'Air Canada', UA: 'United Airlines' },
  origin_coordinates: { Lat: 37.6, Lon: -122.4 },
};

test('get trips renders a compact table instead of the full payload', async () => {
  process.env.SEATS_API_KEY = 'test-key';
  globalThis.fetch = async () => mockJsonResponse(tripsFixture);

  const result = await getTripsTool({ id: 'availability-id' });
  const text = result.content[0].text;

  assert.equal(result.isError, undefined);
  assert.match(text, /Showing 3 trips/);
  assert.match(text, /AC85/);
  assert.match(text, /AC758,AC848/);
  assert.match(text, /UA523,UA934/);
  // Duration formatting, next-day arrival marker, and the segments fallback.
  assert.match(text, /10h30/);
  assert.match(text, /\+1 11:05/);
  assert.match(text, /1 YYZ/);
  assert.match(text, /1 EWR/);
  // Projected away.
  assert.doesNotMatch(text, /booking_links/);
  assert.doesNotMatch(text, /origin_coordinates/);
  assert.ok(text.length < 4000, `expected a compact table, got ${text.length} chars`);
});

test('get trips with raw: true returns the full payload', async () => {
  process.env.SEATS_API_KEY = 'test-key';
  globalThis.fetch = async () => mockJsonResponse(tripsFixture);

  const result = await getTripsTool({ id: 'availability-id', raw: true });
  const text = result.content[0].text;

  assert.match(text, /booking_links/);
  const parsed = JSON.parse(text.slice(text.indexOf('\n\n') + 2));
  assert.equal(parsed.data.length, 3);
});

test('oversized upstream error bodies are truncated', async () => {
  process.env.SEATS_API_KEY = 'test-key';
  const body = `<html>${'x'.repeat(20000)}</html>`;
  globalThis.fetch = async () =>
    new Response(body, { status: 500, headers: { 'content-type': 'text/html' } });

  const result = await getTripsTool({ id: 'availability-id' });

  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /truncated/);
  assert.ok(
    result.content[0].text.length < 1000,
    `expected a bounded error, got ${result.content[0].text.length} chars`
  );
});

test('cached search compacts large pages and surfaces the continuation cursor', async () => {
  process.env.SEATS_API_KEY = 'test-key';
  const data = Array.from({ length: 300 }, (_, index) => ({
    ID: `availability-${index}`,
    RouteID: `route-${index}`,
    Route: {
      OriginAirport: 'SFO',
      DestinationAirport: 'LHR',
      Distance: 5367,
      Source: 'aeroplan',
    },
    Date: '2026-10-01',
    Source: 'aeroplan',
    YAvailable: true,
    YMileageCost: '35000',
    YMileageCostRaw: 35000,
    YRemainingSeats: 2,
    YDirect: true,
    YAirlines: 'AC',
    YTotalTaxes: 21000,
    JAvailable: false,
    TaxesCurrency: 'GBP',
    CreatedAt: '2026-01-01T00:00:00Z',
    UpdatedAt: '2026-08-01T00:00:00Z',
  }));

  globalThis.fetch = async () =>
    mockJsonResponse({ data, count: 300, hasMore: true, cursor: 999 });

  const result = await getFlightsTool({
    originAirport: 'SFO',
    destinationAirport: 'LHR',
  });
  const text = result.content[0].text;

  assert.match(text, /Showing 25 of 300 availability records/);
  assert.match(text, /cursor=999/);
  assert.match(text, /dedupe on ID/);
  assert.match(text, /35\.0k\/2D/);
  // The J column is omitted because no row has business available.
  assert.doesNotMatch(text, /CreatedAt/);
  assert.ok(text.length < 12000, `expected a compact table, got ${text.length} chars`);
});
