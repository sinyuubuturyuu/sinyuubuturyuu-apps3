export const CONFLICT_MARK = "競";

function addValue(map, key, value) {
  if (!value) return;
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(value);
}

function summarizeValues(values, conflicts) {
  return Object.fromEntries([...values].map(([key, choices]) => {
    if (choices.size === 1) return [key, choices.values().next().value];
    conflicts[key] = [...choices];
    return [key, CONFLICT_MARK];
  }));
}

export function summarizeVehicleMonth(month, contributors) {
  const checks = new Map();
  const stamps = new Map();
  const notes = new Map();
  const daysWithWork = new Set();
  const daysWithHoliday = new Set();
  for (const { record } of contributors) {
    for (const [cell, value] of Object.entries(record.checks)) {
      if (!value || value === "休") continue;
      daysWithWork.add(Number(cell.split("_")[1]));
      addValue(checks, cell, value);
    }
    addValue(stamps, "operationManager", record.operationManager);
    addValue(stamps, "maintenanceManager", record.maintenanceManager);
    for (const [day, value] of Object.entries(record.maintenanceBottomByDay)) {
      addValue(stamps, day, value);
      if (value) daysWithWork.add(Number(day));
    }
    for (const [day, text] of Object.entries(record.maintenanceRecordsByDay)) {
      addValue(notes, day, text);
      if (text) daysWithWork.add(Number(day));
    }
    for (const day of record.holidayDays) daysWithHoliday.add(day);
  }
  const checkConflicts = {};
  const stampConflicts = {};
  const { operationManager, maintenanceManager, ...bottomStamps } = summarizeValues(stamps, stampConflicts);
  return {
    month,
    checks: summarizeValues(checks, checkConflicts),
    operationManager: operationManager || "",
    maintenanceManager: maintenanceManager || "",
    maintenanceBottomByDay: bottomStamps,
    maintenanceRecordsByDay: Object.fromEntries([...notes].map(([day, values]) => [day, [...values].join("\n")])),
    holidayDays: [...daysWithHoliday].filter((day) => !daysWithWork.has(day)).sort((a, b) => a - b),
    conflicts: {
      checks: checkConflicts,
      stamps: stampConflicts,
      holidays: [...daysWithHoliday].filter((day) => daysWithWork.has(day)).sort((a, b) => a - b)
    },
    driverNames: [...new Set(contributors.map(({ name }) => name))]
  };
}

export function layoutDriverNames(names, fits) {
  const fullNames = [...new Set(names.filter(Boolean))];
  if (!fullNames.length) return [];
  const fullLine = fullNames.join("、");
  if (fits(fullLine)) return [fullLine];

  // The roster stores a full name. Only a two-part Japanese name with
  // an explicit space provides a boundary we can use without guessing.
  const parts = fullNames.map((name) => {
    const match = /^([\p{Script=Han}々\p{Script=Hiragana}\p{Script=Katakana}ー]+)\s+([\p{Script=Han}々\p{Script=Hiragana}\p{Script=Katakana}ー]+)$/u.exec(name);
    return match ? { family: match[1], given: match[2], name } : { family: name, given: "", name };
  });
  const shortened = parts.map(({ family, given, name }) => {
    const sameFamily = parts.filter((other) => other.family === family);
    if (!given || sameFamily.length === 1) return family;
    const characters = [...given];
    for (let length = 1; length <= characters.length; length += 1) {
      const prefix = characters.slice(0, length).join("");
      if (sameFamily.every((other) => other.name === name || !other.given.startsWith(prefix))) {
        return `${family}（${prefix}）`;
      }
    }
    return name;
  });

  const lines = [];
  let line = "";
  for (const [index, name] of shortened.entries()) {
    const uniqueName = shortened.indexOf(name) === shortened.lastIndexOf(name) ? name : fullNames[index];
    const next = line ? `${line}、${uniqueName}` : uniqueName;
    if (line && !fits(next)) {
      lines.push(line);
      line = uniqueName;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}
