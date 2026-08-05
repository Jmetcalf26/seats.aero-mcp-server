import type { z } from 'zod';
import { compareProgramOffers } from '../../core/comparePrograms.js';
import { CompareProgramsSchema } from '../../schema.js';
import {
  compactResult,
  formatDuration,
  formatMiles,
  formatMoney,
  formatPercent,
} from '../format.js';
import { errorResult, rawResult } from '../seatsApi.js';
import { cabinLetterFor } from '../seatsTypes.js';
import { collectTrips, scanNote } from './collect.js';

type CompareProgramsParams = z.infer<typeof CompareProgramsSchema>;

export async function compareProgramsTool(params: CompareProgramsParams) {
  const {
    originAirport,
    destinationAirport,
    startDate,
    endDate,
    cabin,
    minSeats = 1,
    flightNumbers,
    includeSingleProgram = false,
    sources,
    maxPages = 1,
    raw = false,
    maxRows = 10,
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
      maxPages,
    });

    if (raw) {
      return rawResult('Program comparison source trips', collected.items, rawMaxChars);
    }

    const comparison = compareProgramOffers(collected.items, {
      cabin: cabinLetter as NonNullable<typeof cabinLetter>,
      minSeats,
      flightNumbers: flightNumbers
        ? flightNumbers.split(',').map((value) => value.trim().toUpperCase())
        : undefined,
      includeSingleProgram,
    });

    const shown = comparison.flights.slice(0, maxRows);

    const blocks = shown.map((flight) => {
      const trip = flight.sample;

      const stops =
        trip.stops === 0
          ? 'nonstop'
          : `${trip.stops} stop${trip.stops === 1 ? '' : 's'}${
              trip.connections.length > 0 ? ` ${trip.connections.join(',')}` : ''
            }`;

      const arrival = trip.arriveTime
        ? trip.arriveDayOffset > 0
          ? `+${trip.arriveDayOffset} ${trip.arriveTime}`
          : trip.arriveTime
        : '-';

      const header = `${trip.date}  ${trip.flightNumbers.join('>')}  ${
        trip.origin
      } ${trip.departTime ?? '-'} -> ${trip.destination} ${arrival}  ${formatDuration(
        trip.durationMinutes
      )}  ${stops}${trip.aircraft.length > 0 ? `  ${trip.aircraft.join('/')}` : ''}`;

      const lines = flight.offers.map((offer) => {
        const delta =
          offer.premiumOverCheapest === 0
            ? 'cheapest'
            : formatPercent(offer.premiumOverCheapest);

        return `  ${offer.source.padEnd(16)}${formatMiles(
          offer.trip.miles
        ).padStart(7)}  + ${formatMoney(
          offer.trip.taxes,
          offer.trip.taxesCurrency
        ).padEnd(12)}${(offer.trip.seats > 0
          ? String(offer.trip.seats)
          : '?'
        ).padStart(2)} seats   ${delta}   avail ${offer.trip.availabilityId}`;
      });

      return [header, ...lines].join('\n');
    });

    const widest = comparison.widest;

    return compactResult({
      label: `Program comparison ${originAirport} -> ${destinationAirport}, ${startDate}${
        endDate && endDate !== startDate ? `..${endDate}` : ''
      }, ${cabin}, >=${minSeats} seat${minSeats === 1 ? '' : 's'}`,
      body: blocks.join('\n\n'),
      shown: shown.length,
      total: comparison.flights.length,
      unit: includeSingleProgram
        ? 'distinct flights'
        : 'flights bookable via 2+ programs',
      headerNotes: [
        scanNote(collected, 'availability records'),
        `${collected.items.length} trips across ${comparison.distinctFlights} distinct flights.`,
      ],
      footerNotes: [
        widest
          ? `Largest spread: ${widest.sample.flightNumbers.join('>')} on ${
              widest.sample.date
            }, ${formatMiles(widest.cheapestMiles)} to ${formatMiles(
              widest.dearestMiles
            )} (${formatPercent(widest.spread)}).`
          : undefined,
        'Taxes are shown as charged and are NOT currency-converted — compare them yourself before choosing.',
        '"? seats" means the program does not publish seat counts; those offers are not filtered by minSeats.',
        ...collected.warnings,
        includeSingleProgram
          ? undefined
          : 'Flights sold by only one program are hidden; pass includeSingleProgram: true to see them.',
      ],
    });
  } catch (error) {
    return errorResult('comparing programs', error);
  }
}
