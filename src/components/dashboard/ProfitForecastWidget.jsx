import React from "react";
import { TrendingUp, TrendingDown } from "lucide-react";
import { cn } from "@/lib/utils";

const fmt = (n) => `$${(n || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;

// jobs: computeJobProfitability() output. Shows the five active jobs with the thinnest projected margin.
export default function ProfitForecastWidget({ jobs }) {
  const forecasts = jobs
    .filter(j => (j.status || j.job_status) === "active")
    .sort((a, b) => a._metrics.marginPercent - b._metrics.marginPercent)
    .slice(0, 5)
    .map(job => ({
      job,
      current: { marginPercent: job._metrics.currentMargin },
      forecast: { projectedMargin: job._metrics.marginPercent, projectedProfit: job._metrics.profit },
    }));
  if (forecasts.length === 0) return null;

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5">
      <h3 className="text-sm font-semibold text-slate-900 uppercase tracking-wider mb-4">Profit Forecast</h3>
      <div className="space-y-3">
        {forecasts.map(({ job, current, forecast }) => {
          const delta = forecast.projectedMargin - current.marginPercent;
          const isDown = delta < 0;
          return (
            <div key={job.id} className="flex items-center justify-between gap-3 py-2 border-b border-slate-50 last:border-0">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-slate-800 truncate">{job.job_name}</p>
                <p className="text-xs text-slate-400">Current: {current.marginPercent.toFixed(1)}%</p>
              </div>
              <div className="text-right flex items-center gap-1.5">
                {isDown ? <TrendingDown className="h-3.5 w-3.5 text-red-500" /> : <TrendingUp className="h-3.5 w-3.5 text-emerald-500" />}
                <div>
                  <p className={cn("text-sm font-semibold", isDown ? "text-red-600" : "text-emerald-600")}>
                    {forecast.projectedMargin.toFixed(1)}%
                  </p>
                  <p className="text-xs text-slate-400">{fmt(forecast.projectedProfit)}</p>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}