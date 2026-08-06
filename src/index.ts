import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import {
  CompareProgramsSchema,
  ExploreDestinationsSchema,
  FindItinerariesSchema,
  GetBulkAvailSchema,
  GetFlightsSchema,
  GetRoutesSchema,
  GetTripsSchema,
  LiveSearchSchema,
  PriceCalendarSchema,
  ValueAwardSchema,
} from './schema.js';
import { compareProgramsTool } from './tools/analysis/comparePrograms.js';
import { exploreDestinationsTool } from './tools/analysis/exploreDestinations.js';
import { findItinerariesTool } from './tools/analysis/findItineraries.js';
import { priceCalendarTool } from './tools/analysis/priceCalendar.js';
import { valueAwardTool } from './tools/analysis/valueAward.js';
import { getBulkAvailTool } from './tools/flights/getBulkAvail.js';
import { getFlightsTool } from './tools/flights/getFlights.js';
import { getRoutesTool } from './tools/flights/getRoutes.js';
import { getTripsTool } from './tools/flights/getTrips.js';
import { liveSearchTool } from './tools/flights/liveSearch.js';

const readOnlyToolAnnotations = {
  readOnlyHint: true,
  idempotentHint: true,
  openWorldHint: true,
} as const;

/** value_award is a local calculator — it touches no external system. */
const pureToolAnnotations = {
  readOnlyHint: true,
  idempotentHint: true,
  openWorldHint: false,
} as const;

function createServer() {
  const server = new McpServer(
    {
      name: 'seats-mcp',
      version: '1.4.0',
    },
    {
      instructions: `This server provides tools to search for award flight availability through seats.aero.

Responses are compact tables, not raw JSON. Every search tool accepts raw: true to return the full
Seats.aero payload instead — those can exceed 100,000 characters, so use raw only when a specific
field is missing from the compact output. maxRows controls how many rows are rendered.

Search tools (each call consumes partner API quota, roughly 1,000 calls/day):
1. get_flights: cached search for a route and date range. 1 API call.
   - Requires origin and destination airports; optional dates, cabins, carriers, and sources.
2. get_bulk_avail: cached availability for one mileage program, optionally by region. 1 API call.
3. get_routes: every route tracked for one mileage program. 1 API call, thousands of rows.
4. get_trips: flight-level detail for one Availability ID returned by get_flights. 1 API call.
5. live_search: live search for one exact route, date, and program. 1 API call, takes 5-15 seconds.

Analysis tools (these derive the answer server-side — prefer them over post-processing raw JSON):
6. price_calendar: cheapest miles per date across a range, per program and cabin. 1-5 API calls.
7. explore_destinations: cheapest award price per DESTINATION from one or more origins, over a
   named region set or an explicit candidate list. 1 API call one-way, 2 round-trip. Answers
   "where can I go cheaply?". Ask which part of the world first if the user has not said.
   Returns prices only - no flight numbers and no times, by design.
8. find_itineraries: filter itineraries by local departure/arrival window, stops, and seat count,
   then rank by mileage, duration, or departure time. 1-3 API calls.
9. compare_programs: group the same physical flight (same flight numbers and date) across mileage
   programs to expose price differences. 1-3 API calls.
10. value_award: cents-per-mile valuation of candidate awards against a cash price. No API calls.

Typical flow: explore_destinations to choose a city -> price_calendar to choose a date ->
find_itineraries or compare_programs to choose a
flight -> get_trips for segment detail -> value_award to check the redemption against cash.

Departure and arrival times from this API carry a Z suffix but are LOCAL airport times. Do not
convert them to another time zone.

Note: All operations require a valid SEATS_API_KEY environment variable.
You should only use the tools provided by this server for flight searches.

Cabin classes available: economy, premium, business, first
Date format required: YYYY-MM-DD; times use HH:MM 24-hour local
Sources supported: eurobonus, virginatlantic, aeromexico, american, delta, etihad, united, emirates, aeroplan, alaska, velocity, qantas, connectmiles, azul, smiles, flyingblue, jetblue, qatar, turkish, singapore, ethiopian, saudia, finnair, lufthansa, frontier, and spirit.`,
    }
  );

  server.registerTool(
    'get_flights',
    {
      description: 'Get cached award flights on seats.aero.',
      inputSchema: GetFlightsSchema,
      annotations: readOnlyToolAnnotations,
    },
    getFlightsTool
  );

  server.registerTool(
    'get_bulk_avail',
    {
      description: 'Find bulk availability for a particular source.',
      inputSchema: GetBulkAvailSchema,
      annotations: readOnlyToolAnnotations,
    },
    getBulkAvailTool
  );

  server.registerTool(
    'get_routes',
    {
      description: 'Get routes for a particular source.',
      inputSchema: GetRoutesSchema,
      annotations: readOnlyToolAnnotations,
    },
    getRoutesTool
  );

  server.registerTool(
    'get_trips',
    {
      description:
        'Get flight-level trip details for a cached Availability object.',
      inputSchema: GetTripsSchema,
      annotations: readOnlyToolAnnotations,
    },
    getTripsTool
  );

  server.registerTool(
    'live_search',
    {
      description:
        'Run a live award search for one route, date, and mileage program.',
      inputSchema: LiveSearchSchema,
      annotations: readOnlyToolAnnotations,
    },
    liveSearchTool
  );

  server.registerTool(
    'price_calendar',
    {
      description:
        'Compare the cheapest award mileage per date across a date range, mileage program, and cabin. Uses 1-5 Seats.aero API calls (one per page).',
      inputSchema: PriceCalendarSchema,
      annotations: readOnlyToolAnnotations,
    },
    priceCalendarTool
  );

  server.registerTool(
    'explore_destinations',
    {
      description:
        'Cheapest award price per destination, ranked. Answers "where can I go cheaply?".',
      inputSchema: ExploreDestinationsSchema,
      annotations: readOnlyToolAnnotations,
    },
    exploreDestinationsTool
  );

  server.registerTool(
    'find_itineraries',
    {
      description:
        'Find and rank award itineraries by local departure/arrival time window, stops, duration, and minimum seats. Uses 1-3 Seats.aero API calls.',
      inputSchema: FindItinerariesSchema,
      annotations: readOnlyToolAnnotations,
    },
    findItinerariesTool
  );

  server.registerTool(
    'compare_programs',
    {
      description:
        'Group the same physical flight across mileage programs to expose price differences for identical metal. Uses 1-3 Seats.aero API calls.',
      inputSchema: CompareProgramsSchema,
      annotations: readOnlyToolAnnotations,
    },
    compareProgramsTool
  );

  server.registerTool(
    'value_award',
    {
      description:
        'Value candidate awards in cents per mile against a cash price. Pure calculation — makes no Seats.aero API calls.',
      inputSchema: ValueAwardSchema,
      annotations: pureToolAnnotations,
    },
    valueAwardTool
  );

  return server;
}

serveStdio(createServer);
