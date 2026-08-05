import type { z } from 'zod';
import { PriceCalendarSchema } from '../../schema.js';
import {
  compactResult,
  formatMiles,
  renderTable,
  type Column,
} from '../format.js';
import { errorResult, rawResult } from '../seatsApi.js';
import {
  cabinAvailable,
  cabinLetterFor,
  cabinMiles,
  CABIN_LETTER_NAMES,
  CABIN_LETTER_ORDER,
  type CabinLetter,
} from '../seatsTypes.js';
import { collectAvailability, scanNote } from './collect.js';

type PriceCalendarParams = z.infer<typeof PriceCalendarSchema>;

/** Programs shown as their own columns; the rest are summarised in a footer note. */
const MAX_PROGRAM_COLUMNS = 6;

interface CalendarRow {
  readonly date: string;
  /** `${source}|${cabin}` -> cheapest miles. */
  readonly cells: Map<string, number>;
}

function median(values: number[]): number | undefined {
  if (values.length === 0) {
    return undefined;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round(((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2)
    : (sorted[middle] as number);
}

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

    const byDate = new Map<string, CalendarRow>();
    const programCoverage = new Map<string, number>();
    const cheapest = new Map<CabinLetter, { date: string; miles: number; source: string }>();
    const perCabinValues = new Map<CabinLetter, number[]>();

    for (const record of collected.items) {
      const date = record.Date;
      const source = record.Source;
      if (!date || !source) {
        continue;
      }

      let row = byDate.get(date);
      if (!row) {
        row = { date, cells: new Map() };
        byDate.set(date, row);
      }

      let contributed = false;

      for (const cabin of wanted) {
        if (!cabinAvailable(record, cabin)) {
          continue;
        }
        const miles = cabinMiles(record, cabin);
        if (miles === undefined) {
          continue;
        }

        contributed = true;
        const key = `${source}|${cabin}`;
        const existing = row.cells.get(key);
        if (existing === undefined || miles < existing) {
          row.cells.set(key, miles);
        }

        perCabinValues.set(cabin, [...(perCabinValues.get(cabin) ?? []), miles]);

        const best = cheapest.get(cabin);
        if (!best || miles < best.miles) {
          cheapest.set(cabin, { date, miles, source });
        }
      }

      if (contributed) {
        programCoverage.set(source, (programCoverage.get(source) ?? 0) + 1);
      }
    }

    const rankedPrograms = [...programCoverage.entries()].sort(
      (a, b) => b[1] - a[1]
    );
    const shownPrograms = rankedPrograms
      .slice(0, MAX_PROGRAM_COLUMNS)
      .map(([source]) => source);
    const omittedPrograms = rankedPrograms
      .slice(MAX_PROGRAM_COLUMNS)
      .map(([source]) => source);

    const rows = [...byDate.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, maxRows);

    const columns: Column<CalendarRow>[] = [
      { header: 'DATE', value: (row) => row.date },
    ];

    for (const cabin of wanted) {
      columns.push({
        header: `BEST ${cabin}`,
        value: (row) => {
          let bestMiles: number | undefined;
          let bestSource = '';
          for (const source of programCoverage.keys()) {
            const miles = row.cells.get(`${source}|${cabin}`);
            if (miles !== undefined && (bestMiles === undefined || miles < bestMiles)) {
              bestMiles = miles;
              bestSource = source;
            }
          }
          return bestMiles === undefined
            ? '-'
            : `${formatMiles(bestMiles)} ${bestSource}`;
        },
      });
    }

    for (const source of shownPrograms) {
      columns.push({
        header: `${source} ${wanted.join('/')}`,
        value: (row) =>
          wanted
            .map((cabin) => formatMiles(row.cells.get(`${source}|${cabin}`)))
            .join('/'),
      });
    }

    const cheapestNotes = wanted
      .map((cabin) => {
        const best = cheapest.get(cabin);
        return best
          ? `${CABIN_LETTER_NAMES[cabin]} ${formatMiles(best.miles)} on ${best.date} (${best.source})`
          : undefined;
      })
      .filter(Boolean)
      .join('; ');

    const medianNotes = wanted
      .map((cabin) => {
        const value = median(perCabinValues.get(cabin) ?? []);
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
      total: byDate.size,
      unit: 'dates',
      headerNotes: [
        scanNote(collected, 'availability records'),
        `Cheapest miles per date, program, and cabin. "-" = no availability. ${legend}.`,
      ],
      footerNotes: [
        cheapestNotes ? `Cheapest: ${cheapestNotes}.` : undefined,
        medianNotes ? `Median across the range: ${medianNotes}.` : undefined,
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
