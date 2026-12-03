import { parseCsv } from "./csv.js";

// The export also puts the full plate in 車両名 for vehicles with no 車両ナンバー.
const platePattern = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+[0-9][0-9A-Z]{1,2}[\p{Script=Hiragana}A-Z](?:[0-9・]{0,3}[0-9]|[0-9]{2}-[0-9]{2})$/u;

export function operationIdentityKey(value) {
  return value.normalize("NFC")
    .replace(/[\uFF01-\uFF5E\uFF61-\uFF9F]+/g, (part) => part.normalize("NFKC"))
    .replace(/\s+/g, "");
}

function parseDate(value) {
  const fields = /^(\d{4})([/-])(\d{2})\2(\d{2})$/.exec(value);
  if (!fields) return "";
  const [, year, , month, day] = fields;
  const date = `${year}-${month}-${day}`;
  const midnight = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(midnight.getTime()) && midnight.toISOString().startsWith(date) ? date : "";
}

function decodeCsv(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    if (error.name !== "TypeError") throw error;
    try {
      return new TextDecoder("shift_jis", { fatal: true }).decode(bytes);
    } catch {
      throw new Error("文字コードを確認できません");
    }
  }
}

async function readOperationRows(file) {
  try {
    const [header, ...rows] = parseCsv(decodeCsv(await file.arrayBuffer()), { strict: true });
    if (!header) throw new Error("CSVが空です");
    const names = header.map((name) => name.trim());
    const relevantColumns = ["運行日時", "車両ナンバー", "車両名"];
    const [dateIndex, plateIndex, vehicleNameIndex] = relevantColumns.map((name) => names.indexOf(name));
    const driverIndex = names.indexOf("運転手名");
    const hasDriverColumn = driverIndex >= 0 && driverIndex === names.lastIndexOf("運転手名");
    const invalidColumns = relevantColumns.filter((name) => names.indexOf(name) !== names.lastIndexOf(name));
    if (dateIndex < 0) invalidColumns.push("運行日時");
    if (plateIndex < 0 && vehicleNameIndex < 0) invalidColumns.push("車両ナンバーまたは車両名");
    if (invalidColumns.length) {
      throw new Error(`必須列の不足または重複（${invalidColumns.join("、")}）`);
    }
    if (!rows.length) throw new Error("運行データがありません");

    return rows.map((row, index) => {
      const source = `${file.name} データ行 ${index + 1}`;
      if (row.length !== header.length) return { issue: `${source}：列数が見出しと異なります` };
      const date = parseDate(row[dateIndex].trim());
      const nameAsPlate = operationIdentityKey(row[vehicleNameIndex] || "");
      const vehicle = operationIdentityKey(row[plateIndex] || "") || (platePattern.test(nameAsPlate) ? nameAsPlate : "");
      if (!date) return { issue: `${source}：運行日時から対象日を特定できません` };
      if (!vehicle) return { issue: `${source}（${date}）：車両ナンバー・車両名から車両を特定できません` };
      const driverName = hasDriverColumn ? row[driverIndex].trim().replace(/\s+/g, " ") : "";
      return { date, vehicle, driverName };
    });
  } catch (error) {
    throw new Error(`${file.name}：${error.message}`);
  }
}

function addToSetMap(map, key, value) {
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(value);
}

export async function importOperationCsvFiles(files) {
  const rows = (await Promise.all(files.map(readOperationRows))).flat();
  const months = new Map();
  const driversByMonth = new Map();
  const issues = [];
  for (const { date, vehicle, driverName, issue } of rows) {
    if (issue) {
      issues.push(issue);
      continue;
    }
    const month = date.slice(0, 7);
    const day = Number(date.slice(-2));
    if (!months.has(month)) months.set(month, new Map());
    addToSetMap(months.get(month), vehicle, day);
    if (!driverName) continue;
    if (!driversByMonth.has(month)) driversByMonth.set(month, new Map());
    const vehicles = driversByMonth.get(month);
    if (!vehicles.has(vehicle)) vehicles.set(vehicle, new Map());
    const drivers = vehicles.get(vehicle);
    const key = operationIdentityKey(driverName);
    if (!drivers.has(key)) drivers.set(key, { name: driverName, days: new Set() });
    drivers.get(key).days.add(day);
  }
  return { fileNames: files.map((file) => file.name), months, driversByMonth, issues };
}

export function operationDriversForMonths(result, monthKeys, vehicle) {
  const names = new Map();
  const vehicleKey = operationIdentityKey(vehicle);
  for (const month of monthKeys) {
    const drivers = result?.driversByMonth.get(month)?.get(vehicleKey);
    if (!drivers) continue;
    for (const [key, { name }] of drivers) {
      if (!names.has(key)) names.set(key, name);
    }
  }
  return names;
}
