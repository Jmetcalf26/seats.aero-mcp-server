import type { z } from 'zod';

import {
  DISCOVERY_NO_FLIGHT_DETAIL_NOTE,
  MIXED_PROGRAM_TOTAL_NOTE,
  UNPUBLISHED_SEATS_NOTE,
  fetchDestinationBoard,
  resolveDestinations,
  type DestinationBoard,
  type DestinationRow,
} from '../../core/destinations.js';
import { ExploreDestinationsSchema } from '../../schema.js';
import {
  compactResult,
  formatMiles,
  formatMoney,
  renderTable,
  type Column,
} from '../format.js';
import { errorResult, rawResult } from '../seatsApi.js';
import { cabinLetterFor } from '../seatsTypes.js';
import { scanNote } from './collect.js';

type Input = z.infer<typeof ExploreDestinationsSchema>;

function taxCell(row: DestinationRow): string {
  if (row.taxes.length === 0) {
    return '-';
  }
  // Never summed across currencies: USD 5.60 + CAD 62.00 is two amounts.
  return row.taxes
    .map((amount) => formatMoney(amount.minorUnits, amount.currency))
    .join(' + ');
}

function roundTripColumns(): Column<DestinationRow>[] {
  return [
    { header: 'DEST', value: (row) => row.destination },
    {
      header: 'RT',
      align: 'right',
      value: (row) => formatMiles(row.mixedTotalMiles),
    },
    { header: 'OUT', align: 'right', value: (row) => formatMiles(row.outbound?.miles) },
    { header: 'FROM', value: (row) => row.outbound?.origin ?? '-' },
    { header: 'OUT_PROG', value: (row) => row.outbound?.source ?? '-' },
    {
      // A boolean "direct" flag invites reporting the connecting price as a
      // nonstop fare. The nonstop's own price is the honest column.
      header: 'OUT_NS',
      align: 'right',
      value: (row) => formatMiles(row.outbound?.directMiles),
    },
    { header: 'BACK', align: 'right', value: (row) => formatMiles(row.inbound?.miles) },
    { header: 'TO', value: (row) => row.inbound?.destination ?? '-' },
    { header: 'BACK_PROG', value: (row) => row.inbound?.source ?? '-' },
    {
      header: 'BACK_NS',
      align: 'right',
      value: (row) => formatMiles(row.inbound?.directMiles),
    },
    {
      header: 'RT_SAME_PROGRAM',
      value: (row) =>
        row.sameProgramTotal
          ? `${formatMiles(row.sameProgramTotal.miles)} ${row.sameProgramTotal.source}`
          : '-',
    },
    { header: 'TAXES', value: taxCell },
  ];
}

function oneWayColumns(): Column<DestinationRow>[] {
  return [
    { header: 'DEST', value: (row) => row.destination },
    { header: 'MILES', align: 'right', value: (row) => formatMiles(row.outbound?.miles) },
    { header: 'FROM', value: (row) => row.outbound?.origin ?? '-' },
    { header: 'PROGRAM', value: (row) => row.outbound?.source ?? '-' },
    {
      header: 'NONSTOP',
      align: 'right',
      value: (row) => formatMiles(row.outbound?.directMiles),
    },
    {
      header: 'SEATS',
      align: 'right',
      value: (row) => (row.outbound?.seats === undefined ? '?' : String(row.outbound.seats)),
    },
    { header: 'TAXES', value: taxCell },
  ];
}

