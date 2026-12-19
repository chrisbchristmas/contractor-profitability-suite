// Run: npm test
import assert from "node:assert/strict";
import { computeJobProfitability } from "./jobVariance.js";

const jobs = [
  { id: "a", status: "active", contract_value: 10000, estimated_labor_hours: 100, estimated_material_cost: 2000 },
  { id: "b", status: "active", contract_value: 5000 }, // nothing logged
  { id: "c", status: "completed", contract_value: 4000, labor_burden_percent: 0 },
];
const time = [{ job_id: "a", hours: 50, labor_rate: 20 }, { job_id: "c", hours: 10, labor_rate: 30 }];
const crew = [{ job_id: "c", worker_type: "Subcontractor", total_cost: 700 }];
const expenses = [{ job_id: "a", category: "materials", amount: 1000 }];
const cos = [{ job_id: "a", status: "approved", sell_price: 1000 }, { job_id: "a", status: "draft", sell_price: 9999 }];

const out = computeJobProfitability(jobs, cos, time, crew, expenses, { labor_burden_percent: 50 });

// A job with no costs logged has no margin yet; it must not show up as 100% profitable.
assert.deepEqual(out.map((j) => j.id), ["a", "c"]);

// Job a: half the estimated hours used, so costs double. Labor 50h x $20 x 1.5 burden = 1500, materials 1000.
const a = out[0]._metrics;
assert.equal(a.totalCost, 2500);
assert.equal(a.profit, 11000 - 5000); // approved CO revenue counts, the draft does not
assert.equal(a.profitPerHour, 60); // over the 100 estimated hours
assert.equal(Math.round(a.currentMargin * 100) / 100, 77.27);
assert.equal(Math.round(a.marginPercent * 100) / 100, 54.55);

// Job c: its own 0% burden beats the company 50%; subcontractor crew cost counts, no estimate means no projection.
const c = out[1]._metrics;
assert.equal(c.totalCost, 1000);
assert.equal(c.marginPercent, 75);
assert.equal(c.profitPerHour, 300);

// Costs but no hours anywhere: there is no hourly rate, and it must not read as $0/hr.
const d = computeJobProfitability([{ id: "d", contract_value: 1000 }], [], [], [], [{ job_id: "d", category: "materials", amount: 900 }], null)[0]._metrics;
assert.equal(d.profit, 100);
assert.equal(d.profitPerHour, null);

assert.deepEqual(computeJobProfitability([], [], [], [], [], null), []);
console.log("jobVariance ok");
