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

test("reports each row error with its column and keeps valid rows after errors", async () => {
  const result = await importOperationCsvFiles([csv("issues.csv", "\n運行日時,車両名,備考\n"
    + "2027/02/29,大阪100あ1234,\n"
    + "2027/03/01,トラック,\n"
    + "2027/03/01,大阪100あ1234\n"
    + "\n"
    + "2027/03/02,大阪100あ1234,\"改行,あり\n確認\"\n"
    + "2027/3/03,大阪100あ1234,")]);
  assert.deepEqual(result.months.get("2027-03").get("大阪100あ1234"), new Set([2]));
  assert.deepEqual(result.issues.map(({ fileName, rowNumber, date }) => [fileName, rowNumber, date]), [
    ["issues.csv", 3, undefined],
    ["issues.csv", 4, "2027-03-01"],
    ["issues.csv", 5, undefined],
    ["issues.csv", 8, undefined]
  ]);
  assert.match(result.issues[0].message, /「運行日時」欄.+年4桁\/月2桁\/日2桁/);
  assert.match(result.issues[1].message, /「車両ナンバー」欄がありません。車両名「トラック」からも.+欄を追加/);
  assert.match(result.issues[2].message, /列数が見出しと一致しません（見出しは3列、この行は2列）/);
  assert.match(result.issues[3].message, /「運行日時」欄/);
});

test("reports data row 378 as Excel row 379 after a quoted multiline cell", async () => {
  const fileName = "日報車輌明細2026年8月.csv";
  const result = await importOperationCsvFiles([csv(fileName, [
    "運行日時,車両ナンバー,車両名,備考",
    '2026/08/06,,大阪100あ1234,"備考の1行目\r\n2行目"',
    ...Array(376).fill("2026/08/06,大阪100あ1234,,"),
    "2026/08/07,,車両34,",
    "2026-08-08,大阪100あ5678,,"
  ].join("\r\n"))]);
  assert.deepEqual(result.issues, [{
    fileName,
    rowNumber: 379,
    date: "2026-08-07",
    message: "「車両ナンバー」欄が空欄です。車両名「車両34」からもナンバーを特定できません。「車両ナンバー」欄に正しいナンバーを入力し、CSVを再取り込みしてください。"
  }]);
  assert.deepEqual(result.months.get("2026-08"), new Map([
    ["大阪100あ1234", new Set([6])], ["大阪100あ5678", new Set([8])]
  ]));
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