/** Coverage disclosure. What was searched matters as much as what was found. */
export function coverageNotes(
  board: DestinationBoard,
  options: { setName?: string; dropped: readonly string[]; requestedCount: number }
): string[] {
  const notes: string[] = [];

  notes.push(
    `Ranked over only the ${options.requestedCount} destination(s) requested${
      options.setName ? ` (set "${options.setName}")` : ''
    }. This is not the cheapest destination from ${board.origins.join(',')} overall.`
  );

  if (options.dropped.length > 0) {
    notes.push(
      `maxDestinations cut ${options.dropped.length} candidate(s), not searched: ${options.dropped.join(', ')}.`
    );
  }

  if (board.noSpace.length > 0) {
    notes.push(
      `No space either direction, and the scan completed, so this is a real negative: ${board.noSpace.join(', ')}.`
    );
  }

  if (board.notReached.length > 0) {
    notes.push(
      `Scan truncated — upstream had more results and returns cheapest first, so coverage is complete only up to ${formatMiles(
        board.cutoffMiles
      )} miles. Not reached, may have space above that: ${board.notReached.join(
        ', '
      )}. Re-run with maxPages 2 for full coverage.`
    );
  }

  if (board.outboundOnly.length > 0) {
    notes.push(
      `Outbound only, no return found: ${board.outboundOnly
        .map((row) => `${row.destination} (${formatMiles(row.outbound?.miles)} out)`)
        .join(', ')}.`
    );
  }

  if (board.inboundOnly.length > 0) {
    notes.push(
      `Return only, no outbound found: ${board.inboundOnly
        .map((row) => `${row.destination} (${formatMiles(row.inbound?.miles)} back)`)
        .join(', ')}.`
    );
  }

  if (board.unattributed > 0) {
    notes.push(
      `${board.unattributed} record(s) had no resolvable route and were excluded rather than guessed at.`
    );
  }

  if (board.unexpected.length > 0) {
    notes.push(
      `Records for routes not requested were excluded: ${board.unexpected
        .map((entry) => `${entry.route} (${entry.count})`)
        .join(', ')}.`
    );
  }

  return notes;
}

export async function exploreDestinationsTool(input: Input) {
  const {
    originAirport,
    destinations,
    region,
    outboundDate,
    outboundEndDate,
    returnDate,
    returnEndDate,
    cabin,
    minSeats,
    sources,
    maxDestinations,
    maxPages,
    raw,
    rawMaxChars,
    maxRows,
  } = ExploreDestinationsSchema.parse(input);

  const cabinLetter = cabinLetterFor(cabin);
  if (cabinLetter === undefined) {
    return errorResult('exploring destinations', new Error(`Unknown cabin "${cabin}".`));
  }

  const origins = originAirport.toUpperCase().split(',');

  let resolved;
  try {
    resolved = resolveDestinations({
      destinations: destinations?.toUpperCase().split(','),
      region,
      origins,
      maxDestinations: maxDestinations ?? 25,
    });
  } catch (error) {
    return errorResult('resolving destinations', error);
  }

  if (resolved.airports.length === 0) {
    return errorResult(
      'resolving destinations',
      new Error('No destination candidates remain after removing the origin airports.')
    );
  }

  try {
    const { board, outbound, inbound } = await fetchDestinationBoard({
      origins,
      destinations: resolved.airports,
      outboundDate,
      outboundEndDate,
      returnDate,
      returnEndDate,
      cabin: cabinLetter,
      cabinName: cabin,
      minSeats,
      sources,
      maxPages,
    });

    if (raw) {
      return rawResult('Destination board', { board, outbound, inbound }, rawMaxChars);
    }

    const rows = (board.roundTrip ? board.rows : board.outboundOnly).slice(0, maxRows);
    const columns = board.roundTrip ? roundTripColumns() : oneWayColumns();

    const calls = outbound.pages + (inbound?.pages ?? 0);
    const scanned = outbound.scanned + (inbound?.scanned ?? 0);

    return compactResult({
      label: `Cheapest ${cabin} ${board.roundTrip ? 'round trips' : 'one-ways'} from ${origins.join(
        ','
      )} over ${resolved.airports.length} destination(s), out ${outboundDate}${
        outboundEndDate && outboundEndDate !== outboundDate ? `..${outboundEndDate}` : ''
      }${returnDate ? `, back ${returnDate}${returnEndDate && returnEndDate !== returnDate ? `..${returnEndDate}` : ''}` : ''}`,
      body: renderTable(rows, columns),
      shown: rows.length,
      total: board.roundTrip ? board.rows.length : board.outboundOnly.length,
      unit: 'destinations with space',
      headerNotes: [
        `${calls} API call(s); ${scanned} availability records scanned.`,
        scanNote(outbound, 'outbound availability records'),
        inbound ? scanNote(inbound, 'return availability records') : undefined,
      ].filter((note): note is string => note !== undefined),
      footerNotes: [
        ...coverageNotes(board, {
          setName: resolved.setName,
          dropped: resolved.dropped,
          requestedCount: resolved.airports.length,
        }),
        board.roundTrip ? MIXED_PROGRAM_TOTAL_NOTE : undefined,
        UNPUBLISHED_SEATS_NOTE,
        // Last, so it is the note nearest the model's next token.
        DISCOVERY_NO_FLIGHT_DETAIL_NOTE,
      ].filter((note): note is string => note !== undefined),
    });
  } catch (error) {
    return errorResult('exploring destinations', error);
  }
}
