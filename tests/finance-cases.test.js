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
  const item = {
    advanceAmount: 40000,
    customerCommissionAmount: 10000,
    settlements: [
      { advanceOffset: 25000, customerCommissionOffset: 6000 },
      { advanceOffset: 5000, customerCommissionOffset: 2000 }
    ]
  };
  assert.equal(api.fcCaseAdvanceLeft(item), 10000);
  assert.equal(api.fcCaseCommissionLeft(item), 2000);
  assert.deepEqual(api.fcCaseOffsets(item), { advance: 30000, commission: 8000, total: 38000 });
});

test("direct finance settlement does not create a second cashbook movement", () => {
  const match = source.match(/async function saveFcCaseSettlement\(form\)\{[\s\S]*?\n\}/);
  assert.ok(match, "direct settlement handler exists");
  assert.doesNotMatch(match[0], /insertFinancialTransaction|financial_transactions/);
  assert.match(match[0], /method:"direct_offset"/);
});

test("customer commission enters profit only when directly settled", () => {
  assert.match(source, /financeCustomerCommissionIncomeTotal=\(state\.financeCases\|\|\[\]\)\.reduce\(\(sum,x\)=>sum\+\(\(x\.settlements\|\|\[\]\)\.reduce\(\(v,p\)=>v\+amount\(p\.customerCommissionOffset\),0\),0\)/);
  assert.match(source, /financeCommissionIncomeTotal\+financeCustomerCommissionIncomeTotal\+trafficNetProfit/);
});

test("finance cases are initialized and normalized without altering existing collections", () => {
  assert.match(source, /financeCommissionProviders:\s*\[\],\s*financeCases:\s*\[\]/);
  assert.match(source, /"financeCommissionProviders","financeCases","trafficInvoices"/);
});
