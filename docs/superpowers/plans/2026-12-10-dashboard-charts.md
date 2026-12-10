# Dashboard Quest Charts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add three CSS bar charts (quest type, stars, HR bands) to the admin dashboard, computed client-side from the existing quest data.

**Architecture:** A pure ESM module (`admin/stats.mjs`) turns `state.items` into labelled counts; `admin/admin.js` renders them as CSS bars; `admin/admin.css` styles the bars. No API, D1, or dependency change.

**Tech Stack:** Vanilla JS (ES modules), CSS custom properties, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-10-dashboard-charts-design.md`

## Global Constraints

- No npm dependencies and no build step.
- Admin copy is Indonesian.
- Existing number cards stay; charts sit below them.
- Charts use the existing tokens (`--lime`, `--line`, `--panel`, `--muted`); no new colors or fonts.
- Dashboard must render correctly at 1280 px (sidebar) and 420 px (stacked).

## Review Focus

- Non-numeric or missing `stars`/`hr` must be ignored, not coerced into bucket 0.
- HR band edges must be half-open: 9 → 0–9, 10 → 10–19, 49 → 40–49, 50 → 50–99, 99 → 50–99, 100 → 100+.
- Empty quest list must not produce NaN widths or a broken chart.
- Type totals must match the four number cards.

---

### Task 1: Stats module

**Files:**
- Create: `admin/stats.mjs`
- Test: `tools/stats.test.mjs`

**Interfaces:**
- Produces: `buildCharts(items) -> { types, stars, hr }` where `items` is the `admin/quests` array (`[{ data: { type, stars, hr, ... } }]`) and every chart is `Array<{ label: string, count: number }>`.
- `types`: fixed order `ASSIGNMENT`, `OPTIONAL`, `EVENT`.
- `stars`: labels `'0'`…`'10'` (always 11 entries).
- `hr`: fixed labels `0–9`, `10–19`, `20–29`, `30–39`, `40–49`, `50–99`, `100+`.

- [ ] **Step 1: Write the failing test**

```js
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test tools/stats.test.mjs`
Expected: FAIL — cannot find module `../admin/stats.mjs`.

- [ ] **Step 3: Implement `buildCharts(items)` in `admin/stats.mjs`**

```js
const TYPES = ['ASSIGNMENT', 'OPTIONAL', 'EVENT'];
const HR_BANDS = [
  ['0–9', 0, 10],
  ['10–19', 10, 20],
  ['20–29', 20, 30],
  ['30–39', 30, 40],
  ['40–49', 40, 50],
  ['50–99', 50, 100],
  ['100+', 100, Infinity],
];

