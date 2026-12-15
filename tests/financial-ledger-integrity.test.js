const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const source = fs.readFileSync("app.js", "utf8");

test("ledger sync is serialized to prevent overlapping sync runs", () => {
  assert.match(source, /let cashbookSyncQueue = Promise\.resolve\(\)/);
  assert.match(source, /cashbookSyncQueue\.then\(runSync,runSync\)/);
});

test("duplicate source keys are recovered without reusing reversed originals", () => {
  assert.match(source, /existingReversal/);
  assert.match(source, /:replacement:/);
  assert.match(source, /activeReplacement/);
});

test("reversal entries preserve a link to the original transaction", () => {
  assert.match(source, /reversal_of:original\.id/);
  assert.match(source, /direction:original\.direction==="inflow"\?"outflow":"inflow"/);
});

test("cashbook exposes a read-only integrity report for missing, extra, duplicate and invalid reversal entries", () => {
  assert.match(source, /function financialLedgerIntegrityReport\(\)/);
  for (const field of ["missing", "extra", "duplicateKeys", "reversalIssues"]) {
    assert.match(source, new RegExp(field));
  }
  assert.match(source, /الفحص للقراءة فقط ولا يغيّر أي رصيد/);
});


test("a later partial purchase payment does not hide the original purchase payment", () => {
  const match = source.match(/function desiredAppCashMovements\(sourceState(?:, options)?\) \{[\s\S]*?\n  \}/);
  assert.ok(match, "desiredAppCashMovements is present");
  const fn = new Function("sourceState", "financialTransactions", "amount", "session", "dbPaymentMethod", "isVehiclePrepExpense", "isSoldCar", "return (" + match[0] + ")(sourceState, { integrityCheck: true })");
  const car = { id: "car-1", date: "2026-12-08", model: "Dabbaba", purchaseInitialPayment: 1170000, purchasePaymentMethod: "نقداً" };
  const laterPayment = { id: "later", car_id: "car-1", category: "car_purchase", direction: "outflow", source_type: "car_purchase", transaction_date: "2026-12-14", amount: 5000 };
  const reversedOriginal = { id: "original", car_id: "car-1", category: "car_purchase", direction: "outflow", source_type: "car_purchase_payment", source_id: "car-1", transaction_date: "2026-12-08", amount: 1170000 };
  const reversal = { id: "reversal", reversal_of: "original", direction: "inflow", amount: 1170000 };
  const result = fn({ cars: [car], expenses: [], capital: [] }, [laterPayment, reversedOriginal, reversal], value => Number(value) || 0, { user: { id: "user-1" } }, value => value, () => false, () => false);
  assert.ok(result.some(item => item.source_type === "car_purchase_payment" && item.source_id === "car-1" && item.amount === 1170000));
});


test("sync mode restores the initial purchase payment even when later partial payments exist", () => {
  const match = source.match(/function desiredAppCashMovements\\(sourceState(?:, options)?\\) \\{[\\s\\S]*?\\n  \\}/);
  assert.ok(match, "desiredAppCashMovements is present");
  const fn = new Function("sourceState", "financialTransactions", "amount", "session", "dbPaymentMethod", "isVehiclePrepExpense", "isSoldCar", "return (" + match[0] + ")(sourceState)");
  const car = { id: "car-1", date: "2026-12-08", model: "Dabbaba", purchaseInitialPayment: 1170000, purchasePaymentMethod: "نقداً" };
  const laterPayment = { id: "later", car_id: "car-1", category: "car_purchase", direction: "outflow", source_type: "car_purchase", transaction_date: "2026-12-14", amount: 5000 };
  const original = { id: "original", car_id: "car-1", category: "car_purchase", direction: "outflow", source_type: "car_purchase_payment", source_id: "car-1", transaction_date: "2026-12-08", amount: 1170000 };
  const originalReversal = { id: "original-reversal", reversal_of: "original", direction: "inflow", amount: 1170000 };
  const replacement = { id: "replacement", car_id: "car-1", category: "car_purchase", direction: "outflow", source_type: "car_purchase_payment", source_id: "car-1", transaction_date: "2026-12-08", amount: 1170000 };
  const replacementReversal = { id: "replacement-reversal", reversal_of: "replacement", direction: "inflow", amount: 1170000 };
  const result = fn({ cars: [car], expenses: [], capital: [] }, [laterPayment, original, originalReversal, replacement, replacementReversal], value => Number(value) || 0, { user: { id: "user-1" } }, value => value, () => false, () => false);
  assert.ok(result.some(item => item.source_type === "car_purchase_payment" && item.source_id === "car-1" && item.amount === 1170000));
});
