/**
 * Structured award-search logic, free of MCP and of text rendering.
 *
 * This is the entire supported import surface for non-MCP consumers. Import
 * `seats-mcp/core`, never the package root — the root module calls
 * `serveStdio()` at load time and would spawn an MCP server.
 */

export {
  normalizeAirport,
  normalizeAirports,
  routeOf,
  UNKNOWN_AIRPORT,
} from './airports.js';

export {
  buildDestinationBoard,
  fetchDestinationBoard,
  resolveDestinations,
  DISCOVERY_NO_FLIGHT_DETAIL_NOTE,
  MIXED_PROGRAM_TOTAL_NOTE,
  UNPUBLISHED_SEATS_NOTE,
  type CurrencyAmount,
  type DestinationBoard,
  type DestinationBoardInput,
  type DestinationRow,
  type DestinationSearch,
  type LegQuote,
  type LegRecords,
  type ResolvedDestinations,
  type UnexpectedRoute,
} from './destinations.js';

export {
  describeDestinationSets,
  destinationSet,
  DESTINATION_SETS,
  DESTINATION_SET_NAMES,
  type DestinationSet,
  type DestinationSetName,
} from './destinationSets.js';

export {
  buildPriceCalendar,
  cellFor,
  fetchPriceCalendar,
  type PriceCalendar,
  type PriceCalendarDay,
  type PriceCell,
  type ProgramCoverage,
} from './priceCalendar.js';

export {
  filterItineraries,
  searchItineraries,
  type ItineraryFilter,
  type ItineraryResult,
  type ItinerarySearch,
  type ItinerarySort,
} from './itineraries.js';

export {
  compareProgramOffers,
  fetchProgramComparison,
  type ComparisonResult,
  type ComparisonSearch,
  type CompareOptions,
  type FlightComparison,
  type ProgramOffer,
} from './comparePrograms.js';

export {
  awardFromTrip,
  valueAwards,
  type AmountBasis,
  type AwardInput,
  type Valuation,
  type ValuationInput,
  type ValuedAward,
} from './valueAward.js';

// Collection and upstream shapes, reusable as-is.
export {
  collectAvailability,
  collectTrips,
  scanNote,
  type CollectedTrip,
  type CollectOptions,
  type CollectResult,
} from '../tools/analysis/collect.js';

export {
  cabinLetterFor,
  CABIN_LETTERS,
  CABIN_LETTER_NAMES,
  CABIN_LETTER_ORDER,
  type CabinLetter,
  type SeatsAvailability,
  type SeatsTrip,
} from '../tools/seatsTypes.js';

export {
  formatDuration,
  formatMiles,
  formatMoney,
  inTimeWindow,
  parseLocal,
} from '../tools/format.js';

export { CABIN_CLASSES, REGIONS, SOURCES } from '../schema.js';
export type { CabinClass, Source } from '../schema.js';
