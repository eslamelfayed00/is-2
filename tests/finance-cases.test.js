const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const source = fs.readFileSync("app.js", "utf8");

test("finance case offsets reduce the advance and customer commission independently", () => {
  const start = source.indexOf("function fcCaseOffsets(");
  const end = source.indexOf("function renderFinanceCasesPanel()", start);
  assert.ok(start >= 0 && end > start, "finance case balance helpers exist");
  const helpers = source.slice(start, end);
  const api = new Function("amount", helpers + "return {fcCaseOffsets,fcCaseAdvanceLeft,fcCaseCommissionLeft};")(value => Number(value) || 0);
  const item = { advanceAmount: 40000, customerCommissionAmount: 10000, settlements: [
    { advanceOffset: 25000, customerCommissionOffset: 6000 },
    { advanceOffset: 5000, customerCommissionOffset: 2000 }
  ] };
  assert.equal(api.fcCaseAdvanceLeft(item), 10000);
  assert.equal(api.fcCaseCommissionLeft(item), 2000);
  assert.deepEqual(api.fcCaseOffsets(item), { advance: 30000, commission: 8000, total: 38000 });
});

test("direct finance settlement does not create a second cashbook movement", () => {
  const start = source.indexOf("async function saveFcCaseSettlement(form){");
  const end = source.indexOf("\n}", start);
  assert.ok(start >= 0 && end > start, "direct settlement handler exists");
  const handler = source.slice(start, end);
  assert.doesNotMatch(handler, /insertFinancialTransaction|financial_transactions/);
  assert.ok(handler.includes('method:"direct_offset"'));
});

test("customer commission enters profit only when directly settled", () => {
  assert.ok(source.includes("financeCustomerCommissionIncomeTotal="));
  assert.ok(source.includes("customerCommissionOffset"));
  assert.ok(source.includes("financeCommissionIncomeTotal+financeCustomerCommissionIncomeTotal+trafficNetProfit"));
});

test("finance cases are initialized and normalized", () => {
  assert.ok(source.includes("financeCases: []"));
  assert.ok(source.includes('"financeCommissionProviders","financeCases","trafficInvoices"'));
});
