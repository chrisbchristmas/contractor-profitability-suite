import React from "react";
import { cn } from "@/lib/utils";
import { useCustomerAuth } from "@/lib/CustomerAuthContext";
import { getBurdenPercent } from "@/lib/laborBurden";
import { computeJobVariance, loggedLaborHours } from "@/lib/jobVariance";
import { approvedCOCost } from "@/lib/wipReport";
import { CheckCircle, AlertTriangle, XCircle } from "lucide-react";

function fmt(n) {
  return (n || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}
function pct(n) {
  return (n || 0).toFixed(1) + "%";
}

/**
 * Estimated vs Actual closeout scorecard for a completed/invoiced job.
 * Health badge: GREEN if actual margin within 2% of estimated,
 * YELLOW if 2-5% below estimated, RED if more than 5% below.
 */
export default function JobCloseoutScorecard({ job, changeOrders = [], timeEntries = [], crewCosts = [], expenses = [] }) {
  const { customer } = useCustomerAuth();
  // Actuals come from logged time, crew and expenses; the job.actual_labor_hours / job.material_cost columns are never written.
  const v = computeJobVariance(job, changeOrders, timeEntries, crewCosts, expenses, getBurdenPercent(job, customer));
  // Nothing logged means nothing to score; a table of zeros would read as a 100% margin, "On Track".
  if (v.totalActual <= 0) {
    return (
      <div className="bg-card rounded-xl border border-border p-6 text-sm text-muted-foreground">
        No time, crew or expense costs were logged on this job, so there are no actuals to score.
      </div>
    );
  }
  const cat = Object.fromEntries(v.categories.map(c => [c.key, c]));
  const contractValue = v.adjustedRevenue;
  const estLaborHours = job.estimated_labor_hours || job.total_estimated_hours || 0;
  const actLaborHours = loggedLaborHours(timeEntries, crewCosts);

  const estLaborCost = cat.labor.estimated;
  const actLaborCost = cat.labor.actual;

  const estMaterialCost = cat.materials.estimated;
  const actMaterialCost = cat.materials.actual;

  // Approved change orders are in the revenue, so their cost belongs in the estimate (same as the WIP report).
  const estTotalCost = (Number(job.estimated_cost) || v.totalEstimated) + approvedCOCost(changeOrders);
  const actTotalCost = v.totalActual;

  const estMargin = contractValue > 0 ? ((contractValue - estTotalCost) / contractValue) * 100 : 0;
  const actMargin = contractValue > 0 ? ((contractValue - actTotalCost) / contractValue) * 100 : 0;

  const marginDelta = actMargin - estMargin;

  let health = "red";
  if (marginDelta >= -2) health = "green";
  else if (marginDelta >= -5) health = "yellow";

  const healthConfig = {
    green: { label: "On Track", icon: CheckCircle, bg: "bg-emerald-50 border-emerald-200", text: "text-emerald-700", iconColor: "text-emerald-600" },
    yellow: { label: "Below Estimate", icon: AlertTriangle, bg: "bg-amber-50 border-amber-200", text: "text-amber-700", iconColor: "text-amber-600" },
    red: { label: "At Risk", icon: XCircle, bg: "bg-red-50 border-red-200", text: "text-red-700", iconColor: "text-red-600" },
  };
  const hc = healthConfig[health];
  const HealthIcon = hc.icon;

  const rows = [
    { label: "Labor Hours", est: estLaborHours ? `${estLaborHours} hrs` : "—", act: `${+actLaborHours.toFixed(1)} hrs`, variance: estLaborHours > 0 ? `${((actLaborHours - estLaborHours)).toFixed(1)} hrs` : "—" },
    { label: "Labor Cost", est: `$${fmt(estLaborCost)}`, act: `$${fmt(actLaborCost)}`, variance: `$${fmt(actLaborCost - estLaborCost)}`, isCurrency: true },
    { label: "Material Cost", est: `$${fmt(estMaterialCost)}`, act: `$${fmt(actMaterialCost)}`, variance: `$${fmt(actMaterialCost - estMaterialCost)}`, isCurrency: true },
    { label: "Total Cost", est: `$${fmt(estTotalCost)}`, act: `$${fmt(actTotalCost)}`, variance: `$${fmt(actTotalCost - estTotalCost)}`, isCurrency: true },
    { label: "Gross Margin %", est: pct(estMargin), act: pct(actMargin), variance: `${marginDelta >= 0 ? "+" : ""}${marginDelta.toFixed(1)}%`, isMargin: true },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Closeout Scorecard</h2>
          <p className="text-xs text-muted-foreground">Estimated vs actual performance for this job.</p>
        </div>
        <div className={cn("inline-flex items-center gap-2 px-4 py-2 rounded-full border", hc.bg)}>
          <HealthIcon className={cn("h-4 w-4", hc.iconColor)} />
          <span className={cn("text-sm font-semibold", hc.text)}>{hc.label}</span>
        </div>
      </div>

      <div className="bg-card rounded-xl border border-border overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/40">
              <th className="text-left px-4 py-3 font-semibold text-muted-foreground">Metric</th>
              <th className="text-right px-4 py-3 font-semibold text-muted-foreground">Estimated</th>
              <th className="text-right px-4 py-3 font-semibold text-muted-foreground">Actual</th>
              <th className="text-right px-4 py-3 font-semibold text-muted-foreground">Variance</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const varianceNum = r.isMargin ? marginDelta : null;
              const isNeg = r.isCurrency
                ? (parseFloat(r.variance.replace(/[^0-9.-]/g, "")) < 0)
                : r.isMargin ? marginDelta < 0 : false;
              const isPos = r.isCurrency
                ? (parseFloat(r.variance.replace(/[^0-9.-]/g, "")) > 0)
                : r.isMargin ? marginDelta > 0 : false;
              return (
                <tr key={i} className={cn("border-b border-border last:border-0", i % 2 === 1 && "bg-muted/20")}>
                  <td className="px-4 py-3 font-medium text-foreground">{r.label}</td>
                  <td className="px-4 py-3 text-right text-muted-foreground">{r.est}</td>
                  <td className="px-4 py-3 text-right font-semibold text-foreground">{r.act}</td>
                  <td className={cn(
                    "px-4 py-3 text-right font-semibold",
                    r.isMargin && isNeg ? "text-red-600" : r.isMargin && isPos ? "text-emerald-600" : "text-foreground"
                  )}>
                    {r.variance}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}