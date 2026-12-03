import assert from "node:assert/strict";
import test from "node:test";
import { CONFLICT_MARK, layoutDriverNames, summarizeVehicleMonth } from "../src/vehicle-inspection-summary.js";

function record(fields = {}) {
  return { checks: {}, maintenanceBottomByDay: {}, maintenanceRecordsByDay: {}, holidayDays: [], ...fields };
}

test("combines values without changing the source records and reports conflicts", () => {
  const contributors = [
    { name: "田中 太郎", record: record({
      checks: { "0_1": "レ", "1_1": "▲", "0_2": "休" },
      operationManager: "岸田",
      maintenanceBottomByDay: { 1: "若本" },
      maintenanceRecordsByDay: { 1: "記録1", 3: "同じ記録" },
      holidayDays: [2, 5]
    }) },
    { name: "佐藤 花子", record: record({
      checks: { "0_1": "レ", "1_1": "☓", "0_2": "レ", "1_4": "▲" },
      operationManager: "別の印",
      maintenanceBottomByDay: { 1: "若本" },
      maintenanceRecordsByDay: { 1: "記録2\n続き", 3: "同じ記録" }
    }) }
  ];
  const before = structuredClone(contributors);
  const result = summarizeVehicleMonth("2026-04", contributors);
  assert.deepEqual(result.checks, { "0_1": "レ", "1_1": CONFLICT_MARK, "0_2": "レ", "1_4": "▲" });
  assert.deepEqual(result.conflicts.checks["1_1"], ["▲", "☓"]);
  assert.deepEqual(result.conflicts.stamps.operationManager, ["岸田", "別の印"]);
  assert.deepEqual(result.conflicts.holidays, [2]);
  assert.deepEqual(result.holidayDays, [5]);
  assert.deepEqual(result.maintenanceRecordsByDay, { 1: "記録1\n記録2\n続き", 3: "同じ記録" });
  assert.deepEqual(result.maintenanceBottomByDay, { 1: "若本" });
  assert.deepEqual(result.driverNames, ["田中 太郎", "佐藤 花子"]);
  assert.deepEqual(contributors, before);
  assert.deepEqual(summarizeVehicleMonth("2026-05", []).checks, {});
});

test("retains full names when they fit, distinguishes shared surnames and wraps every name", () => {
  const names = ["田中 太郎", "田中 次郎", "佐藤 花子", "鈴木一郎", "佐藤 花子"];
  assert.deepEqual(layoutDriverNames(names, () => true), ["田中 太郎、田中 次郎、佐藤 花子、鈴木一郎"]);
  const compact = layoutDriverNames(names, (text) => [...text].length <= 11);
  assert.deepEqual(compact, ["田中（太）、田中（次）", "佐藤、鈴木一郎"]);
  const many = Array.from({ length: 60 }, (_, index) => `運転者${index + 1}`);
  assert.deepEqual(layoutDriverNames(many, (text) => text.length <= 20).join("、").split("、"), many);
});