export function buildCharts(items) {
  const quests = (items || []).map((item) => item?.data ?? {});
  const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

  const types = TYPES.map((type) => ({ label: type, count: quests.filter((quest) => quest.type === type).length }));

  const stars = Array.from({ length: 11 }, (_, value) => ({
    label: String(value),
    count: quests.filter((quest) => number(quest.stars) === value).length,
  }));

  const hr = HR_BANDS.map(([label, min, max]) => ({
    label,
    count: quests.filter((quest) => {
      const value = number(quest.hr);
      return value !== null && value >= min && value < max;
    }).length,
  }));

  return { types, stars, hr };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test tools/stats.test.mjs`
Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add admin/stats.mjs tools/stats.test.mjs
git commit -m "feat: add dashboard chart data module"
```

---

### Task 2: Dashboard rendering, styles, and verification

**Files:**
- Modify: `admin/index.html:76`
- Modify: `admin/admin.js` (import, helpers, dashboard branch)
- Modify: `admin/admin.css`
- Modify: `README.md` (test command)

**Interfaces:**
- Consumes: `buildCharts(items)` from Task 1.
- Produces: `barChart(rows)`, `columnChart(rows)`, `chartsPanel(charts)` returning HTML strings used only inside the dashboard view.

- [ ] **Step 1: Load `admin.js` as a module**

In `admin/index.html`, change `<script src="admin.js"></script>` to `<script type="module" src="admin.js"></script>`.

- [ ] **Step 2: Import and add the render helpers**

At the top of `admin/admin.js`:

```js
import { buildCharts } from './stats.mjs';
```

Add after `esc`:

```js
function barChart(rows) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  return `<div class="chart-rows">${rows.map((row) => `
    <div class="chart-row">
      <span class="chart-label">${esc(row.label)}</span>
      <div class="chart-track"><div class="chart-fill" style="--v:${(row.count / max) * 100}%"></div></div>
      <b class="chart-value">${row.count}</b>
    </div>`).join('')}</div>`;
}

function columnChart(rows) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  return `<div class="chart-cols">${rows.map((row) => `
    <div class="chart-col">
      <div class="chart-col-track"><div class="chart-col-fill" style="--v:${(row.count / max) * 100}%"><b>${row.count}</b></div></div>
      <span class="chart-label">${esc(row.label)}</span>
    </div>`).join('')}</div>`;
}

function chartsPanel(charts) {
  return `<section class="charts">
    <figure class="chart"><figcaption>Bintang quest</figcaption>${columnChart(charts.stars)}</figure>
    <figure class="chart"><figcaption>Tipe quest</figcaption>${barChart(charts.types)}</figure>
    <figure class="chart"><figcaption>Band HR</figcaption>${barChart(charts.hr)}</figure>
  </section>`;
}
```

- [ ] **Step 3: Insert the panel in the dashboard view**

Inside `if (state.view === 'dashboard')`, before the `$('app').innerHTML` assignment:

```js
const charts = buildCharts(state.items);
```

In the dashboard template, immediately after the closing `</div>` of `.cards` and before the final `<p class="sub">`:

```js
${state.items.length ? chartsPanel(charts) : '<p class="sub">Belum ada data quest.</p>'}
```

- [ ] **Step 4: Add the styles**

Append to `admin/admin.css` before the `@media (max-width: 900px)` block:

```css
.charts { display: grid; grid-template-columns: 1.6fr 1fr 1fr; gap: 1px; background: var(--line); border: 1px solid var(--line); margin-bottom: 28px; }
.chart { margin: 0; background: var(--panel); padding: 18px 20px; }
.chart figcaption { font-size: 10px; letter-spacing: 1.6px; color: var(--muted); font-weight: 700; text-transform: uppercase; margin-bottom: 14px; }
.chart-rows { display: grid; gap: 8px; }
.chart-row { display: grid; grid-template-columns: 74px minmax(0, 1fr) 30px; align-items: center; gap: 8px; }
.chart-label { font-size: 10px; letter-spacing: .8px; color: var(--muted); }
.chart-track { height: 10px; background: #121712; border: 1px solid var(--line); }
.chart-fill { width: var(--v, 0%); height: 100%; background: var(--lime); min-width: 2px; }
.chart-value { font: 600 12px 'Barlow Condensed', Arial, sans-serif; color: var(--ink); text-align: right; }
.chart-cols { display: flex; align-items: flex-end; gap: 4px; height: 150px; padding-top: 16px; }
.chart-col { flex: 1; min-width: 0; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; gap: 5px; }
.chart-col-track { flex: 1; display: flex; align-items: flex-end; }
.chart-col-fill { position: relative; width: 100%; height: var(--v, 0%); min-height: 2px; background: var(--lime); }
.chart-col-fill b { position: absolute; left: 0; right: 0; bottom: 100%; font: 600 10px 'Barlow Condensed', Arial, sans-serif; color: var(--muted); text-align: center; }
.chart-col .chart-label { text-align: center; font-size: 9px; }
```

Inside the existing `@media (max-width: 900px)` block add:

```css
.charts { grid-template-columns: 1fr; }
.chart-cols { height: 120px; }
```

- [ ] **Step 5: Update the README test command**

Change the tests line to:
`node --test tools/quests.test.mjs tools/auth.test.mjs tools/accounts.test.mjs tools/stats.test.mjs tools/api.test.mjs`

- [ ] **Step 6: Verify in the browser**

Start `npx wrangler pages dev . --port 8788 --ip 127.0.0.1`, log in as admin, and check `/admin/`:
1. three charts render under the cards; type counts equal the four cards (ASSIGNMENT/OPTIONAL/EVENT);
2. star column 0 is the tallest and shows the real count;
3. at 420 px the charts stack and nothing overflows horizontally;
4. no console error about module loading.

- [ ] **Step 7: Run the full suite**

Run: `node --test tools/quests.test.mjs tools/auth.test.mjs tools/accounts.test.mjs tools/stats.test.mjs tools/api.test.mjs`
Expected: PASS, 0 failures.

- [ ] **Step 8: Commit**

```bash
git add admin/index.html admin/admin.js admin/admin.css README.md
git commit -m "feat: add quest distribution charts to the admin dashboard"
```