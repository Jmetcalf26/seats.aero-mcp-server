import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { compareProgramsTool } from '../build/tools/analysis/comparePrograms.js';
import { exploreDestinationsTool } from '../build/tools/analysis/exploreDestinations.js';
import { findItinerariesTool } from '../build/tools/analysis/findItineraries.js';
import { priceCalendarTool } from '../build/tools/analysis/priceCalendar.js';
import { valueAwardTool } from '../build/tools/analysis/valueAward.js';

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

function availability(overrides) {
  return {
    Route: { OriginAirport: 'LAX', DestinationAirport: 'DCA' },
    TaxesCurrency: 'USD',
    ...overrides,
  };
}

/** Matches the real non-minified inline trip shape returned with include_trips=true. */
function inlineTrip(overrides) {
  return {
    OriginAirport: 'LAX',
    DestinationAirport: 'DCA',
    TaxesCurrency: 'USD',
    TotalTaxes: 560,
    ...overrides,
  };
}

test('price calendar threads the cursor, dedupes by ID, and picks the cheapest per date', async () => {
  process.env.SEATS_API_KEY = 'test-key';
  const requests = [];

  globalThis.fetch = async (input) => {
    requests.push(new URL(input));

    if (requests.length === 1) {
      return mockJsonResponse({
        data: [
          availability({
            ID: 'a1',
            Source: 'american',
            Date: '2026-11-22',
            YAvailable: true,
            YMileageCostRaw: 23000,
          }),
          availability({
            ID: 'a2',
            Source: 'alaska',
            Date: '2026-11-22',
            YAvailable: true,
            YMileageCostRaw: 17500,
          }),
        ],
        hasMore: true,
        cursor: 555,
      });
    }

    return mockJsonResponse({
      data: [
        // Duplicate of page 1 — the docs warn pages can repeat records.
        availability({
          ID: 'a1',
          Source: 'american',
          Date: '2026-11-22',
          YAvailable: true,
          YMileageCostRaw: 23000,
        }),
        availability({
          ID: 'a3',
          Source: 'american',
          Date: '2026-11-23',
          YAvailable: true,
          YMileageCostRaw: 10000,
        }),
      ],
      hasMore: false,
    });
  };

  const result = await priceCalendarTool({
    originAirport: 'LAX',
    destinationAirport: 'DCA',
    startDate: '2026-11-22',
    endDate: '2026-11-23',
    cabins: 'economy',
  });
  const text = result.content[0].text;

  assert.equal(requests.length, 2);
  assert.equal(requests[1].searchParams.get('cursor'), '555');
  // include_trips is off for the calendar; minify_trips must never be set.
  assert.equal(requests[0].searchParams.get('include_trips'), 'false');
  assert.equal(requests[0].searchParams.has('minify_trips'), false);

  assert.match(text, /1 duplicates dropped/);
  assert.match(text, /Showing 2 dates/);
  assert.match(text, /4 availability records scanned across 2 API calls/);
  assert.match(text, /17\.5k alaska/);
  assert.match(text, /Cheapest: economy 10\.0k on 2026-11-23 \(american\)/);
});

test('price calendar honours maxPages', async () => {
  process.env.SEATS_API_KEY = 'test-key';
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return mockJsonResponse({
      data: [
        availability({
          ID: `a${calls}`,
          Source: 'american',
          Date: '2026-11-22',
          YAvailable: true,
          YMileageCostRaw: 23000,
        }),
      ],
      hasMore: true,
      cursor: 999,
    });
  };

  await priceCalendarTool({
    originAirport: 'LAX',
    destinationAirport: 'DCA',
    startDate: '2026-11-22',
    endDate: '2026-11-22',
    maxPages: 1,
  });

  assert.equal(calls, 1);
});

