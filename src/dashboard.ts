/**
 * dashboard.ts - Dashboard view KPI computation (pure, no DOM, unit-tested directly).
 * The rendering (stat cards, Chart.js visualizations) resides in src/components/dashboard-view.tsx (React).
 *
 * Kept as a separate plain .ts module (rather than folded into dashboard-view.tsx) so the test
 * suite can still import computeDashboardStats through plain test runners: Node's built-in
 * TypeScript support strips .ts but does not execute JSX.
 */
import { getFiscalYear, getQuarterNumber, getActiveSalaryRate, getActiveSalaryOvertimeRate } from "./state/state.ts";
import { getRoomsTariffTotal, calculateHoursFromTimes } from "./utils/utils.ts";
import { getRevenueLines } from "./services/excel-export-utils.ts";

// A reservation slot starting at/after this time counts as "soir" (evening); earlier ones as "jour".
export const EVENING_START_TIME = "17:00";

function timeToMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + (m || 0);
}

function isEveningSlot(slot: { start_time?: string }): boolean {
  return !!slot.start_time && timeToMinutes(slot.start_time) >= timeToMinutes(EVENING_START_TIME);
}

// Booked hours of an activity (sum of its reservation slots), split into day/evening slots.
function getActivityHours(act: any): { dayHours: number; eveningHours: number } {
  let dayHours = 0;
  let eveningHours = 0;
  (act.reservations || []).forEach((r: any) =>
    (r.slots || []).forEach((s: any) => {
      const h = calculateHoursFromTimes(s.start_time, s.end_time);
      if (isEveningSlot(s)) eveningHours += h;
      else dayHours += h;
    })
  );
  return { dayHours, eveningHours };
}

// An activity is "soir" as soon as one of its slots is an evening slot, "jour" otherwise.
function getActivityDayPart(act: any): "jour" | "soir" {
  return (act.reservations || []).some((r: any) => (r.slots || []).some(isEveningSlot)) ? "soir" : "jour";
}

// "Facturée" = marked billed in the Facturation tab (billed_at set), same marker deriveActivityState uses.
function isActivityBilled(act: any): boolean {
  return !!act.billed_at;
}

// Client category = the pricing-grid client type picked on the activity's reservations (tariff_id
// is "parameterId::clientTypeId"), falling back to the activity's interne/externe flag.
function getActivityClientCategory(act: any, rooms: any[]): string {
  const names = new Set<string>();
  (act.reservations || []).forEach((r: any) => {
    const ctId = (r.tariff_id || "").split("::")[1];
    if (!ctId) return;
    const room = rooms.find(rm => rm.name === r.room_name);
    const ct = (room?.pricing_grids || []).flatMap((g: any) => g.client_types || []).find((c: any) => c.id === ctId);
    if (ct?.name) names.add(ct.name);
  });
  if (names.size > 0) return [...names].join(", ");
  if (act.client_type === "interne") return "Interne";
  if (act.client_type === "externe") return "Externe";
  return "Non spécifié";
}

export interface DashboardFilters {
  startDate: string; // when startDate or endDate is set, replaces the fiscal year/quarter filter
  endDate: string;
  department: string;
  clientCategory: string;
  dayPart: "" | "jour" | "soir";
}

function matchesDashboardFilters(
  act: any,
  selectedYear: string,
  selectedQuarters: number[],
  filters?: DashboardFilters,
  rooms: any[] = []
): boolean {
  if (act.deleted || act.name.trim() === "") return false;
  if (filters && (filters.startDate || filters.endDate)) {
    if (!act.date_start) return false;
    if (filters.startDate && act.date_start < filters.startDate) return false;
    if (filters.endDate && act.date_start > filters.endDate) return false;
  } else {
    const actQuarter = getQuarterNumber(act.date_start);
    if (getFiscalYear(act.date_start) !== selectedYear || actQuarter === null || !selectedQuarters.includes(actQuarter)) return false;
  }
  if (!filters) return true;
  if (filters.department && (act.department || "") !== filters.department) return false;
  if (filters.clientCategory && getActivityClientCategory(act, rooms) !== filters.clientCategory) return false;
  if (filters.dayPart && getActivityDayPart(act) !== filters.dayPart) return false;
  return true;
}

interface ActivityGroup {
  key: string;
  count: number;
  revenue: number;
  billedHours: number;
  unbilledHours: number;
  dayHours: number;
  eveningHours: number;
}

