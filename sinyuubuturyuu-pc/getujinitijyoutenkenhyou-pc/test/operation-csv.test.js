import assert from "node:assert/strict";
import test from "node:test";
import { parseCsv } from "../src/csv.js";
import { importOperationCsvFiles, operationDriversForMonths, operationIdentityKey } from "../src/operation-csv.js";

function csv(name, contents) {
  return { name, arrayBuffer: () => new Blob([contents]).arrayBuffer() };
}

test("deduplicates by plate and day across drivers, files, months and years", async () => {
  const result = await importOperationCsvFiles([
    csv("one.csv", "\uFEFF運行日時,車両ナンバー,運転手名,乗車開始日時\r\n"
      + "2026/12/31,大阪１００あ１２３４,田中,09:00:00\r\n"
      + "2026/12/31,大阪100あ1234,佐藤,\r\n"
      + "2027/01/01,大阪100あ1234,,\r\n"),
    csv("two.csv", "運行日時,車両名\n2026/12/31,大阪100あ1234\n2026/12/31,大阪100あ2222")
  ]);
  assert.deepEqual(result.fileNames, ["one.csv", "two.csv"]);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.months, new Map([
    ["2026-12", new Map([["大阪100あ1234", new Set([31])], ["大阪100あ2222", new Set([31])]])],
    ["2027-01", new Map([["大阪100あ1234", new Set([1])]])]
  ]));
});

test("lists named CSV drivers for the selected vehicle and fiscal months", async () => {
  const header = "運行日時,車両ナンバー,運転手名\n";
  const plate = "大阪100あ1234";
  const result = await importOperationCsvFiles([
    csv("one.csv", header + [
      `2026/12/10,${plate},山田　花子`,
      `2026/12/11,${plate},`,
      "2026/12/12,大阪100あ2222,佐藤 花子",
      `2027/04/01,${plate},別年度 太郎`
    ].join("\n")),
    csv("two.csv", header + [
      `2026/12/10,${plate},山田花子`,
      `2027/01/01,${plate},田中 太郎`
    ].join("\n"))
  ]);
  assert.deepEqual(result.months.get("2026-12").get(plate), new Set([10, 11]));
  assert.deepEqual(result.driversByMonth.get("2026-12").get(plate), new Map([
    ["山田花子", { name: "山田 花子", days: new Set([10]) }]
  ]));
  assert.deepEqual(operationDriversForMonths(result, ["2026-12", "2027-01"], plate), new Map([
    ["山田花子", "山田 花子"], ["田中太郎", "田中 太郎"]
  ]));
  assert.deepEqual(operationDriversForMonths(null, ["2026-12"], plate), new Map());
});

test("reports rows that lack a valid date or identifiable vehicle while using valid rows", async () => {
  const result = await importOperationCsvFiles([csv("issues.csv", "運行日時,車両名,備考\n"
    + "2027/02/29,大阪100あ1234,\n2027/03/01,トラック,\n2027/03/01,大阪100あ1234,\"改行,あり\n確認\"")]);
  assert.deepEqual(result.months.get("2027-03").get("大阪100あ1234"), new Set([1]));
  assert.match(result.issues[0], /issues\.csv データ行 1.+運行日時/);
  assert.match(result.issues[1], /issues\.csv データ行 2.+2027-03-01.+車両/);
});

test("reports missing required columns and broken quoting with a file name", async () => {
  await assert.rejects(importOperationCsvFiles([csv("bad.csv", "運行日時\n2026/05/01")]), /bad\.csv.+必須列.+車両ナンバー/);
  await assert.rejects(importOperationCsvFiles([csv("broken.csv", '運行日時,車両名\n2026/05/01,"大阪100あ1234')]), /broken\.csv.+引用符/);
});

test("imports a Windows-31J CSV and preserves legacy quoted field behavior", async () => {
  const bytes = Buffer.from(
    "iV6Nc5P6jp4siV6TXY7oSUQsiV6TXY7olrwsjtSXvElELI7Ul7yWvCyO1Je8g2mDk4NvgVssj+aO1IpKjm6T+o6eDQoyMDI2LzA1LzAxLDEsk2OShiwxLJHljeMxMDCCoDEyMzQsLDIwMjYvMDUvMDEgMDc6MDA6MDANCg==",
    "base64"
  );
  const result = await importOperationCsvFiles([{
    name: "windows-31j.csv",
    arrayBuffer: () => new Blob([bytes]).arrayBuffer()
  }]);
  assert.deepEqual(result.months.get("2026-05").get("大阪100あ1234"), new Set([1]));
  assert.equal(operationIdentityKey("　大阪１００あ１２３４ "), "大阪100あ1234");
  assert.deepEqual(parseCsv('recordType,dayOrKey,fieldKey,value\r\ncheck,1,item,"メモ,""確認""\r\n済"'), [
    ["recordType", "dayOrKey", "fieldKey", "value"],
    ["check", "1", "item", 'メモ,"確認"\r\n済']
  ]);
});
