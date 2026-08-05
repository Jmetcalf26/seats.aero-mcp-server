import type { z } from 'zod';
import { GetTripsSchema } from '../../schema.js';
import { DEFAULT_MAX_ROWS } from '../format.js';
import { renderTripsResponse } from '../render.js';
import { errorResult, rawResult, requestSeatsApi } from '../seatsApi.js';

type GetTripsParams = z.infer<typeof GetTripsSchema>;

export async function getTripsTool({
  id,
  include_filtered,
  raw = false,
  maxRows = DEFAULT_MAX_ROWS,
  rawMaxChars,
}: GetTripsParams) {
  try {
    const trips = await requestSeatsApi(`trips/${encodeURIComponent(id)}`, {
      query: { include_filtered },
    });

    if (raw) {
      return rawResult(`Trips for availability ${id}`, trips, rawMaxChars);
    }

    return renderTripsResponse(trips, { availabilityId: id, maxRows });
  } catch (error) {
    return errorResult('fetching trips', error);
  }
}