const itineraryPayload = {
  data: [
    availability({
      ID: 'avail-1',
      Source: 'american',
      Date: '2026-11-22',
      YAvailable: true,
      YMileageCostRaw: 10000,
      AvailabilityTrips: [
        inlineTrip({
          ID: 't-pit',
          Cabin: 'economy',
          MileageCost: 11500,
          RemainingSeats: 4,
          Stops: 1,
          Connections: ['PIT'],
          FlightNumbers: 'AA814, AA4358',
          Aircraft: ['738', 'E75'],
          Carriers: 'AA,AA',
          TotalDuration: 422,
          DepartsAt: '2026-11-22T09:02:00Z',
          ArrivesAt: '2026-11-22T19:04:00Z',
          Source: 'american',
        }),
        inlineTrip({
          ID: 't-nonstop',
          Cabin: 'economy',
          MileageCost: 23000,
          RemainingSeats: 1,
          Stops: 0,
          Connections: [],
          FlightNumbers: 'AA1233',
          Aircraft: ['7M8'],
          Carriers: 'AA',
          TotalDuration: 293,
          DepartsAt: '2026-11-22T12:42:00Z',
          ArrivesAt: '2026-11-22T20:35:00Z',
          Source: 'american',
        }),
        inlineTrip({
          ID: 't-redeye',
          Cabin: 'economy',
          MileageCost: 10000,
          RemainingSeats: 9,
          Stops: 1,
          Connections: ['RDU'],
          FlightNumbers: 'AA3042, AA1336',
          Aircraft: ['321', '319'],
          Carriers: 'AA,AA',
          TotalDuration: 413,
          DepartsAt: '2026-11-22T21:15:00Z',
          ArrivesAt: '2026-11-23T07:08:00Z',
          Source: 'american',
        }),
      ],
    }),
  ],
  hasMore: false,
};

test('find itineraries filters by departure window, seats, and stops', async () => {
  process.env.SEATS_API_KEY = 'test-key';
  let request;
  globalThis.fetch = async (input) => {
    request = new URL(input);
    return mockJsonResponse(itineraryPayload);
  };

  const result = await findItinerariesTool({
    originAirport: 'LAX',
    destinationAirport: 'DCA',
    startDate: '2026-11-22',
    cabin: 'economy',
    departAfter: '09:00',
    departBefore: '13:00',
    minSeats: 2,
  });
  const text = result.content[0].text;

  // Trips must arrive inline, and minify_trips would strip the fields we filter on.
  assert.equal(request.searchParams.get('include_trips'), 'true');
  assert.equal(request.searchParams.has('minify_trips'), false);

  assert.match(text, /Showing 1 matching itineraries/);
  assert.match(text, /AA814,AA4358/);
  assert.match(text, /1 PIT/);
  assert.match(text, /09:02/);
  // Excluded: only 1 seat left.
  assert.doesNotMatch(text, /AA1233/);
  // Excluded: departs 21:15, outside the window.
  assert.doesNotMatch(text, /AA3042/);
});

test('find itineraries re-ranks by duration and marks next-day arrivals', async () => {
  process.env.SEATS_API_KEY = 'test-key';
  globalThis.fetch = async () => mockJsonResponse(itineraryPayload);

  const byMileage = await findItinerariesTool({
    originAirport: 'LAX',
    destinationAirport: 'DCA',
    startDate: '2026-11-22',
    cabin: 'economy',
  });
  const byDuration = await findItinerariesTool({
    originAirport: 'LAX',
    destinationAirport: 'DCA',
    startDate: '2026-11-22',
    cabin: 'economy',
    sortBy: 'duration',
  });

  // Table rows begin with the right-aligned rank followed by the date column.
  const firstFlight = (text) =>
    text.split('\n').find((line) => /^\s*1\s+2026-11-22\s/.test(line));

  // Cheapest is the 10.0k red-eye; shortest is the 293-minute nonstop.
  assert.match(firstFlight(byMileage.content[0].text), /AA3042,AA1336/);
  assert.match(firstFlight(byDuration.content[0].text), /AA1233/);
  // The red-eye lands the next day.
  assert.match(byMileage.content[0].text, /\+1 07:08/);
});

