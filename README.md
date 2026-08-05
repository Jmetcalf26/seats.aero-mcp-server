[![License: MPL 2.0](https://img.shields.io/badge/License-MPL_2.0-brightgreen.svg)](https://opensource.org/licenses/MPL-2.0)

# seats.aero MCP server

## Not affiliated with seats.aero

A minimal TypeScript MCP server for searching award availability through the [Seats.aero partner API](https://developers.seats.aero/reference/getting-started-p).

You need a Seats.aero partner API key. Eligible Seats.aero Pro users can generate one from their Seats.aero settings; usage remains subject to the Seats.aero terms and API limits.

## Setup

Requires Node.js 20 or newer.

```sh
pnpm install
pnpm build
pnpm start
```

Set `SEATS_API_KEY` in your MCP client configuration:

```json
{
  "mcpServers": {
    "seats": {
      "command": "node",
      "args": ["/absolute/path/to/seats-mcp/build/index.js"],
      "env": {
        "SEATS_API_KEY": "YOUR_SEATS_AERO_API_KEY"
      }
    }
  }
}
```

## Tools

### Search tools

| Tool | Seats.aero endpoint | Purpose |
| --- | --- | --- |
| `get_flights` | [Cached Search](https://developers.seats.aero/reference/cached-search) | Search cached availability across airports, dates, cabins, carriers, and mileage programs. |
| `get_bulk_avail` | [Bulk Availability](https://developers.seats.aero/reference/get-availability) | Retrieve many cached availability objects from one mileage program. |
| `get_routes` | [Get Routes](https://developers.seats.aero/reference/get-routes-1) | List routes tracked for one mileage program. |
| `get_trips` | [Get Trips](https://developers.seats.aero/reference/get-trips) | Retrieve flight-level details for an Availability object. |
| `live_search` | [Live Search](https://developers.seats.aero/reference/live-search) | Search a specific route and date live for one mileage program. |

### Analysis tools

These derive an answer from the cached-search endpoint rather than wrapping a new one, so the model does not have to post-process raw JSON.

| Tool | Seats.aero endpoint | Purpose |
| --- | --- | --- |
| `price_calendar` | derived — composes Cached Search | Cheapest miles per date across a range, broken out by program and cabin. |
| `find_itineraries` | derived — composes Cached Search | Filter itineraries by local departure/arrival window, stops, duration, and minimum seats, then rank them. |
| `compare_programs` | derived — composes Cached Search | Group the same physical flight across programs to expose price differences for identical metal. |
| `value_award` | none — local calculation | Value candidate awards in cents per mile against a cash price. |

Cached search accepts comma-delimited airport lists (`SFO,LAX`), cabin lists (`economy,business`), carrier lists (`DL,AA`), and source lists (`aeroplan,united`). Dates use `YYYY-MM-DD` and times use 24-hour `HH:MM`.

Live searches can be slower and consume a partner API call. Prefer `get_flights` when cached availability is sufficient.

A typical flow is `price_calendar` to choose a date, then `find_itineraries` or `compare_programs` to choose a flight, then `get_trips` for segment detail, then `value_award` to check the redemption against a cash fare.

## Output size

Raw Seats.aero payloads are large enough to overflow a model context window on a single call — one `get_trips` response measured 193,024 characters, and `get_routes` for Alaska returns 8,130 routes across 1.8 MB. Every tool therefore renders a compact table by default:

- **`raw: true`** returns the full unprojected JSON instead, capped at 60,000 characters.
- **`rawMaxChars`** raises or removes that cap (`0` disables it).
- **`maxRows`** controls how many rows the compact table renders (default 25).

`get_flights` and `get_bulk_avail` default to `take: 100` rather than the API's 500. Compact output surfaces the continuation `cursor` and `hasMore` as a readable hint, and notes that pages can repeat records so results should be deduplicated on `ID`.

Departure and arrival timestamps carry a `Z` suffix but are **local airport times**. The server never timezone-converts them, and neither should you.

A seat count of `?` means the mileage program does not publish one — Seats.aero reports `0` for those, which is not the same as zero availability. Such rows are exempt from `minSeats` filtering so they are not silently hidden; confirm availability with the airline.

## API quota

Pro keys allow roughly 1,000 partner API calls per day. Each search tool costs one call. The analysis tools page the cached-search endpoint and accept a `maxPages` parameter — `price_calendar` allows 1–5 pages (default 2), `find_itineraries` and `compare_programs` allow 1–3 (default 1). Each page is one call, and every response reports how many it used. `value_award` makes no calls.

## Development

```sh
pnpm test
```

The tests build the server and exercise request construction with a mocked Seats.aero API.