// Aggregates activities by an arbitrary key (month, department, client category...), in first-seen order.
function groupActivities(activities: any[], getKey: (act: any) => string): ActivityGroup[] {
  const groups = new Map<string, ActivityGroup>();
  activities.forEach(act => {
    const key = getKey(act);
    const g = groups.get(key) || { key, count: 0, revenue: 0, billedHours: 0, unbilledHours: 0, dayHours: 0, eveningHours: 0 };
    const { dayHours, eveningHours } = getActivityHours(act);
    g.count++;
    g.revenue += getRevenueLines(act).reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
    if (isActivityBilled(act)) g.billedHours += dayHours + eveningHours;
    else g.unbilledHours += dayHours + eveningHours;
    g.dayHours += dayHours;
    g.eveningHours += eveningHours;
    groups.set(key, g);
  });
  return [...groups.values()];
}

// One group per "YYYY-MM" of the activity's start date, chronological.
function groupActivitiesByMonth(activities: any[]): ActivityGroup[] {
  return groupActivities(activities, act => (act.date_start || "").slice(0, 7)).sort((a, b) => a.key.localeCompare(b.key));
}

// Pure KPI computation (no DOM) so it can be unit tested directly. `filters` (optional) adds the
// dashboard's own period/department/client category/day-part filters on top of year/quarters.
function computeDashboardStats(
  activities: any[],
  selectedYear: string,
  selectedQuarters: number[],
  reconciliationResults: any[],
  filters?: DashboardFilters,
  rooms: any[] = []
) {
  let totalRevenue = 0;
  let totalInternalFree = 0;
  let filledCount = 0;
  let billedHours = 0;
  let unbilledHours = 0;
  let dayCount = 0;
  let eveningCount = 0;

  activities.forEach(act => {
    if (!matchesDashboardFilters(act, selectedYear, selectedQuarters, filters, rooms)) return;

    filledCount++;

    const { dayHours, eveningHours } = getActivityHours(act);
    if (isActivityBilled(act)) billedHours += dayHours + eveningHours;
    else unbilledHours += dayHours + eveningHours;
    if (getActivityDayPart(act) === "soir") eveningCount++;
    else dayCount++;

    // Revenue sum for this activity
    const activityRevenue = act.distributions.reduce((sum: number, dist: any) => sum + dist.amount, 0);
    totalRevenue += activityRevenue;

    // Internal free valuation: client is internal
    if (act.client_type === "interne") {
      totalInternalFree += getRoomsTariffTotal(act);
    }
  });

  // Reconciliation Rate
  let reconciliationRate = 0;
  if (reconciliationResults.length > 0) {
    const validCount = reconciliationResults.filter(r => r.status === "valid").length;
    // Rate is valid divided by total matched records in ledger/application
    // Let's filter records that are relevant (exclude ledger-only missing entries)
    const appRecordsCount = reconciliationResults.filter(r => r.status !== "unentered").length;
    if (appRecordsCount > 0) {
      reconciliationRate = Math.round((validCount / appRecordsCount) * 100);
    }
  }

  return { totalRevenue, totalInternalFree, filledCount, reconciliationRate, billedHours, unbilledHours, dayCount, eveningCount };
}

