import type { z } from 'zod';
import { GetBulkAvailSchema } from '../../schema.js';
import { DEFAULT_MAX_ROWS } from '../format.js';
import { renderAvailabilitySearch } from '../render.js';
import { errorResult, rawResult, requestSeatsApi } from '../seatsApi.js';

type GetBulkAvailParams = z.infer<typeof GetBulkAvailSchema>;

export async function getBulkAvailTool(params: GetBulkAvailParams) {
  const {
    source,
    cabinClass,
    startDate,
    endDate,
    originRegion,
    destinationRegion,
    cursor,
    take = 100,
    skip = 0,
    include_filtered,
    raw = false,
    maxRows = DEFAULT_MAX_ROWS,
    rawMaxChars,
  } = params;

  try {
    const availability = await requestSeatsApi('availability', {
      query: {
        source,
        cabin: cabinClass,
        start_date: startDate,
        end_date: endDate,
        origin_region: originRegion,
        destination_region: destinationRegion,
        take,
        cursor,
        skip,
        include_filtered,
      },
    });

    if (raw) {
      return rawResult(`Availability on ${source}`, availability, rawMaxChars);
    }

    return renderAvailabilitySearch(availability, {
      label: `Bulk availability on ${source}`,
      toolName: 'get_bulk_avail',
      maxRows,
    });
  } catch (error) {
    return errorResult('searching bulk availability', error);
  }
}
