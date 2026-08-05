import type { z } from 'zod';
import { FindItinerariesSchema } from '../../schema.js';
import {
  compactResult,
  formatDuration,
  formatMiles,
  formatMoney,
  inTimeWindow,
  renderTable,
  type Column,
} from '../format.js';
import { errorResult, rawResult } from '../seatsApi.js';
import { cabinLetterFor } from '../seatsTypes.js';
import { collectTrips, scanNote, type CollectedTrip } from './collect.js';

type FindItinerariesParams = z.infer<typeof FindItinerariesSchema>;

export async function findItinerariesTool(params: FindItinerariesParams) {
  const {
    originAirport,
    destinationAirport,
    startDate,
    endDate,
    cabin,
    departAfter,
    departBefore,
    arriveAfter,
    arriveBefore,
    maxStops,
    minSeats = 1,
    maxDurationMinutes,
    sortBy = 'mileage',
    sources,
    carriers,
    maxPages = 1,
    raw = false,
    maxRows = 20,
    rawMaxChars,
  } = params;

  const cabinLetter = cabinLetterFor(cabin);

  try {
    const collected = await collectTrips({
      originAirport,
      destinationAirport,
      startDate,
      endDate: endDate ?? startDate,
      cabins: cabin,
      sources,
      carriers,
      onlyDirect: maxStops === 0 ? true : undefined,
      maxPages,
    });

    if (raw) {
      return rawResult('Itinerary source trips', collected.items, rawMaxChars);
    }

    const matches = collected.items.filter((trip) => {
      if (trip.cabin !== cabinLetter) {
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

    const rows = sorted.slice(0, maxRows);

    const columns: Column<CollectedTrip>[] = [
      { header: '#', align: 'right', value: (_row, index) => String(index + 1) },
      { header: 'DATE', value: (row) => row.date || '-' },
      { header: 'DEPART', value: (row) => row.departTime ?? '-' },
      {
        header: 'ARRIVE',
        value: (row) =>
          row.arriveTime
            ? row.arriveDayOffset > 0
              ? `+${row.arriveDayOffset} ${row.arriveTime}`
              : row.arriveTime
            : '-',
      },
      {
        header: 'DUR',
        align: 'right',
        value: (row) => formatDuration(row.durationMinutes),
      },
      {
        header: 'STOPS',
        value: (row) =>
          row.stops === 0
            ? '0'
            : row.connections.length > 0
              ? `${row.stops} ${row.connections.join(',')}`
              : String(row.stops),
      },
      { header: 'FLIGHTS', value: (row) => row.flightNumbers.join(',') || '-' },
      { header: 'AIRCRAFT', value: (row) => row.aircraft.join(',') || '-' },
      { header: 'MILES', align: 'right', value: (row) => formatMiles(row.miles) },
      {
        header: 'TAXES',
        align: 'right',
        value: (row) => formatMoney(row.taxes, row.taxesCurrency),
      },
      {
        header: 'SEATS',
        align: 'right',
        value: (row) => (row.seats > 0 ? String(row.seats) : '?'),
      },
      { header: 'PROGRAM', value: (row) => row.source || '-' },
      { header: 'AVAIL_ID', value: (row) => row.availabilityId || '-' },
    ];

    const window = [
      departAfter || departBefore
        ? `depart ${departAfter ?? '00:00'}-${departBefore ?? '23:59'}`
        : undefined,
      arriveAfter || arriveBefore
        ? `arrive ${arriveAfter ?? '00:00'}-${arriveBefore ?? '23:59'}`
        : undefined,
      `>=${minSeats} seat${minSeats === 1 ? '' : 's'}`,
      maxStops !== undefined ? `<=${maxStops} stop${maxStops === 1 ? '' : 's'}` : undefined,
    ]
      .filter(Boolean)
      .join(', ');

    return compactResult({
      label: `Itineraries ${originAirport} -> ${destinationAirport}, ${startDate}${
        endDate && endDate !== startDate ? `..${endDate}` : ''
      }, ${cabin}${window ? `, ${window}` : ''}`,
      body: renderTable(rows, columns),
      shown: rows.length,
      total: matches.length,
      unit: 'matching itineraries',
      headerNotes: [
        scanNote(collected, 'availability records'),
        `${collected.items.length} trips considered. Times are LOCAL to each airport (+1 = next day). Sorted by ${sortBy}.`,
      ],
      footerNotes: [
        ...collected.warnings,
        'SEATS "?" means the program does not publish seat counts (American, for example). Those rows are kept rather than filtered by minSeats — verify availability with the airline.',
        'Ranking covers only the trips fetched here, and upstream orders by mileage — raise maxPages for wider coverage.',
        'Next: value_award to price these against a cash fare, or get_trips <AVAIL_ID> for segment detail.',
      ],
    });
  } catch (error) {
    return errorResult('finding itineraries', error);
  }
}
