import type { z } from 'zod';
import {
  buildPriceCalendar,
  cellFor,
  type PriceCalendarDay,
} from '../../core/priceCalendar.js';
import { routeOf } from '../../core/airports.js';
import { PriceCalendarSchema } from '../../schema.js';
import {
  compactResult,
  formatMiles,
  renderTable,
  type Column,
} from '../format.js';
import { errorResult, rawResult } from '../seatsApi.js';
import {
  cabinLetterFor,
  CABIN_LETTER_NAMES,
  type CabinLetter,
} from '../seatsTypes.js';
import { collectAvailability, scanNote } from './collect.js';

type PriceCalendarParams = z.infer<typeof PriceCalendarSchema>;

/** Programs shown as their own columns; the rest are summarised in a footer note. */
const MAX_PROGRAM_COLUMNS = 6;

export async function priceCalendarTool(params: PriceCalendarParams) {
  const {
    originAirport,
    destinationAirport,
    startDate,
    endDate,
    cabins = 'economy,business',
    sources,
    carriers,
    onlyDirect,
    maxPages = 2,
    raw = false,
    maxRows = 60,
    rawMaxChars,
  } = params;

  const cabinLetters = cabins
    .split(',')
    .map((cabin) => cabinLetterFor(cabin.trim()))
    .filter((letter): letter is CabinLetter => Boolean(letter));

  const wanted =
    cabinLetters.length > 0 ? cabinLetters : (['Y', 'J'] as CabinLetter[]);

  try {
    const collected = await collectAvailability({
      originAirport,
      destinationAirport,
      startDate,
      endDate,
      cabins,
      sources,
      carriers,
      onlyDirect,
      maxPages,
    });

    if (raw) {
      return rawResult('Price calendar source records', collected.items, rawMaxChars);
    }

    const calendar = buildPriceCalendar(collected.items, { cabins: wanted });

    const shownPrograms = calendar.programs
      .slice(0, MAX_PROGRAM_COLUMNS)
      .map((program) => program.source);
    const omittedPrograms = calendar.programs
      .slice(MAX_PROGRAM_COLUMNS)
      .map((program) => program.source);

    const rows = calendar.days.slice(0, maxRows);

    // With more than one route in the collection the calendar emits a row per
    // (route, date). Without this column those rows are indistinguishable and
    // the cheapest figure reads as belonging to whichever route the reader
    // assumes from the header.
    const multiRoute = calendar.routes.length > 1;

    const columns: Column<PriceCalendarDay>[] = multiRoute
      ? [
          { header: 'ROUTE', value: (row) => row.route ?? '-' },
          { header: 'DATE', value: (row) => row.date },
        ]
      : [{ header: 'DATE', value: (row) => row.date }];

    for (const cabin of wanted) {
      columns.push({
        header: `BEST ${cabin}`,
        value: (row) => {
          const best = row.best[cabin];
          return best === undefined
            ? '-'
            : `${formatMiles(best.miles)} ${best.source}`;
        },
      });
    }

    for (const source of shownPrograms) {
      columns.push({
        header: `${source} ${wanted.join('/')}`,
        value: (row) =>
          wanted
            .map((cabin) => formatMiles(cellFor(row, source, cabin)?.miles))
            .join('/'),
      });
    }

    const cheapestNotes = wanted
      .map((cabin) => {
        const best = calendar.cheapest[cabin];
        if (!best) {
          return undefined;
        }
        const where = multiRoute
          ? ` ${routeOf({ origin: best.origin, destination: best.destination })}`
          : '';
        return `${CABIN_LETTER_NAMES[cabin]} ${formatMiles(best.miles)} on ${best.date}${where} (${best.source})`;
      })
      .filter(Boolean)
      .join('; ');

    const medianNotes = wanted
      .map((cabin) => {
        const value = calendar.median[cabin];
        return value === undefined
          ? undefined
          : `${CABIN_LETTER_NAMES[cabin]} ${formatMiles(value)}`;
      })
      .filter(Boolean)
      .join('; ');

    const legend = wanted
      .map((cabin) => `${cabin}=${CABIN_LETTER_NAMES[cabin]}`)
      .join(', ');

    return compactResult({
      label: `Price calendar: ${originAirport} -> ${destinationAirport}, ${startDate}..${endDate}, cabins ${cabins}`,
      body: renderTable(rows, columns),
      shown: rows.length,
      total: calendar.days.length,
      unit: 'dates',
      headerNotes: [
        scanNote(collected, 'availability records'),
        `Cheapest miles per date, program, and cabin. "-" = no availability. ${legend}.`,
      ],
      footerNotes: [
        cheapestNotes ? `Cheapest: ${cheapestNotes}.` : undefined,
        medianNotes ? `Median across the range: ${medianNotes}.` : undefined,
        multiRoute
          ? `This collection spans ${calendar.routes.length} routes (${calendar.routes.join(', ')}), so each row is one route on one date and no median is reported — a median across routes is not a number about anything.`
          : undefined,
        omittedPrograms.length > 0
          ? `${omittedPrograms.length} further program(s) had availability but are omitted from the columns: ${omittedPrograms.join(', ')}.`
          : undefined,
        ...collected.warnings,
        'Next: get_flights for a single date to obtain availability IDs, then get_trips.',
      ],
    });
  } catch (error) {
    return errorResult('building the price calendar', error);
  }
}
