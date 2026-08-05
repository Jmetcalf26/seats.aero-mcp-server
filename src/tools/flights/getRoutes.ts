import type { z } from 'zod';
import { GetRoutesSchema } from '../../schema.js';
import { DEFAULT_MAX_ROWS } from '../format.js';
import { renderRoutes } from '../render.js';
import { errorResult, rawResult, requestSeatsApi } from '../seatsApi.js';

type GetRoutesParams = z.infer<typeof GetRoutesSchema>;

export async function getRoutesTool({
  source,
  raw = false,
  maxRows = DEFAULT_MAX_ROWS,
  rawMaxChars,
}: GetRoutesParams) {
  try {
    const routes = await requestSeatsApi('routes', {
      query: { source },
    });

    if (raw) {
      return rawResult(`Routes for ${source}`, routes, rawMaxChars);
    }

    return renderRoutes(routes, { source, maxRows });
  } catch (error) {
    return errorResult('fetching routes', error);
  }
}
