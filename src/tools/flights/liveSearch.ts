import type { z } from 'zod';
import { LiveSearchSchema } from '../../schema.js';
import { DEFAULT_MAX_ROWS } from '../format.js';
import { renderLiveSearch } from '../render.js';
import { errorResult, rawResult, requestSeatsApi } from '../seatsApi.js';

type LiveSearchParams = z.infer<typeof LiveSearchSchema>;

export async function liveSearchTool({
  originAirport,
  destinationAirport,
  departureDate,
  source,
  disable_filters = false,
  show_dynamic_pricing = false,
  seat_count = 1,
  raw = false,
  maxRows = DEFAULT_MAX_ROWS,
  rawMaxChars,
}: LiveSearchParams) {
  try {
    const results = await requestSeatsApi('live', {
      method: 'POST',
      body: {
        origin_airport: originAirport,
        destination_airport: destinationAirport,
        departure_date: departureDate,
        source,
        disable_filters,
        show_dynamic_pricing,
        seat_count,
      },
    });

    if (raw) {
      return rawResult('Live search results', results, rawMaxChars);
    }

    return renderLiveSearch(results, {
      label: `Live search: ${originAirport} -> ${destinationAirport} on ${departureDate} (${source}, ${seat_count} seat${
        seat_count === 1 ? '' : 's'
      })`,
      maxRows,
    });
  } catch (error) {
    return errorResult('running live search', error);
  }
}
