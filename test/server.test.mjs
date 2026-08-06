import assert from 'node:assert/strict';
import test from 'node:test';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

test('server advertises all current Seats.aero tools with JSON schemas', async () => {
  const client = new Client({ name: 'seats-mcp-test', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['build/index.js'],
    cwd: process.cwd(),
    env: { SEATS_API_KEY: 'test-key' },
    stderr: 'pipe',
  });

  try {
    await client.connect(transport);
    const response = await client.listTools();
    const tools = new Map(response.tools.map((tool) => [tool.name, tool]));

    assert.deepEqual([...tools.keys()].sort(), [
      'compare_programs',
      'explore_destinations',
      'find_itineraries',
      'get_bulk_avail',
      'get_flights',
      'get_routes',
      'get_trips',
      'live_search',
      'price_calendar',
      'value_award',
    ]);
    assert.equal(
      tools.get('get_flights').inputSchema.properties.cabins.type,
      'string'
    );
    assert.match(
      tools.get('get_flights').inputSchema.properties.cabins.description,
      /comma-delimited/
    );
    assert.equal(tools.get('live_search').annotations.readOnlyHint, true);

    // Discovery takes exactly one of a preset or an explicit list, and its
    // region enum is generated from the shared sets so the two cannot drift.
    const explore = tools.get('explore_destinations').inputSchema;
    assert.deepEqual(explore.required.sort(), ['cabin', 'originAirport', 'outboundDate']);
    assert.ok(explore.properties.region.enum.includes('caribbean_mexico'));
    assert.ok(explore.properties.region.enum.includes('europe'));
    assert.deepEqual(
      tools.get('live_search').inputSchema.required.sort(),
      ['departureDate', 'destinationAirport', 'originAirport', 'source']
    );

    // Every search tool advertises the compact-output escape hatch.
    assert.equal(
      tools.get('get_flights').inputSchema.properties.raw.type,
      'boolean'
    );
    assert.equal(
      tools.get('get_trips').inputSchema.properties.maxRows.type,
      'integer'
    );

    // value_award is a local calculator, so it touches no outside system.
    assert.equal(tools.get('value_award').annotations.openWorldHint, false);
    assert.equal(
      tools.get('value_award').inputSchema.properties.raw,
      undefined
    );
    assert.deepEqual(
      tools.get('find_itineraries').inputSchema.required.sort(),
      ['cabin', 'destinationAirport', 'originAirport', 'startDate']
    );
  } finally {
    await client.close();
  }
});
