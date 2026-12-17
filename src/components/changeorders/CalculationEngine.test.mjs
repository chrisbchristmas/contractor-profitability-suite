// Run: npx esbuild src/components/changeorders/CalculationEngine.test.mjs --bundle --format=esm --platform=node --log-level=error | node --input-type=module
import assert from "node:assert/strict";
import { calculateContractorPerformance, calculateJobMargins, rankJobsByProfitability } from "./CalculationEngine.jsx";

// A fresh job (no actual costs logged) must show the same margin on the dashboard bar as on its job card.
const fresh = { id: "a", status: "active", contract_value: 10000, estimated_cost: 7000 };
const card = calculateJobMargins(fresh, []);
const bar = calculateContractorPerformance([fresh], []);
assert.equal(card.realTimeMargin, 30);
assert.equal(bar.avgMargin, 30);
assert.equal(bar.totalProfit, 3000);
assert.equal(bar.totalRevenue, 10000);

// Approved change orders count, drafts do not; a losing job pulls the average down instead of being dropped.
const cos = [
  { job_id: "a", status: "approved", sell_price: 2000, total_cost: 1000 },
  { job_id: "a", status: "draft", sell_price: 9999, total_cost: 1 },
];
const loser = { id: "b", status: "completed", contract_value: 8000, estimated_cost: 10000 };
const both = calculateContractorPerformance([fresh, loser], cos);
assert.equal(both.totalRevenue, 20000);
assert.equal(both.totalProfit, 2000);
assert.equal(both.avgMargin, 10);
assert.equal(both.activeJobCount, 1);

assert.equal(calculateContractorPerformance([], undefined).avgMargin, 0);

// Jobs with no costs logged are not ranked as "most profitable".
assert.deepEqual(rankJobsByProfitability([fresh]), []);
assert.equal(rankJobsByProfitability([{ ...fresh, material_cost: 4000 }]).length, 1);
console.log("engine ok");
