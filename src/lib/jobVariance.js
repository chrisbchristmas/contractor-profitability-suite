/**
 * Estimate-vs-Actual variance engine (client-side, for live display).
 * Mirrors the math in the checkProfitLeakage backend function so the
 * JobDetail banner/panel and the persisted profit_alerts stay in sync.
 */
import { burdenedLaborCost, rawLaborCost, getBurdenPercent } from "@/lib/laborBurden";
import { coRevenuePreTax } from "@/components/changeorders/CalculationEngine";

export const COST_CATEGORIES = [
  { key: "labor", label: "Labor" },
  { key: "materials", label: "Materials" },
  { key: "subcontractor", label: "Subcontractor" },
  { key: "equipment_other", label: "Equipment / Other" },
];

export const DEFAULT_VARIANCE_THRESHOLD = 8;

function sum(arr, sel) {
  return (arr || []).reduce((s, x) => s + (sel(x) || 0), 0);
}

/** Actual cost per category from all accruing sources. */
export function computeCategoryActuals(job, timeEntries, crewCosts, expenses, burdenPercent) {
  const laborRawFromTime = sum(timeEntries, (e) => rawLaborCost(e.hours, e.labor_rate));
  const laborFromTime = sum(timeEntries, (e) => burdenedLaborCost(e.hours, e.labor_rate, burdenPercent));
  const employeeCrews = (crewCosts || []).filter((c) => c.worker_type === "Employee");
  const laborFromCrew = sum(employeeCrews, (c) => burdenedLaborCost(c.hours_worked, c.hourly_rate, burdenPercent));
  const laborRawFromCrew = sum(employeeCrews, (c) => rawLaborCost(c.hours_worked, c.hourly_rate));
  const laborFromExp = sum((expenses || []).filter((x) => x.category === "labor"), (x) => x.amount);

  const subCrews = (crewCosts || []).filter((c) => c.worker_type === "Subcontractor");
  const subcontractor = sum(subCrews, (c) => c.total_cost || c.quoted_amount || 0)
    + sum((expenses || []).filter((x) => x.category === "subcontractor"), (x) => x.amount);

  const materials = sum((expenses || []).filter((x) => x.category === "materials"), (x) => x.amount);
  const equipment_other = sum((expenses || []).filter((x) => x.category === "equipment_other"), (x) => x.amount);

  return {
    labor: laborFromTime + laborFromCrew + laborFromExp,
    materials,
    subcontractor,
    equipment_other,
    _laborRaw: laborRawFromTime + laborRawFromCrew, // raw wage cost (pre-burden), for display
  };
}

/** Estimated cost per category (with sensible fallbacks). */
export function computeCategoryEstimates(job) {
  const labor =
    job.estimated_labor_cost != null
      ? Number(job.estimated_labor_cost) || 0
      : (Number(job.estimated_labor_hours) || 0) * (Number(job.labor_rate) || 0);
  return {
    labor,
    materials: Number(job.estimated_material_cost) || 0,
    subcontractor: Number(job.estimated_subcontractor_cost) || 0,
    equipment_other: Number(job.estimated_equipment_cost) || 0,
  };
}

/** Hours logged against a job: time entries + employee crew days. */
export function loggedLaborHours(timeEntries, crewCosts) {
  return sum(timeEntries, (e) => e.hours) +
    sum((crewCosts || []).filter((c) => c.worker_type === "Employee"), (c) => c.hours_worked);
}

/** Labor % complete (0..1) used as the job-progress proxy for projections. */
export function computeLaborPctComplete(job, timeEntries, crewCosts) {
  const estHours = Number(job.estimated_labor_hours) || 0;
  if (estHours <= 0) return null;
  const actualHours = loggedLaborHours(timeEntries, crewCosts);
  if (actualHours <= 0) return null;
  return Math.min(actualHours / estHours, 1);
}

/**
 * Full variance + projected-margin computation.
 * @returns { categories, totalActual, totalEstimated, projectedTotalCost,
 *            projectedMargin, currentMargin, adjustedRevenue, jobPctComplete, alerts }
 */