function computeEmployeeStats(
  employeeId: string,
  activities: any[],
  selectedYear: string,
  selectedQuarters: number[],
  salariesList: any[]
) {
  let totalNormalHours = 0;
  let totalOvertimeHours = 0;
  let totalAmount = 0;

  const quarterDetails: Record<number, { normalHours: number; overtimeHours: number; amount: number }> = {
    1: { normalHours: 0, overtimeHours: 0, amount: 0 },
    2: { normalHours: 0, overtimeHours: 0, amount: 0 },
    3: { normalHours: 0, overtimeHours: 0, amount: 0 },
    4: { normalHours: 0, overtimeHours: 0, amount: 0 }
  };

  const activityMap: Record<
    string,
    { id: string; name: string; date: string; normalHours: number; overtimeHours: number; amount: number }
  > = {};

  const selectedSalary = salariesList.find(s => s.id === employeeId);

  activities.forEach(act => {
    if (act.deleted) return;
    const isFilled = act.name.trim() !== "";
    if (!isFilled) return;

    // Period filter
    const actYear = getFiscalYear(act.date_start);
    const actQuarter = getQuarterNumber(act.date_start);
    if (actYear !== selectedYear || actQuarter === null) {
      return;
    }

    const reservations = act.reservations || [];
    reservations.forEach((r: any) => {
      (r.staff || []).forEach((s: any) => {
        if (s.salary_id === employeeId) {
          const count = s.count !== undefined ? s.count : 1;
          const normalHrs = (s.hours || 0) * count;
          const overtimeHrs = (s.overtime_hours || 0) * count;

          let rate = 0;
          let overtimeRate = 0;
          if (s.tarif_id === "__custom__") {
            rate = s.custom_rate || 0;
            overtimeRate = s.custom_overtime_rate || 0;
          } else {
            rate = selectedSalary ? getActiveSalaryRate(selectedSalary, act.date_start, s.tarif_id) : 0;
            overtimeRate = selectedSalary ? getActiveSalaryOvertimeRate(selectedSalary, act.date_start, s.tarif_id) : 0;
          }

          const normalCost = rate * normalHrs;
          const overtimeCost = overtimeRate * overtimeHrs;
          const totalCost = normalCost + overtimeCost;

          // Add to quarterDetails
          if (quarterDetails[actQuarter]) {
            quarterDetails[actQuarter].normalHours += normalHrs;
            quarterDetails[actQuarter].overtimeHours += overtimeHrs;
            quarterDetails[actQuarter].amount += totalCost;
          }

          // If the quarter is in selectedQuarters, add to totals and contributing activities
          if (selectedQuarters.includes(actQuarter)) {
            totalNormalHours += normalHrs;
            totalOvertimeHours += overtimeHrs;
            totalAmount += totalCost;

            if (!activityMap[act.id]) {
              activityMap[act.id] = {
                id: act.id,
                name: act.name,
                date: act.date_start,
                normalHours: 0,
                overtimeHours: 0,
                amount: 0
              };
            }
            activityMap[act.id].normalHours += normalHrs;
            activityMap[act.id].overtimeHours += overtimeHrs;
            activityMap[act.id].amount += totalCost;
          }
        }
      });
    });
  });

  const contributingActivities = Object.values(activityMap).sort((a, b) => b.date.localeCompare(a.date));

  return {
    totalNormalHours,
    totalOvertimeHours,
    totalAmount,
    quarterDetails,
    contributingActivities
  };
}

function computeJobsYearlyHours(activities: any[], selectedYear: string, salariesList: any[]) {
  const jobHoursMap: Record<string, { jobId: string; jobName: string; normalHours: number; overtimeHours: number; totalHours: number }> =
    {};

  salariesList.forEach((s: any) => {
    jobHoursMap[s.id] = {
      jobId: s.id,
      jobName: s.job,
      normalHours: 0,
      overtimeHours: 0,
      totalHours: 0
    };
  });

  activities.forEach(act => {
    if (act.deleted) return;
    const isFilled = act.name.trim() !== "";
    if (!isFilled) return;

    const actYear = getFiscalYear(act.date_start);
    if (actYear !== selectedYear) return;

    const reservations = act.reservations || [];
    reservations.forEach((r: any) => {
      (r.staff || []).forEach((s: any) => {
        const jobId = s.salary_id;
        if (!jobId) return;

        const count = s.count !== undefined ? s.count : 1;
        const normalHrs = (s.hours || 0) * count;
        const overtimeHrs = (s.overtime_hours || 0) * count;
        const combined = normalHrs + overtimeHrs;

        if (jobHoursMap[jobId]) {
          jobHoursMap[jobId].normalHours += normalHrs;
          jobHoursMap[jobId].overtimeHours += overtimeHrs;
          jobHoursMap[jobId].totalHours += combined;
        } else {
          const fallbackJobName = salariesList.find((sal: any) => sal.id === jobId)?.job || jobId;
          jobHoursMap[jobId] = {
            jobId,
            jobName: fallbackJobName,
            normalHours: normalHrs,
            overtimeHours: overtimeHrs,
            totalHours: combined
          };
        }
      });
    });
  });

  return Object.values(jobHoursMap).sort((a, b) => {
    if (b.totalHours !== a.totalHours) {
      return b.totalHours - a.totalHours;
    }
    return a.jobName.localeCompare(b.jobName);
  });
}

export {
  computeDashboardStats,
  computeEmployeeStats,
  computeJobsYearlyHours,
  isEveningSlot,
  getActivityHours,
  getActivityDayPart,
  isActivityBilled,
  getActivityClientCategory,
  matchesDashboardFilters,
  groupActivities,
  groupActivitiesByMonth
};
