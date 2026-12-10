import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCharts } from '../admin/stats.mjs';

const item = (data) => ({ data });

test('type totals and the full star series', () => {
  const charts = buildCharts([
    item({ type: 'ASSIGNMENT', stars: 0, hr: 0 }),
    item({ type: 'ASSIGNMENT', stars: 0, hr: 100 }),
    item({ type: 'OPTIONAL', stars: 10, hr: 41 }),
    item({ type: 'EVENT', stars: 5, hr: 10 }),
  ]);
  assert.deepEqual(charts.types, [
    { label: 'ASSIGNMENT', count: 2 },
    { label: 'OPTIONAL', count: 1 },
    { label: 'EVENT', count: 1 },
  ]);
  assert.equal(charts.stars.length, 11);
  assert.deepEqual(charts.stars[0], { label: '0', count: 2 });
  assert.deepEqual(charts.stars[5], { label: '5', count: 1 });
  assert.deepEqual(charts.stars[10], { label: '10', count: 1 });
});

test('HR bands use half-open edges', () => {
  const charts = buildCharts([0, 9, 10, 49, 50, 99, 100, 1000].map((hr) => item({ type: 'EVENT', stars: 1, hr })));
  assert.deepEqual(charts.hr, [
    { label: '0–9', count: 2 },
    { label: '10–19', count: 1 },
    { label: '20–29', count: 0 },
    { label: '30–39', count: 0 },
    { label: '40–49', count: 1 },
    { label: '50–99', count: 2 },
    { label: '100+', count: 2 },
  ]);
});

test('missing or non-numeric values are ignored, and empty input is safe', () => {
  const charts = buildCharts([item({ type: 'EVENT', stars: 'x', hr: null }), item({ type: 'EVENT' })]);
  assert.equal(charts.stars.reduce((sum, row) => sum + row.count, 0), 0);
  assert.equal(charts.hr.reduce((sum, row) => sum + row.count, 0), 0);
  assert.deepEqual(buildCharts([]).types.map((row) => row.count), [0, 0, 0]);
});