export function computeJobVariance(job, changeOrders, timeEntries, crewCosts, expenses, burdenPercent, thresholdPercent) {
  const threshold = Number(thresholdPercent) ?? DEFAULT_VARIANCE_THRESHOLD;
  const actuals = computeCategoryActuals(job, timeEntries, crewCosts, expenses, burdenPercent);
  const estimates = computeCategoryEstimates(job);

  const approvedCOs = (changeOrders || []).filter((co) => co.status === "approved");
  const coRevenue = sum(approvedCOs, coRevenuePreTax);
  const adjustedRevenue = (Number(job.contract_value) || Number(job.contract_price) || 0) + coRevenue;

  const totalActual = actuals.labor + actuals.materials + actuals.subcontractor + actuals.equipment_other;
  const totalEstimated = estimates.labor + estimates.materials + estimates.subcontractor + estimates.equipment_other;

  const jobPctComplete = computeLaborPctComplete(job, timeEntries, crewCosts);
  const projectFactor = jobPctComplete != null && jobPctComplete > 0 && jobPctComplete < 1 ? 1 / jobPctComplete : 1;

  const categories = COST_CATEGORIES.map(({ key, label }) => {
    const est = estimates[key];
    const act = actuals[key];
    const over = est > 0 ? (act - est) / est : 0; // positive = over estimate
    const overPct = est > 0 ? over * 100 : 0;
    const isOver = est > 0 && act > est * (1 + threshold / 100);
    const projected = key === "labor" ? act * projectFactor : (est > 0 ? act * projectFactor : act);
    return { key, label, estimated: est, actual: act, over, overPct, isOver, projected,
      laborRaw: key === "labor" ? actuals._laborRaw : null };
  });

  const projectedTotalCost = categories.reduce((s, c) => s + c.projected, 0);
  const currentMargin = adjustedRevenue > 0 ? ((adjustedRevenue - totalActual) / adjustedRevenue) * 100 : 0;
  const projectedMargin = adjustedRevenue > 0 ? ((adjustedRevenue - projectedTotalCost) / adjustedRevenue) * 100 : 0;

  const alerts = categories
    .filter((c) => c.isOver)
    .map((c) => ({
      category: c.key,
      label: c.label,
      overPct: c.overPct,
      message: `${c.label} tracking ${c.overPct.toFixed(0)}% over estimate`,
    }));

  return {
    categories,
    totalActual,
    totalEstimated,
    projectedTotalCost,
    projectedMargin,
    currentMargin,
    adjustedRevenue,
    jobPctComplete,
    alerts,
    threshold,
  };
}

/**
 * Projected-at-completion profitability per job from logged costs, for the dashboard widgets.
 * Takes the unfiltered lists. Jobs with no costs logged are left out: that is "no margin yet", not a 100% margin.
 */
export function computeJobProfitability(jobs, changeOrders, timeEntries, crewCosts, expenses, customer) {
  const of = (rows, id) => (rows || []).filter((x) => x.job_id === id);
  return (jobs || [])
    .map((job) => {
      const time = of(timeEntries, job.id);
      const crew = of(crewCosts, job.id);
      const v = computeJobVariance(job, of(changeOrders, job.id), time, crew, of(expenses, job.id), getBurdenPercent(job, customer));
      const profit = v.adjustedRevenue - v.projectedTotalCost;
      // Costs are projected to completion, so hours are too: the estimate, until the job runs past it.
      const hours = Math.max(Number(job.estimated_labor_hours) || 0, loggedLaborHours(time, crew));
      return {
        ...job,
        _metrics: {
          totalCost: v.totalActual,
          currentMargin: v.currentMargin,
          marginPercent: v.projectedMargin,
          profit,
          profitPerHour: hours > 0 ? profit / hours : null, // no hours estimated or logged: no rate to show
        },
      };
    })
    .filter((job) => job._metrics.totalCost > 0);
}

/** Compose the profit_alerts string for a job (variance alerts only). */
export function varianceAlertStrings(variance) {
  return variance.alerts.map((a) => a.message);
}