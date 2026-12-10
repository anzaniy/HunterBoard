# Dashboard Quest Charts — Design

**Date:** 2026-12-10
**Status:** awaiting approval

## Intent

The admin dashboard shows four number cards. Add three small charts underneath so an admin can see the shape of the quest data at a glance, not just totals.

## Scope

Three charts, all computed client-side from the already-loaded `admin/quests` response:

1. **Quest per type** — horizontal bars: ASSIGNMENT, OPTIONAL, EVENT.
2. **Stars** — vertical columns for every value 0–10 (0 is legitimately the largest group).
3. **HR bands** — horizontal bars: 0–9, 10–19, 20–29, 30–39, 40–49, 50–99, 100+.

Each bar/column shows its label and count. Empty data shows “Belum ada data.” instead of a blank chart.

## Non-goals

- No visit/traffic chart: only a single total counter exists and adding history needs a schema change.
- No filtering, tooltips, animation, drill-down, or new page.
- No API, D1, or dependency change.
- Existing number cards stay.

## Approach

**Chosen: CSS bars.** A bar is a `<div>` with `--v` (percentage) driving `width`/`height`; labels and values are plain text. It survives without JS layout math, needs no canvas sizing, and reuses `--lime`, `--line`, `--panel`, `--muted`.

Rejected: inline SVG (more code for axes we do not need, harder responsive text); chart library (violates the project's no-dependencies rule).

## Parts

- `admin/stats.mjs` (new, ESM): `buildCharts(items)` returns `{ types, stars, hr }`, each an array of `{ label, count }`; HR banding and the 0–10 star range live here so the binning is testable without a DOM.
- `admin/admin.js`: import `buildCharts`, render a `<section class="charts">` after the cards on the dashboard view.
- `admin/index.html`: script tag becomes `type="module"`.
- `admin/admin.css`: `.charts` grid (three columns desktop, stacked ≤900 px), bar/column styles.
- `tools/stats.test.mjs`: unit tests for type totals, the full 0–10 star series, and HR band edges (9/10, 49/50, 99/100, 100+).

## Acceptance

- Dashboard shows the three charts with correct counts for the current 155-quest seed.
- Charts stack cleanly at 420 px wide and fit beside the sidebar at 1280 px.
- `node --test tools/stats.test.mjs` plus the existing suite passes.
- No new network request, dependency, or database change.