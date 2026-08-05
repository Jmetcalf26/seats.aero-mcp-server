import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import {
  dayOffset,
  formatDuration,
  formatMiles,
  formatMoney,
  formatPercent,
  inTimeWindow,
  parseLocal,
  renderTable,
  truncateText,
} from '../build/tools/format.js';

test('parseLocal splits the stamp without timezone conversion', () => {
  assert.deepEqual(parseLocal('2026-10-01T23:50:00Z'), {
    date: '2026-10-01',
    time: '23:50',
    minutes: 1430,
  });
  assert.equal(parseLocal(undefined), undefined);
  assert.equal(parseLocal('not-a-stamp'), undefined);
});

test('parseLocal and dayOffset are unaffected by the host timezone', () => {
  const moduleUrl = pathToFileURL(
    resolve(process.cwd(), 'build/tools/format.js')
  ).href;

  const script = `
    import { parseLocal, dayOffset } from ${JSON.stringify(moduleUrl)};
    process.stdout.write(JSON.stringify({
      stamp: parseLocal('2026-10-01T23:50:00Z'),
      offset: dayOffset('2026-10-31', '2026-11-01'),
    }));
  `;

  const run = (timezone) =>
    JSON.parse(
      execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        env: { ...process.env, TZ: timezone },
        encoding: 'utf8',
      })
    );

  const tokyo = run('Asia/Tokyo');
  const honolulu = run('Pacific/Honolulu');

  assert.deepEqual(tokyo, honolulu);
  assert.equal(tokyo.stamp.time, '23:50');
  assert.equal(tokyo.stamp.date, '2026-10-01');
  assert.equal(tokyo.offset, 1);
});

test('inTimeWindow handles open bounds and wrap-around windows', () => {
  assert.equal(inTimeWindow(600), true);
  assert.equal(inTimeWindow(600, '09:00'), true);
  assert.equal(inTimeWindow(480, '09:00'), false);
  assert.equal(inTimeWindow(480, undefined, '09:00'), true);

  // 09:00-13:00, the window used for the LAX-DCA search.
  assert.equal(inTimeWindow(642, '09:00', '13:00'), true);
  assert.equal(inTimeWindow(1290, '09:00', '13:00'), false);

  // 22:00-06:00 wraps past midnight.
  assert.equal(inTimeWindow(30, '22:00', '06:00'), true);
  assert.equal(inTimeWindow(1330, '22:00', '06:00'), true);
  assert.equal(inTimeWindow(720, '22:00', '06:00'), false);
});

test('dayOffset counts whole days across month boundaries', () => {
  assert.equal(dayOffset('2026-10-31', '2026-11-01'), 1);
  assert.equal(dayOffset('2026-11-22', '2026-11-22'), 0);
  assert.equal(dayOffset('2026-12-31', '2027-01-01'), 1);
  assert.equal(dayOffset('bad', '2027-01-01'), 0);
});

test('value formatters render compactly', () => {
  assert.equal(formatMiles(132500), '133k');
  assert.equal(formatMiles(70000), '70.0k');
  assert.equal(formatMiles(950), '950');
  assert.equal(formatMiles(undefined), '-');

  assert.equal(formatMoney(560, 'USD'), 'USD 5.60');
  assert.equal(formatMoney(2560, 'USD'), 'USD 25.60');
  assert.equal(formatMoney(undefined, 'USD'), '-');

  assert.equal(formatDuration(630), '10h30');
  assert.equal(formatDuration(297), '4h57');
  assert.equal(formatDuration(undefined), '-');

  assert.equal(formatPercent(0.47), '+47%');
  assert.equal(formatPercent(0), '+0%');
});

test('renderTable pads columns and honours right alignment', () => {
  const table = renderTable(
    [
      { code: 'AA', miles: 12000 },
      { code: 'ALASKA', miles: 175 },
    ],
    [
      { header: 'PROGRAM', value: (row) => row.code },
      { header: 'MILES', align: 'right', value: (row) => String(row.miles) },
    ]
  );

  const lines = table.split('\n');
  assert.equal(lines[0], 'PROGRAM  MILES');
  assert.equal(lines[1], 'AA       12000');
  assert.equal(lines[2], 'ALASKA     175');
  assert.equal(renderTable([], []), '');
});

test('truncateText caps long text and reports the original size', () => {
  assert.equal(truncateText('short', 100), 'short');
  assert.equal(truncateText('unbounded', 0), 'unbounded');

  const truncated = truncateText('x'.repeat(1000), 100);
  assert.match(truncated, /truncated: showing 100 of 1000 characters/);
  assert.ok(truncated.length < 200);
});
