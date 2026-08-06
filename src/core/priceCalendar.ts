/**
 * Cheapest award mileage per date, program, and cabin.
 *
 * Pure `buildPriceCalendar` plus a thin `fetchPriceCalendar` orchestrator, so
 * the MCP tool renders text from the same structure a UI renders components
 * from. Cells are arrays rather than a Map because this data is serialised.
 */

import { normalizeAirport, routeOf } from './airports.js';
import {
  collectAvailability,
  type CollectOptions,
  type CollectResult,
} from '../tools/analysis/collect.js';
import {
  cabinAvailable,
  cabinDirect,
  cabinMiles,
  cabinSeats,
  cabinTaxes,
  type CabinLetter,
  type SeatsAvailability,
} from '../tools/seatsTypes.js';

export interface PriceCell {
  readonly source: string;
  readonly cabin: CabinLetter;
  /** Resolvable endpoints only; undefined when upstream did not supply one. */
  readonly origin?: string;
  readonly destination?: string;
  readonly miles: number;
  /** undefined when the program does not publish counts (0 upstream). */
  readonly seats?: number;
  /** Minor units, verbatim from upstream: 560 means 5.60. */
  readonly taxes?: number;
  readonly taxesCurrency?: string;
  readonly direct: boolean;
  readonly availabilityId?: string;
}

export interface PriceCalendarDay {
  /** Local flight date, YYYY-MM-DD. Never timezone-converted. */
  readonly date: string;
  /** `LAX-DCA`, set only when the collection spans more than one route. */
  readonly route?: string;
  readonly cells: readonly PriceCell[];
  /** Cheapest cell across programs, per cabin. */
  readonly best: Partial<Record<CabinLetter, PriceCell>>;
}

export interface ProgramCoverage {
  readonly source: string;
  /** Number of dates on which this program had any priced cabin. */
  readonly days: number;
}

export interface PriceCalendar {
  /** Date ascending; route then date when the collection spans routes. */
  readonly days: readonly PriceCalendarDay[];
  readonly cabins: readonly CabinLetter[];
  /** Coverage descending — the order columns should be allocated in. */
  readonly programs: readonly ProgramCoverage[];
  readonly cheapest: Partial<Record<CabinLetter, PriceCell & { date: string }>>;
  /**
   * Empty when `routes.length > 1`. A median across LAX-DCA and LAX-MCO is not
   * a number about anything, and a renderer that prints one is lying quietly.
   */
  readonly median: Partial<Record<CabinLetter, number>>;
  /** Distinct resolvable routes contributing to this calendar, sorted. */
  readonly routes: readonly string[];
}

export function cellFor(
  day: PriceCalendarDay,
  source: string,
  cabin: CabinLetter
): PriceCell | undefined {
  return day.cells.find(
    (cell) => cell.source === source && cell.cabin === cabin
  );
}

