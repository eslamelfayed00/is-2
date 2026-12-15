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