test('minSeats keeps programs that do not publish seat counts', async () => {
  process.env.SEATS_API_KEY = 'test-key';
  globalThis.fetch = async () =>
    mockJsonResponse({
      data: [
        availability({
          ID: 'avail-aa',
          Source: 'american',
          Date: '2026-11-22',
          AvailabilityTrips: [
            // American reports 0 rather than publishing a count.
            inlineTrip({
              Cabin: 'economy',
              MileageCost: 11500,
              RemainingSeats: 0,
              Stops: 1,
              Connections: ['PIT'],
              FlightNumbers: 'AA814, AA4358',
              Carriers: 'AA,AA',
              TotalDuration: 422,
              DepartsAt: '2026-11-22T09:02:00Z',
              ArrivesAt: '2026-11-22T19:04:00Z',
              Source: 'american',
            }),
            // A genuine single-seat result must still be filtered out.
            inlineTrip({
              Cabin: 'economy',
              MileageCost: 9000,
              RemainingSeats: 1,
              Stops: 0,
              Connections: [],
              FlightNumbers: 'AA999',
              Carriers: 'AA',
              TotalDuration: 300,
              DepartsAt: '2026-11-22T10:00:00Z',
              ArrivesAt: '2026-11-22T18:00:00Z',
              Source: 'american',
            }),
          ],
        }),
      ],
      hasMore: false,
    });

  const result = await findItinerariesTool({
    originAirport: 'LAX',
    destinationAirport: 'DCA',
    startDate: '2026-11-22',
    cabin: 'economy',
    minSeats: 2,
  });
  const text = result.content[0].text;

  assert.match(text, /AA814,AA4358/);
  assert.match(text, /\?/);
  assert.doesNotMatch(text, /AA999/);
  assert.match(text, /does not publish seat counts/);
});

test('compare programs groups identical flights and hides single-program ones', async () => {
  process.env.SEATS_API_KEY = 'test-key';
  globalThis.fetch = async () =>
    mockJsonResponse({
      data: [
        availability({
          ID: 'avail-aa',
          Source: 'american',
          Date: '2026-11-22',
          AvailabilityTrips: [
            inlineTrip({
              Cabin: 'economy',
              MileageCost: 12000,
              RemainingSeats: 9,
              Stops: 1,
              Connections: ['BNA'],
              FlightNumbers: 'AA3241, AA4686',
              Carriers: 'AA,AA',
              TotalDuration: 507,
              DepartsAt: '2026-11-22T10:56:00Z',
              ArrivesAt: '2026-11-22T22:23:00Z',
              Source: 'american',
            }),
            inlineTrip({
              Cabin: 'economy',
              MileageCost: 23000,
              RemainingSeats: 5,
              Stops: 0,
              Connections: [],
              FlightNumbers: 'AA1233',
              Carriers: 'AA',
              TotalDuration: 293,
              DepartsAt: '2026-11-22T12:42:00Z',
              ArrivesAt: '2026-11-22T20:35:00Z',
              Source: 'american',
            }),
          ],
        }),
        availability({
          ID: 'avail-as',
          Source: 'alaska',
          Date: '2026-11-22',
          AvailabilityTrips: [
            inlineTrip({
              Cabin: 'economy',
              MileageCost: 17500,
              RemainingSeats: 9,
              Stops: 1,
              Connections: ['BNA'],
              FlightNumbers: 'AA3241, AA4686',
              Carriers: 'AA,AA',
              TotalDuration: 507,
              DepartsAt: '2026-11-22T10:56:00Z',
              ArrivesAt: '2026-11-22T22:23:00Z',
              Source: 'alaska',
            }),
          ],
        }),
      ],
      hasMore: false,
    });

  const hidden = await compareProgramsTool({
    originAirport: 'LAX',
    destinationAirport: 'DCA',
    startDate: '2026-11-22',
    cabin: 'economy',
  });
  const text = hidden.content[0].text;

  assert.match(text, /Showing 1 flights bookable via 2\+ programs/);
  assert.match(text, /AA3241>AA4686/);
  assert.match(text, /american\s+12\.0k/);
  assert.match(text, /alaska\s+17\.5k/);
  assert.match(text, /cheapest/);
  // 17500 vs 12000 is a 46% premium.
  assert.match(text, /\+46%/);
  // The AA-only nonstop is hidden by default.
  assert.doesNotMatch(text, /AA1233/);

  const shownAll = await compareProgramsTool({
    originAirport: 'LAX',
    destinationAirport: 'DCA',
    startDate: '2026-11-22',
    cabin: 'economy',
    includeSingleProgram: true,
  });
  assert.match(shownAll.content[0].text, /AA1233/);
});

