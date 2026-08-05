/**
 * Tests for the pure core. Deliberately no fetch mocking anywhere in this
 * file — if a test here needs the network, the extraction is wrong.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  awardFromTrip,
  buildPriceCalendar,
  cellFor,
  compareProgramOffers,
  filterItineraries,
  valueAwards,
} from '../build/core/index.js';

function availability(overrides) {
  return {
    Route: { OriginAirport: 'LAX', DestinationAirport: 'DCA' },
    TaxesCurrency: 'USD',
    ...overrides,
  };
}

function trip(overrides) {
  return {
    availabilityId: 'avail-1',
    source: 'american',
    date: '2026-11-22',
    origin: 'LAX',
    destination: 'DCA',
    cabin: 'Y',
    miles: 10000,
    taxes: 560,
    taxesCurrency: 'USD',
    seats: 4,
    stops: 0,
    connections: [],
    flightNumbers: ['AA1'],
    aircraft: [],
    carriers: ['AA'],
    arriveDayOffset: 0,
    signature: '2026-11-22|AA1',
    ...overrides,
  };
}

// ---------------------------------------------------------------- calendar

const calendarRecords = [
  availability({
    ID: 'a1',
    Source: 'american',
    Date: '2026-11-22',
    YAvailable: true,
    YMileageCostRaw: 23000,
    YRemainingSeats: 0,
    YDirect: true,
    YTotalTaxes: 560,
  }),
  availability({
    ID: 'a2',
    Source: 'alaska',
    Date: '2026-11-22',
    YAvailable: true,
    YMileageCostRaw: 17500,
    YRemainingSeats: 9,
  }),
  availability({
    ID: 'a3',
    Source: 'american',
    Date: '2026-11-23',
    YAvailable: true,
    YMileageCostRaw: 10000,
  }),
];

test('buildPriceCalendar picks the cheapest cell per date, program, and cabin', () => {
  const calendar = buildPriceCalendar(calendarRecords, { cabins: ['Y'] });

  assert.deepEqual(
    calendar.days.map((day) => day.date),
    ['2026-11-22', '2026-11-23']
  );

  const first = calendar.days[0];
  assert.equal(cellFor(first, 'alaska', 'Y').miles, 17500);
  assert.equal(cellFor(first, 'american', 'Y').miles, 23000);
  assert.equal(first.best.Y.source, 'alaska');
  assert.equal(cellFor(first, 'delta', 'Y'), undefined);

  assert.deepEqual(
    { miles: calendar.cheapest.Y.miles, date: calendar.cheapest.Y.date },
    { miles: 10000, date: '2026-11-23' }
  );
  // Median over every priced (record, cabin) pair: 10000, 17500, 23000.
  assert.equal(calendar.median.Y, 17500);
});

test('buildPriceCalendar ranks programs by date coverage and carries cell detail', () => {
  const calendar = buildPriceCalendar(calendarRecords, { cabins: ['Y'] });

  assert.deepEqual(calendar.programs, [
    { source: 'american', days: 2 },
    { source: 'alaska', days: 1 },
  ]);

  // Seats of 0 upstream mean "not published", so they must not surface as 0.
  assert.equal(cellFor(calendar.days[0], 'american', 'Y').seats, undefined);
  assert.equal(cellFor(calendar.days[0], 'alaska', 'Y').seats, 9);
  assert.equal(cellFor(calendar.days[0], 'american', 'Y').direct, true);
  assert.equal(cellFor(calendar.days[0], 'american', 'Y').taxes, 560);
});

test('buildPriceCalendar survives a JSON round trip', () => {
  const calendar = buildPriceCalendar(calendarRecords, { cabins: ['Y'] });
  const revived = JSON.parse(JSON.stringify(calendar));

  // A Map would silently serialise to {} here; arrays are why cells is a list.
  assert.equal(revived.days[0].cells.length, 2);
  assert.equal(revived.days[0].best.Y.source, 'alaska');
});

test('buildPriceCalendar returns empty structures for no records', () => {
  const calendar = buildPriceCalendar([], { cabins: ['Y', 'J'] });
  assert.deepEqual(calendar.days, []);
  assert.deepEqual(calendar.programs, []);
  assert.deepEqual(calendar.cheapest, {});
  assert.deepEqual(calendar.median, {});
});

// -------------------------------------------------------------- itineraries

const itineraryTrips = [
  trip({
    flightNumbers: ['AA814', 'AA4358'],
    miles: 11500,
    seats: 0, // American does not publish counts
    stops: 1,
    connections: ['PIT'],
    departMinutes: 542, // 09:02
    arriveMinutes: 1144, // 19:04
    durationMinutes: 422,
  }),
  trip({
    flightNumbers: ['AA1233'],
    miles: 23000,
    seats: 1,
    departMinutes: 762, // 12:42
    arriveMinutes: 1235,
    durationMinutes: 293,
  }),
  trip({
    flightNumbers: ['AA3042', 'AA1336'],
    miles: 10000,
    seats: 9,
    stops: 1,
    connections: ['RDU'],
    departMinutes: 1275, // 21:15
    arriveMinutes: 428,
    arriveDayOffset: 1,
    durationMinutes: 413,
  }),
  trip({ cabin: 'J', flightNumbers: ['AA9999'], miles: 5000, seats: 9 }),
];

test('filterItineraries applies the departure window and ignores other cabins', () => {
  const { matches, considered } = filterItineraries(itineraryTrips, {
    cabin: 'Y',
    departAfter: '09:00',
    departBefore: '13:00',
  });

  assert.equal(considered, 4);
  assert.deepEqual(
    matches.map((match) => match.flightNumbers.join(',')),
    ['AA814,AA4358', 'AA1233']
  );
});

test('filterItineraries treats a zero seat count as unreported, not as zero seats', () => {
  const { matches } = filterItineraries(itineraryTrips, {
    cabin: 'Y',
    minSeats: 2,
  });

  const flights = matches.map((match) => match.flightNumbers.join(','));
  // Kept: American publishes no count. Dropped: a genuine single seat.
  assert.ok(flights.includes('AA814,AA4358'));
  assert.ok(!flights.includes('AA1233'));
});

test('filterItineraries honours every sort order', () => {
  const first = (sortBy) =>
    filterItineraries(itineraryTrips, { cabin: 'Y', sortBy })
      .matches[0].flightNumbers.join(',');

  assert.equal(first('mileage'), 'AA3042,AA1336');
  assert.equal(first('duration'), 'AA1233');
  assert.equal(first('departure'), 'AA814,AA4358');
});

test('filterItineraries applies stop and duration ceilings', () => {
  assert.deepEqual(
    filterItineraries(itineraryTrips, { cabin: 'Y', maxStops: 0 }).matches.map(
      (m) => m.flightNumbers.join(',')
    ),
    ['AA1233']
  );
  assert.deepEqual(
    filterItineraries(itineraryTrips, {
      cabin: 'Y',
      maxDurationMinutes: 300,
    }).matches.map((m) => m.flightNumbers.join(',')),
    ['AA1233']
  );
});

test('filterItineraries supports a window that wraps past midnight', () => {
  const { matches } = filterItineraries(itineraryTrips, {
    cabin: 'Y',
    departAfter: '21:00',
    departBefore: '06:00',
  });

  assert.deepEqual(
    matches.map((m) => m.flightNumbers.join(',')),
    ['AA3042,AA1336']
  );
});

// ----------------------------------------------------------- comparePrograms

const comparisonTrips = [
  trip({
    source: 'american',
    miles: 12000,
    flightNumbers: ['AA3241', 'AA4686'],
    signature: '2026-11-22|AA3241>AA4686',
    seats: 0,
  }),
  trip({
    source: 'alaska',
    miles: 17500,
    flightNumbers: ['AA3241', 'AA4686'],
    signature: '2026-11-22|AA3241>AA4686',
    seats: 9,
  }),
  trip({
    source: 'american',
    miles: 23000,
    flightNumbers: ['AA1233'],
    signature: '2026-11-22|AA1233',
    seats: 5,
  }),
];

test('compareProgramOffers groups one flight across programs and computes the premium', () => {
  const result = compareProgramOffers(comparisonTrips, { cabin: 'Y' });

  assert.equal(result.distinctFlights, 2);
  assert.equal(result.flights.length, 1);

  const [flight] = result.flights;
  assert.equal(flight.signature, '2026-11-22|AA3241>AA4686');
  assert.deepEqual(
    flight.offers.map((offer) => offer.source),
    ['american', 'alaska']
  );
  assert.equal(flight.offers[0].premiumOverCheapest, 0);
  assert.ok(Math.abs(flight.offers[1].premiumOverCheapest - 17500 / 12000 + 1) < 1e-9);
  assert.equal(flight.cheapestMiles, 12000);
  assert.equal(flight.dearestMiles, 17500);
  assert.equal(result.widest.signature, flight.signature);
});

test('compareProgramOffers hides single-program flights unless asked', () => {
  const hidden = compareProgramOffers(comparisonTrips, { cabin: 'Y' });
  const shown = compareProgramOffers(comparisonTrips, {
    cabin: 'Y',
    includeSingleProgram: true,
  });

  assert.equal(hidden.flights.length, 1);
  assert.equal(shown.flights.length, 2);
  // Single-offer groups have no spread.
  const solo = shown.flights.find((f) => f.offers.length === 1);
  assert.equal(solo.spread, 0);
});

test('compareProgramOffers can pin specific flight numbers', () => {
  const result = compareProgramOffers(comparisonTrips, {
    cabin: 'Y',
    flightNumbers: ['AA1233'],
    includeSingleProgram: true,
  });

  assert.equal(result.flights.length, 1);
  assert.equal(result.flights[0].sample.flightNumbers.join(','), 'AA1233');
});

// -------------------------------------------------------------- valueAward

test('valueAwards ranks by cents per mile and normalises amount bases', () => {
  const valuation = valueAwards({
    cashPrice: 218,
    passengers: 2,
    targetCpm: 1.5,
    awards: [
      { label: 'AA PIT connection', miles: 11500, taxes: 5.6 },
      { label: 'AS 6 nonstop', miles: 37500, taxes: 5.6 },
    ],
  });

  assert.equal(valuation.cashTotal, 436);
  assert.equal(valuation.best.label, 'AA PIT connection');
  // (436 - 11.20) * 100 / 23000
  assert.equal(valuation.awards[0].cpm.toFixed(2), '1.85');
  assert.equal(valuation.awards[1].cpm.toFixed(2), '0.57');
  assert.equal(valuation.awards[0].vsTarget.toFixed(2), '0.35');
});

test('valueAwards treats total and per_passenger bases as equivalent', () => {
  const perPassenger = valueAwards({
    cashPrice: 218,
    passengers: 2,
    awards: [{ miles: 11500, taxes: 5.6 }],
  });
  const totals = valueAwards({
    cashPrice: 436,
    cashPriceBasis: 'total',
    passengers: 2,
    awards: [
      { miles: 23000, milesBasis: 'total', taxes: 11.2, taxesBasis: 'total' },
    ],
  });

  assert.equal(perPassenger.awards[0].cpm, totals.awards[0].cpm);
});

test('valueAwards excludes mismatched-currency taxes rather than converting them', () => {
  const valuation = valueAwards({
    cashPrice: 1000,
    cashCurrency: 'USD',
    awards: [
      { label: 'aeroplan J', miles: 70000, taxes: 210, taxesCurrency: 'GBP' },
      { label: 'united J', miles: 88000, taxes: 5.6, taxesCurrency: 'USD' },
    ],
  });

  assert.equal(valuation.anyCurrencyMismatch, true);
  const aeroplan = valuation.awards.find((a) => a.label === 'aeroplan J');
  // Taxes excluded, so the full cash price counts as avoided.
  assert.equal(aeroplan.cashAvoided, 1000);
  assert.equal(aeroplan.cpm.toFixed(2), '1.43');
  assert.equal(aeroplan.currencyMismatch, true);

  const united = valuation.awards.find((a) => a.label === 'united J');
  assert.equal(united.currencyMismatch, false);
  assert.equal(united.cpm.toFixed(2), '1.13');
});

test('awardFromTrip converts minor-unit taxes to the major units valueAwards expects', () => {
  // The 100x trap: CollectedTrip.taxes is 560 meaning USD 5.60.
  const input = awardFromTrip(trip({ miles: 11500, taxes: 560 }));

  assert.equal(input.taxes, 5.6);
  assert.equal(input.taxesCurrency, 'USD');
  assert.equal(input.milesBasis, 'per_passenger');
  assert.equal(input.label, 'american AA1');

  const valuation = valueAwards({
    cashPrice: 218,
    passengers: 2,
    awards: [input],
  });
  // Would be a nonsensical negative CPM if taxes were passed through raw.
  assert.equal(valuation.awards[0].cpm.toFixed(2), '1.85');
});

test('awardFromTrip defaults absent taxes to zero', () => {
  const input = awardFromTrip(trip({ taxes: undefined }));
  assert.equal(input.taxes, 0);
});