function median(values: readonly number[]): number | undefined {
  if (values.length === 0) {
    return undefined;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round(((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2)
    : (sorted[middle] as number);
}

export function buildPriceCalendar(
  records: readonly SeatsAvailability[],
  options: { readonly cabins: readonly CabinLetter[] }
): PriceCalendar {
  const cabins = options.cabins;

  // Keyed by route|date, not date, so a multi-destination collection can never
  // pool silently — the defect that let an unattributable table be rendered.
  // With one route the key degenerates and output is unchanged.
  const byGroup = new Map<string, Map<string, PriceCell>>();
  const groupMeta = new Map<string, { date: string; route?: string }>();
  const routes = new Set<string>();
  const coverage = new Map<string, number>();
  const cheapest = new Map<CabinLetter, PriceCell & { date: string }>();
  const perCabinValues = new Map<CabinLetter, number[]>();

  for (const record of records) {
    const date = record.Date;
    const source = record.Source;
    if (!date || !source) {
      continue;
    }

    const origin = normalizeAirport(record.Route?.OriginAirport);
    const destination = normalizeAirport(record.Route?.DestinationAirport);
    const route = routeOf({ origin, destination });
    routes.add(route);

    const groupKey = `${route}|${date}`;
    let cells = byGroup.get(groupKey);
    if (!cells) {
      cells = new Map();
      byGroup.set(groupKey, cells);
      groupMeta.set(groupKey, { date, route });
    }

    let contributed = false;

    for (const cabin of cabins) {
      if (!cabinAvailable(record, cabin)) {
        continue;
      }
      const miles = cabinMiles(record, cabin);
      if (miles === undefined) {
        continue;
      }

      contributed = true;

      const seats = cabinSeats(record, cabin);
      const cell: PriceCell = {
        source,
        cabin,
        origin,
        destination,
        miles,
        // 0 upstream means "not published", not "no seats".
        seats: seats && seats > 0 ? seats : undefined,
        taxes: cabinTaxes(record, cabin),
        taxesCurrency: record.TaxesCurrency,
        direct: cabinDirect(record, cabin),
        availabilityId: record.ID,
      };

      const key = `${source}|${cabin}`;
      const existing = cells.get(key);
      if (existing === undefined || miles < existing.miles) {
        cells.set(key, cell);
      }

      perCabinValues.set(cabin, [...(perCabinValues.get(cabin) ?? []), miles]);

      const best = cheapest.get(cabin);
      if (!best || miles < best.miles) {
        cheapest.set(cabin, { ...cell, date });
      }
    }

    if (contributed) {
      coverage.set(source, (coverage.get(source) ?? 0) + 1);
    }
  }

  // Insertion order of `coverage` is first-contribution order. The per-day
  // "best" scan walks it in that order with a strict `<`, so the first program
  // to contribute wins a tie. Ranked order below is a different thing.
  const contributionOrder = [...coverage.keys()];

  const routeList = [...routes].sort();
  const multiRoute = routeList.length > 1;

  const days: PriceCalendarDay[] = [...byGroup.entries()]
    .sort((a, b) => {
      const left = groupMeta.get(a[0]) as { date: string; route?: string };
      const right = groupMeta.get(b[0]) as { date: string; route?: string };
      if (multiRoute && left.route !== right.route) {
        return (left.route ?? '').localeCompare(right.route ?? '');
      }
      return left.date.localeCompare(right.date);
    })
    .map(([groupKey, cells]) => {
      const meta = groupMeta.get(groupKey) as { date: string; route?: string };
      const date = meta.date;
      const best: Partial<Record<CabinLetter, PriceCell>> = {};

      for (const cabin of cabins) {
        let winner: PriceCell | undefined;
        for (const source of contributionOrder) {
          const cell = cells.get(`${source}|${cabin}`);
          if (cell && (winner === undefined || cell.miles < winner.miles)) {
            winner = cell;
          }
        }
        if (winner) {
          best[cabin] = winner;
        }
      }

      return multiRoute
        ? { date, route: meta.route, cells: [...cells.values()], best }
        : { date, cells: [...cells.values()], best };
    });

  const programs: ProgramCoverage[] = [...coverage.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([source, count]) => ({ source, days: count }));

  const medians: Partial<Record<CabinLetter, number>> = {};
  if (!multiRoute) {
    for (const cabin of cabins) {
      const value = median(perCabinValues.get(cabin) ?? []);
      if (value !== undefined) {
        medians[cabin] = value;
      }
    }
  }

  return {
    days,
    cabins,
    programs,
    cheapest: Object.fromEntries(cheapest) as PriceCalendar['cheapest'],
    median: medians,
    routes: routeList,
  };
}

export async function fetchPriceCalendar(
  params: CollectOptions & { readonly cabinLetters: readonly CabinLetter[] }
): Promise<{
  calendar: PriceCalendar;
  collection: CollectResult<SeatsAvailability>;
}> {
  const { cabinLetters, ...collectOptions } = params;
  const collection = await collectAvailability(collectOptions);

  return {
    calendar: buildPriceCalendar(collection.items, { cabins: cabinLetters }),
    collection,
  };
}
