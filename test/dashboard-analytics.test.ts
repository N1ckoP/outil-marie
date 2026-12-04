import test from "node:test";
import assert from "node:assert/strict";

import {
  EVENING_START_TIME,
  isEveningSlot,
  getActivityHours,
  getActivityDayPart,
  isActivityBilled,
  getActivityClientCategory,
  matchesDashboardFilters,
  groupActivitiesByMonth,
  computeDashboardStats
} from "../src/dashboard.ts";

const NO_FILTERS = { startDate: "", endDate: "", department: "", clientCategory: "", dayPart: "" as const };

function act(overrides: any = {}) {
  return {
    name: "Activité",
    date_start: "2025-08-04",
    client_type: "externe",
    department: "",
    distributions: [],
    reservations: [],
    ...overrides
  };
}

const rooms = [
  {
    name: "Salle A",
    pricing_grids: [{ id: "g1", client_types: [{ id: "ct-obnl", name: "OBNL" }, { id: "ct-ext", name: "Externe" }] }]
  }
];

test("evening cutoff: slots starting at/after EVENING_START_TIME are evening, unpadded hours compare numerically", () => {
  assert.equal(EVENING_START_TIME, "17:00");
  assert.equal(isEveningSlot({ start_time: "17:00" }), true);
  assert.equal(isEveningSlot({ start_time: "16:59" }), false);
  assert.equal(isEveningSlot({ start_time: "9:00" }), false);
  assert.equal(isEveningSlot({}), false);
});

test("splits booked hours into day/evening and classifies the activity as soir if any slot is evening", () => {
  const a = act({
    reservations: [
      { slots: [{ date: "2025-08-04", start_time: "08:00", end_time: "12:00" }] },
      { slots: [{ date: "2025-08-04", start_time: "18:00", end_time: "21:30" }] }
    ]
  });
  assert.deepEqual(getActivityHours(a), { dayHours: 4, eveningHours: 3.5 });
  assert.equal(getActivityDayPart(a), "soir");
  assert.equal(getActivityDayPart(act({ reservations: [{ slots: [{ start_time: "08:00", end_time: "10:00" }] }] })), "jour");
});

test("billed = billed_at set", () => {
  assert.equal(isActivityBilled(act({ billed_at: "2025-09-01" })), true);
  assert.equal(isActivityBilled(act({ billed_at: "" })), false);
});

test("client category resolves the pricing-grid client type, falling back to interne/externe", () => {
  assert.equal(getActivityClientCategory(act({ reservations: [{ room_name: "Salle A", tariff_id: "p1::ct-obnl" }] }), rooms), "OBNL");
  assert.equal(getActivityClientCategory(act({ client_type: "interne" }), rooms), "Interne");
  assert.equal(getActivityClientCategory(act({ client_type: "" }), rooms), "Non spécifié");
});

test("date range filter replaces the fiscal year/quarter filter; department/category/day-part narrow it", () => {
  const a = act({ date_start: "2024-03-10", department: "Arts" }); // outside fiscal year 2025-2026
  assert.equal(matchesDashboardFilters(a, "2025-2026", [1, 2, 3, 4], NO_FILTERS, rooms), false);
  const range = { ...NO_FILTERS, startDate: "2024-03-01", endDate: "2024-03-31" };
  assert.equal(matchesDashboardFilters(a, "2025-2026", [1, 2, 3, 4], range, rooms), true);
  assert.equal(matchesDashboardFilters(a, "2025-2026", [1, 2, 3, 4], { ...range, department: "Sports" }, rooms), false);
  assert.equal(matchesDashboardFilters(a, "2025-2026", [1, 2, 3, 4], { ...range, clientCategory: "Externe" }, rooms), true);
  assert.equal(matchesDashboardFilters(a, "2025-2026", [1, 2, 3, 4], { ...range, dayPart: "soir" }, rooms), false);
});

test("groups by month with billed/unbilled hours and revenue (incl. bar lines)", () => {
  const slot = (start: string, end: string) => ({ slots: [{ start_time: start, end_time: end }] });
  const months = groupActivitiesByMonth([
    act({ date_start: "2025-09-02", billed_at: "2025-09-10", reservations: [slot("08:00", "10:00")], distributions: [{ amount: 100 }] }),
    act({ date_start: "2025-08-15", reservations: [slot("18:00", "20:00")], bar_revenue_lines: [{ amount: 30 }] }),
    act({ date_start: "2025-09-20", reservations: [slot("09:00", "10:00")] })
  ]);
  assert.deepEqual(
    months.map(m => [m.key, m.count, m.revenue, m.billedHours, m.unbilledHours, m.dayHours, m.eveningHours]),
    [
      ["2025-08", 1, 30, 0, 2, 0, 2],
      ["2025-09", 2, 100, 2, 1, 3, 0]
    ]
  );
});

test("computeDashboardStats reports billed/unbilled hours and day/evening counts", () => {
  const stats = computeDashboardStats(
    [
      act({ billed_at: "2025-09-01", reservations: [{ slots: [{ start_time: "08:00", end_time: "12:00" }] }] }),
      act({ reservations: [{ slots: [{ start_time: "19:00", end_time: "22:00" }] }] })
    ],
    "2025-2026",
    [1, 2, 3, 4],
    []
  );
  assert.equal(stats.billedHours, 4);
  assert.equal(stats.unbilledHours, 3);
  assert.equal(stats.dayCount, 1);
  assert.equal(stats.eveningCount, 1);
});
