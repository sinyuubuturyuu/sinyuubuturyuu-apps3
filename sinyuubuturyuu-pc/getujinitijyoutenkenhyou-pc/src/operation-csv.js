import { parseCsv } from "./csv.js";

const columns = {
  date: "運行日時",
  vehicleId: "車両ID",
  vehicleName: "車両名",
  plate: "車両ナンバー",
  driverId: "運転手ID",
  driverName: "運転手名",
  boarding: "乗車開始日時"
};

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

function parseBoarding(value) {
  const fields = /^(\S+)[ T]((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)$/.exec(value);
  if (!fields) return "";
  const date = parseDate(fields[1]);
  return date ? `${date}T${fields[2]}` : "";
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
    const invalidColumns = Object.values(columns).filter((name) => names.indexOf(name) < 0
      || names.indexOf(name) !== names.lastIndexOf(name));
    if (invalidColumns.length) {
      throw new Error(`必須列の不足または重複（${invalidColumns.join("、")}）`);
    }
    if (!rows.length) throw new Error("運行データがありません");

    const indexes = Object.entries(columns).map(([key, name]) => [key, names.indexOf(name)]);
    return rows.map((row, index) => {
      const source = `${file.name} データ行 ${index + 1}`;
      if (row.length !== header.length) throw new Error(`データ行 ${index + 1}の列数が見出しと異なります`);
      const values = Object.fromEntries(indexes.map(([key, position]) => [key, row[position].trim()]));
      const date = parseDate(values.date);
      const nameAsPlate = operationIdentityKey(values.vehicleName);
      const vehicle = operationIdentityKey(values.plate) || (platePattern.test(nameAsPlate) ? nameAsPlate : "");
      if (!date || !vehicle) {
        throw new Error(`データ行 ${index + 1}の${!date ? "運行日時" : "車両ナンバー・車両名"}から対象日・車両を特定できません`);
      }
      return {
        source,
        date,
        vehicle,
        vehicleId: values.vehicleId,
        driverId: values.driverId,
        driver: operationIdentityKey(values.driverName),
        boarding: parseBoarding(values.boarding)
      };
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
  const groups = new Map();
  const platesByVehicleDay = new Map();
  const idsByDriverName = new Map();
  const months = new Map();

  for (const row of rows) {
    const key = `${row.date} ${row.vehicle}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
    if (row.vehicleId) addToSetMap(platesByVehicleDay, `${row.date} ${row.vehicleId}`, row.vehicle);
    if (row.driver && row.driverId) addToSetMap(idsByDriverName, row.driver, row.driverId);
    const month = row.date.slice(0, 7);
    if (!months.has(month)) months.set(month, []);
  }

  const issues = [];
  for (const group of groups.values()) {
    const { date, vehicle } = group[0];
    const vehicleIds = new Set(group.map((row) => row.vehicleId));
    const unknownTime = group.find((row) => !row.boarding);
    let reason = "";
    if (vehicleIds.has("") || vehicleIds.size !== 1
      || platesByVehicleDay.get(`${date} ${group[0].vehicleId}`).size !== 1) {
      reason = "車両IDと車番の対応を確定できません";
    } else if (unknownTime) {
      reason = `乗車開始日時を確認できません（${unknownTime.source}）`;
    } else {
      const earliest = group.reduce((first, row) => row.boarding < first.boarding ? row : first);
      const simultaneous = group.filter((row) => row.boarding === earliest.boarding);
      if (simultaneous.some((row) => !row.driver || !row.driverId)) {
        reason = "最初の乗車の運転手ID・運転手名を確認できません";
      } else if (simultaneous.some((row) => row.driverId !== earliest.driverId)) {
        reason = "最早の乗車開始日時が同じ運転者が複数います";
      } else if (simultaneous.some((row) => row.driver !== earliest.driver)
        || idsByDriverName.get(earliest.driver).size > 1) {
        reason = "運転手IDと運転手名の対応を確定できません";
      } else {
        months.get(date.slice(0, 7)).push({ vehicle, driver: earliest.driver, day: Number(date.slice(-2)) });
      }
    }
    if (reason) issues.push(`${date} 車番 ${vehicle}：${reason}`);
  }

  return { fileNames: files.map((file) => file.name), months, issues };
}
