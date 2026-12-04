/**
 * dashboard-view.tsx - The dashboard view's KPI stats and Chart.js visualizations.
 * Uses Chart.js configs rendered in React via JSX + refs (one Chart.js instance
 * created/destroyed per render via useEffect).
 *
 * Fully reactive via useAppState() below: any appState change anywhere in the app re-renders
 * this component and, since useChart()'s effect has no dependency array, redraws every chart too.
 * There used to be a separate dashboard-mount.ts with its own detached React root and imperative
 * renderDashboard()/renderDashboardCharts() functions for navigation.ts to call on view switch or
 * theme toggle, from before useAppState() was wired in here — but its root (#dashboard-root) was
 * never actually rendered anywhere in the DOM, so those calls were dead no-ops. Removed as part of
 * the React migration (see reconciliation-mount.ts and settings/mount.ts for the same pattern).
 *
 * Chart.js itself used to be a vendored public/lib/chart.umd.js loaded via a global <script> tag
 * (declare const Chart: any), rather than an npm dependency like every other third-party library
 * this app bundles (xlsx, pdfjs-dist, docx-preview, jszip). Switched to importing "chart.js/auto"
 * — the same auto-registering build the vendored UMD bundle was built from, so chart behavior is
 * unchanged — so it's bundled by Vite like everything else instead of needing its own <script> tag
 * and CSP allowance.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { Chart, type ChartConfiguration } from "chart.js/auto";
import { useAppState, getSelectedYear, getSelectedQuarters } from "../state/state.ts";
import { getActivities } from "../state/activities-repository.ts";
import { getReservationRoomLabel, formatCurrency } from "../utils/utils.ts";
import {
  computeDashboardStats,
  computeEmployeeStats,
  computeJobsYearlyHours,
  matchesDashboardFilters,
  getActivityClientCategory,
  groupActivities,
  groupActivitiesByMonth,
  EVENING_START_TIME,
  type DashboardFilters
} from "../dashboard.ts";
import { reconciliationState } from "../services/reconciliation.ts";

function buildMonthlyRevenuesConfig(acts: any[], textColor: string, gridColor: string): ChartConfiguration<"bar"> {
  const months = groupActivitiesByMonth(acts);
  return {
    type: "bar",
    data: {
      labels: months.map(m => m.key),
      datasets: [
        {
          label: "Revenus réels ($)",
          data: months.map(m => m.revenue),
          backgroundColor: "rgba(59, 130, 246, 0.75)",
          borderColor: "#3b82f6",
          borderWidth: 2,
          borderRadius: 6
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { display: false }, ticks: { color: textColor } },
        y: { grid: { color: gridColor }, ticks: { color: textColor } }
      }
    }
  };
}

function buildSalleShareConfig(acts: any[], isDark: boolean, textColor: string): ChartConfiguration<"doughnut"> {
  const roomSums: Record<string, number> = {};
  acts.forEach(act => {
    const rName = act.reservations && act.reservations.length ? act.reservations.map(getReservationRoomLabel).join(", ") : "Inconnue";
    const sumDist = act.distributions.reduce((sum: number, dist: { amount: number }) => sum + dist.amount, 0);
    roomSums[rName] = (roomSums[rName] || 0) + sumDist;
  });

  const roomLabels = Object.keys(roomSums);
  const roomData = Object.values(roomSums);
  if (roomLabels.length === 0) {
    roomLabels.push("Aucune donnée");
    roomData.push(1);
  }

  return {
    type: "doughnut",
    data: {
      labels: roomLabels,
      datasets: [
        {
          data: roomData,
          backgroundColor: ["#3b82f6", "#10b981", "#8b5cf6", "#f59e0b", "#f43f5e", "#14b8a6"],
          borderWidth: isDark ? 2 : 1,
          borderColor: isDark ? "#111827" : "#ffffff"
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: "bottom", labels: { color: textColor, boxWidth: 12, padding: 16 } }
      }
    }
  };
}

// Horizontal bar chart (indexAxis "y") — long labels (accounts, departments, client categories) stay readable.
function buildHorizontalBarConfig(
  labels: string[],
  data: number[],
  label: string,
  color: string,
  textColor: string,
  gridColor: string
): ChartConfiguration<"bar"> {
  return {
    type: "bar",
    data: {
      labels,
      datasets: [{ label, data, backgroundColor: color, borderRadius: 4 }]
    },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { color: gridColor }, ticks: { color: textColor } },
        y: { grid: { display: false }, ticks: { color: textColor } }
      }
    }
  };
}

function buildAccountsVolumeConfig(acts: any[], textColor: string, gridColor: string): ChartConfiguration<"bar"> {
  const accountSums: Record<string, number> = {};
  acts.forEach(act => {
    act.distributions.forEach((dist: { account_code: string; amount: number }) => {
      if (dist.amount > 0) {
        accountSums[dist.account_code] = (accountSums[dist.account_code] || 0) + dist.amount;
      }
    });

    // Revenus du bar : exclus de la facturation client mais comptabilisés par code budgétaire,
    // comme dans le rapport "Grand Livre local" (account-report.ts).
    (act.bar_revenue_lines || []).forEach((b: { account_code: string; amount: number }) => {
      if (b.account_code && b.amount > 0) {
        accountSums[b.account_code] = (accountSums[b.account_code] || 0) + b.amount;
      }
    });
  });

  const sortedAccounts = Object.entries(accountSums)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);

  return buildHorizontalBarConfig(
    sortedAccounts.map(item => item[0]),
    sortedAccounts.map(item => item[1]),
    "Revenus ($)",
    "rgba(139, 92, 246, 0.75)",
    textColor,
    gridColor
  );
}

// Creates a Chart.js instance on `canvasRef` from `buildConfig()` and destroys it on the next
// render/unmount. No dependency array on purpose: DashboardView re-renders on every appState
// change (see the file header), and each of those should fully recompute + redraw the chart.
function useChart(canvasRef: RefObject<HTMLCanvasElement | null>, buildConfig: () => ChartConfiguration) {
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const chart = new Chart(ctx, buildConfig());
    return () => chart.destroy();
  });
}

const EMPTY_FILTERS: DashboardFilters = { startDate: "", endDate: "", department: "", clientCategory: "", dayPart: "" };

export function DashboardView() {
  const state = useAppState();
  const [filters, setFilters] = useState<DashboardFilters>(EMPTY_FILTERS);
  const patchFilters = (patch: Partial<DashboardFilters>) => setFilters(prev => ({ ...prev, ...patch }));
  const rooms = state.settings.rooms || [];
  const stats = computeDashboardStats(
    state.activities,
    state.selected_year,
    state.selected_quarters,
    reconciliationState.results,
    filters,
    rooms
  );
  const filtered = state.activities.filter(act => matchesDashboardFilters(act, state.selected_year, state.selected_quarters, filters, rooms));
  const liveActivities = state.activities.filter(act => !act.deleted && act.name.trim() !== "");
  const departmentOptions = [...new Set([...(state.settings.departments || []), ...liveActivities.map(a => a.department).filter(Boolean)])];
  const categoryOptions = [...new Set(liveActivities.map(a => getActivityClientCategory(a, rooms)))].sort();
  const byDepartment = groupActivities(filtered, a => a.department || "Non spécifié").sort((a, b) => b.revenue - a.revenue);
  const byCategory = groupActivities(filtered, a => getActivityClientCategory(a, rooms)).sort((a, b) => b.count - a.count);
  const salaries = state.settings.salaries || [];
  const jobYearlyStats = computeJobsYearlyHours(state.activities, state.selected_year, salaries);
  const isDark = state.settings.theme === "dark";
  const gridColor = isDark ? "#1f2937" : "#e2e8f0";
  const textColor = isDark ? "#9ca3af" : "#475569";

  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>(() => {
    return salaries.length > 0 ? salaries[0].id : "";
  });

  const monthlyRef = useRef<HTMLCanvasElement>(null);
  const salleRef = useRef<HTMLCanvasElement>(null);
  const accountsRef = useRef<HTMLCanvasElement>(null);
  const departmentRef = useRef<HTMLCanvasElement>(null);
  const categoryRef = useRef<HTMLCanvasElement>(null);

  useChart(monthlyRef, () => buildMonthlyRevenuesConfig(filtered, textColor, gridColor));
  useChart(salleRef, () => buildSalleShareConfig(filtered, isDark, textColor));
  useChart(accountsRef, () => buildAccountsVolumeConfig(filtered, textColor, gridColor));
  useChart(departmentRef, () =>
    buildHorizontalBarConfig(
      byDepartment.map(g => g.key),
      byDepartment.map(g => g.revenue),
      "Revenus ($)",
      "rgba(16, 185, 129, 0.75)",
      textColor,
      gridColor
    )
  );
  useChart(categoryRef, () =>
    buildHorizontalBarConfig(
      byCategory.map(g => g.key),
      byCategory.map(g => g.count),
      "Activités",
      "rgba(245, 158, 11, 0.75)",
      textColor,
      gridColor
    )
  );

  const empStats = selectedEmployeeId
    ? computeEmployeeStats(selectedEmployeeId, getActivities(), getSelectedYear(), getSelectedQuarters(), salaries)
    : null;

  return (
    <>
      <div className="dashboard-filters">
        <label>
          Mois
          <input
            type="month"
            className="form-input"
            value={filters.startDate.slice(0, 7) === filters.endDate.slice(0, 7) ? filters.startDate.slice(0, 7) : ""}
            onChange={e => patchFilters(e.target.value ? { startDate: `${e.target.value}-01`, endDate: `${e.target.value}-31` } : { startDate: "", endDate: "" })}
          />
        </label>
        <label>
          Du
          <input type="date" className="form-input" value={filters.startDate} onChange={e => patchFilters({ startDate: e.target.value })} />
        </label>
        <label>
          Au
          <input type="date" className="form-input" value={filters.endDate} onChange={e => patchFilters({ endDate: e.target.value })} />
        </label>
        <label>
          Département
          <select className="form-input" value={filters.department} onChange={e => patchFilters({ department: e.target.value })}>
            <option value="">Tous</option>
            {departmentOptions.map(d => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <label>
          Catégorie de client
          <select className="form-input" value={filters.clientCategory} onChange={e => patchFilters({ clientCategory: e.target.value })}>
            <option value="">Toutes</option>
            {categoryOptions.map(c => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label>
          Jour / soir
          <select
            className="form-input"
            value={filters.dayPart}
            onChange={e => patchFilters({ dayPart: e.target.value as DashboardFilters["dayPart"] })}
          >
            <option value="">Tous</option>
            <option value="jour">Jour (avant {EVENING_START_TIME})</option>
            <option value="soir">Soir (dès {EVENING_START_TIME})</option>
          </select>
        </label>
        <button type="button" className="btn btn-secondary btn-compact" onClick={() => setFilters(EMPTY_FILTERS)}>
          Réinitialiser
        </button>
        <span className="stat-desc">
          {filters.startDate || filters.endDate
            ? `Période : ${filters.startDate || "…"} au ${filters.endDate || "…"}`
            : `Période : année financière ${state.selected_year}, trimestres sélectionnés`}
        </span>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <span className="stat-label">Revenus totaux saisis</span>
          <span className="stat-value">{formatCurrency(stats.totalRevenue)}</span>
          <span className="stat-desc">Calculés sur toutes les activités</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">Montant théorique interne</span>
          <span className="stat-value">{formatCurrency(stats.totalInternalFree)}</span>
          <span className="stat-desc">Valeur théorique des tarifs de salle</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">Nombre d'activités</span>
          <span className="stat-value">{stats.filledCount}</span>
          <span className="stat-desc">Activités de la période filtrée</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">Taux de rapprochement</span>
          <span className="stat-value">{stats.reconciliationRate}%</span>
          <span className="stat-desc">Conformité avec le Grand Livre</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">Heures facturées</span>
          <span className="stat-value">{stats.billedHours.toFixed(1)} h</span>
          <span className="stat-desc">Réservations des activités marquées facturées</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">Heures non facturées</span>
          <span className="stat-value">{stats.unbilledHours.toFixed(1)} h</span>
          <span className="stat-desc">Réservations pas encore facturées</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">Activités jour / soir</span>
          <span className="stat-value">
            {stats.dayCount} / {stats.eveningCount}
          </span>
          <span className="stat-desc">Soir = au moins une plage dès {EVENING_START_TIME}</span>
        </div>
      </div>

      <div className="charts-grid">
        <div className="chart-card">
          <div className="chart-header">
            <span className="chart-title">Revenus réels par mois</span>
          </div>
          <div className="chart-container">
            <canvas ref={monthlyRef} />
          </div>
        </div>
        <div className="chart-card">
          <div className="chart-header">
            <span className="chart-title">Répartition des revenus par salle</span>
          </div>
          <div className="chart-container">
            <canvas ref={salleRef} />
          </div>
        </div>
      </div>

      <div className="charts-grid" style={{ gridTemplateColumns: "1fr", marginTop: "20px" }}>
        <div className="chart-card" style={{ minHeight: 320 }}>
          <div className="chart-header">
            <span className="chart-title">Volume des revenus par compte de Grand Livre (Top Comptes)</span>
          </div>
          <div className="chart-container">
            <canvas ref={accountsRef} />
          </div>
        </div>
      </div>

      <div className="charts-grid charts-grid-equal" style={{ marginTop: "20px" }}>
        <div className="chart-card" style={{ minHeight: 320 }}>
          <div className="chart-header">
            <span className="chart-title">Revenus par département</span>
          </div>
          <div className="chart-container">
            <canvas ref={departmentRef} />
          </div>
        </div>
        <div className="chart-card" style={{ minHeight: 320 }}>
          <div className="chart-header">
            <span className="chart-title">Activités par catégorie de client</span>
          </div>
          <div className="chart-container">
            <canvas ref={categoryRef} />
          </div>
        </div>
      </div>

      <div className="charts-grid" style={{ gridTemplateColumns: "1fr", marginTop: "20px" }}>
        <div className="chart-card" style={{ minHeight: "auto" }}>
          <div className="chart-header">
            <span className="chart-title">Heures totales par type d'emploi pour l'année financière {getSelectedYear()}</span>
          </div>
          <div className="table-responsive">
            <table style={{ width: "100%", fontSize: "0.85rem" }}>
              <thead>
                <tr>
                  <th>Type d'emploi</th>
                  <th className="text-right">Heures Reg.</th>
                  <th className="text-right">Heures Sup.</th>
                  <th className="text-right">Total Heures</th>
                </tr>
              </thead>
              <tbody>
                {jobYearlyStats.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="text-center" style={{ color: "var(--text-muted)", padding: "16px" }}>
                      Aucun type d'emploi configuré ou aucune heure enregistrée.
                    </td>
                  </tr>
                ) : (
                  jobYearlyStats.map(stat => (
                    <tr key={stat.jobId}>
                      <td style={{ fontWeight: 500 }}>{stat.jobName}</td>
                      <td className="text-right">{stat.normalHours.toFixed(1)} h</td>
                      <td className="text-right">{stat.overtimeHours.toFixed(1)} h</td>
                      <td className="text-right" style={{ fontWeight: 600 }}>
                        {stat.totalHours.toFixed(1)} h
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="charts-grid" style={{ gridTemplateColumns: "1fr", marginTop: "20px" }}>
        <div className="chart-card" style={{ minHeight: "auto" }}>
          <div
            className="chart-header"
            style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px" }}
          >
            <span className="chart-title">Facturation et temps par employé / emploi</span>
            <select
              className="select-input"
              value={selectedEmployeeId}
              onChange={e => setSelectedEmployeeId(e.target.value)}
              style={{ minWidth: "240px" }}
            >
              <option value="">Choisir un employé / emploi...</option>
              {salaries.map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.job}
                </option>
              ))}
            </select>
          </div>

          {!selectedEmployeeId ? (
            <div style={{ padding: "40px 20px", textAlign: "center", color: "var(--text-muted)" }}>
              Veuillez sélectionner un employé ou emploi pour afficher les statistiques correspondantes.
            </div>
          ) : empStats ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "24px", marginTop: "8px" }}>
              <div className="stats-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "16px" }}>
                <div
                  className="stat-card"
                  style={{ padding: "16px", background: "rgba(59, 130, 246, 0.04)", borderColor: "rgba(59, 130, 246, 0.15)", gap: "4px" }}
                >
                  <span className="stat-label" style={{ fontSize: "0.75rem" }}>
                    Temps normal
                  </span>
                  <span className="stat-value" style={{ fontSize: "1.6rem", color: "var(--primary)" }}>
                    {empStats.totalNormalHours.toFixed(1)} h
                  </span>
                  <span className="stat-desc">Trimestres sélectionnés</span>
                </div>
                <div
                  className="stat-card"
                  style={{ padding: "16px", background: "rgba(16, 185, 129, 0.04)", borderColor: "rgba(16, 185, 129, 0.15)", gap: "4px" }}
                >
                  <span className="stat-label" style={{ fontSize: "0.75rem" }}>
                    Temps supplémentaire
                  </span>
                  <span className="stat-value" style={{ fontSize: "1.6rem", color: "var(--success)" }}>
                    {empStats.totalOvertimeHours.toFixed(1)} h
                  </span>
                  <span className="stat-desc">Heures supplémentaires</span>
                </div>
                <div
                  className="stat-card"
                  style={{ padding: "16px", background: "rgba(139, 92, 246, 0.04)", borderColor: "rgba(139, 92, 246, 0.15)", gap: "4px" }}
                >
                  <span className="stat-label" style={{ fontSize: "0.75rem" }}>
                    Total facturé
                  </span>
                  <span className="stat-value" style={{ fontSize: "1.6rem", color: "var(--info)" }}>
                    {formatCurrency(empStats.totalAmount)}
                  </span>
                  <span className="stat-desc">Normal + Supplémentaire</span>
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: "24px" }}>
                <div>
                  <h4
                    style={{
                      fontSize: "0.9rem",
                      fontWeight: 600,
                      color: "var(--text-primary)",
                      marginBottom: "12px",
                      borderBottom: "1px solid var(--border-color)",
                      paddingBottom: "6px"
                    }}
                  >
                    Répartition par trimestre
                  </h4>
                  <div className="table-responsive">
                    <table style={{ width: "100%", fontSize: "0.85rem" }}>
                      <thead>
                        <tr>
                          <th>Trimestre</th>
                          <th className="text-right">Heures Reg.</th>
                          <th className="text-right">Heures Sup.</th>
                          <th className="text-right">Total Facturé</th>
                        </tr>
                      </thead>
                      <tbody>
                        {getSelectedQuarters().map(qNum => {
                          const qData = empStats.quarterDetails[qNum] || { normalHours: 0, overtimeHours: 0, amount: 0 };
                          return (
                            <tr key={qNum}>
                              <td style={{ fontWeight: 500 }}>Trimestre {qNum}</td>
                              <td className="text-right">{qData.normalHours.toFixed(1)} h</td>
                              <td className="text-right">{qData.overtimeHours.toFixed(1)} h</td>
                              <td className="text-right" style={{ fontWeight: 600 }}>
                                {formatCurrency(qData.amount)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div>
                  <h4
                    style={{
                      fontSize: "0.9rem",
                      fontWeight: 600,
                      color: "var(--text-primary)",
                      marginBottom: "12px",
                      borderBottom: "1px solid var(--border-color)",
                      paddingBottom: "6px"
                    }}
                  >
                    Détail des activités
                  </h4>
                  <div className="table-responsive" style={{ maxHeight: "200px", overflowY: "auto" }}>
                    <table style={{ width: "100%", fontSize: "0.85rem" }}>
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Activité</th>
                          <th className="text-right">H. Reg</th>
                          <th className="text-right">H. Sup</th>
                          <th className="text-right">Montant</th>
                        </tr>
                      </thead>
                      <tbody>
                        {empStats.contributingActivities.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="text-center" style={{ color: "var(--text-muted)", padding: "16px" }}>
                              Aucune activité facturée dans cette période.
                            </td>
                          </tr>
                        ) : (
                          empStats.contributingActivities.map((act, index) => (
                            <tr key={act.id || index}>
                              <td>{act.date}</td>
                              <td
                                style={{ maxWidth: "160px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                                title={act.name}
                              >
                                {act.name}
                              </td>
                              <td className="text-right">{act.normalHours.toFixed(1)} h</td>
                              <td className="text-right">{act.overtimeHours.toFixed(1)} h</td>
                              <td className="text-right" style={{ fontWeight: 600 }}>
                                {formatCurrency(act.amount)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}
