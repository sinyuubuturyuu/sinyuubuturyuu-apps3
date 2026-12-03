import assert from "node:assert/strict";
import test from "node:test";
import { parseCsv } from "../src/csv.js";
import { importOperationCsvFiles, operationIdentityKey } from "../src/operation-csv.js";

const header = "運行日時,運転手ID,運転手名,車両ID,車両名,車両ナンバー,乗車開始日時";

function csv(name, records, options = {}) {
  const { separator = "\n", bom = "", columns = header } = options;
  const blob = new Blob([bom + [columns, ...records].join(separator)]);
  return { name, arrayBuffer: () => blob.arrayBuffer() };
}

test("combines files before assigning a single driver per vehicle and date", async () => {
  const first = "2026/12/31,1,田中 太郎,1,大阪100あ1234,,2026/12/31 07:01:00";
  const result = await importOperationCsvFiles([
    csv("one.csv", [
      "2026/12/31,2,佐藤 花子,1,大阪１００あ１２３４,大阪100あ1234,2026/12/31 09:00:00",
      "2027/01/01,2,佐藤 花子,1,大阪100あ1234,,2027/01/01 07:00:00",
      first
    ], { separator: "\r\n", bom: "\uFEFF" }),
    csv("two.csv", [
      first,
      "2026/12/31,1,田中　太郎,2,\"車両名,車両名\n改行\",大阪100あ2222,2026/12/31 11:00:00",
      "2027/01/31,1,田中 太郎,1,大阪100あ1234,,2027/02/01 00:01:00"
    ])
  ]);

  assert.deepEqual(result.fileNames, ["one.csv", "two.csv"]);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.months.get("2026-12"), [
    { vehicle: "大阪100あ1234", driver: "田中太郎", day: 31 },
    { vehicle: "大阪100あ2222", driver: "田中太郎", day: 31 }
  ]);
  assert.deepEqual(result.months.get("2027-01"), [
    { vehicle: "大阪100あ1234", driver: "佐藤花子", day: 1 },
    { vehicle: "大阪100あ1234", driver: "田中太郎", day: 31 }
  ]);
});

test("reports unknown times, earliest ties, conflicting vehicles and ambiguous driver names", async () => {
  const result = await importOperationCsvFiles([csv("issues.csv", [
    "2027/01/01,1,田中,1,大阪100あ1234,,2027/01/01 07:00:00",
    "2027/01/01,2,佐藤,1,大阪100あ1234,,",
    "2027/01/02,1,田中,1,大阪100あ1234,,2027/01/02 07:00:00",
    "2027/01/02,2,佐藤,1,大阪100あ1234,,2027/01/02 07:00:00",
    "2027/01/03,1,田中,1,大阪100あ1234,,2027/01/03 07:00:00",
    "2027/01/03,2,佐藤,1,大阪100あ2222,,2027/01/03 08:00:00",
    "2027/01/04,2,佐藤,1,大阪100あ1234,,2027/01/04 07:00:00",
    "2027/01/04,3,森,1,大阪100あ1234,,2027/01/04 08:00:00",
    "2027/01/05,4,田中,2,大阪100あ2222,,2027/01/05 08:00:00",
    "2027/01/06,2,佐藤,1,大阪100あ1234,,2027/01/06 25:00:00",
    "2027/01/07,2,佐藤,1,大阪100あ1234,,2027/01/07 07:00:00",
    "2027/01/07,3,森,1,大阪100あ1234,,2027/01/07 08:00:00",
    "2027/01/07,5,小林,1,大阪100あ1234,,2027/01/07 08:00:00"
  ])]);

  assert.deepEqual(result.months.get("2027-01"), [
    { vehicle: "大阪100あ1234", driver: "佐藤", day: 4 },
    { vehicle: "大阪100あ1234", driver: "佐藤", day: 7 }
  ]);
  assert.equal(result.issues.length, 6);
  assert.match(result.issues[0], /2027-01-01.+乗車開始日時.+データ行 2/);
  assert.match(result.issues[1], /2027-01-02.+最早/);
  assert.match(result.issues[2], /2027-01-03.+車両IDと車番/);
  assert.match(result.issues[4], /2027-01-05.+運転手IDと運転手名/);
});

test("rejects missing columns, unidentifiable dates and broken quoting with a file name", async () => {
  await assert.rejects(importOperationCsvFiles([csv("no-time.csv", ["a,b"], {
    columns: "運行日時,運転手ID"
  })]), /no-time\.csv.+必須列.+乗車開始日時/);
  await assert.rejects(importOperationCsvFiles([csv("bad-date.csv", [
    "2027/02/29,2,佐藤,1,大阪100あ1234,,2027/02/28 07:00:00"
  ])]), /bad-date\.csv.+データ行 1.+運行日時/);
  await assert.rejects(importOperationCsvFiles([csv("bad-quote.csv", ['2027/01/01,2,"佐藤"花子'])]),
    /bad-quote\.csv.+引用符/);
});

test("imports a Windows-31J CSV and preserves the legacy CSV parser's quoted field behavior", async () => {
  // The header above and a synthetic Windows-31J row for 田中 on 2026/05/01.
  const bytes = Buffer.from(
    "iV6Nc5P6jp4siV6TXY7oSUQsiV6TXY7olrwsjtSXvElELI7Ul7yWvCyO1Je8g2mDk4NvgVssj+aO1IpKjm6T+o6eDQoyMDI2LzA1LzAxLDEsk2OShiwxLJHljeMxMDCCoDEyMzQsLDIwMjYvMDUvMDEgMDc6MDA6MDANCg==",
    "base64"
  );
  const result = await importOperationCsvFiles([{
    name: "windows-31j.csv",
    arrayBuffer: () => new Blob([bytes]).arrayBuffer()
  }]);
  assert.deepEqual(result.months.get("2026-05"), [{ vehicle: "大阪100あ1234", driver: "田中", day: 1 }]);
  assert.equal(operationIdentityKey("　ﾔﾏﾀﾞ Ａ　"), "ヤマダA");
  assert.notEqual(operationIdentityKey("髙橋"), operationIdentityKey("高橋"));
  assert.deepEqual(parseCsv('recordType,dayOrKey,fieldKey,value\r\ncheck,1,item,"メモ,""確認""\r\n済"'), [
    ["recordType", "dayOrKey", "fieldKey", "value"],
    ["check", "1", "item", 'メモ,"確認"\r\n済']
  ]);
});
