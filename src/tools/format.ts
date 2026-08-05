/**
 * Generic text-formatting helpers shared by every compact tool renderer.
 *
 * This module is deliberately domain-free and, just as deliberately, never
 * constructs a `Date`. Seats.aero timestamps carry a `Z` suffix but are local
 * airport times, so any timezone-aware parsing would silently shift them.
 */

export type ToolResult = {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
};

export const DEFAULT_MAX_ROWS = 25;
export const COMPACT_MAX_CHARS = 24_000;
export const RAW_MAX_CHARS = 60_000;
export const ERROR_BODY_MAX_CHARS = 500;
export const ERROR_MESSAGE_MAX_CHARS = 2_000;

export type Align = 'left' | 'right';

export interface Column<T> {
  readonly header: string;
  readonly align?: Align;
  readonly value: (row: T, index: number) => string;
}

/** Space-padded monospace table. Returns '' for an empty row set. */
export function renderTable<T>(
  rows: readonly T[],
  columns: readonly Column<T>[]
): string {
  if (rows.length === 0 || columns.length === 0) {
    return '';
  }

  const cells = rows.map((row, index) =>
    columns.map((column) => column.value(row, index))
  );

  const widths = columns.map((column, columnIndex) =>
    cells.reduce(
      (widest, rowCells) => Math.max(widest, rowCells[columnIndex]?.length ?? 0),
      column.header.length
    )
  );

  const pad = (text: string, width: number, align: Align) =>
    align === 'right' ? text.padStart(width) : text.padEnd(width);

  const line = (values: readonly string[]) =>
    values
      .map((value, index) =>
        pad(value, widths[index] ?? 0, columns[index]?.align ?? 'left')
      )
      .join('  ')
      .trimEnd();

  return [
    line(columns.map((column) => column.header)),
    ...cells.map((rowCells) => line(rowCells)),
  ].join('\n');
}

/** Caps `text`, appending a note that says how much was dropped. `maxChars <= 0` disables the cap. */
export function truncateText(text: string, maxChars: number): string {
  if (maxChars <= 0 || text.length <= maxChars) {
    return text;
  }

  return `${text.slice(0, maxChars)}\n… [truncated: showing ${maxChars} of ${text.length} characters]`;
}

export function formatMiles(miles: number | undefined): string {
  if (miles === undefined || !Number.isFinite(miles)) {
    return '-';
  }
  if (miles < 1000) {
    return String(Math.round(miles));
  }
  if (miles < 100_000) {
    return `${(miles / 1000).toFixed(1)}k`;
  }
  return `${Math.round(miles / 1000)}k`;
}

/** Seats.aero reports taxes in minor units: 560 with TaxesCurrency USD is $5.60. */
export function formatMoney(
  minorUnits: number | undefined,
  currency?: string
): string {
  if (minorUnits === undefined || !Number.isFinite(minorUnits)) {
    return '-';
  }

  const amount = (minorUnits / 100).toFixed(2);
  return currency ? `${currency} ${amount}` : amount;
}

export function formatDuration(minutes: number | undefined): string {
  if (minutes === undefined || !Number.isFinite(minutes) || minutes < 0) {
    return '-';
  }

  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  return `${hours}h${String(rest).padStart(2, '0')}`;
}

export function formatPercent(delta: number): string {
  if (!Number.isFinite(delta)) {
    return '-';
  }
  const rounded = Math.round(delta * 100);
  return `${rounded >= 0 ? '+' : ''}${rounded}%`;
}

export interface LocalStamp {
  /** YYYY-MM-DD */
  readonly date: string;
  /** HH:MM */
  readonly time: string;
  /** Minutes since local midnight. */
  readonly minutes: number;
}

const STAMP_PATTERN = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/;

/** Splits an ISO-looking stamp by regex only — the `Z` is a lie, these are local airport times. */
export function parseLocal(value: string | undefined): LocalStamp | undefined {
  if (!value) {
    return undefined;
  }

  const match = STAMP_PATTERN.exec(value);
  if (!match) {
    return undefined;
  }

  const [, date, rawHours, rawMinutes] = match;
  const hours = Number(rawHours);
  const minutes = Number(rawMinutes);

  if (hours > 23 || minutes > 59) {
    return undefined;
  }

  return {
    date: date as string,
    time: `${rawHours}:${rawMinutes}`,
    minutes: hours * 60 + minutes,
  };
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whole-day difference between two YYYY-MM-DD strings. Uses Date.UTC on the parts only. */
export function dayOffset(from: string, to: string): number {
  const fromParts = DATE_PATTERN.exec(from);
  const toParts = DATE_PATTERN.exec(to);

  if (!fromParts || !toParts) {
    return 0;
  }

  const asUtc = (parts: RegExpExecArray) =>
    Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));

  return Math.round((asUtc(toParts) - asUtc(fromParts)) / 86_400_000);
}

function timeToMinutes(value: string | undefined): number | undefined {
  if (!value) {
    return undefined;
  }
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) {
    return undefined;
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Window membership in local minutes. When `after` is later than `before` the
 * window is treated as wrapping past midnight, so 22:00-06:00 includes 00:30.
 */
export function inTimeWindow(
  minutes: number,
  after?: string,
  before?: string
): boolean {
  const start = timeToMinutes(after);
  const end = timeToMinutes(before);

  if (start === undefined && end === undefined) {
    return true;
  }
  if (start === undefined) {
    return minutes <= (end as number);
  }
  if (end === undefined) {
    return minutes >= start;
  }
  if (start <= end) {
    return minutes >= start && minutes <= end;
  }
  return minutes >= start || minutes <= end;
}

export interface CompactResultInput {
  readonly label: string;
  readonly body: string;
  readonly shown: number;
  readonly total?: number;
  readonly unit?: string;
  readonly headerNotes?: readonly string[];
  readonly footerNotes?: readonly (string | undefined)[];
  readonly maxChars?: number;
}

export function compactResult({
  label,
  body,
  shown,
  total,
  unit = 'results',
  headerNotes = [],
  footerNotes = [],
  maxChars = COMPACT_MAX_CHARS,
}: CompactResultInput): ToolResult {
  const counted = total ?? shown;
  const countLine =
    counted === shown
      ? `Showing ${shown} ${unit}.`
      : `Showing ${shown} of ${counted} ${unit}.`;

  const sections = [
    label,
    countLine,
    ...headerNotes,
    '',
    body || `(no ${unit})`,
    '',
    ...footerNotes.filter((note): note is string => Boolean(note)),
  ];

  return {
    content: [
      {
        type: 'text',
        text: truncateText(sections.join('\n').trimEnd(), maxChars),
      },
    ],
  };
}

export interface PageInfo {
  readonly hasMore?: boolean;
  readonly cursor?: number | string;
  readonly count?: number;
}

/** Surfaces the continuation cursor so the model does not have to dig it out of raw JSON. */
export function paginationNote(
  toolName: string,
  page: PageInfo
): string | undefined {
  if (!page.hasMore) {
    return undefined;
  }

  const cursorHint =
    page.cursor === undefined ? '' : ` with cursor=${page.cursor}`;

  return `More results exist. Call ${toolName} again${cursorHint} to continue. Pages can repeat records — dedupe on ID.`;
}
