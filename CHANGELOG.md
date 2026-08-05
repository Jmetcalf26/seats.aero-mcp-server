# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.3.0] - 2026-08-05

### Added

- Added `src/core/`, a structured API free of MCP and of text rendering, so
  non-MCP consumers can reuse the award logic. Each analysis tool is now a pure
  function plus a thin async orchestrator, with the tool reduced to
  orchestrator + renderer:
  `buildPriceCalendar`/`fetchPriceCalendar`, `filterItineraries`/`searchItineraries`,
  `compareProgramOffers`/`fetchProgramComparison`, and `valueAwards`.
- Added an `exports` map. The package root calls `serveStdio()` at load time and
  spawns an MCP server, so non-MCP consumers must import `seats-mcp/core`.
- Added `awardFromTrip`, the single supported conversion from a `CollectedTrip`
  to a `valueAwards` input. Seats.aero reports taxes in minor units while
  `valueAwards` works in major units, so passing `CollectedTrip.taxes` straight
  through overstated taxes 100x. That conversion now lives in exactly one place.
- Added `test/core.test.mjs` — 17 tests over the pure functions with no `fetch`
  mocking at all.

### Changed

- Price calendar days now expose cells as an array rather than a `Map`. A `Map`
  serialises to `{}`, and this structure crosses a JSON boundary.

## [1.2.0] - 2026-08-05

**Breaking for consumers of tool output:** all five existing tools now return a
compact table by default instead of the full Seats.aero JSON. Pass `raw: true`
to restore the previous payload.

### Added

- Added `price_calendar` for the cheapest award mileage per date across a date
  range, broken out by mileage program and cabin.
- Added `find_itineraries` for filtering itineraries by local departure and
  arrival window, stops, duration, and minimum seats, ranked by mileage,
  duration, or departure time.
- Added `compare_programs` for grouping the same physical flight across mileage
  programs to expose price differences for identical metal.
- Added `value_award` for cents-per-mile valuation of candidate awards against a
  cash price. It makes no API calls and is annotated `openWorldHint: false`.
- Added `raw`, `maxRows`, and `rawMaxChars` output controls to every search tool.
- Added a projection layer: `format.ts` for generic table and value formatting,
  `seatsTypes.ts` for upstream shapes and tolerant field accessors, and
  `render.ts` for domain projections.
- Added `analysis/collect.ts`, which pages the cached-search endpoint,
  deduplicates records on `ID`, and reports the API calls each tool consumed.
- Added `test/format.test.mjs` and `test/analysis.test.mjs`, including a case
  that re-runs timestamp parsing under non-UTC timezones.

### Changed

- Changed default output for `get_flights`, `get_bulk_avail`, `get_routes`,
  `get_trips`, and `live_search` to a compact table. Raw payloads regularly
  exceeded 190,000 characters and overflowed model context windows.
- Changed the cached-search and bulk-availability `take` default from 500 to 100.
- Truncated upstream error bodies to 500 characters and tool error messages to
  2,000, so an HTML error page can no longer flood a response.
- Bounded the `raw` escape hatch at 60,000 characters by default.
- Rewrote the server `instructions` to document the compact-output contract, the
  per-tool API quota cost, the recommended tool flow, and the fact that
  Seats.aero timestamps are local airport times despite their `Z` suffix.
- Moved `ToolResult` into `format.ts`, re-exported from `seatsApi.ts`.

### Fixed

- Fixed trip rendering for itineraries whose timestamps appear only on segments
  rather than at trip level; departure and arrival now fall back to the first
  and last segment.
- Fixed `minSeats` discarding every result from programs that do not publish
  seat counts. Seats.aero reports `0` for those (American among them), which the
  filter read as zero availability, so a default `minSeats` of 1 silently hid
  all American fares. Zero is now treated as "not reported", rendered `?`, and
  exempt from the filter.

## [1.1.0] - 2026-08-03

### Added

- Added `get_trips` for retrieving flight-level details from a cached
  Availability object.
- Added `live_search` for running an exact-route, exact-date search against a
  mileage program.
- Added support for the Finnair Plus, Lufthansa Miles & More, Frontier, and
  Spirit mileage-program sources.
- Added `include_filtered` support to bulk availability searches.
- Added comma-delimited multi-airport and multi-cabin cached searches.
- Added a shared Seats.aero API client for authentication, query construction,
  JSON requests, and consistent MCP error responses.
- Added request-construction tests and an end-to-end MCP stdio handshake test
  covering all five tools and their advertised JSON schemas.
- Added a tracked `pnpm-lock.yaml` for reproducible dependency installation.

### Changed

- Migrated from `@modelcontextprotocol/sdk` v1 to the split MCP TypeScript SDK
  v2 packages: `@modelcontextprotocol/server` and
  `@modelcontextprotocol/client`.
- Upgraded Zod from v3 to v4 and registered complete Standard Schema objects
  with `registerTool`.
- Switched stdio startup to the v2 `serveStdio` server factory.
- Marked Seats.aero tools as read-only, idempotent, and open-world operations.
- Updated cached-search and bulk-availability defaults to the documented 500
  results.
- Updated schemas with stricter date, airport, cabin, region, source,
  pagination, and seat-count validation.
- Preserved `departureDate` and `cabinClass` as deprecated compatibility aliases
  for the documented date-range and `cabins` parameters.
- Updated the README, package metadata, and Docker build for Node.js 20+, MCP
  SDK v2, and frozen pnpm installs.

### Fixed

- Fixed cached-search cursors being accepted by the schema but omitted from API
  requests.
- Fixed the invalid default `order_by=price`; the parameter is now omitted for
  default ordering and only sends the documented `lowest_mileage` value.
- Fixed single-date searches to use documented `start_date` and `end_date`
  parameters rather than the undocumented `departure_date` query parameter.
- Fixed inconsistent Seats.aero authentication, HTTP error handling, and
  response formatting across tools.
- Fixed the Docker build referencing an unavailable lockfile while still using
  non-reproducible dependency installation.

### Removed

- Removed the obsolete Smithery configuration.