test('value award computes cents per mile without any network call', async () => {
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return mockJsonResponse({});
  };

  const result = await valueAwardTool({
    cashPrice: 218,
    passengers: 2,
    targetCpm: 1.5,
    awards: [
      { label: 'AA PIT connection', miles: 11500, taxes: 5.6 },
      { label: 'AS 6 nonstop', miles: 37500, taxes: 5.6 },
    ],
  });
  const text = result.content[0].text;

  assert.equal(called, false);
  // (436 - 11.20) * 100 / 23000 = 1.85c
  assert.match(text, /1\.85c/);
  // (436 - 11.20) * 100 / 75000 = 0.57c
  assert.match(text, /0\.57c/);
  assert.match(text, /USD 436\.00 total cash/);
  assert.match(text, /Best value: AA PIT connection/);
  assert.match(text, /\+0\.35c/);
});

test('value award flags currency mismatches instead of converting them', async () => {
  const result = await valueAwardTool({
    cashPrice: 1000,
    cashCurrency: 'USD',
    passengers: 1,
    awards: [
      { label: 'aeroplan J', miles: 70000, taxes: 210, taxesCurrency: 'GBP' },
      { label: 'united J', miles: 88000, taxes: 5.6, taxesCurrency: 'USD' },
    ],
  });
  const text = result.content[0].text;

  assert.match(text, /aeroplan J \(\*\)/);
  assert.match(text, /No exchange rate is applied/);
  // Mismatched taxes are excluded: 1000 * 100 / 70000 = 1.43c
  assert.match(text, /1\.43c/);
  // Matching currency is subtracted normally: (1000 - 5.60) * 100 / 88000 = 1.13c
  assert.match(text, /1\.13c/);
});

test('find itineraries attributes every row to its own route, not to the query', async () => {
  // The regression test for the fabrication incident: a multi-destination
  // search rendered rows with no route, so the only route text on screen was
  // the query header naming every destination at once. A reader could not tell
  // which city a row belonged to, and filled the gap by inventing one.
  process.env.SEATS_API_KEY = 'test-key';

  globalThis.fetch = async () =>
    mockJsonResponse({
      data: [
        availability({
          ID: 'm1',
          Route: { OriginAirport: 'DCA', DestinationAirport: 'MCO' },
          Date: '2026-11-06',
          YAvailable: true,
          YMileageCostRaw: 8500,
          YRemainingSeats: 4,
          Source: 'american',
          AvailabilityTrips: [
            inlineTrip({
              ID: 't1',
              OriginAirport: 'DCA',
              DestinationAirport: 'MCO',
              Cabin: 'economy',
              MileageCost: 8500,
              RemainingSeats: 4,
              Stops: 0,
              FlightNumbers: 'AA100',
              TotalDuration: 145,
              DepartsAt: '2026-11-06T08:00:00Z',
              ArrivesAt: '2026-11-06T10:25:00Z',
              Source: 'american',
            }),
          ],
        }),
        availability({
          ID: 'm2',
          Route: { OriginAirport: 'DCA', DestinationAirport: 'MIA' },
          Date: '2026-11-06',
          YAvailable: true,
          YMileageCostRaw: 9500,
          YRemainingSeats: 2,
          Source: 'american',
          AvailabilityTrips: [
            inlineTrip({
              ID: 't2',
              OriginAirport: 'DCA',
              DestinationAirport: 'MIA',
              Cabin: 'economy',
              MileageCost: 9500,
              RemainingSeats: 2,
              Stops: 0,
              FlightNumbers: 'AA200',
              TotalDuration: 175,
              DepartsAt: '2026-11-06T09:00:00Z',
              ArrivesAt: '2026-11-06T11:55:00Z',
              Source: 'american',
            }),
          ],
        }),
        // An endpoint upstream could not supply. It must never be silently
        // attributed to whichever destination happens to be nearby.
        availability({
          ID: 'm3',
          Route: undefined,
          Date: '2026-11-06',
          YAvailable: true,
          YMileageCostRaw: 7000,
          Source: 'alaska',
          AvailabilityTrips: [
            inlineTrip({
              ID: 't3',
              OriginAirport: undefined,
              DestinationAirport: undefined,
              Cabin: 'economy',
              MileageCost: 7000,
              RemainingSeats: 5,
              Stops: 0,
              FlightNumbers: 'AS300',
              TotalDuration: 150,
              Source: 'alaska',
            }),
          ],
        }),
      ],
      hasMore: false,
    });

  const result = await findItinerariesTool({
    originAirport: 'DCA',
    destinationAirport: 'MCO,MIA',
    startDate: '2026-11-06',
    cabin: 'economy',
  });
  const text = result.content[0].text;

  assert.match(text, /ROUTE/);
  assert.match(text, /DCA-MCO/);
  assert.match(text, /DCA-MIA/);
  // Unresolvable endpoints are shown as unknown rather than left blank, which
  // is what a reader silently fills in from the header.
  assert.match(text, /\?\?\?-\?\?\?/);
});

