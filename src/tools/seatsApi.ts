import {
  ERROR_BODY_MAX_CHARS,
  ERROR_MESSAGE_MAX_CHARS,
  RAW_MAX_CHARS,
  truncateText,
  type ToolResult,
} from './format.js';

type QueryValue = string | number | boolean | undefined;

interface SeatsApiRequest {
  method?: 'GET' | 'POST';
  query?: Record<string, QueryValue>;
  body?: Record<string, unknown>;
}

export type { ToolResult } from './format.js';

const API_BASE_URL = 'https://seats.aero/partnerapi/';

export async function requestSeatsApi(
  path: string,
  { method = 'GET', query, body }: SeatsApiRequest = {}
): Promise<unknown> {
  const apiKey = process.env.SEATS_API_KEY;

  if (!apiKey) {
    throw new Error('SEATS_API_KEY environment variable is not set');
  }

  const url = new URL(path, API_BASE_URL);

  for (const [name, value] of Object.entries(query ?? {})) {
    if (value !== undefined) {
      url.searchParams.set(name, String(value));
    }
  }

  const response = await fetch(url, {
    method,
    headers: {
      accept: 'application/json',
      'Partner-Authorization': apiKey,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => 'Unknown error');
    throw new Error(
      `Seats.aero API (${response.status}): ${truncateText(
        errorText,
        ERROR_BODY_MAX_CHARS
      )}`
    );
  }

  return await response.json();
}

export function successResult(label: string, data: unknown): ToolResult {
  return {
    content: [
      {
        type: 'text',
        text: `${label}:\n\n${JSON.stringify(data, null, 2)}`,
      },
    ],
  };
}

/**
 * The `raw: true` escape hatch. Still bounded — an unbounded raw response is
 * what overflowed the context window in the first place. Pass `maxChars: 0`
 * to opt out of the cap entirely.
 */
export function rawResult(
  label: string,
  data: unknown,
  maxChars: number = RAW_MAX_CHARS
): ToolResult {
  const [entry] = successResult(label, data).content;

  return {
    content: [{ type: 'text', text: truncateText(entry?.text ?? '', maxChars) }],
  };
}

export function errorResult(action: string, error: unknown): ToolResult {
  const message = error instanceof Error ? error.message : 'Unknown error';

  return {
    content: [
      {
        type: 'text',
        text: truncateText(`Error ${action}: ${message}`, ERROR_MESSAGE_MAX_CHARS),
      },
    ],
    isError: true,
  };
}
