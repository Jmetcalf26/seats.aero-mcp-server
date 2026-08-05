import type { z } from 'zod';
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
import { collectTrips, scanNote, type CollectedTrip } from './collect.js';

type CompareProgramsParams = z.infer<typeof CompareProgramsSchema>;

interface FlightGroup {
  readonly signature: string;
  readonly sample: CollectedTrip;
  /** Cheapest offer per program for this exact flight. */
  readonly offers: Map<string, CollectedTrip>;
}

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
  const wantedFlights = flightNumbers
    ? new Set(
        flightNumbers.split(',').map((value) => value.trim().toUpperCase())
      )
    : undefined;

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

    const groups = new Map<string, FlightGroup>();

    for (const trip of collected.items) {
      // 0 means "not reported" on programs that do not publish seat counts,
      // so it must not be treated as zero availability.
      if (trip.cabin !== cabinLetter) {
        continue;
      }
      if (trip.seats > 0 && trip.seats < minSeats) {
        continue;
      }
      if (trip.flightNumbers.length === 0) {
        continue;
      }
      if (
        wantedFlights &&
        !trip.flightNumbers.some((flight) =>
          wantedFlights.has(flight.toUpperCase())
        )
      ) {
        continue;
      }

      let group = groups.get(trip.signature);
      if (!group) {
        group = { signature: trip.signature, sample: trip, offers: new Map() };
        groups.set(trip.signature, group);
      }

      const existing = group.offers.get(trip.source);
      if (!existing || trip.miles < existing.miles) {
        group.offers.set(trip.source, trip);
      }
    }

    const comparable = [...groups.values()]
      .filter((group) => includeSingleProgram || group.offers.size > 1)
      .sort((a, b) => {
        const cheapestA = Math.min(...[...a.offers.values()].map((o) => o.miles));
        const cheapestB = Math.min(...[...b.offers.values()].map((o) => o.miles));
        return cheapestA - cheapestB;
      });

    const shown = comparable.slice(0, maxRows);

    let widestSpread: { label: string; from: number; to: number; delta: number } | undefined;
    const blocks: string[] = [];

    for (const group of shown) {
      const offers = [...group.offers.values()].sort((a, b) => a.miles - b.miles);
      const cheapest = offers[0] as CollectedTrip;
      const trip = group.sample;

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

      const lines = offers.map((offer) => {
        const delta =
          offer.miles === cheapest.miles
            ? 'cheapest'
            : formatPercent((offer.miles - cheapest.miles) / cheapest.miles);

        return `  ${offer.source.padEnd(16)}${formatMiles(offer.miles).padStart(
          7
        )}  + ${formatMoney(offer.taxes, offer.taxesCurrency).padEnd(12)}${(offer.seats >
        0
          ? String(offer.seats)
          : '?'
        ).padStart(2)} seats   ${delta}   avail ${offer.availabilityId}`;
      });

      const dearest = offers[offers.length - 1] as CollectedTrip;
      if (offers.length > 1) {
        const delta = (dearest.miles - cheapest.miles) / cheapest.miles;
        if (!widestSpread || delta > widestSpread.delta) {
          widestSpread = {
            label: `${trip.flightNumbers.join('>')} on ${trip.date}`,
            from: cheapest.miles,
            to: dearest.miles,
            delta,
          };
        }
      }

      blocks.push([header, ...lines].join('\n'));
    }

    return compactResult({
      label: `Program comparison ${originAirport} -> ${destinationAirport}, ${startDate}${
        endDate && endDate !== startDate ? `..${endDate}` : ''
      }, ${cabin}, >=${minSeats} seat${minSeats === 1 ? '' : 's'}`,
      body: blocks.join('\n\n'),
      shown: shown.length,
      total: comparable.length,
      unit: includeSingleProgram
        ? 'distinct flights'
        : 'flights bookable via 2+ programs',
      headerNotes: [
        scanNote(collected, 'availability records'),
        `${collected.items.length} trips across ${groups.size} distinct flights.`,
      ],
      footerNotes: [
        widestSpread
          ? `Largest spread: ${widestSpread.label}, ${formatMiles(
              widestSpread.from
            )} to ${formatMiles(widestSpread.to)} (${formatPercent(widestSpread.delta)}).`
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