test('explore destinations searches both directions with the orientation swapped', async () => {
  process.env.SEATS_API_KEY = 'test-key';
  const requests = [];

  globalThis.fetch = async (input) => {
    const url = new URL(input);
    requests.push(url);

    // Outbound leg.
    if (requests.length === 1) {
      return mockJsonResponse({
        data: [
          availability({
            ID: 'o1',
            Route: { OriginAirport: 'DCA', DestinationAirport: 'MCO' },
            Date: '2026-11-06',
            YAvailable: true,
            YMileageCostRaw: 8500,
            YDirectMileageCostRaw: 8500,
            YDirect: true,
            YRemainingSeats: 4,
            YTotalTaxes: 560,
            Source: 'american',
          }),
        ],
        hasMore: false,
      });
    }

    // Return leg.
    return mockJsonResponse({
      data: [
        availability({
          ID: 'i1',
          Route: { OriginAirport: 'MCO', DestinationAirport: 'DCA' },
          Date: '2026-11-08',
          YAvailable: true,
          YMileageCostRaw: 9500,
          YRemainingSeats: 2,
          YTotalTaxes: 560,
          Source: 'american',
        }),
      ],
      hasMore: false,
    });
  };

  const result = await exploreDestinationsTool({
    originAirport: 'DCA',
    destinations: 'MCO,MIA',
    outboundDate: '2026-11-06',
    returnDate: '2026-11-08',
    cabin: 'economy',
  });
  const text = result.content[0].text;

  // A round trip costs exactly two calls, whatever the date range.
  assert.equal(requests.length, 2);
  assert.equal(requests[0].searchParams.get('origin_airport'), 'DCA');
  assert.equal(requests[0].searchParams.get('destination_airport'), 'MCO,MIA');
  assert.equal(requests[0].searchParams.get('start_date'), '2026-11-06');
  // Orientation swapped, and the return has its own date.
  assert.equal(requests[1].searchParams.get('origin_airport'), 'MCO,MIA');
  assert.equal(requests[1].searchParams.get('destination_airport'), 'DCA');
  assert.equal(requests[1].searchParams.get('start_date'), '2026-11-08');
  // Availability level, deliberately: the result then physically contains no
  // flight numbers and no times, so there is nothing to copy into a fake one.
  assert.equal(requests[0].searchParams.get('include_trips'), 'false');

  assert.match(text, /DEST/);
  assert.match(text, /MCO/);
  // 8,500 out + 9,500 back, both American, so mixed and same-program agree.
  assert.match(text, /18\.0k/);
  // The guardrail that makes fabrication hard: nothing here to copy.
  assert.doesNotMatch(text, /FLIGHTS/);
  assert.match(text, /NO flight numbers/);
  // MIA had no space and the scan finished, so it is a real negative.
  assert.match(text, /real negative: MIA/);
  assert.match(text, /not the cheapest destination from DCA overall/);
});

test('explore destinations one-way costs a single call and omits round-trip columns', async () => {
  process.env.SEATS_API_KEY = 'test-key';
  const requests = [];

  globalThis.fetch = async (input) => {
    requests.push(new URL(input));
    return mockJsonResponse({
      data: [
        availability({
          ID: 'o1',
          Route: { OriginAirport: 'DCA', DestinationAirport: 'MCO' },
          Date: '2026-11-06',
          YAvailable: true,
          YMileageCostRaw: 8500,
          Source: 'american',
        }),
      ],
      hasMore: false,
    });
  };

  const result = await exploreDestinationsTool({
    originAirport: 'DCA',
    destinations: 'MCO',
    outboundDate: '2026-11-06',
    cabin: 'economy',
  });
  const text = result.content[0].text;

  assert.equal(requests.length, 1);
  assert.match(text, /MILES/);
  assert.doesNotMatch(text, /RT_SAME_PROGRAM/);
});
