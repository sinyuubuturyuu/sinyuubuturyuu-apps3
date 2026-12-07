import { getApp, getApps, initializeApp } from "https://www.gstatic.com/firebasejs/12.2.1/firebase-app.js";
import { connectAuthEmulator, getAuth, updateCurrentUser } from "https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js";
import {
  collection,
  deleteDoc,
  doc,
  connectFirestoreEmulator,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where
} from "https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js";
import { parseCsv } from "./csv.js";
import { importOperationCsvFiles, operationDriversForMonths, operationIdentityKey } from "./operation-csv.js";
import { CONFLICT_MARK, layoutDriverNames, summarizeVehicleMonth } from "./vehicle-inspection-summary.js";

const CHECK_STATES = ["", "レ", "☓", "▲"];
const HOLIDAY_MARK = "休";
const EXCEL_TEMPLATE_FILE_NAME = "月次日常点検 2026.xlsx";
const EXCEL_TEMPLATE_ASSET_FILE_NAME = "monthly-inspection-template.xlsx";
const EXCEL_TEMPLATE_API_PATH = "/api/excel-template";
const EXCEL_MIME_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const EXCEL_RESTORE_SHEET_NAME = "復元データ";
const EXCEL_RESTORE_SCHEMA = "sinyuubuturyuu-monthly-inspection";
const EXCEL_SUMMARY_SCHEMA = "sinyuubuturyuu-vehicle-inspection-summary";
const EXCEL_RESTORE_SCHEMA_VERSION = 1;
const EXCEL_RESTORE_CHUNK_SIZE = 30000;
const EXCEL_REFERENCE_SHEET_NAME = "3月";
const EXCEL_TEMPLATE_SHEET_NAME = "日常点検記録表原本";
const EXCEL_MONTH_SHEET_NAMES = {
  1: "日常点検記録表1月",
  2: "日常点検記録表2月",
  3: "日常点検記録表3月"
};
const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";
const EXCEL_SHEET_NAMESPACE = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const EXCEL_RELATIONSHIP_NAMESPACE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_RELATIONSHIP_NAMESPACE = "http://schemas.openxmlformats.org/package/2006/relationships";
const EXCEL_CONTENT_TYPES_NAMESPACE = "http://schemas.openxmlformats.org/package/2006/content-types";
const EXCEL_DRAWING_NAMESPACE = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";
const EXCEL_DRAWING_MAIN_NAMESPACE = "http://schemas.openxmlformats.org/drawingml/2006/main";
const EXCEL_DAY_COLUMNS = Array.from({ length: 31 }, (_, index) => columnNumberToLabel(index + 17));
const EXCEL_WEEKDAY_LABELS = ["日", "月", "火", "水", "木", "金", "土"];
const EXCEL_HOLIDAY_FILL_RGB = "FFF7DDD5";
const EXCEL_DAY_LABEL_ROW = 6;
const EXCEL_WEEKDAY_LABEL_ROW = 7;
const EXCEL_CHECK_START_ROW = 8;
const EXCEL_BOTTOM_STAMP_ROW = 30;
const EXCEL_FOOTNOTE_CELL = "A32";
const EXCEL_IMAGE_RELATIONSHIP_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";
const EXCEL_DRAWING_RELATIONSHIP_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing";
const EXCEL_PNG_CONTENT_TYPE = "image/png";
const EXCEL_EMUS_PER_PIXEL = 9525;
const EXCEL_BOTTOM_STAMP_ROW_SPAN = 2;
const EXCEL_BOTTOM_STAMP_PADDING_PIXELS = 3;
const EXCEL_STAMP_IMAGE_SIZES = {
  large: { width: 54, height: 54 },
  small: { width: 23, height: 23 }
};
const MAINTENANCE_BULK_STAMP_CLICK_COUNT = 5;
const MAINTENANCE_BULK_STAMP_CLICK_TIMEOUT_MS = 2000;
const OPERATION_BULK_CHECK_CLICK_COUNT = 5;
const OPERATION_BULK_CHECK_CLICK_TIMEOUT_MS = 2000;
const DAILY_BULK_CHECK_CLICK_COUNT = 5;
const DAILY_BULK_CHECK_WINDOW_MS = 2000;
const EXCEL_CUSTOM_STAMP_ASSETS = {
  "若本:small": new URL("./assets/wakamoto-stamp.svg", import.meta.url).href
};
let jsZipModulePromise = null;
const stampSvgMarkupPromiseCache = new Map();
let maintenanceManagerClickCount = 0;
let maintenanceManagerClickResetTimer = null;
let operationManagerClickCount = 0;
let operationManagerClickResetTimer = null;
let dailyBulkCheckClicks = null;
const dailyBulkCheckHistory = new Map();

const firebaseConfig = getRuntimeFirebaseConfig(window.APP_FIREBASE_CONFIG || {
  apiKey: "AIzaSyCUhbTrb3c5wN3zeJkFHzYvdWtN777hpNk",
  authDomain: "sinyuubuturyuu-86aeb.firebaseapp.com",
  projectId: "sinyuubuturyuu-86aeb",
  storageBucket: "sinyuubuturyuu-86aeb.firebasestorage.app",
  messagingSenderId: "213947378677",
  appId: "1:213947378677:web:03b73a0dc7d710a9900ebc",
  measurementId: "G-F9VYGCTHEV"
});

const referenceFirebaseConfig = getRuntimeFirebaseConfig({
  apiKey: "AIzaSyCUhbTrb3c5wN3zeJkFHzYvdWtN777hpNk",
  authDomain: "sinyuubuturyuu-86aeb.firebaseapp.com",
  projectId: "sinyuubuturyuu-86aeb",
  storageBucket: "sinyuubuturyuu-86aeb.firebasestorage.app",
  messagingSenderId: "213947378677",
  appId: "1:213947378677:web:03b73a0dc7d710a9900ebc",
  measurementId: "G-F9VYGCTHEV"
});

const FIRESTORE_COLLECTION = "getujinitijyoutenkenhyou";
const VEHICLE_SETTINGS_DOC = {
  collection: "syainmeibo",
  id: "monthly_tire_company_settings_backup_vehicles_slot1"
};
const DRIVER_SETTINGS_DOC = {
  collection: "syainmeibo",
  id: "monthly_tire_company_settings_backup_drivers_slot1"
};
const sharedSettings = window.SharedAppSettings || null;

function isLocalDevelopmentHost() {
  const host = window.location.hostname;
  return host === "localhost"
    || host === "127.0.0.1"
    || /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)
    || /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
    || /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host);
}

function shouldUseFirebaseEmulator() {
  return window.APP_USE_FIREBASE_EMULATOR === true && isLocalDevelopmentHost();
}

function getRuntimeFirebaseConfig(config) {
  return shouldUseFirebaseEmulator()
    ? { ...(config || {}), ...(window.APP_FIREBASE_EMULATOR_CONFIG || {}) }
    : (config || {});
}

function getFirebaseEmulatorRuntime() {
  return {
    authUrl: "http://127.0.0.1:9099",
    firestoreHost: "127.0.0.1",
    firestorePort: 8080,
    ...(window.APP_FIREBASE_EMULATOR || {})
  };
}

function connectAuthEmulatorIfNeeded(auth) {
  if (!shouldUseFirebaseEmulator() || !auth || auth.__sinyuubuturyuuEmulatorConnected) {
    return;
  }

  connectAuthEmulator(auth, getFirebaseEmulatorRuntime().authUrl, { disableWarnings: true });
  auth.__sinyuubuturyuuEmulatorConnected = true;
}

function connectFirestoreEmulatorIfNeeded(database) {
  if (!shouldUseFirebaseEmulator() || !database || database.__sinyuubuturyuuEmulatorConnected) {
    return;
  }

  const runtime = getFirebaseEmulatorRuntime();
  connectFirestoreEmulator(database, runtime.firestoreHost, runtime.firestorePort);
  database.__sinyuubuturyuuEmulatorConnected = true;
}
const CHECK_FIELD_ORDER = [
  "brake_pedal",
  "brake_fluid",
  "air_pressure",
  "exhaust_sound",
  "parking_brake",
  "tire_pressure",
  "tire_damage",
  "tire_tread",
  "wheel_nut",
  "battery_fluid",
  "coolant",
  "fan_belt",
  "engine_oil",
  "engine_start",
  "engine_response",
  "lights_status",
  "washer_fluid",
  "wiper_status",
  "air_tank_water",
  "documents",
  "emergency_tools",
  "report_changes"
];
const CHECK_FIELD_INDEX = Object.fromEntries(CHECK_FIELD_ORDER.map((fieldKey, index) => [fieldKey, index]));
const CSV_HEADER = ["recordType", "dayOrKey", "fieldKey", "value"];

const GROUPS = [
  {
    category: "1. ブレーキ",
    contents: ["踏みしろ、きき", "液量", "空気圧力の上り具合", "バルブからの排気音", "レバーの引きしろ"]
  },
  {
    category: "2. タイヤ",
    contents: ["空気圧", "亀裂・損傷・異常磨耗", "※溝の深さ", "ホイールナット・ボルト・スペア"]
  },
  { category: "3. バッテリー", contents: ["※液量"] },
  {
    category: "4. エンジン",
    contents: ["※冷却水の量", "※ファンベルトの張り具合・損傷", "※エンジンオイルの量", "※かかり具合、異音", "※低速、加速の状態"]
  },
  { category: "5. 燈火装置", contents: ["点灯・点滅具合、汚れ及び損傷"] },
  { category: "6. ウィンドウォッシャー及びワイパー", contents: ["※液量、噴射状態", "※ワイパー払拭状態"] },
  { category: "7. エアタンク", contents: ["エアタンクに凝水がない"] },
  {
    category: "8. その他",
    contents: ["検査証・保険証・記録簿の備付", "非常用信号具・工具類・停止表示板", "報告事項・変更事項"]
  }
];
const INSPECTION_ITEM_LABELS = GROUPS.flatMap((group) => group.contents);

const monthEl = document.getElementById("month");
const vehicleEl = document.getElementById("vehicle");
const driverEl = document.getElementById("driver");
const newDriverBtnEl = document.getElementById("newDriverBtn");
const newDriverDialogEl = document.getElementById("newDriverDialog");
const newDriverSelectEl = document.getElementById("newDriverSelect");
const loadBtnEl = document.getElementById("loadBtn");
const saveBtnEl = document.getElementById("saveBtn");
const summaryNoticeEl = document.getElementById("summaryNotice");
const monthTextEl = document.getElementById("monthText");
const vehicleTextEl = document.getElementById("vehicleText");
const driverTextEl = document.getElementById("driverText");
const statusEl = document.getElementById("status");
const toolbarEl = document.getElementById("toolbar");
const monthTabsEl = document.getElementById("monthTabs");
const inspectionTableEl = document.getElementById("inspectionTable");
const datesRowEl = document.getElementById("datesRow");
const daysRowEl = document.getElementById("daysRow");
const operationDriverTooltipEl = document.createElement("div");
operationDriverTooltipEl.className = "operation-driver-tooltip";
operationDriverTooltipEl.hidden = true;
document.body.append(operationDriverTooltipEl);
const bodyEl = document.getElementById("inspectionBody");
const maintenanceFooterRowEl = document.getElementById("maintenanceFooterRow");
const titleHeadEl = document.getElementById("titleHead");
const operationHeadEl = document.getElementById("operationHead");
const maintenanceHeadEl = document.getElementById("maintenanceHead");
const driverHeadEl = document.getElementById("driverHead");
const downloadExcelBtnEl = document.getElementById("downloadExcelBtn");
const exportExcelBtnEl = document.getElementById("exportExcelBtn");
const restoreExcelBtnEl = document.getElementById("restoreExcelBtn");
const helpBtnEl = document.getElementById("helpBtn");
const operationCsvImportEl = document.getElementById("operationCsvImport");
const operationCsvClearEl = document.getElementById("operationCsvClear");
const operationCsvFilesEl = document.getElementById("operationCsvFiles");
const operationCsvStatusEl = document.getElementById("operationCsvStatus");
const operationCsvResultEl = document.getElementById("operationCsvResult");
const operationCsvSummaryEl = document.getElementById("operationCsvSummary");
const operationCsvIssuesEl = document.getElementById("operationCsvIssues");
const maintenanceNoteModalEl = document.getElementById("maintenanceNoteModal");
const maintenanceNoteModalDayEl = document.getElementById("maintenanceNoteModalDay");
const maintenanceNoteModalItemsEl = document.getElementById("maintenanceNoteModalItems");
const maintenanceNoteInputEl = document.getElementById("maintenanceNoteInput");
const maintenanceNoteSaveBtnEl = document.getElementById("maintenanceNoteSaveBtn");
const maintenanceNoteCancelBtnEl = document.getElementById("maintenanceNoteCancelBtn");

const state = {
  checks: {},
  operationManager: "",
  maintenanceManager: "",
  maintenanceBottomByDay: {},
  maintenanceRecordsByDay: {},
  holidayDays: [],
  loadedDocId: null,
  restoredFromSpreadsheet: false,
  activeMonthKey: formatMonthKey(Number(monthEl.value) || 2026, 4),
  activeFiscalYearStart: null,
  recordsByMonth: {},
  savedMonths: {},
  vehicleDrivers: new Map(),
  view: { year: monthEl.value, vehicle: "", driver: "" },
  conflicts: null,
  driverNames: [],
  busy: false,
  referenceLoading: true,
  vehicleOptions: [],
  driverOptions: [],
  driverStorageMap: {}
};
let maintenanceNoteDialogResolve = null;
let operationCsvResult = null;
let operationCsvJob = null;

function getSelectedFiscalYearStart() {
  const year = Number(monthEl.value);
  return Number.isInteger(year) && year > 2000 ? year : 2026;
}

function columnNumberToLabel(columnNumber) {
  let value = columnNumber;
  let label = "";

  while (value > 0) {
    const remainder = (value - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    value = Math.floor((value - 1) / 26);
  }

  return label;
}

function getReiwaYear(year) {
  return year >= 2019 ? year - 2018 : year;
}

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);
const referenceApp = firebaseConfig.projectId === referenceFirebaseConfig.projectId ? app : initializeApp(referenceFirebaseConfig, "reference-app");
const referenceDb = getFirestore(referenceApp);
const referenceAuth = getAuth(referenceApp);
connectFirestoreEmulatorIfNeeded(db);
connectAuthEmulatorIfNeeded(auth);
connectFirestoreEmulatorIfNeeded(referenceDb);
connectAuthEmulatorIfNeeded(referenceAuth);

function normalizeOptionValue(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeWhitespace(value) {
  return normalizeOptionValue(value).replace(/\s+/g, " ");
}

function normalizeVehicleValue(value) {
  if (sharedSettings && typeof sharedSettings.normalizeVehicleNumber === "function") {
    return sharedSettings.normalizeVehicleNumber(value);
  }
  return normalizeOptionValue(value).normalize("NFKC").replace(/\s+/g, "");
}

function normalizeDriverDisplayName(value) {
  return normalizeWhitespace(value)
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();
}

function extractDriverDisplayName(value) {
  const raw = normalizeOptionValue(value);
  if (!raw) {
    return "";
  }

  const parenMatch = raw.match(/^(.*?)[\s　]*[（(]([^（）()]*)[）)][\s　]*$/);
  if (parenMatch) {
    return normalizeDriverDisplayName(parenMatch[1]);
  }

  const legacyMatch = raw.match(/^(.*?)\s*[・・]([^・・]+)[・・]\s*$/);
  if (legacyMatch) {
    return normalizeDriverDisplayName(legacyMatch[1]);
  }

  return normalizeDriverDisplayName(raw);
}

function extractDriverReading(value) {
  const raw = normalizeOptionValue(value);
  if (!raw) {
    return "";
  }

  const parenMatch = raw.match(/^(.*?)[\s　]*[（(]([^（）()]*)[）)][\s　]*$/);
  if (parenMatch) {
    return normalizeWhitespace(parenMatch[2]);
  }

  const legacyMatch = raw.match(/^(.*?)\s*[・・]([^・・]+)[・・]\s*$/);
  if (legacyMatch) {
    return normalizeWhitespace(legacyMatch[2]);
  }

  return "";
}

function stripDriverReading(value) {
  return normalizeWhitespace(value).replace(/\s*[（(].*?[）)]\s*/g, "").trim();
}

function parseDriverEntry(value) {
  const raw = normalizeWhitespace(value);
  if (!raw) {
    return { name: "", reading: "" };
  }

  const match = raw.match(/^(.*?)\s*[（(]([^）)]+)[）)]\s*$/);
  if (!match) {
    return { name: raw, reading: "" };
  }

  return {
    name: normalizeWhitespace(match[1]),
    reading: normalizeWhitespace(match[2])
  };
}

function toHiragana(value) {
  return normalizeWhitespace(value)
    .normalize("NFKC")
    .replace(/[\u30A1-\u30F6]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0x60))
    .replace(/\s+/g, "")
    .trim();
}

function normalizeDriverLookupKey(value) {
  return extractDriverDisplayName(value)
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .trim();
}

function rememberDriverStorageValue(value) {
  const rawValue = normalizeOptionValue(value);
  const normalizedKey = normalizeDriverLookupKey(rawValue);
  if (!normalizedKey) {
    return;
  }

  const existingValue = state.driverStorageMap[normalizedKey];
  const existingReading = extractDriverReading(existingValue);
  const nextReading = extractDriverReading(rawValue);
  const existingName = extractDriverDisplayName(existingValue);
  const nextName = extractDriverDisplayName(rawValue);
  if (!existingValue) {
    state.driverStorageMap[normalizedKey] = rawValue || nextName;
    return;
  }
  if (!existingReading && nextReading) {
    state.driverStorageMap[normalizedKey] = rawValue;
    return;
  }
  if (!/\s/.test(existingName) && /\s/.test(nextName)) {
    state.driverStorageMap[normalizedKey] = rawValue;
  }
}

function getSelectedDriverStorageValue(value = driverEl.value) {
  const normalizedKey = normalizeDriverLookupKey(value);
  if (!normalizedKey) {
    return "";
  }
  return state.driverStorageMap[normalizedKey] || extractDriverDisplayName(value);
}

function getDriverIdentity(value = driverEl.value) {
  const storageValue = getSelectedDriverStorageValue(value);
  const displayValue = extractDriverDisplayName(value || storageValue);
  const aliases = [...new Set([storageValue, displayValue].map((item) => normalizeOptionValue(item)).filter(Boolean))];
  return {
    storageValue,
    displayValue,
    aliases,
    normalizedKey: normalizeDriverLookupKey(storageValue || displayValue)
  };
}

function sortOptions(values) {
  return [...values].sort((left, right) => left.localeCompare(right, "ja"));
}

function getDriverSortKey(value) {
  const lookupKey = normalizeDriverLookupKey(value);
  const rawValue = state.driverStorageMap[lookupKey] || value;
  return toHiragana(extractDriverReading(rawValue) || extractDriverDisplayName(rawValue));
}

function sortDriverOptions(values) {
  return [...values].sort((left, right) => {
    const leftKey = getDriverSortKey(left);
    const rightKey = getDriverSortKey(right);
    const keyCompare = leftKey.localeCompare(rightKey, "ja");
    if (keyCompare !== 0) {
      return keyCompare;
    }
    return extractDriverDisplayName(left).localeCompare(extractDriverDisplayName(right), "ja");
  });
}

function getStringArray(source, fieldName = "values") {
  if (!source || typeof source !== "object" || !Array.isArray(source[fieldName])) {
    return [];
  }
  return source[fieldName].map((value) => normalizeOptionValue(value)).filter(Boolean);
}

function getDriverEntriesFromProfiles(profiles) {
  if (!Array.isArray(profiles)) {
    return [];
  }

  if (
    sharedSettings
    && typeof sharedSettings.normalizeUserProfiles === "function"
    && typeof sharedSettings.formatDriverProfileEntry === "function"
  ) {
    return sharedSettings
      .normalizeUserProfiles(profiles)
      .map((profile) => sharedSettings.formatDriverProfileEntry(profile))
      .map((value) => normalizeOptionValue(value))
      .filter(Boolean);
  }

  return profiles
    .map((profile) => normalizeOptionValue(profile?.driverName || profile?.name || profile?.driver || profile?.value))
    .filter(Boolean);
}

function getDriverSourceEntries(source) {
  if (!source || typeof source !== "object") {
    return [];
  }

  const profileEntries = getDriverEntriesFromProfiles(source.userProfiles);
  if (profileEntries.length) {
    return profileEntries;
  }

  return getStringArray(source);
}

function getLocalSharedOptions() {
  if (!sharedSettings || typeof sharedSettings.ensureState !== "function") {
    return {
      vehicles: [],
      rawDrivers: []
    };
  }

  const sharedState = sharedSettings.ensureState();
  return {
    vehicles: Array.isArray(sharedState.vehicles)
      ? sharedState.vehicles.map((value) => normalizeVehicleValue(value)).filter(Boolean)
      : [],
    rawDrivers: Array.isArray(sharedState.userProfiles) && sharedState.userProfiles.length
      ? getDriverEntriesFromProfiles(sharedState.userProfiles)
      : (Array.isArray(sharedState.drivers)
        ? sharedState.drivers.map((value) => normalizeOptionValue(value)).filter(Boolean)
        : [])
  };
}

function mergeUniqueOptions() {
  const merged = [];
  const seen = new Set();

  Array.from(arguments).forEach((values) => {
    (values || []).forEach((value) => {
      const normalizedValue = normalizeOptionValue(value);
      if (!normalizedValue || seen.has(normalizedValue)) {
        return;
      }
      seen.add(normalizedValue);
      merged.push(normalizedValue);
    });
  });

  return merged;
}

function mergeUniqueDriverOptions() {
  const merged = [];
  const seen = new Set();

  Array.from(arguments).forEach((values) => {
    (values || []).forEach((value) => {
      const displayValue = extractDriverDisplayName(value);
      const lookupKey = normalizeDriverLookupKey(value);
      if (!displayValue || !lookupKey) {
        return;
      }

      const existingIndex = seen.has(lookupKey)
        ? merged.findIndex((item) => normalizeDriverLookupKey(item) === lookupKey)
        : -1;
      if (existingIndex < 0) {
        seen.add(lookupKey);
        merged.push(displayValue);
        return;
      }

      const existingValue = merged[existingIndex];
      if (!/\s/.test(existingValue) && /\s/.test(displayValue)) {
        merged.splice(existingIndex, 1, displayValue);
      }
    });
  });

  return merged;
}

function buildReferenceDocPath(referenceDoc) {
  return `${referenceDoc.collection}/${referenceDoc.id}`;
}

async function ensureSignedInUser(targetAuth) {
  if (targetAuth.currentUser) {
    return targetAuth.currentUser;
  }
  if (typeof targetAuth.authStateReady === "function") {
    await targetAuth.authStateReady();
  }
  if (targetAuth.currentUser) {
    return targetAuth.currentUser;
  }

  const authApi = window.DevFirebaseAuth;
  if (!authApi || typeof authApi.getCurrentUser !== "function") {
    throw new Error("ログインしてください。");
  }

  const user = await authApi.getCurrentUser();
  if (!user) {
    throw new Error("ログインしてください。");
  }

  if (typeof updateCurrentUser === "function") {
    try {
      await updateCurrentUser(targetAuth, user);
    } catch (error) {
      console.warn("Failed to sync signed-in user to target auth:", error);
    }
  }

  return targetAuth.currentUser || user;
}

async function ensureReferenceAuth() {
  return ensureSignedInUser(referenceAuth);
}

async function ensureAppAuth() {
  return ensureSignedInUser(auth);
}

function setSelectOptions(selectEl, options, placeholder, selectedValue = "", normalizeValue = normalizeOptionValue) {
  const normalizedSelectedValue = normalizeValue(selectedValue);
  const optionMap = new Map();

  (options || []).forEach((option) => {
    const optionKey = normalizeValue(option);
    if (!optionKey) {
      return;
    }
    optionMap.set(optionKey, optionKey);
  });

  if (normalizedSelectedValue && !optionMap.has(normalizedSelectedValue)) {
    optionMap.set(normalizedSelectedValue, normalizedSelectedValue);
  }

  selectEl.innerHTML = "";
  const selectedOptionValue = normalizedSelectedValue ? optionMap.get(normalizedSelectedValue) || "" : "";

  const placeholderOption = document.createElement("option");
  placeholderOption.value = "";
  placeholderOption.textContent = placeholder;
  selectEl.append(placeholderOption);

  Array.from(optionMap.values()).forEach((optionValue) => {
    const optionEl = document.createElement("option");
    optionEl.value = optionValue;
    optionEl.textContent = optionValue;
    selectEl.append(optionEl);
  });

  selectEl.value = selectedOptionValue;
}

function ensureSelectValue(selectEl, value, normalizeValue = normalizeOptionValue) {
  const normalizedValue = normalizeValue(value);
  if (!normalizedValue) {
    selectEl.value = "";
    return;
  }

  const hasOption = Array.from(selectEl.options).some((option) => normalizeValue(option.value) === normalizedValue);
  if (!hasOption) {
    const optionEl = document.createElement("option");
    optionEl.value = normalizedValue;
    optionEl.textContent = normalizedValue;
    selectEl.append(optionEl);
  }

  selectEl.value = normalizedValue;
}

function escapeCsvValue(value) {
  const text = value == null ? "" : String(value);
  if (!/[",\r\n]/.test(text)) {
    return text;
  }
  return `"${text.replace(/"/g, "\"\"")}"`;
}

function serializeCsv(rows) {
  return rows.map((row) => row.map((value) => escapeCsvValue(value)).join(",")).join("\r\n");
}

async function loadReferenceOptions() {
  const selectedVehicle = normalizeVehicleValue(vehicleEl.value);
  const localOptions = getLocalSharedOptions();
  const localDrivers = localOptions.rawDrivers.map((value) => {
    rememberDriverStorageValue(value);
    return extractDriverDisplayName(value);
  });

  vehicleEl.disabled = true;
  driverEl.disabled = true;

  try {
    await ensureReferenceAuth();

    const [vehicleSnapshot, driverSnapshot] = await Promise.all([
      getDoc(doc(referenceDb, VEHICLE_SETTINGS_DOC.collection, VEHICLE_SETTINGS_DOC.id)),
      getDoc(doc(referenceDb, DRIVER_SETTINGS_DOC.collection, DRIVER_SETTINGS_DOC.id))
    ]);

    const vehicleDocExists = vehicleSnapshot.exists();
    const driverDocExists = driverSnapshot.exists();
    const vehicles = mergeUniqueOptions(
      localOptions.vehicles,
      vehicleDocExists ? getStringArray(vehicleSnapshot.data()).map((value) => normalizeVehicleValue(value)) : []
    );
    const rawDrivers = mergeUniqueOptions(
      localOptions.rawDrivers,
      driverDocExists ? getDriverSourceEntries(driverSnapshot.data()) : []
    );
    rawDrivers.forEach((value) => rememberDriverStorageValue(value));
    const drivers = mergeUniqueDriverOptions(
      localDrivers,
      rawDrivers
    );

    state.vehicleOptions = sortOptions(vehicles);
    state.driverOptions = sortDriverOptions(drivers);

    setSelectOptions(vehicleEl, state.vehicleOptions, "車番を選択", selectedVehicle, normalizeVehicleValue);

    if ((!vehicleDocExists || !driverDocExists) && !localOptions.vehicles.length && !localOptions.rawDrivers.length) {
      setStatus(
        `候補設定ドキュメント未検出: project=${referenceFirebaseConfig.projectId} vehicle=${buildReferenceDocPath(VEHICLE_SETTINGS_DOC)} exists=${vehicleDocExists} driver=${buildReferenceDocPath(DRIVER_SETTINGS_DOC)} exists=${driverDocExists}`,
        true
      );
      return;
    }

    if (!state.vehicleOptions.length && !state.driverOptions.length) {
      setStatus(
        `候補設定は取得できましたが values が空です: vehicleCount=${vehicles.length} driverCount=${drivers.length}`,
        true
      );
      return;
    }

    if (!vehicleDocExists || !driverDocExists) {
      setStatus(`ローカル設定を読み込みました: 車番 ${state.vehicleOptions.length}件 / 運転者 ${state.driverOptions.length}件`);
      return;
    }

    setStatus(`候補一覧を読み込みました: 車番 ${state.vehicleOptions.length}件 / 運転者 ${state.driverOptions.length}件`);
  } catch (error) {
    state.vehicleOptions = sortOptions(localOptions.vehicles);
    state.driverOptions = sortDriverOptions(localDrivers);
    setSelectOptions(vehicleEl, state.vehicleOptions, "車番を選択", selectedVehicle, normalizeVehicleValue);

    if (state.vehicleOptions.length || state.driverOptions.length) {
      setStatus(`ローカル設定を読み込みました。クラウド候補の取得には失敗しました: ${error.message}`, true);
      return;
    }

    setStatus(`候補一覧の取得に失敗しました: ${error.message}`, true);
  } finally {
    state.referenceLoading = false;
    updateInspectionControls();
  }
}

function getSelectedYearMonth() {
  if (state.activeMonthKey) {
    return parseYearMonthKey(state.activeMonthKey);
  }
  return {
    year: getSelectedFiscalYearStart(),
    month: 4
  };
}

function getDaysInSelectedMonth() {
  const { year, month } = getSelectedYearMonth();
  return new Date(year, month, 0).getDate();
}

function getDaysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

function formatMonthKey(year, month) {
  return `${year}-${String(month).padStart(2, "0")}`;
}

function getFiscalYearStartYear(year, month) {
  return month >= 4 ? year : year - 1;
}

function buildFiscalYearMonthEntries(year, month) {
  const fiscalYearStart = getFiscalYearStartYear(year, month);
  return Array.from({ length: 12 }, (_, index) => {
    const offsetMonth = 4 + index;
    const entryYear = fiscalYearStart + Math.floor((offsetMonth - 1) / 12);
    const entryMonth = ((offsetMonth - 1) % 12) + 1;
    return {
      fiscalYearStart,
      year: entryYear,
      month: entryMonth,
      monthKey: formatMonthKey(entryYear, entryMonth),
      sheetName: `${entryMonth}月`
    };
  });
}

function cloneRecordState(recordState = {}, monthKey = "") {
  return {
    month: monthKey || recordState.month || "",
    checks: { ...(recordState.checks || {}) },
    operationManager: recordState.operationManager || "",
    maintenanceManager: recordState.maintenanceManager || "",
    maintenanceBottomByDay: { ...(recordState.maintenanceBottomByDay || {}) },
    maintenanceRecordsByDay: { ...(recordState.maintenanceRecordsByDay || {}) },
    holidayDays: Array.isArray(recordState.holidayDays) ? [...recordState.holidayDays] : [],
    loadedDocId: recordState.loadedDocId || null,
    conflicts: recordState.conflicts || null,
    driverNames: recordState.driverNames || []
  };
}

function createEmptyMonthRecordState(monthKey) {
  return cloneRecordState({ month: monthKey }, monthKey);
}

function getCurrentFiscalEntries() {
  return getMonthEntriesForFiscalYearStart(getSelectedFiscalYearStart());
}

function getMonthEntriesForFiscalYearStart(fiscalYearStart) {
  return buildFiscalYearMonthEntries(fiscalYearStart, 4);
}

function getCurrentFiscalYearStart() {
  const selected = getSelectedYearMonth();
  const activeMonthKey = state.activeMonthKey || formatMonthKey(selected.year, selected.month);
  const { year, month } = parseYearMonthKey(activeMonthKey);
  return getFiscalYearStartYear(year, month);
}

function parseYearMonthKey(monthKey) {
  const [yearText, monthText] = String(monthKey || "").split("-");
  return {
    year: Number(yearText) || 2026,
    month: Number(monthText) || 1
  };
}

function snapshotCurrentMonthState() {
  const monthKey = state.activeMonthKey || formatMonthKey(getSelectedFiscalYearStart(), 4);
  return cloneRecordState({
    month: monthKey,
    checks: state.checks,
    operationManager: state.operationManager,
    maintenanceManager: state.maintenanceManager,
    maintenanceBottomByDay: state.maintenanceBottomByDay,
    maintenanceRecordsByDay: state.maintenanceRecordsByDay,
    holidayDays: state.holidayDays,
    loadedDocId: state.loadedDocId,
    conflicts: state.conflicts,
    driverNames: state.driverNames
  }, monthKey);
}

function syncCurrentMonthStateToAnnualMap() {
  const monthKey = state.activeMonthKey || formatMonthKey(getSelectedFiscalYearStart(), 4);
  if (!monthKey) {
    return;
  }
  state.recordsByMonth[monthKey] = snapshotCurrentMonthState();
}

function applyMonthRecordState(monthKey, recordState = createEmptyMonthRecordState(monthKey)) {
  const nextRecord = cloneRecordState(recordState, monthKey);
  state.activeMonthKey = monthKey;
  state.checks = nextRecord.checks;
  state.operationManager = nextRecord.operationManager;
  state.maintenanceManager = nextRecord.maintenanceManager;
  state.maintenanceBottomByDay = nextRecord.maintenanceBottomByDay;
  state.maintenanceRecordsByDay = nextRecord.maintenanceRecordsByDay;
  state.holidayDays = nextRecord.holidayDays;
  state.loadedDocId = nextRecord.loadedDocId;
  state.conflicts = nextRecord.conflicts;
  state.driverNames = nextRecord.driverNames;
}

function getRecordStateForMonth(monthKey) {
  return cloneRecordState(state.recordsByMonth[monthKey] || createEmptyMonthRecordState(monthKey), monthKey);
}

function setMonthInputValue(monthKey) {
  const { year, month } = parseYearMonthKey(monthKey);
  monthEl.value = String(getFiscalYearStartYear(year, month));
}

function monthRecordHasContent(recordState = {}) {
  return Boolean(
    Object.keys(recordState.checks || {}).length
    || (recordState.operationManager || "").trim()
    || (recordState.maintenanceManager || "").trim()
    || Object.keys(recordState.maintenanceBottomByDay || {}).length
    || Object.keys(recordState.maintenanceRecordsByDay || {}).length
    || (recordState.holidayDays || []).length
  );
}

function getDayInspectionValues(recordState = {}, day) {
  const checks = recordState.checks || {};
  const values = [];

  for (let itemIndex = 0; itemIndex < getInspectionItemCount(); itemIndex += 1) {
    const rawValue = checks[checkKey(itemIndex, day)];
    const normalizedValue = rawValue === "×" ? "☓" : rawValue;
    values.push(CHECK_STATES.includes(normalizedValue) ? normalizedValue : "");
  }

  return values;
}

function dayHasAnyInspectionInput(recordState = {}, day) {
  return getDayInspectionValues(recordState, day).some((value) => value && value !== HOLIDAY_MARK);
}

function isDayInspectionComplete(recordState = {}, day) {
  return getDayInspectionValues(recordState, day).every((value) => value && value !== HOLIDAY_MARK);
}

function hasInspectionConflicts(conflicts) {
  return Boolean(conflicts && (Object.keys(conflicts.checks).length
    || Object.keys(conflicts.stamps).length || conflicts.holidays.length));
}

function isMonthRecordComplete(monthKey, recordState = {}) {
  if (hasInspectionConflicts(recordState.conflicts)) {
    return false;
  }

  const { year, month } = parseYearMonthKey(monthKey);
  const daysInMonth = getDaysInMonth(year, month);
  const holidayDays = new Set(mergeHolidayDays(recordState.holidayDays || [], recordState.checks || {}, daysInMonth));

  if (!(recordState.operationManager || "").trim() || !(recordState.maintenanceManager || "").trim()) {
    return false;
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    if (holidayDays.has(day)) {
      continue;
    }
    if (!isDayInspectionComplete(recordState, day) || !(recordState.maintenanceBottomByDay?.[String(day)] || "").trim()) {
      return false;
    }
  }

  return true;
}

function collectIncompleteInspectionDays(monthKey, recordState = {}) {
  const { year, month } = parseYearMonthKey(monthKey);
  const daysInMonth = getDaysInMonth(year, month);
  const holidayDays = new Set(mergeHolidayDays(recordState.holidayDays || [], recordState.checks || {}, daysInMonth));
  const incompleteDays = [];

  for (let day = 1; day <= daysInMonth; day += 1) {
    if (holidayDays.has(day)) {
      continue;
    }
    if (dayHasAnyInspectionInput(recordState, day) && !isDayInspectionComplete(recordState, day)) {
      incompleteDays.push(day);
    }
  }

  return incompleteDays;
}

function buildIncompleteInspectionSaveMessage(entries) {
  const details = entries
    .map((entry) => `${entry.monthKey}: ${entry.days.map((day) => `${day}日`).join("、")}`)
    .join("\n");

  return `未完了の点検項目があります。\n${details}\n\nすべて入力するか、休みの日は休日設定してください。`;
}

function renderMonthTabs() {
  if (!monthTabsEl) {
    return;
  }

  monthTabsEl.replaceChildren();
  const fiscalEntries = getCurrentFiscalEntries();
  state.activeFiscalYearStart = fiscalEntries[0]?.fiscalYearStart ?? null;

  fiscalEntries.forEach((entry) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `month-tab-button${entry.monthKey === state.activeMonthKey ? " is-active" : ""}`;
    const monthRecord = entry.monthKey === state.activeMonthKey
      ? snapshotCurrentMonthState()
      : state.recordsByMonth[entry.monthKey];
    const isComplete = isMonthRecordComplete(entry.monthKey, monthRecord);
    const hasContent = monthRecordHasContent(monthRecord);
    if (isComplete) {
      button.classList.add("is-complete");
    } else if (hasContent) {
      button.classList.add("is-loaded");
    }
    if (isComplete || hasContent) {
      button.classList.add("has-status");
    }
    button.textContent = `${entry.month}月`;
    const statusLabel = isComplete
      ? "点検・押印すべて入力済み"
      : (hasContent ? (isSummaryView() ? "入力あり" : "入力あり・未完了") : "未入力");
    button.setAttribute("aria-label", `${entry.month}月 ${statusLabel}`);
    button.title = statusLabel;
    button.addEventListener("click", () => {
      if (!state.busy && !maintenanceNoteDialogResolve) switchActiveMonth(entry.monthKey);
    });
    monthTabsEl.append(button);
  });
}

function switchActiveMonth(monthKey, options = {}) {
  const { preserveCurrent = true, keepStatus = true } = options;
  if (!monthKey) {
    return;
  }

  if (preserveCurrent) {
    syncCurrentMonthStateToAnnualMap();
  }

  applyMonthRecordState(monthKey, getRecordStateForMonth(monthKey));
  setMonthInputValue(monthKey);
  syncHeaderInfo();
  renderMonthTabs();
  renderDays();
  renderBody();
  renderBottomStampRow();
  setStamp("operationManager", state.operationManager);
  setStamp("maintenanceManager", state.maintenanceManager);
  syncToolbarWidth();
  updateInspectionControls();

  if (!keepStatus) {
    setStatus("");
  }
}

function checkKey(itemIndex, day) {
  return `${itemIndex}_${day}`;
}

function getInspectionItemCount() {
  return INSPECTION_ITEM_LABELS.length;
}

function normalizeMaintenanceRecordValue(value) {
  return typeof value === "string" ? value.trim() : "";
}

function sanitizeMaintenanceRecordsByDay(recordsByDay = {}) {
  return Object.fromEntries(
    Object.entries(recordsByDay || {}).filter(([, value]) => normalizeMaintenanceRecordValue(value))
  );
}

function getMaintenanceRecordsByDayFromSource(source = {}) {
  const records = sanitizeMaintenanceRecordsByDay(source.maintenanceRecordsByDay);
  for (const [day, note] of Object.entries(sanitizeMaintenanceRecordsByDay(source.maintenanceNotesByDay))) {
    if (!records[day]) records[day] = note;
    else if (records[day] !== note) records[day] = `${records[day]}\n${note}`;
  }
  return records;
}

function getTriangleItemsForDay(day) {
  return INSPECTION_ITEM_LABELS.filter((label, rowIndex) => state.checks[checkKey(rowIndex, day)] === "▲");
}

function closeMaintenanceNoteDialog(result = null) {
  maintenanceNoteModalEl.hidden = true;
  const resolve = maintenanceNoteDialogResolve;
  maintenanceNoteDialogResolve = null;
  updateInspectionControls();
  if (resolve) {
    resolve(result);
  }
}

function openMaintenanceNoteDialog(day, triangleItems) {
  if (maintenanceNoteDialogResolve) {
    closeMaintenanceNoteDialog(null);
  }

  maintenanceNoteModalDayEl.textContent = `${day}日の整備記録`;
  maintenanceNoteModalItemsEl.textContent = `点検内容: ${triangleItems.join("、")}`;
  maintenanceNoteInputEl.value = state.maintenanceRecordsByDay[String(day)] || "";
  maintenanceNoteModalEl.hidden = false;

  requestAnimationFrame(() => {
    maintenanceNoteInputEl.focus();
    maintenanceNoteInputEl.select();
  });

  return new Promise((resolve) => {
    maintenanceNoteDialogResolve = resolve;
    updateInspectionControls();
  });
}

async function promptMaintenanceRecordForDay(day) {
  const triangleItems = getTriangleItemsForDay(day);
  if (!triangleItems.length) {
    return false;
  }

  const nextValue = await openMaintenanceNoteDialog(day, triangleItems);

  if (nextValue === null) {
    return false;
  }

  const normalizedValue = normalizeMaintenanceRecordValue(nextValue);
  if (normalizedValue) {
    state.maintenanceRecordsByDay[String(day)] = normalizedValue;
  } else {
    delete state.maintenanceRecordsByDay[String(day)];
  }

  return true;
}

function getMaintenanceRecordEntries() {
  const entries = [];
  const daysInMonth = getDaysInSelectedMonth();

  for (let day = 1; day <= daysInMonth; day += 1) {
    const triangleItems = getTriangleItemsForDay(day);
    const savedRecord = normalizeMaintenanceRecordValue(state.maintenanceRecordsByDay[String(day)] || "");
    if (!triangleItems.length && !savedRecord) continue;
    const inspectionText = triangleItems.join("、");
    entries.push({
      day,
      text: [inspectionText, savedRecord].filter(Boolean).join(" "),
      hasSavedRecord: Boolean(savedRecord)
    });
  }

  return entries;
}

function renderMaintenanceRecordCell() {
  const recordCell = document.getElementById("maintenanceRecordCell");
  if (!recordCell) {
    return;
  }

  recordCell.replaceChildren();
  const entries = getMaintenanceRecordEntries();
  if (!entries.length) {
    return;
  }

  const list = document.createElement("div");
  list.className = "maintenance-record-list";

  entries.forEach(({ day, text, hasSavedRecord }) => {
    const entry = document.createElement("div");
    entry.className = "maintenance-record-entry";
    if (!hasSavedRecord) {
      entry.classList.add("is-fallback");
    }
    entry.textContent = `${day}日 ${text}`;
    if (isSummaryView() || !getTriangleItemsForDay(day).length) {
      list.append(entry);
      return;
    }
    entry.title = `${day}日の整備記録を入力・訂正`;
    entry.addEventListener("click", async () => {
      if (!canEditInspection()) return;
      const updated = await promptMaintenanceRecordForDay(day);
      if (!updated) {
        return;
      }
      renderMaintenanceRecordCell();
      renderMonthTabs();
      setStatus(`${day}日の整備記録を更新しました。保存すると Firebase に反映されます。`);
    });
    list.append(entry);
  });

  recordCell.append(list);
}

function isHolidayDay(day) {
  return state.holidayDays.includes(day);
}

function setHolidayHeaderState(day, isHoliday) {
  document.querySelectorAll(`[data-day="${day}"]`).forEach((cell) => {
    cell.classList.toggle("is-holiday", isHoliday);
  });
}

function setCheckCellState(cell, value, isHoliday) {
  if (!cell) {
    return;
  }
  cell.textContent = value;
  cell.classList.toggle("is-holiday", isHoliday);
}

function applyHolidayChecks(day) {
  for (let itemIndex = 0; itemIndex < getInspectionItemCount(); itemIndex += 1) {
    const key = checkKey(itemIndex, day);
    state.checks[key] = HOLIDAY_MARK;
    const cell = bodyEl.querySelector(`[data-check-key="${key}"]`);
    setCheckCellState(cell, "", true);
  }
}

function clearHolidayChecks(day) {
  for (let itemIndex = 0; itemIndex < getInspectionItemCount(); itemIndex += 1) {
    const key = checkKey(itemIndex, day);
    delete state.checks[key];
    const cell = bodyEl.querySelector(`[data-check-key="${key}"]`);
    setCheckCellState(cell, "", false);
  }
}

function inferHolidayDaysFromChecks(checks, daysInMonth = getDaysInSelectedMonth()) {
  const itemCount = getInspectionItemCount();
  const inferredDays = [];

  for (let day = 1; day <= daysInMonth; day += 1) {
    let hasHolidayMark = false;
    let allHoliday = true;

    for (let itemIndex = 0; itemIndex < itemCount; itemIndex += 1) {
      const value = checks[checkKey(itemIndex, day)];
      if (value !== HOLIDAY_MARK) {
        allHoliday = false;
        break;
      }
      hasHolidayMark = true;
    }

    if (allHoliday && hasHolidayMark) {
      inferredDays.push(day);
    }
  }

  return inferredDays;
}

function mergeHolidayDays(days, checks = state.checks, daysInMonth = getDaysInSelectedMonth()) {
  return [...new Set([...(days || []), ...inferHolidayDaysFromChecks(checks, daysInMonth)].map((day) => Number(day)))]
    .filter((day) => Number.isInteger(day) && day >= 1 && day <= daysInMonth)
    .sort((left, right) => left - right);
}

function buildHolidayPayload(days = state.holidayDays, checks = state.checks, daysInMonth = getDaysInSelectedMonth()) {
  const normalizedDays = mergeHolidayDays(days, checks, daysInMonth);
  const dayEntries = normalizedDays.map((day) => [String(day), true]);
  return {
    holidayDays: normalizedDays,
    holidays: normalizedDays.map((day) => String(day)),
    holidayFlagsByDay: Object.fromEntries(dayEntries),
    isHolidayByDay: Object.fromEntries(dayEntries)
  };
}

function collectLegacyHolidayDays(checksByDay = {}) {
  return Object.entries(checksByDay || {})
    .filter(([, valuesByField]) => {
      const values = CHECK_FIELD_ORDER.map((fieldKey) => String(valuesByField?.[fieldKey] || "").trim());
      return values.length > 0 && values.every((value) => value === HOLIDAY_MARK);
    })
    .map(([dayText]) => Number(dayText));
}

function extractHolidayDays(recordData = {}, checks = {}, daysInMonth = getDaysInSelectedMonth()) {
  const collectedDays = collectLegacyHolidayDays(recordData.checksByDay || {});

  if (Array.isArray(recordData.holidayDays)) {
    collectedDays.push(...recordData.holidayDays);
  }
  if (Array.isArray(recordData.holidays)) {
    collectedDays.push(...recordData.holidays);
  }

  [recordData.holidayFlagsByDay, recordData.isHolidayByDay].forEach((mapValue) => {
    if (!mapValue || typeof mapValue !== "object") {
      return;
    }
    Object.entries(mapValue).forEach(([dayText, enabled]) => {
      if (enabled) {
        collectedDays.push(dayText);
      }
    });
  });

  return mergeHolidayDays(collectedDays, checks, daysInMonth);
}

function syncHolidayChecks() {
  state.holidayDays = mergeHolidayDays(state.holidayDays, state.checks);
  state.holidayDays.forEach((day) => applyHolidayChecks(day));
}

async function markHolidayForDay(day) {
  if (!canEditInspection()) return;
  dailyBulkCheckClicks = null;
  dailyBulkCheckHistory.delete(`${state.activeMonthKey}/${day}`);
  if (isHolidayDay(day)) {
    state.holidayDays = state.holidayDays.filter((holidayDay) => holidayDay !== day);
    clearHolidayChecks(day);
    setHolidayHeaderState(day, false);
    renderMaintenanceRecordCell();
    setStatus(`${day}日の休日設定を解除しました。保存すると反映されます。`);
    renderMonthTabs();
    return;
  }

  state.holidayDays = [...state.holidayDays, day].sort((left, right) => left - right);
  if (getTriangleItemsForDay(day).length) delete state.maintenanceRecordsByDay[day];
  applyHolidayChecks(day);
  setBottomStampByDay(day, "");
  setHolidayHeaderState(day, true);
  renderOperationCsv();
  renderMaintenanceRecordCell();
  renderMonthTabs();
  setStatus(`${day}日を休日に設定しました。保存すると反映されます。`);
}

function rotateCheck(value) {
  const index = CHECK_STATES.indexOf(value);
  return CHECK_STATES[(index + 1) % CHECK_STATES.length];
}

function escapeXmlText(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeHtmlText(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildHankoSvgMarkup(name, size = "small") {
  const trimmedName = String(name || "").trim();
  if (!trimmedName) {
    return "";
  }

  const { width, height } = EXCEL_STAMP_IMAGE_SIZES[size] || EXCEL_STAMP_IMAGE_SIZES.small;
  const charCount = Array.from(trimmedName).length;
  const fontSize = size === "large"
    ? Math.max(17, 20 - Math.max(0, charCount - 2) * 2)
    : Math.max(11, 13 - Math.max(0, charCount - 2));
  const strokeWidth = size === "large" ? 2.5 : 2;
  const inset = strokeWidth + (size === "large" ? 2.5 : 1.5);
  const letterSpacing = size === "large" ? 0.5 : 0;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <circle cx="${width / 2}" cy="${height / 2}" r="${(Math.min(width, height) / 2) - inset}" fill="rgba(255,255,255,0.18)" stroke="#c61717" stroke-width="${strokeWidth}" />
  <text x="50%" y="53%" text-anchor="middle" dominant-baseline="middle" fill="#c61717" font-size="${fontSize}" font-weight="700" font-family="'Yu Gothic', 'Hiragino Kaku Gothic ProN', sans-serif" letter-spacing="${letterSpacing}">${escapeXmlText(trimmedName)}</text>
</svg>`;
}

async function fetchStampSvgMarkup(assetUrl) {
  if (!stampSvgMarkupPromiseCache.has(assetUrl)) {
    stampSvgMarkupPromiseCache.set(assetUrl, (async () => {
      const response = await fetch(assetUrl, { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`印画像を取得できませんでした: HTTP ${response.status}`);
      }
      return response.text();
    })());
  }

  return stampSvgMarkupPromiseCache.get(assetUrl);
}

async function getStampSvgMarkup(name, size = "small") {
  const trimmedName = String(name || "").trim();
  if (!trimmedName) {
    return "";
  }

  const assetUrl = EXCEL_CUSTOM_STAMP_ASSETS[`${trimmedName}:${size}`];
  if (assetUrl) {
    return fetchStampSvgMarkup(assetUrl);
  }

  return buildHankoSvgMarkup(trimmedName, size);
}

async function renderSvgToPngArrayBuffer(svgMarkup, width, height) {
  const svgBlob = new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" });
  const objectUrl = URL.createObjectURL(svgBlob);

  try {
    const image = await new Promise((resolve, reject) => {
      const nextImage = new Image();
      nextImage.onload = () => resolve(nextImage);
      nextImage.onerror = () => reject(new Error("印画像の描画に失敗しました"));
      nextImage.src = objectUrl;
    });

    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = width * scale;
    canvas.height = height * scale;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("印画像の描画コンテキストを取得できませんでした");
    }

    context.scale(scale, scale);
    context.drawImage(image, 0, 0, width, height);

    const pngBlob = await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
          return;
        }
        reject(new Error("印画像の PNG 変換に失敗しました"));
      }, EXCEL_PNG_CONTENT_TYPE);
    });

    return await pngBlob.arrayBuffer();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function createHanko(name, size = "small") {
  if (!name) return "";
  return `<div class="hanko hanko-${size}"><span>${escapeHtmlText(name)}</span></div>`;
}

function setStamp(target, value) {
  state[target] = value;
  const idMap = {
    operationManager: "operationManagerSlot",
    maintenanceManager: "maintenanceManagerSlot"
  };
  const slot = document.getElementById(idMap[target]);
  const conflict = state.conflicts?.stamps[target];
  slot.innerHTML = conflict ? CONFLICT_MARK : createHanko(value, "large");
  showInspectionConflict(slot, conflict);
}

function showInspectionConflict(cell, values) {
  cell.classList.toggle("is-conflict", Boolean(values));
  if (values) {
    cell.title = `競合（${values.join(" / ")}）`;
    cell.setAttribute("aria-label", cell.title);
  } else {
    cell.removeAttribute("title");
    cell.removeAttribute("aria-label");
  }
}

function setBottomStampByDay(day, value) {
  const dayKey = String(day);
  if (value) {
    state.maintenanceBottomByDay[dayKey] = value;
  } else {
    delete state.maintenanceBottomByDay[dayKey];
  }
  const cell = maintenanceFooterRowEl.querySelector(`[data-bottom-day="${day}"]`);
  if (cell) {
    cell.innerHTML = createHanko(value, "small");
  }
}

function toggleStamp(target, value) {
  const nextValue = state[target] === value ? "" : value;
  setStamp(target, nextValue);
  renderMonthTabs();
}

function toggleBottomStampByDay(day, value) {
  const dayKey = String(day);
  const nextValue = state.maintenanceBottomByDay[dayKey] === value ? "" : value;
  setBottomStampByDay(day, nextValue);
  renderMonthTabs();
}

function fillBlankChecksForDay(day, filledKeys) {
  if (isHolidayDay(day)) return 0;
  let updatedCount = 0;
  for (let itemIndex = 0; itemIndex < getInspectionItemCount(); itemIndex += 1) {
    const key = checkKey(itemIndex, day);
    if (state.checks[key]) continue;
    state.checks[key] = "レ";
    const cell = bodyEl.querySelector(`[data-check-key="${key}"]`);
    setCheckCellState(cell, "レ", false);
    filledKeys?.add(key);
    updatedCount += 1;
  }
  return updatedCount;
}

function fillBlankChecksForWorkingDays() {
  const daysInMonth = getDaysInSelectedMonth();
  let updatedCount = 0;
  for (let day = 1; day <= daysInMonth; day += 1) {
    updatedCount += fillBlankChecksForDay(day);
  }

  if (updatedCount > 0) {
    renderOperationCsv();
    renderMaintenanceRecordCell();
    renderMonthTabs();
  }

  setStatus("\u672a\u5165\u529b\u306e\u70b9\u691c\u6b04" + updatedCount + "\u4ef6\u306b\u30ec\u70b9\u3092\u5165\u308c\u307e\u3057\u305f\u3002\u4fdd\u5b58\u30dc\u30bf\u30f3\u3067\u4fdd\u5b58\u3057\u3066\u304f\u3060\u3055\u3044\u3002");
}

function stampMaintenanceManagerForWorkingDays() {
  const daysInMonth = getDaysInSelectedMonth();
  let stampedCount = 0;

  for (let day = 1; day <= daysInMonth; day += 1) {
    if (isHolidayDay(day)) {
      setBottomStampByDay(day, "");
      continue;
    }

    setBottomStampByDay(day, "若本");
    stampedCount += 1;
  }

  renderMonthTabs();
  setStatus(`休日を除く${stampedCount}日分に整備管理者印を押しました。保存すると反映されます。`);
}

function handleOperationManagerClick() {
  if (!canEditInspection()) return;
  dailyBulkCheckClicks = null;
  toggleStamp("operationManager", "\u5cb8\u7530");
  operationManagerClickCount += 1;

  if (operationManagerClickResetTimer) {
    clearTimeout(operationManagerClickResetTimer);
  }

  if (operationManagerClickCount >= OPERATION_BULK_CHECK_CLICK_COUNT) {
    operationManagerClickCount = 0;
    operationManagerClickResetTimer = null;
    setStamp("operationManager", "\u5cb8\u7530");
    fillBlankChecksForWorkingDays();
    return;
  }

  operationManagerClickResetTimer = setTimeout(() => {
    operationManagerClickCount = 0;
    operationManagerClickResetTimer = null;
  }, OPERATION_BULK_CHECK_CLICK_TIMEOUT_MS);
}

function handleMaintenanceManagerClick() {
  if (!canEditInspection()) return;
  dailyBulkCheckClicks = null;
  toggleStamp("maintenanceManager", "若本");
  maintenanceManagerClickCount += 1;

  if (maintenanceManagerClickResetTimer) {
    clearTimeout(maintenanceManagerClickResetTimer);
  }

  if (maintenanceManagerClickCount >= MAINTENANCE_BULK_STAMP_CLICK_COUNT) {
    maintenanceManagerClickCount = 0;
    maintenanceManagerClickResetTimer = null;
    setStamp("maintenanceManager", "若本");
    stampMaintenanceManagerForWorkingDays();
    return;
  }

  maintenanceManagerClickResetTimer = setTimeout(() => {
    maintenanceManagerClickCount = 0;
    maintenanceManagerClickResetTimer = null;
  }, MAINTENANCE_BULK_STAMP_CLICK_TIMEOUT_MS);
}

function renderBottomStampRow() {
  maintenanceFooterRowEl.querySelectorAll(".bottom-day-cell").forEach((el) => el.remove());
  const maintenanceRecordFooterCell = document.getElementById("maintenanceRecordFooterCell");
  const daysInMonth = getDaysInSelectedMonth();
  for (let day = 1; day <= daysInMonth; day += 1) {
    const cell = document.createElement("td");
    cell.className = "bottom-day-cell";
    cell.dataset.bottomDay = String(day);
    const conflict = state.conflicts?.stamps[day];
    cell.innerHTML = conflict ? CONFLICT_MARK : createHanko(state.maintenanceBottomByDay[String(day)] || "", "small");
    showInspectionConflict(cell, conflict);
    cell.addEventListener("click", () => {
      if (!canEditInspection()) return;
      toggleBottomStampByDay(day, "若本");
    });
    maintenanceFooterRowEl.insertBefore(cell, maintenanceRecordFooterCell);
  }
}

function toWeekdayLabel(year, month, day) {
  const dayOfWeek = new Date(year, month - 1, day).getDay();
  const labels = ["日", "月", "火", "水", "木", "金", "土"];
  return labels[dayOfWeek];
}

function hideOperationDriverTooltip() {
  operationDriverTooltipEl.hidden = true;
}

function showOperationDriverTooltip(cell, day) {
  if (!isSummaryView()) return;
  const marker = cell.querySelector(".operation-day-marker");
  if (!marker) return;

  const vehicle = operationIdentityKey(vehicleEl.value);
  const drivers = operationCsvResult.driversByMonth.get(state.activeMonthKey)?.get(vehicle);
  const names = [...(drivers?.values() || [])]
    .filter(({ days }) => days.has(day))
    .map(({ name }) => name);

  const heading = document.createElement("strong");
  heading.textContent = `${day}日の運転者（日報車両明細CSV）`;
  if (!names.length) names.push("日報車両明細CSVに運転者名の記載なし");
  operationDriverTooltipEl.replaceChildren(heading, ...names.map((name) => {
    const line = document.createElement("div");
    line.textContent = name;
    return line;
  }));

  operationDriverTooltipEl.hidden = false;
  const { left, width, bottom } = marker.getBoundingClientRect();
  const tooltipWidth = operationDriverTooltipEl.offsetWidth;
  const viewportWidth = document.documentElement.clientWidth;
  const centeredLeft = left + (width - tooltipWidth) / 2;
  operationDriverTooltipEl.style.left = `${Math.max(4, Math.min(centeredLeft, viewportWidth - tooltipWidth - 4))}px`;
  operationDriverTooltipEl.style.top = `${bottom + 4}px`;
}

function renderOperationCsv() {
  const result = operationCsvResult;
  hideOperationDriverTooltip();
  datesRowEl.querySelectorAll(".operation-day-marker").forEach((marker) => marker.remove());
  if (!result) return;

  const vehicle = operationIdentityKey(vehicleEl.value);
  const driver = operationIdentityKey(driverEl.value);
  const showAll = isSummaryView();
  const csvOnly = state.view.csvOnly;
  const monthlyCounts = [];
  let markedDays = new Set();
  for (const month of [...result.months.keys()].sort()) {
    const operationDays = result.months.get(month).get(vehicle) || new Set();
    const driverOperationDays = result.driversByMonth.get(month)?.get(vehicle)?.get(driver)?.days;
    const activeMonth = month === state.activeMonthKey;
    const record = activeMonth ? state : state.recordsByMonth[month];
    const days = showAll ? operationDays : new Set([...operationDays].filter((day) =>
      driverOperationDays?.has(day) || (!csvOnly && record && !record.holidayDays.includes(day) && dayHasAnyInspectionInput(record, day))));
    if (activeMonth) markedDays = days;
    monthlyCounts.push(`${month} ${days.size}日`);
  }
  const selection = vehicle ? `車番 ${vehicleEl.value}・${driverEl.value || "全運転者"}` : "車番を選択してください";
  const description = showAll ? "車両の全運行日"
    : csvOnly ? "選んだ運転者がCSV上でその車両を運行した日"
      : "車両の運行日のうち、選んだ運転者の点検入力またはCSVの運行記録がある日";
  operationCsvSummaryEl.textContent = `取込ファイル ${result.fileNames.join("、")} ／ ${selection} ／ ${monthlyCounts.join("、")}。丸は${description}に表示します。`;

  for (const cell of datesRowEl.querySelectorAll("th[data-day]")) {
    if (!markedDays.has(Number(cell.dataset.day))) continue;
    const marker = document.createElement("span");
    marker.className = "operation-day-marker";
    marker.setAttribute("role", "img");
    marker.setAttribute("aria-label", showAll ? "車両の運行日" : "車両の運行日・選択した運転者に該当");
    cell.append(marker);
  }

  const hoveredCell = datesRowEl.querySelector("th[data-day]:hover");
  if (hoveredCell) showOperationDriverTooltip(hoveredCell, Number(hoveredCell.dataset.day));
}

function setOperationCsvResult(result) {
  operationCsvResult = result;
  const issues = result?.issues || [];
  operationCsvIssuesEl.open = false;
  operationCsvIssuesEl.hidden = !issues.length;
  operationCsvIssuesEl.querySelector("summary").textContent = `取り込めなかった行 ${issues.length}件`;
  operationCsvIssuesEl.querySelector("ul").replaceChildren(...issues.map(({ fileName, rowNumber, date, message }) => {
    const item = document.createElement("li");
    const dateLabel = date ? `（${date.replaceAll("-", "/")}）` : "";
    item.append(`${fileName} の${rowNumber}行目${dateLabel}`, document.createElement("br"), message);
    return item;
  }));
  operationCsvResultEl.hidden = !result;
  if (!result) operationCsvSummaryEl.textContent = "";
  if (state.view.csvOnly && !csvDriversForScope().has(operationIdentityKey(state.view.driver))) {
    applyInspectionView({ ...state.view, driver: "", csvOnly: false }, state.activeMonthKey);
  } else {
    syncInspectionSelectors();
    renderOperationCsv();
  }
}

function setOperationCsvStatus(message) {
  operationCsvStatusEl.textContent = message;
  operationCsvStatusEl.hidden = !message;
}

function clearOperationCsv() {
  operationCsvJob = null;
  operationCsvImportEl.disabled = false;
  operationCsvClearEl.disabled = true;
  setOperationCsvStatus("");
  setOperationCsvResult(null);
}

async function applyOperationCsv(files) {
  const job = {};
  operationCsvJob = job;
  operationCsvImportEl.disabled = true;
  operationCsvClearEl.disabled = true;
  setOperationCsvStatus("日報車両明細CSVを確認しています…");
  try {
    const result = await importOperationCsvFiles(files);
    if (operationCsvJob !== job) return;
    setOperationCsvResult(result);
    setOperationCsvStatus("日報車両明細CSVを反映しました。");
  } catch (error) {
    if (operationCsvJob !== job) return;
    const previous = operationCsvResult ? " 前回の反映結果を表示しています。" : "";
    setOperationCsvStatus(`日報車両明細CSVの取込に失敗しました。${error.message}${previous}`);
  } finally {
    if (operationCsvJob === job) {
      operationCsvJob = null;
      operationCsvImportEl.disabled = false;
      operationCsvClearEl.disabled = !operationCsvResult;
    }
  }
}

function renderDays() {
  datesRowEl.innerHTML = '<th colspan="4" rowspan="2">点検個所</th><th colspan="4" rowspan="2" class="content-head"><div class="content-head-inner"><span class="content-title">点検内容</span><span class="day-mark-stack"><span class="day-mark-cell">日</span><span class="day-mark-cell">曜</span></span></div></th>';
  daysRowEl.innerHTML = "";

  const { year, month } = getSelectedYearMonth();
  const daysInMonth = getDaysInSelectedMonth();
  const managerSpan = 3;
  const titleSpan = Math.max(1, daysInMonth - managerSpan * 2);
  titleHeadEl.colSpan = titleSpan;
  driverHeadEl.colSpan = titleSpan;
  operationHeadEl.colSpan = managerSpan;
  maintenanceHeadEl.colSpan = managerSpan;
  document.getElementById("operationManagerSlot").colSpan = managerSpan;
  document.getElementById("maintenanceManagerSlot").colSpan = managerSpan;

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateTh = document.createElement("th");
    dateTh.className = "day holiday-trigger";
    dateTh.dataset.day = String(day);
    dateTh.textContent = String(day);
    if (state.conflicts?.holidays.includes(day)) {
      dateTh.classList.add("is-conflict");
      dateTh.title = "休日設定と点検記録が競合しています";
    } else if (!isSummaryView()) {
      dateTh.title = `${day}日を休日に設定`;
    }
    dateTh.addEventListener("click", () => {
      void markHolidayForDay(day);
    });
    dateTh.addEventListener("pointerenter", () => showOperationDriverTooltip(dateTh, day));
    dateTh.addEventListener("pointerleave", hideOperationDriverTooltip);
    datesRowEl.append(dateTh);

    const dowTh = document.createElement("th");
    dowTh.className = "day holiday-trigger";
    dowTh.dataset.day = String(day);
    dowTh.textContent = toWeekdayLabel(year, month, day);
    if (!isSummaryView()) dowTh.title = `${day}日を休日に設定`;
    dowTh.addEventListener("click", () => {
      void markHolidayForDay(day);
    });
    if (isHolidayDay(day)) {
      dateTh.classList.add("is-holiday");
      dowTh.classList.add("is-holiday");
    }
    daysRowEl.append(dowTh);
  }
  renderOperationCsv();
}

function syncToolbarWidth() {
  const tableWidth = inspectionTableEl.offsetWidth;
  if (tableWidth > 0) {
    toolbarEl.style.width = `${tableWidth}px`;
  }
}

function showHelp() {
  const message = [
    "全運転者では車両の記録をまとめて確認できます。編集・保存は個別の運転者を選んでください。",
    "個別表示では日付を押すと休日を設定・解除できます。",
    "日付列の一番上の点検セルを2秒以内に5回押すと、その日の空欄にレ点を入れます。もう一度5回押すと、一括入力したレ点を取り消します。",
    "丸は日報車両明細CSVの運行日に表示します。個別表示では、選んだ運転者の点検入力またはCSVの運行記録がある日に表示します。"
  ].join("\n");
  void alertInPage(message);
}

function trackDailyBulkCheck(day, key, initialValue, filledKeys) {
  const now = performance.now();
  if (dailyBulkCheckClicks?.day !== day || now - dailyBulkCheckClicks.startedAt > DAILY_BULK_CHECK_WINDOW_MS) {
    dailyBulkCheckClicks = {
      day,
      count: 0,
      startedAt: now,
      initialValue,
      note: state.maintenanceRecordsByDay[day],
      filledKeys,
      undoTop: filledKeys?.has(key)
    };
  }
  dailyBulkCheckClicks.count += 1;
  if (dailyBulkCheckClicks.count < DAILY_BULK_CHECK_CLICK_COUNT) return null;
  const completed = dailyBulkCheckClicks;
  dailyBulkCheckClicks = null;
  return completed;
}

function toggleDailyBulkCheck(day, historyKey, topKey, quickCheck) {
  if (quickCheck.note !== undefined) state.maintenanceRecordsByDay[day] = quickCheck.note;
  if (quickCheck.filledKeys) {
    // The first four clicks can temporarily change the top cell before this is recognized as an undo.
    if (quickCheck.undoTop) quickCheck.filledKeys.add(topKey);
    let removedCount = 0;
    for (const key of quickCheck.filledKeys) {
      if (state.checks[key] !== "レ") continue;
      delete state.checks[key];
      const cell = bodyEl.querySelector(`[data-check-key="${key}"]`);
      setCheckCellState(cell, "", false);
      removedCount += 1;
    }
    dailyBulkCheckHistory.delete(historyKey);
    setStatus(`${day}日の一括入力を${removedCount}件取り消しました。変更は保存すると反映されます。`);
    return;
  }

  const filledKeys = new Set();
  const updatedCount = fillBlankChecksForDay(day, filledKeys);
  if (updatedCount) dailyBulkCheckHistory.set(historyKey, filledKeys);
  setStatus(updatedCount ? `${day}日の空欄${updatedCount}件にレ点を入れました。保存すると反映されます。` : `${day}日に空欄はありません。`);
}

function renderBody() {
  dailyBulkCheckClicks = null;
  bodyEl.innerHTML = "";
  const daysInMonth = getDaysInSelectedMonth();
  const itemCount = getInspectionItemCount();
  let rowIndex = 0;
  GROUPS.forEach((group) => {
    group.contents.forEach((line, groupLineIndex) => {
      const tr = document.createElement("tr");

      if (groupLineIndex === 0) {
        const category = document.createElement("td");
        category.className = "category";
        category.colSpan = 4;
        category.rowSpan = group.contents.length;
        category.textContent = group.category;
        tr.append(category);
      }

      const content = document.createElement("td");
      content.className = "content";
      content.colSpan = 4;
      content.textContent = line;
      tr.append(content);

      const isTopInspectionRow = rowIndex === 0;
      for (let day = 1; day <= daysInMonth; day += 1) {
        const key = checkKey(rowIndex, day);
        const td = document.createElement("td");
        td.className = "check-cell";
        td.dataset.checkKey = key;
        const isHoliday = isHolidayDay(day);
        const displayValue = isHoliday ? "" : (state.checks[key] || "");
        setCheckCellState(td, displayValue, isHoliday);
        showInspectionConflict(td, state.conflicts?.checks[key]);
        if (isTopInspectionRow && !isSummaryView() && !state.view.csvOnly && !isHoliday) {
          td.title = "2秒以内に5回クリックで、この日のレ点を一括入力・取消";
        }
        td.addEventListener("click", () => {
          if (!canEditInspection() || isHolidayDay(day)) {
            return;
          }
          const previous = state.checks[key] || "";
          const historyKey = `${state.activeMonthKey}/${day}`;
          const filledKeys = dailyBulkCheckHistory.get(historyKey);
          if (!isTopInspectionRow) dailyBulkCheckClicks = null;
          const quickCheck = isTopInspectionRow ? trackDailyBulkCheck(day, key, previous, filledKeys) : null;
          const next = quickCheck ? quickCheck.initialValue : rotateCheck(previous);
          if (next) state.checks[key] = next;
          else delete state.checks[key];
          setCheckCellState(td, next, false);
          if (quickCheck) {
            toggleDailyBulkCheck(day, historyKey, key, quickCheck);
          } else {
            filledKeys?.delete(key);
            if (filledKeys?.size === 0) dailyBulkCheckHistory.delete(historyKey);
            if (previous === "▲" && !getTriangleItemsForDay(day).length) delete state.maintenanceRecordsByDay[day];
          }
          renderOperationCsv();
          renderMaintenanceRecordCell();
          renderMonthTabs();
        });
        tr.append(td);
      }

      if (rowIndex === 0) {
        const maintenanceRecordCell = document.createElement("td");
        maintenanceRecordCell.id = "maintenanceRecordCell";
        maintenanceRecordCell.className = "maintenance-record-cell";
        maintenanceRecordCell.rowSpan = itemCount;
        tr.append(maintenanceRecordCell);
      }

      bodyEl.append(tr);
      rowIndex += 1;
    });
  });

  renderMaintenanceRecordCell();
}

function syncHeaderInfo() {
  document.body.classList.toggle("is-csv-driver-view", Boolean(state.view.csvOnly));
  const month = state.activeMonthKey ? String(parseYearMonthKey(state.activeMonthKey).month) : "";
  monthTextEl.textContent = month ? String(Number(month)) : "-";
  vehicleTextEl.textContent = vehicleEl.value.trim() || "-";
  driverTextEl.textContent = stripDriverReading(driverEl.value) || "全運転者";
  summaryNoticeEl.hidden = (!isSummaryView() && !state.view.csvOnly) || !vehicleEl.value;
  if (state.view.csvOnly) {
    summaryNoticeEl.textContent = "日報車両明細CSVにある運転者です。この車両・年度の点検記録はありません。";
    return;
  }
  if (!summaryNoticeEl.hidden) {
    summaryNoticeEl.textContent = hasInspectionConflicts(state.conflicts)
      ? "全運転者の集約表示（閲覧専用）。「競」や色付きの日付は競合です。運転者を選ぶと個別の内容を確認できます。"
      : "全運転者の集約表示（閲覧専用）";
  }
}

function clearLoadedDocId() {
  state.loadedDocId = null;
}

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.style.color = isError ? "#b00020" : "#1e2a35";
}

function confirmInPage(message, { titleText = "確認", confirmText = "OK" } = {}) {
  if (typeof HTMLDialogElement !== "function") {
    setStatus(message, true);
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("aria-label", titleText);
    dialog.style.maxWidth = "min(520px, calc(100vw - 32px))";
    dialog.style.border = "1px solid #d0d7de";
    dialog.style.borderRadius = "8px";
    dialog.style.padding = "0";
    dialog.style.boxShadow = "0 20px 48px rgba(15, 23, 42, 0.24)";

    const panel = document.createElement("div");
    panel.style.padding = "20px";

    const title = document.createElement("h2");
    title.textContent = titleText;
    title.style.margin = "0 0 12px";
    title.style.fontSize = "18px";

    const body = document.createElement("p");
    body.textContent = message;
    body.style.whiteSpace = "pre-wrap";
    body.style.margin = "0 0 18px";
    body.style.lineHeight = "1.6";

    const actions = document.createElement("div");
    actions.style.display = "flex";
    actions.style.justifyContent = "flex-end";
    actions.style.gap = "8px";

    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.textContent = "キャンセル";

    const okButton = document.createElement("button");
    okButton.type = "button";
    okButton.textContent = confirmText;
    okButton.style.fontWeight = "700";

    actions.append(cancelButton, okButton);
    panel.append(title, body, actions);
    dialog.append(panel);
    document.body.append(dialog);

    function closeDialog(result) {
      dialog.close();
      dialog.remove();
      resolve(result);
    }

    cancelButton.addEventListener("click", () => closeDialog(false));
    okButton.addEventListener("click", () => closeDialog(true));
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeDialog(false);
    });

    dialog.showModal();
    okButton.focus();
  });
}

function alertInPage(message) {
  if (typeof HTMLDialogElement !== "function") {
    setStatus(message, true);
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("aria-label", "お知らせ");
    dialog.style.maxWidth = "min(520px, calc(100vw - 32px))";
    dialog.style.border = "1px solid #d0d7de";
    dialog.style.borderRadius = "8px";
    dialog.style.padding = "0";
    dialog.style.boxShadow = "0 20px 48px rgba(15, 23, 42, 0.24)";

    const panel = document.createElement("div");
    panel.style.padding = "20px";

    const title = document.createElement("h2");
    title.textContent = "お知らせ";
    title.style.margin = "0 0 12px";
    title.style.fontSize = "18px";

    const body = document.createElement("p");
    body.textContent = message;
    body.style.whiteSpace = "pre-wrap";
    body.style.margin = "0 0 18px";
    body.style.lineHeight = "1.6";

    const actions = document.createElement("div");
    actions.style.display = "flex";
    actions.style.justifyContent = "flex-end";

    const okButton = document.createElement("button");
    okButton.type = "button";
    okButton.textContent = "OK";
    okButton.style.fontWeight = "700";

    actions.append(okButton);
    panel.append(title, body, actions);
    dialog.append(panel);
    document.body.append(dialog);

    function closeDialog() {
      dialog.close();
      dialog.remove();
      resolve();
    }

    okButton.addEventListener("click", closeDialog);
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeDialog();
    });

    dialog.showModal();
    okButton.focus();
  });
}

function buildRecordKey(month, vehicle, driver) {
  return `${month}__${normalizeVehicleValue(vehicle)}__${driver}`;
}

function resetRecordState() {
  state.checks = {};
  state.operationManager = "";
  state.maintenanceManager = "";
  state.maintenanceBottomByDay = {};
  state.maintenanceRecordsByDay = {};
  state.holidayDays = [];
  state.loadedDocId = null;
}

function resetAnnualRecordState(monthKey = formatMonthKey(getSelectedFiscalYearStart(), 4)) {
  const { year, month } = parseYearMonthKey(monthKey);
  state.recordsByMonth = {};
  state.activeMonthKey = monthKey;
  state.activeFiscalYearStart = getFiscalYearStartYear(year, month);
  state.restoredFromSpreadsheet = false;
  resetRecordState();
}

function sanitizeFileNamePart(value, fallback) {
  const normalizedValue = normalizeOptionValue(value);
  if (!normalizedValue) {
    return fallback;
  }
  return normalizedValue.replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, "_");
}

function downloadBlob(blob, fileName) {
  const downloadUrl = URL.createObjectURL(blob);
  const linkEl = document.createElement("a");

  linkEl.href = downloadUrl;
  linkEl.download = fileName;
  document.body.append(linkEl);
  linkEl.click();
  linkEl.remove();
  URL.revokeObjectURL(downloadUrl);
}

async function selectExcelSaveTarget(fileName) {
  if (typeof window.showSaveFilePicker !== "function") {
    return { fileHandle: null, cancelled: false };
  }

  try {
    const fileHandle = await window.showSaveFilePicker({
      id: "daily-inspection-excel",
      suggestedName: fileName,
      startIn: "documents",
      excludeAcceptAllOption: true,
      types: [
        {
          description: "Excelブック",
          accept: {
            [EXCEL_MIME_TYPE]: [".xlsx"]
          }
        }
      ]
    });
    return { fileHandle, cancelled: false };
  } catch (error) {
    if (error?.name === "AbortError") {
      return { fileHandle: null, cancelled: true };
    }
    throw error;
  }
}

function selectExcelRestoreFileWithInput() {
  return new Promise((resolve) => {
    const inputEl = document.createElement("input");
    inputEl.type = "file";
    inputEl.accept = ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    inputEl.hidden = true;
    document.body.append(inputEl);

    inputEl.addEventListener("change", () => {
      const file = inputEl.files?.[0] || null;
      inputEl.remove();
      resolve(file);
    }, { once: true });

    inputEl.addEventListener("cancel", () => {
      inputEl.remove();
      resolve(null);
    }, { once: true });

    inputEl.click();
  });
}

async function selectExcelRestoreFile() {
  if (typeof window.showOpenFilePicker !== "function") {
    return selectExcelRestoreFileWithInput();
  }

  try {
    const [fileHandle] = await window.showOpenFilePicker({
      id: "daily-inspection-excel-restore",
      startIn: "documents",
      multiple: false,
      excludeAcceptAllOption: true,
      types: [
        {
          description: "スプレッドシート",
          accept: {
            [EXCEL_MIME_TYPE]: [".xlsx"]
          }
        }
      ]
    });
    return fileHandle ? fileHandle.getFile() : null;
  } catch (error) {
    if (error?.name === "AbortError") {
      return null;
    }
    throw error;
  }
}

async function saveExcelBlob(excelBlob, fileName, fileHandle) {
  if (!fileHandle) {
    downloadBlob(excelBlob, fileName);
    return false;
  }

  const writable = await fileHandle.createWritable();
  await writable.write(excelBlob);
  await writable.close();
  return true;
}

function buildExcelFileName() {
  const fiscalYear = `${getCurrentFiscalYearStart()}年度`;
  const vehicle = sanitizeFileNamePart(vehicleEl.value, "vehicle");
  const driver = sanitizeFileNamePart(stripDriverReading(driverEl.value), "全運転者");
  return `月次日常点検_${fiscalYear}_${vehicle}_${driver}.xlsx`;
}

async function getJsZipModule() {
  if (!jsZipModulePromise) {
    jsZipModulePromise = import("https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm")
      .then((module) => module.default);
  }
  return jsZipModulePromise;
}

function getExcelTemplateUrlCandidates() {
  return [...new Set([
    new URL(`./assets/${EXCEL_TEMPLATE_ASSET_FILE_NAME}`, import.meta.url).href,
    EXCEL_TEMPLATE_API_PATH,
    new URL(`../${EXCEL_TEMPLATE_FILE_NAME}`, import.meta.url).href
  ])];
}

async function fetchExcelTemplateArrayBuffer() {
  const failures = [];

  for (const templateUrl of getExcelTemplateUrlCandidates()) {
    try {
      const response = await fetch(templateUrl, { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      return await response.arrayBuffer();
    } catch (error) {
      failures.push(`${templateUrl}: ${error.message}`);
    }
  }

  throw new Error(`Excelテンプレートを取得できませんでした: ${failures.join(" / ")}`);
}

function parseXmlDocument(xmlText) {
  const xmlDoc = new DOMParser().parseFromString(xmlText, "application/xml");
  if (xmlDoc.getElementsByTagName("parsererror").length > 0) {
    throw new Error("ExcelテンプレートのXML解析に失敗しました");
  }
  return xmlDoc;
}

function serializeXmlDocument(xmlDoc) {
  const xmlText = new XMLSerializer().serializeToString(xmlDoc);
  return xmlText.startsWith("<?xml")
    ? xmlText
    : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${xmlText}`;
}

function normalizeExcelInspectionLabels(sharedStringsDoc) {
  const replacements = [
    ["ウィンド・ウォッシャー", "ウィンドウォッシャー"],
    ["ファン･ベルト", "ファンベルト"],
    ["ファン・ベルト", "ファンベルト"],
    ["エンジン・オイル", "エンジンオイル"],
    ["エア・タンク", "エアタンク"],
    ["検査賞", "検査証"],
    ["\n　　及びワイパー", "\n及びワイパー"]
  ];

  Array.from(sharedStringsDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "t")).forEach((textNode) => {
    let nextText = textNode.textContent || "";
    replacements.forEach(([currentText, replacementText]) => {
      nextText = nextText.replaceAll(currentText, replacementText);
    });
    textNode.textContent = nextText;
  });
}

function getZipDirectoryPath(filePath) {
  return filePath.slice(0, filePath.lastIndexOf("/"));
}

function getZipBaseName(filePath) {
  return filePath.slice(filePath.lastIndexOf("/") + 1);
}

function resolveZipPath(fromPath, targetPath) {
  const baseParts = getZipDirectoryPath(fromPath).split("/").filter(Boolean);
  const targetParts = targetPath.split("/").filter(Boolean);

  if (targetPath.startsWith("/")) {
    return targetParts.join("/");
  }

  const resolvedParts = [...baseParts];
  targetParts.forEach((part) => {
    if (!part || part === ".") {
      return;
    }
    if (part === "..") {
      resolvedParts.pop();
      return;
    }
    resolvedParts.push(part);
  });

  return resolvedParts.join("/");
}

function createRelationshipsDocument() {
  return parseXmlDocument(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Relationships xmlns="${PACKAGE_RELATIONSHIP_NAMESPACE}"></Relationships>`
  );
}

function clearElementChildren(element) {
  while (element.firstChild) {
    element.removeChild(element.firstChild);
  }
}

function createEmptyDrawingXml(drawingXml) {
  const drawingDoc = parseXmlDocument(drawingXml);
  clearElementChildren(drawingDoc.documentElement);
  return serializeXmlDocument(drawingDoc);
}

function ensureContentTypeDefault(contentTypesDoc, extension, contentType) {
  const existing = Array.from(contentTypesDoc.getElementsByTagNameNS(EXCEL_CONTENT_TYPES_NAMESPACE, "Default"))
    .find((node) => (node.getAttribute("Extension") || "").toLowerCase() === extension.toLowerCase());
  if (existing) {
    existing.setAttribute("ContentType", contentType);
    return;
  }

  const root = contentTypesDoc.documentElement;
  const defaultNode = contentTypesDoc.createElementNS(EXCEL_CONTENT_TYPES_NAMESPACE, "Default");
  defaultNode.setAttribute("Extension", extension);
  defaultNode.setAttribute("ContentType", contentType);
  root.append(defaultNode);
}

function getNextWorkbookMediaIndex(workbook) {
  const mediaNames = Object.keys(workbook.files).filter((filePath) => /^xl\/media\/stamp-\d+\.png$/.test(filePath));
  if (!mediaNames.length) {
    return 1;
  }

  return Math.max(...mediaNames.map((filePath) => Number(filePath.match(/stamp-(\d+)\.png$/)?.[1] || 0))) + 1;
}

async function createExcelStampMediaStore(workbook, contentTypesDoc) {
  const mediaCache = new Map();
  let nextMediaIndex = getNextWorkbookMediaIndex(workbook);

  ensureContentTypeDefault(contentTypesDoc, "png", EXCEL_PNG_CONTENT_TYPE);

  return {
    async getStampImage(name, size) {
      const trimmedName = String(name || "").trim();
      if (!trimmedName) {
        return null;
      }

      const cacheKey = `${size}:${trimmedName}`;
      if (!mediaCache.has(cacheKey)) {
        mediaCache.set(cacheKey, (async () => {
          const dimensions = EXCEL_STAMP_IMAGE_SIZES[size] || EXCEL_STAMP_IMAGE_SIZES.small;
          const svgMarkup = await getStampSvgMarkup(trimmedName, size);
          const imageBuffer = await renderSvgToPngArrayBuffer(svgMarkup, dimensions.width, dimensions.height);
          const mediaPath = `xl/media/stamp-${nextMediaIndex}.png`;
          nextMediaIndex += 1;
          workbook.file(mediaPath, imageBuffer);
          return {
            mediaPath,
            ...dimensions
          };
        })());
      }

      return mediaCache.get(cacheKey);
    }
  };
}

function columnLabelToNumber(columnLabel) {
  return columnLabel.split("").reduce((total, char) => (total * 26) + (char.charCodeAt(0) - 64), 0);
}

function parseCellReference(cellRef) {
  const match = /^([A-Z]+)(\d+)$/.exec(cellRef);
  if (!match) {
    throw new Error(`不正なセル参照です: ${cellRef}`);
  }

  const [, columnLabel, rowText] = match;
  return {
    columnLabel,
    columnNumber: columnLabelToNumber(columnLabel),
    rowNumber: Number(rowText)
  };
}

function getWorkbookSheetTarget(workbookDoc, workbookRelsDoc, sheetName) {
  const sheets = Array.from(workbookDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "sheet"));
  const targetSheet = sheets.find((sheet) => sheet.getAttribute("name") === sheetName);
  if (!targetSheet) {
    return null;
  }

  const relationshipId = targetSheet.getAttributeNS(EXCEL_RELATIONSHIP_NAMESPACE, "id") || targetSheet.getAttribute("r:id");
  const relationships = Array.from(
    workbookRelsDoc.getElementsByTagNameNS("http://schemas.openxmlformats.org/package/2006/relationships", "Relationship")
  );
  const relationship = relationships.find((item) => item.getAttribute("Id") === relationshipId);
  if (!relationship) {
    return null;
  }

  const targetPath = relationship.getAttribute("Target") || "";
  return {
    sheet: targetSheet,
    index: sheets.indexOf(targetSheet),
    path: targetPath.startsWith("/")
      ? targetPath.replace(/^\//, "")
      : `xl/${targetPath.replace(/^xl\//, "")}`
  };
}

function resolveExcelSheetTarget(workbookDoc, workbookRelsDoc, month) {
  const preferredSheetName = EXCEL_MONTH_SHEET_NAMES[month] || EXCEL_TEMPLATE_SHEET_NAME;
  return getWorkbookSheetTarget(workbookDoc, workbookRelsDoc, preferredSheetName)
    || getWorkbookSheetTarget(workbookDoc, workbookRelsDoc, EXCEL_TEMPLATE_SHEET_NAME);
}

function getInspectionSheetTargets(workbookDoc, workbookRelsDoc) {
  const sheets = Array.from(workbookDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "sheet"));
  return sheets
    .map((sheet) => getWorkbookSheetTarget(workbookDoc, workbookRelsDoc, sheet.getAttribute("name")))
    .filter((target) => target && /^日常点検記録表/.test(target.sheet.getAttribute("name")));
}

function getWorksheetSheetTargets(workbookDoc, workbookRelsDoc) {
  const sheets = Array.from(workbookDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "sheet"));
  return sheets
    .map((sheet) => getWorkbookSheetTarget(workbookDoc, workbookRelsDoc, sheet.getAttribute("name")))
    .filter(Boolean);
}

function getWorkbookRelationshipNodes(workbookRelsDoc) {
  return Array.from(workbookRelsDoc.getElementsByTagNameNS(PACKAGE_RELATIONSHIP_NAMESPACE, "Relationship"));
}

function getNextNumericSuffix(workbook, pattern) {
  const matches = Object.keys(workbook.files)
    .map((filePath) => Number(filePath.match(pattern)?.[1] || 0))
    .filter((value) => value > 0);
  return matches.length ? Math.max(...matches) + 1 : 1;
}

function removeWorkbookRelationshipNode(workbookRelsDoc, relationshipId) {
  const relationshipNode = getWorkbookRelationshipNodes(workbookRelsDoc)
    .find((node) => node.getAttribute("Id") === relationshipId);
  if (relationshipNode?.parentNode) {
    relationshipNode.parentNode.removeChild(relationshipNode);
  }
}

function removeContentTypeOverride(contentTypesDoc, partName) {
  const normalizedPartName = partName.startsWith("/") ? partName : `/${partName}`;
  const overrideNode = Array.from(contentTypesDoc.getElementsByTagNameNS(EXCEL_CONTENT_TYPES_NAMESPACE, "Override"))
    .find((node) => node.getAttribute("PartName") === normalizedPartName);
  if (overrideNode?.parentNode) {
    overrideNode.parentNode.removeChild(overrideNode);
  }
}

function ensureContentTypeOverride(contentTypesDoc, partName, contentType) {
  const normalizedPartName = partName.startsWith("/") ? partName : `/${partName}`;
  const existing = Array.from(contentTypesDoc.getElementsByTagNameNS(EXCEL_CONTENT_TYPES_NAMESPACE, "Override"))
    .find((node) => node.getAttribute("PartName") === normalizedPartName);
  if (existing) {
    existing.setAttribute("ContentType", contentType);
    return;
  }

  const overrideNode = contentTypesDoc.createElementNS(EXCEL_CONTENT_TYPES_NAMESPACE, "Override");
  overrideNode.setAttribute("PartName", normalizedPartName);
  overrideNode.setAttribute("ContentType", contentType);
  contentTypesDoc.documentElement.append(overrideNode);
}

function removeContentTypeOverridesMatching(contentTypesDoc, pattern) {
  Array.from(contentTypesDoc.getElementsByTagNameNS(EXCEL_CONTENT_TYPES_NAMESPACE, "Override"))
    .filter((node) => pattern.test(node.getAttribute("PartName") || ""))
    .forEach((node) => node.parentNode?.removeChild(node));
}

function removeWorkbookRelationshipsByType(workbookRelsDoc, relationshipType) {
  getWorkbookRelationshipNodes(workbookRelsDoc)
    .filter((node) => node.getAttribute("Type") === relationshipType)
    .forEach((node) => node.parentNode?.removeChild(node));
}

function removeZipEntriesMatching(workbook, pattern) {
  Object.keys(workbook.files)
    .filter((filePath) => pattern.test(filePath))
    .forEach((filePath) => workbook.remove(filePath));
}

async function createAnnualExcelSheetTargets(workbook, workbookDoc, workbookRelsDoc, contentTypesDoc) {
  const sheetsRoot = workbookDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "sheets")[0];
  if (!sheetsRoot) {
    throw new Error("Excelテンプレートのシート一覧を取得できません");
  }

  const worksheetTargets = getWorksheetSheetTargets(workbookDoc, workbookRelsDoc);
  const sourceTarget = getWorkbookSheetTarget(workbookDoc, workbookRelsDoc, EXCEL_REFERENCE_SHEET_NAME)
    || getWorkbookSheetTarget(workbookDoc, workbookRelsDoc, EXCEL_TEMPLATE_SHEET_NAME)
    || getInspectionSheetTargets(workbookDoc, workbookRelsDoc)
      .find((target) => /^日常点検記録表\d+月$/.test(target.sheet.getAttribute("name")))
    || worksheetTargets[0];
  if (!sourceTarget) {
    throw new Error("年度シートを生成するための月次シートを特定できません");
  }

  const sourceWorksheetXml = await workbook.file(sourceTarget.path)?.async("string");
  if (!sourceWorksheetXml) {
    throw new Error(`Excelテンプレートの元シートを開けません: ${sourceTarget.path}`);
  }

  const sourceWorksheetRelsPath = getWorksheetRelationshipsPath(sourceTarget.path);
  const sourceWorksheetRelsXml = await workbook.file(sourceWorksheetRelsPath)?.async("string");
  if (!sourceWorksheetRelsXml) {
    throw new Error(`Excelテンプレートの元シート関係を開けません: ${sourceWorksheetRelsPath}`);
  }

  const sourceWorksheetDoc = parseXmlDocument(sourceWorksheetXml);
  const sourceDrawingPath = await getWorksheetDrawingPath(workbook, sourceWorksheetDoc, sourceTarget.path);
  if (!sourceDrawingPath) {
    throw new Error("Excelテンプレートの元シート drawing を特定できません");
  }

  const sourceDrawingXml = await workbook.file(sourceDrawingPath)?.async("string");
  if (!sourceDrawingXml) {
    throw new Error(`Excelテンプレートの元 drawing を開けません: ${sourceDrawingPath}`);
  }
  const emptySourceDrawingXml = createEmptyDrawingXml(sourceDrawingXml);

  Array.from(sheetsRoot.childNodes)
    .filter((node) => node.nodeType === Node.ELEMENT_NODE && node.localName === "sheet")
    .forEach((node) => node.parentNode?.removeChild(node));

  removeWorkbookRelationshipsByType(
    workbookRelsDoc,
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"
  );
  removeContentTypeOverridesMatching(contentTypesDoc, /^\/xl\/worksheets\/sheet\d+\.xml$/);
  removeContentTypeOverridesMatching(contentTypesDoc, /^\/xl\/drawings\/drawing\d+\.xml$/);
  removeZipEntriesMatching(workbook, /^xl\/worksheets\/sheet\d+\.xml$/);
  removeZipEntriesMatching(workbook, /^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/);
  removeZipEntriesMatching(workbook, /^xl\/drawings\/drawing\d+\.xml$/);
  removeZipEntriesMatching(workbook, /^xl\/drawings\/_rels\/drawing\d+\.xml\.rels$/);

  const nextRelationshipNumberStart = getWorkbookRelationshipNodes(workbookRelsDoc)
    .reduce((max, node) => Math.max(max, Number((node.getAttribute("Id") || "").replace(/^rId/, "")) || 0), 0) + 1;
  let nextRelationshipNumber = nextRelationshipNumberStart;

  const generatedTargets = [];
  const { year, month } = getSelectedYearMonth();
  const fiscalMonths = buildFiscalYearMonthEntries(year, month);

  fiscalMonths.forEach((entry, index) => {
    const sheetNumber = index + 1;
    const sheetFilePath = `xl/worksheets/sheet${sheetNumber}.xml`;
    const drawingPath = `xl/drawings/drawing${sheetNumber}.xml`;
    const worksheetRelsPath = getWorksheetRelationshipsPath(sheetFilePath);
    const relationshipId = `rId${nextRelationshipNumber}`;
    nextRelationshipNumber += 1;

    const worksheetRelsDoc = parseXmlDocument(sourceWorksheetRelsXml);
    const drawingRelationshipNode = Array.from(
      worksheetRelsDoc.getElementsByTagNameNS(PACKAGE_RELATIONSHIP_NAMESPACE, "Relationship")
    ).find((node) => node.getAttribute("Type") === EXCEL_DRAWING_RELATIONSHIP_TYPE);
    if (drawingRelationshipNode) {
      drawingRelationshipNode.setAttribute("Target", `../drawings/${getZipBaseName(drawingPath)}`);
    }

    workbook.file(sheetFilePath, sourceWorksheetXml);
    workbook.file(worksheetRelsPath, serializeXmlDocument(worksheetRelsDoc));
    workbook.file(drawingPath, emptySourceDrawingXml);

    ensureContentTypeOverride(
      contentTypesDoc,
      sheetFilePath,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"
    );
    ensureContentTypeOverride(
      contentTypesDoc,
      drawingPath,
      "application/vnd.openxmlformats-officedocument.drawing+xml"
    );

    const relationshipNode = workbookRelsDoc.createElementNS(PACKAGE_RELATIONSHIP_NAMESPACE, "Relationship");
    relationshipNode.setAttribute("Id", relationshipId);
    relationshipNode.setAttribute("Type", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet");
    relationshipNode.setAttribute("Target", sheetFilePath.replace(/^xl\//, ""));
    workbookRelsDoc.documentElement.append(relationshipNode);

    const sheetNode = workbookDoc.createElementNS(EXCEL_SHEET_NAMESPACE, "sheet");
    sheetNode.setAttribute("name", entry.sheetName);
    sheetNode.setAttribute("sheetId", String(sheetNumber));
    sheetNode.setAttributeNS(EXCEL_RELATIONSHIP_NAMESPACE, "r:id", relationshipId);
    sheetsRoot.append(sheetNode);

    generatedTargets.push({
      ...entry,
      sheet: sheetNode,
      path: sheetFilePath
    });
  });

  return generatedTargets;
}

function createExcelRestoreWorksheetXml(restorePayload) {
  const worksheetDoc = parseXmlDocument(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<worksheet xmlns="${EXCEL_SHEET_NAMESPACE}"><sheetData></sheetData></worksheet>`
  );
  const worksheetContext = buildWorksheetContext(worksheetDoc);
  const serializedPayload = JSON.stringify(restorePayload);
  const chunks = [];

  for (let offset = 0; offset < serializedPayload.length;) {
    let endOffset = Math.min(offset + EXCEL_RESTORE_CHUNK_SIZE, serializedPayload.length);
    if (endOffset < serializedPayload.length) {
      const lastCodeUnit = serializedPayload.charCodeAt(endOffset - 1);
      if (lastCodeUnit >= 0xD800 && lastCodeUnit <= 0xDBFF) {
        endOffset -= 1;
      }
    }
    chunks.push(serializedPayload.slice(offset, endOffset));
    offset = endOffset;
  }

  setWorksheetCellText(worksheetContext, "A1", EXCEL_RESTORE_SCHEMA);
  setWorksheetCellText(worksheetContext, "A2", String(EXCEL_RESTORE_SCHEMA_VERSION));
  setWorksheetCellText(worksheetContext, "A3", String(chunks.length));
  chunks.forEach((chunk, index) => {
    setWorksheetCellText(worksheetContext, `A${index + 4}`, chunk);
  });

  return serializeXmlDocument(worksheetDoc);
}

function addExcelRestoreWorksheet(workbook, workbookDoc, workbookRelsDoc, contentTypesDoc, restorePayload) {
  const sheetsRoot = workbookDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "sheets")[0];
  if (!sheetsRoot) {
    throw new Error("復元データシートを追加するためのシート一覧を取得できません");
  }

  const sheetNumber = getNextNumericSuffix(workbook, /^xl\/worksheets\/sheet(\d+)\.xml$/);
  const sheetFilePath = `xl/worksheets/sheet${sheetNumber}.xml`;
  const nextRelationshipNumber = getWorkbookRelationshipNodes(workbookRelsDoc)
    .reduce((max, node) => Math.max(max, Number((node.getAttribute("Id") || "").replace(/^rId/, "")) || 0), 0) + 1;
  const relationshipId = `rId${nextRelationshipNumber}`;
  const existingSheetIds = Array.from(workbookDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "sheet"))
    .map((sheet) => Number(sheet.getAttribute("sheetId")) || 0);
  const sheetId = (existingSheetIds.length ? Math.max(...existingSheetIds) : 0) + 1;

  workbook.file(sheetFilePath, createExcelRestoreWorksheetXml(restorePayload));
  ensureContentTypeOverride(
    contentTypesDoc,
    sheetFilePath,
    "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"
  );

  const relationshipNode = workbookRelsDoc.createElementNS(PACKAGE_RELATIONSHIP_NAMESPACE, "Relationship");
  relationshipNode.setAttribute("Id", relationshipId);
  relationshipNode.setAttribute("Type", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet");
  relationshipNode.setAttribute("Target", sheetFilePath.replace(/^xl\//, ""));
  workbookRelsDoc.documentElement.append(relationshipNode);

  const sheetNode = workbookDoc.createElementNS(EXCEL_SHEET_NAMESPACE, "sheet");
  sheetNode.setAttribute("name", EXCEL_RESTORE_SHEET_NAME);
  sheetNode.setAttribute("sheetId", String(sheetId));
  sheetNode.setAttribute("state", "veryHidden");
  sheetNode.setAttributeNS(EXCEL_RELATIONSHIP_NAMESPACE, "r:id", relationshipId);
  sheetsRoot.append(sheetNode);
}

function getElementChildren(parentNode, localName) {
  return Array.from(parentNode.childNodes).filter((child) => (
    child.nodeType === Node.ELEMENT_NODE && (!localName || child.localName === localName)
  ));
}

function normalizeExcelRgb(value) {
  const normalizedValue = String(value || "").trim().toUpperCase();
  if (!normalizedValue) {
    return "";
  }
  if (/^[0-9A-F]{6}$/.test(normalizedValue)) {
    return `FF${normalizedValue}`;
  }
  return normalizedValue;
}

function getStyleFillNodes(stylesDoc) {
  const fillsRoot = stylesDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "fills")[0];
  return fillsRoot ? getElementChildren(fillsRoot, "fill") : [];
}

function ensureSolidFill(stylesDoc, rgb) {
  const fillsRoot = stylesDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "fills")[0];
  if (!fillsRoot) {
    return "0";
  }

  const targetRgb = normalizeExcelRgb(rgb);
  const existingFillIndex = getStyleFillNodes(stylesDoc).findIndex((fillNode) => {
    const patternFill = fillNode.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "patternFill")[0];
    const fgColor = patternFill?.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "fgColor")[0];
    return patternFill?.getAttribute("patternType") === "solid"
      && normalizeExcelRgb(fgColor?.getAttribute("rgb")) === targetRgb;
  });
  if (existingFillIndex >= 0) {
    return String(existingFillIndex);
  }

  const fillNode = stylesDoc.createElementNS(EXCEL_SHEET_NAMESPACE, "fill");
  const patternFillNode = stylesDoc.createElementNS(EXCEL_SHEET_NAMESPACE, "patternFill");
  const fgColorNode = stylesDoc.createElementNS(EXCEL_SHEET_NAMESPACE, "fgColor");
  const bgColorNode = stylesDoc.createElementNS(EXCEL_SHEET_NAMESPACE, "bgColor");

  patternFillNode.setAttribute("patternType", "solid");
  fgColorNode.setAttribute("rgb", targetRgb);
  bgColorNode.setAttribute("indexed", "64");
  patternFillNode.append(fgColorNode, bgColorNode);
  fillNode.append(patternFillNode);
  fillsRoot.append(fillNode);
  fillsRoot.setAttribute("count", String(getElementChildren(fillsRoot, "fill").length));

  return String(getStyleFillNodes(stylesDoc).length - 1);
}

function getDefaultInactiveFillId(stylesDoc) {
  const fillNodes = getStyleFillNodes(stylesDoc);
  const inactiveFillIndex = fillNodes.findIndex((fillNode, index) => {
    if (index <= 1) {
      return false;
    }
    const patternFill = fillNode.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "patternFill")[0];
    return patternFill?.getAttribute("patternType") === "solid";
  });
  return String(inactiveFillIndex >= 0 ? inactiveFillIndex : 0);
}

function buildStyleSignature(xfNode) {
  return Array.from(xfNode.attributes)
    .map((attribute) => [attribute.name, attribute.value])
    .filter(([name]) => name !== "fillId" && name !== "applyFill")
    .sort(([leftName], [rightName]) => leftName.localeCompare(rightName))
    .map(([name, value]) => `${name}=${value}`)
    .join("|");
}

function buildStyleFillVariantMap(stylesDoc) {
  const cellXfs = stylesDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "cellXfs")[0];
  if (!cellXfs) {
    return new Map();
  }

  const holidayFillId = ensureSolidFill(stylesDoc, EXCEL_HOLIDAY_FILL_RGB);
  const inactiveFillId = getDefaultInactiveFillId(stylesDoc);

  const xfNodes = getElementChildren(cellXfs, "xf");
  const styleIndexByFillAndSignature = new Map();

  xfNodes.forEach((xfNode, styleIndex) => {
    const signature = buildStyleSignature(xfNode);
    const fillId = xfNode.getAttribute("fillId") || "0";
    styleIndexByFillAndSignature.set(`${fillId}::${signature}`, styleIndex);
  });

  const ensureStyleVariant = (xfNode, fillId) => {
    const signature = buildStyleSignature(xfNode);
    const variantKey = `${fillId}::${signature}`;
    const existingStyleIndex = styleIndexByFillAndSignature.get(variantKey);
    if (Number.isInteger(existingStyleIndex)) {
      return existingStyleIndex;
    }

    const clonedXfNode = xfNode.cloneNode(true);
    clonedXfNode.setAttribute("fillId", fillId);
    if (fillId === "0") {
      clonedXfNode.removeAttribute("applyFill");
    } else {
      clonedXfNode.setAttribute("applyFill", "1");
    }

    cellXfs.append(clonedXfNode);
    const styleIndex = getElementChildren(cellXfs, "xf").length - 1;
    cellXfs.setAttribute("count", String(styleIndex + 1));
    styleIndexByFillAndSignature.set(variantKey, styleIndex);
    return styleIndex;
  };

  const variantMap = new Map();
  xfNodes.forEach((xfNode, styleIndex) => {
    variantMap.set(styleIndex, {
      normal: ensureStyleVariant(xfNode, "0"),
      holiday: ensureStyleVariant(xfNode, holidayFillId),
      inactive: ensureStyleVariant(xfNode, inactiveFillId)
    });
  });

  return variantMap;
}

function getWorksheetRelationshipsPath(worksheetPath) {
  return `${getZipDirectoryPath(worksheetPath)}/_rels/${getZipBaseName(worksheetPath)}.rels`;
}

function getDrawingRelationshipsPath(drawingPath) {
  return `${getZipDirectoryPath(drawingPath)}/_rels/${getZipBaseName(drawingPath)}.rels`;
}

function getWorksheetDrawingPath(workbook, worksheetDoc, worksheetPath) {
  const drawingNode = worksheetDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "drawing")[0];
  if (!drawingNode) {
    return null;
  }

  const relationshipId = drawingNode.getAttributeNS(EXCEL_RELATIONSHIP_NAMESPACE, "id") || drawingNode.getAttribute("r:id");
  if (!relationshipId) {
    return null;
  }

  const relationshipsPath = getWorksheetRelationshipsPath(worksheetPath);
  const relationshipsFile = workbook.file(relationshipsPath);
  if (!relationshipsFile) {
    return null;
  }

  return relationshipsFile.async("string").then((xmlText) => {
    const relationshipsDoc = parseXmlDocument(xmlText);
    const relationship = Array.from(relationshipsDoc.getElementsByTagNameNS(PACKAGE_RELATIONSHIP_NAMESPACE, "Relationship"))
      .find((item) => item.getAttribute("Id") === relationshipId && item.getAttribute("Type") === EXCEL_DRAWING_RELATIONSHIP_TYPE);

    if (!relationship) {
      return null;
    }

    return resolveZipPath(worksheetPath, relationship.getAttribute("Target") || "");
  });
}

function appendTextElement(parentNode, namespace, localName, textContent) {
  const element = parentNode.ownerDocument.createElementNS(namespace, localName);
  element.textContent = String(textContent);
  parentNode.append(element);
  return element;
}

function createDrawingAnchor(worksheetDoc, placement, relationshipId, shapeId) {
  const root = worksheetDoc.createElementNS(EXCEL_DRAWING_NAMESPACE, "xdr:oneCellAnchor");
  const fromNode = worksheetDoc.createElementNS(EXCEL_DRAWING_NAMESPACE, "xdr:from");
  const extNode = worksheetDoc.createElementNS(EXCEL_DRAWING_NAMESPACE, "xdr:ext");
  const picNode = worksheetDoc.createElementNS(EXCEL_DRAWING_NAMESPACE, "xdr:pic");
  const nvPicPrNode = worksheetDoc.createElementNS(EXCEL_DRAWING_NAMESPACE, "xdr:nvPicPr");
  const cNvPrNode = worksheetDoc.createElementNS(EXCEL_DRAWING_NAMESPACE, "xdr:cNvPr");
  const cNvPicPrNode = worksheetDoc.createElementNS(EXCEL_DRAWING_NAMESPACE, "xdr:cNvPicPr");
  const picLocksNode = worksheetDoc.createElementNS(EXCEL_DRAWING_MAIN_NAMESPACE, "a:picLocks");
  const blipFillNode = worksheetDoc.createElementNS(EXCEL_DRAWING_NAMESPACE, "xdr:blipFill");
  const blipNode = worksheetDoc.createElementNS(EXCEL_DRAWING_MAIN_NAMESPACE, "a:blip");
  const stretchNode = worksheetDoc.createElementNS(EXCEL_DRAWING_MAIN_NAMESPACE, "a:stretch");
  const fillRectNode = worksheetDoc.createElementNS(EXCEL_DRAWING_MAIN_NAMESPACE, "a:fillRect");
  const spPrNode = worksheetDoc.createElementNS(EXCEL_DRAWING_NAMESPACE, "xdr:spPr");
  const xfrmNode = worksheetDoc.createElementNS(EXCEL_DRAWING_MAIN_NAMESPACE, "a:xfrm");
  const offNode = worksheetDoc.createElementNS(EXCEL_DRAWING_MAIN_NAMESPACE, "a:off");
  const picExtNode = worksheetDoc.createElementNS(EXCEL_DRAWING_MAIN_NAMESPACE, "a:ext");
  const prstGeomNode = worksheetDoc.createElementNS(EXCEL_DRAWING_MAIN_NAMESPACE, "a:prstGeom");
  const avLstNode = worksheetDoc.createElementNS(EXCEL_DRAWING_MAIN_NAMESPACE, "a:avLst");
  const clientDataNode = worksheetDoc.createElementNS(EXCEL_DRAWING_NAMESPACE, "xdr:clientData");
  const { width, height, columnNumber, rowNumber, columnOffset = 0, rowOffset = 0 } = placement;
  const widthEmu = Math.round(width * EXCEL_EMUS_PER_PIXEL);
  const heightEmu = Math.round(height * EXCEL_EMUS_PER_PIXEL);

  appendTextElement(fromNode, EXCEL_DRAWING_NAMESPACE, "xdr:col", columnNumber - 1);
  appendTextElement(fromNode, EXCEL_DRAWING_NAMESPACE, "xdr:colOff", columnOffset);
  appendTextElement(fromNode, EXCEL_DRAWING_NAMESPACE, "xdr:row", rowNumber - 1);
  appendTextElement(fromNode, EXCEL_DRAWING_NAMESPACE, "xdr:rowOff", rowOffset);

  extNode.setAttribute("cx", String(widthEmu));
  extNode.setAttribute("cy", String(heightEmu));

  cNvPrNode.setAttribute("id", String(shapeId));
  cNvPrNode.setAttribute("name", `Stamp ${shapeId}`);
  cNvPrNode.setAttribute("descr", placement.name);

  picLocksNode.setAttribute("noChangeAspect", "1");
  cNvPicPrNode.append(picLocksNode);
  nvPicPrNode.append(cNvPrNode, cNvPicPrNode);

  blipNode.setAttributeNS(EXCEL_RELATIONSHIP_NAMESPACE, "r:embed", relationshipId);
  stretchNode.append(fillRectNode);
  blipFillNode.append(blipNode, stretchNode);

  offNode.setAttribute("x", "0");
  offNode.setAttribute("y", "0");
  picExtNode.setAttribute("cx", String(widthEmu));
  picExtNode.setAttribute("cy", String(heightEmu));
  xfrmNode.append(offNode, picExtNode);
  prstGeomNode.setAttribute("prst", "rect");
  prstGeomNode.append(avLstNode);
  spPrNode.append(xfrmNode, prstGeomNode);

  picNode.append(nvPicPrNode, blipFillNode, spPrNode);
  root.append(fromNode, extNode, picNode, clientDataNode);
  return root;
}

function getStampPlacements() {
  return getStampPlacementsForRecord({
    operationManager: state.operationManager,
    maintenanceManager: state.maintenanceManager,
    maintenanceBottomByDay: state.maintenanceBottomByDay
  });
}

function getStampPlacementsForRecord(recordData = {}) {
  const placements = [];

  if (recordData.operationManager && !recordData.conflicts?.stamps.operationManager) {
    placements.push({
      name: recordData.operationManager,
      size: "large",
      cellRef: "AP3",
      columnOffset: 57150,
      rowOffset: 9525
    });
  }

  if (recordData.maintenanceManager && !recordData.conflicts?.stamps.maintenanceManager) {
    placements.push({
      name: recordData.maintenanceManager,
      size: "large",
      cellRef: "AS3",
      columnOffset: 57150,
      rowOffset: 9525
    });
  }

  for (let day = 1; day <= EXCEL_DAY_COLUMNS.length; day += 1) {
    const stampName = recordData.maintenanceBottomByDay?.[String(day)];
    if (!stampName || recordData.conflicts?.stamps[day]) {
      continue;
    }

    placements.push({
      name: stampName,
      size: "small",
      cellRef: `${EXCEL_DAY_COLUMNS[day - 1]}${EXCEL_BOTTOM_STAMP_ROW}`
    });
  }

  return placements.map((placement) => ({
    ...placement,
    ...parseCellReference(placement.cellRef),
    ...(EXCEL_STAMP_IMAGE_SIZES[placement.size] || EXCEL_STAMP_IMAGE_SIZES.small)
  }));
}

function fitBottomStampToCell(worksheetDoc, placement) {
  const { columnNumber, rowNumber, width, height } = placement;
  const sheetFormat = worksheetDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "sheetFormatPr")[0];
  const column = Array.from(worksheetDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "col"))
    .find((node) => Number(node.getAttribute("min")) <= columnNumber
      && Number(node.getAttribute("max")) >= columnNumber);
  const columnWidth = Number(column?.getAttribute("width") ?? sheetFormat?.getAttribute("defaultColWidth") ?? 8.43);
  // OOXML stores column widths in maximum digit widths (7 px for the template's Calibri 11).
  const maxDigitWidth = 7;
  const cellWidth = Math.floor((columnWidth + Math.floor(128 / maxDigitWidth) / 256) * maxDigitWidth);

  const rows = getWorksheetRowsMap(worksheetDoc);
  const defaultRowHeight = sheetFormat?.getAttribute("defaultRowHeight") ?? 15;
  let cellHeightPoints = 0;
  for (let row = rowNumber; row < rowNumber + EXCEL_BOTTOM_STAMP_ROW_SPAN; row += 1) {
    cellHeightPoints += Number(rows.get(row)?.getAttribute("ht") ?? defaultRowHeight);
  }
  const cellHeight = cellHeightPoints * 96 / 72;
  const padding = EXCEL_BOTTOM_STAMP_PADDING_PIXELS;
  const scale = Math.min(1, (cellWidth - 2 * padding) / width, (cellHeight - 2 * padding) / height);
  if (scale <= 0) return null;

  const fittedWidth = width * scale;
  const fittedHeight = height * scale;
  return {
    ...placement,
    width: fittedWidth,
    height: fittedHeight,
    columnOffset: Math.round((cellWidth - fittedWidth) / 2 * EXCEL_EMUS_PER_PIXEL),
    rowOffset: Math.round((cellHeight - fittedHeight) / 2 * EXCEL_EMUS_PER_PIXEL)
  };
}

async function applyStampImagesToWorksheet(workbook, worksheetDoc, worksheetPath, placements, stampMediaStore) {
  if (!placements.length) {
    return;
  }

  const drawingPath = await getWorksheetDrawingPath(workbook, worksheetDoc, worksheetPath);
  if (!drawingPath) {
    throw new Error(`Excel シートの画像領域を特定できませんでした: ${worksheetPath}`);
  }

  const drawingFile = workbook.file(drawingPath);
  if (!drawingFile) {
    throw new Error(`Excel の drawing を開けません: ${drawingPath}`);
  }

  const drawingDoc = parseXmlDocument(await drawingFile.async("string"));
  const drawingRoot = drawingDoc.documentElement;
  clearElementChildren(drawingRoot);

  const drawingRelationshipsPath = getDrawingRelationshipsPath(drawingPath);
  const drawingRelationshipsDoc = createRelationshipsDocument();
  const drawingRelationshipsRoot = drawingRelationshipsDoc.documentElement;

  let nextRelationshipIndex = 1;
  let nextShapeId = 1;
  for (const placement of placements) {
    const image = await stampMediaStore.getStampImage(placement.name, placement.size);
    if (!image) {
      continue;
    }
    const imagePlacement = { ...placement, ...image };
    const anchorPlacement = placement.rowNumber === EXCEL_BOTTOM_STAMP_ROW
      ? fitBottomStampToCell(worksheetDoc, imagePlacement)
      : imagePlacement;
    if (!anchorPlacement) continue;

    const relationshipId = `rId${nextRelationshipIndex}`;
    nextRelationshipIndex += 1;

    const relationshipNode = drawingRelationshipsDoc.createElementNS(PACKAGE_RELATIONSHIP_NAMESPACE, "Relationship");
    relationshipNode.setAttribute("Id", relationshipId);
    relationshipNode.setAttribute("Type", EXCEL_IMAGE_RELATIONSHIP_TYPE);
    relationshipNode.setAttribute("Target", `../media/${getZipBaseName(image.mediaPath)}`);
    drawingRelationshipsRoot.append(relationshipNode);

    drawingRoot.append(createDrawingAnchor(drawingDoc, anchorPlacement, relationshipId, nextShapeId));
    nextShapeId += 1;
  }

  workbook.file(drawingPath, serializeXmlDocument(drawingDoc));
  workbook.file(drawingRelationshipsPath, serializeXmlDocument(drawingRelationshipsDoc));
}

function ensureWorkbookView(workbookDoc) {
  let bookViews = workbookDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "bookViews")[0];
  if (!bookViews) {
    bookViews = workbookDoc.createElementNS(EXCEL_SHEET_NAMESPACE, "bookViews");
    const workbookRoot = workbookDoc.documentElement;
    const sheets = workbookDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "sheets")[0];
    if (sheets) {
      workbookRoot.insertBefore(bookViews, sheets);
    } else {
      workbookRoot.append(bookViews);
    }
  }

  let workbookView = bookViews.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "workbookView")[0];
  if (!workbookView) {
    workbookView = workbookDoc.createElementNS(EXCEL_SHEET_NAMESPACE, "workbookView");
    bookViews.append(workbookView);
  }

  return workbookView;
}

function setWorkbookActiveSheet(workbookDoc, sheetIndex, firstVisibleSheetIndex = 0) {
  const workbookView = ensureWorkbookView(workbookDoc);
  workbookView.setAttribute("activeTab", String(Math.max(0, sheetIndex)));
  workbookView.setAttribute("firstSheet", String(Math.max(0, firstVisibleSheetIndex)));
}

function setWorksheetSelected(worksheetDoc, isSelected) {
  const sheetView = worksheetDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "sheetView")[0];
  if (!sheetView) {
    return;
  }

  if (isSelected) {
    sheetView.setAttribute("tabSelected", "1");
  } else {
    sheetView.removeAttribute("tabSelected");
  }
}

function getWorksheetRowsMap(worksheetDoc) {
  return new Map(
    Array.from(worksheetDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "row")).map((row) => [Number(row.getAttribute("r")), row])
  );
}

function ensureWorksheetRow(worksheetDoc, rowsMap, rowNumber) {
  let row = rowsMap.get(rowNumber);
  if (row) {
    return row;
  }

  const sheetData = worksheetDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "sheetData")[0];
  row = worksheetDoc.createElementNS(EXCEL_SHEET_NAMESPACE, "row");
  row.setAttribute("r", String(rowNumber));

  const insertBefore = Array.from(sheetData.childNodes)
    .find((candidate) => candidate.nodeType === Node.ELEMENT_NODE && Number(candidate.getAttribute("r")) > rowNumber);
  sheetData.insertBefore(row, insertBefore || null);
  rowsMap.set(rowNumber, row);
  return row;
}

function getRowCells(row) {
  return Array.from(row.childNodes).filter((child) => child.nodeType === Node.ELEMENT_NODE && child.localName === "c");
}

function ensureWorksheetCell(worksheetDoc, rowsMap, cellMap, cellRef) {
  let cell = cellMap.get(cellRef);
  if (cell) {
    return cell;
  }

  const { columnNumber, rowNumber } = parseCellReference(cellRef);
  const row = ensureWorksheetRow(worksheetDoc, rowsMap, rowNumber);
  const rowCells = getRowCells(row);
  const insertBefore = rowCells.find((candidate) => {
    const { columnNumber: candidateColumn } = parseCellReference(candidate.getAttribute("r"));
    return candidateColumn > columnNumber;
  });
  const styleSource = (
    rowCells.find((candidate) => {
      const { columnNumber: candidateColumn } = parseCellReference(candidate.getAttribute("r"));
      return candidateColumn < columnNumber;
    })
    || insertBefore
  );

  cell = worksheetDoc.createElementNS(EXCEL_SHEET_NAMESPACE, "c");
  cell.setAttribute("r", cellRef);
  if (styleSource?.hasAttribute("s")) {
    cell.setAttribute("s", styleSource.getAttribute("s"));
  }

  row.insertBefore(cell, insertBefore || null);
  cellMap.set(cellRef, cell);
  return cell;
}

function buildWorksheetContext(worksheetDoc) {
  const rowsMap = getWorksheetRowsMap(worksheetDoc);
  const cellMap = new Map(
    Array.from(worksheetDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "c")).map((cell) => [cell.getAttribute("r"), cell])
  );
  return { worksheetDoc, rowsMap, cellMap };
}

function setWorksheetCellText(worksheetContext, cellRef, value) {
  const cell = ensureWorksheetCell(
    worksheetContext.worksheetDoc,
    worksheetContext.rowsMap,
    worksheetContext.cellMap,
    cellRef
  );

  while (cell.firstChild) {
    cell.removeChild(cell.firstChild);
  }

  if (!value) {
    cell.removeAttribute("t");
    return;
  }

  const inlineStringEl = cell.ownerDocument.createElementNS(EXCEL_SHEET_NAMESPACE, "is");
  const textEl = cell.ownerDocument.createElementNS(EXCEL_SHEET_NAMESPACE, "t");

  cell.setAttribute("t", "inlineStr");
  textEl.setAttributeNS(XML_NAMESPACE, "xml:space", "preserve");
  textEl.textContent = value;
  inlineStringEl.append(textEl);
  cell.append(inlineStringEl);
}

function setWorksheetCellStyle(worksheetContext, cellRef, styleIndex) {
  const cell = ensureWorksheetCell(
    worksheetContext.worksheetDoc,
    worksheetContext.rowsMap,
    worksheetContext.cellMap,
    cellRef
  );

  if (styleIndex == null || styleIndex === "") {
    cell.removeAttribute("s");
    return;
  }

  cell.setAttribute("s", String(styleIndex));
}

function syncWorksheetMergeCount(mergeCellsRoot) {
  if (!mergeCellsRoot) {
    return;
  }
  const count = Array.from(mergeCellsRoot.childNodes)
    .filter((node) => node.nodeType === Node.ELEMENT_NODE && node.localName === "mergeCell")
    .length;
  mergeCellsRoot.setAttribute("count", String(count));
}

function removeWorksheetMergeRange(worksheetDoc, rangeRef) {
  const mergeCellsRoot = worksheetDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "mergeCells")[0];
  if (!mergeCellsRoot) {
    return;
  }

  Array.from(mergeCellsRoot.childNodes)
    .filter((node) => node.nodeType === Node.ELEMENT_NODE && node.localName === "mergeCell")
    .filter((node) => node.getAttribute("ref") === rangeRef)
    .forEach((node) => node.parentNode?.removeChild(node));

  syncWorksheetMergeCount(mergeCellsRoot);
}

function normalizeExcelManagerStampLayout(worksheetDoc) {
  const worksheetContext = buildWorksheetContext(worksheetDoc);

  setWorksheetCellText(worksheetContext, "AP2", "運行管理者");
  setWorksheetCellText(worksheetContext, "AS2", "整備管理者");

  for (let row = 3; row <= 5; row += 1) {
    ["AP", "AQ", "AR", "AS", "AT", "AU"].forEach((columnLabel) => {
      const cellRef = `${columnLabel}${row}`;
      setWorksheetCellText(worksheetContext, cellRef, "");
    });
  }
}

function applyHolidayStylesToWorksheet(worksheetDoc, styleFillVariantMap) {
  return applyHolidayStylesToWorksheetForRecord(worksheetDoc, styleFillVariantMap, {
    year: getSelectedYearMonth().year,
    month: getSelectedYearMonth().month,
    holidayDays: state.holidayDays
  });
}

function applyHolidayStylesToWorksheetForRecord(worksheetDoc, styleFillVariantMap, options = {}) {
  const { cellMap } = buildWorksheetContext(worksheetDoc);
  const { year, month, holidayDays = [] } = options;
  const daysInMonth = getDaysInMonth(year, month);
  const holidaySet = new Set((holidayDays || []).map((day) => Number(day)).filter((day) => day > 0));

  for (let day = 1; day <= EXCEL_DAY_COLUMNS.length; day += 1) {
    const columnLabel = EXCEL_DAY_COLUMNS[day - 1];
    const isCustomHoliday = day <= daysInMonth && holidaySet.has(day);
    const styleKind = day > daysInMonth
      ? "inactive"
      : (isCustomHoliday ? "holiday" : "normal");

    for (let rowNumber = EXCEL_DAY_LABEL_ROW; rowNumber < EXCEL_BOTTOM_STAMP_ROW + EXCEL_BOTTOM_STAMP_ROW_SPAN; rowNumber += 1) {
      const cell = cellMap.get(`${columnLabel}${rowNumber}`);
      if (!cell || !cell.hasAttribute("s")) {
        continue;
      }

      const currentStyleIndex = Number(cell.getAttribute("s"));
      const variants = styleFillVariantMap.get(currentStyleIndex);
      const isBottomStampRow = rowNumber >= EXCEL_BOTTOM_STAMP_ROW
        && rowNumber < EXCEL_BOTTOM_STAMP_ROW + EXCEL_BOTTOM_STAMP_ROW_SPAN;
      const nextStyleIndex = variants?.[isBottomStampRow ? "normal" : styleKind];

      if (Number.isInteger(nextStyleIndex)) {
        cell.setAttribute("s", String(nextStyleIndex));
      }
    }
  }
}

function excelTextLayout(context, stylesDoc, cellRef, wrapStyles, horizontal = "center") {
  const { worksheetDoc, rowsMap, cellMap } = context;
  const cell = ensureWorksheetCell(worksheetDoc, rowsMap, cellMap, cellRef);
  const { columnNumber, rowNumber } = parseCellReference(cellRef);
  const merge = Array.from(worksheetDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "mergeCell"))
    .find((node) => node.getAttribute("ref").startsWith(cellRef + ":"));
  const end = merge ? parseCellReference(merge.getAttribute("ref").split(":")[1]).columnNumber : columnNumber;
  const columns = Array.from(worksheetDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "col"));
  let width = 0;
  for (let column = columnNumber; column <= end; column += 1) {
    const definition = columns.find((node) => Number(node.getAttribute("min")) <= column
      && Number(node.getAttribute("max")) >= column);
    width += 7 * (Number(definition?.getAttribute("width")) || 8.43) + 5;
  }

  const xfs = stylesDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "cellXfs")[0];
  const styleIndex = Number(cell.getAttribute("s")) || 0;
  const baseStyle = xfs.children[styleIndex];
  const fontId = Number(baseStyle.getAttribute("fontId")) || 0;
  const font = stylesDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "fonts")[0].children[fontId];
  const size = Number(font?.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "sz")[0]?.getAttribute("val")) || 11;
  const fontPixels = size * 4 / 3;
  const capacity = Math.max(1, width - 12);
  const textWidth = (text) => [...text].reduce((sum, char) =>
    sum + (/^[\x00-\x7f]$/.test(char) ? 0.75 : 1.1) * fontPixels, 0);
  return {
    fits: (text) => textWidth(text) <= capacity,
    write(lines) {
      setWorksheetCellText(context, cellRef, lines.join("\n"));
      if (!lines.length) return;
      const styleKey = `${styleIndex}:${horizontal}`;
      if (!wrapStyles.has(styleKey)) {
        const style = baseStyle.cloneNode(true);
        let alignment = style.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "alignment")[0];
        if (!alignment) {
          alignment = stylesDoc.createElementNS(EXCEL_SHEET_NAMESPACE, "alignment");
          style.insertBefore(alignment, style.firstChild);
        }
        alignment.setAttribute("horizontal", horizontal);
        alignment.setAttribute("vertical", "center");
        alignment.setAttribute("wrapText", "1");
        alignment.removeAttribute("shrinkToFit");
        style.setAttribute("applyAlignment", "1");
        wrapStyles.set(styleKey, xfs.children.length);
        xfs.append(style);
        xfs.setAttribute("count", String(xfs.children.length));
      }
      setWorksheetCellStyle(context, cellRef, wrapStyles.get(styleKey));
      const lineCount = lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(textWidth(line) / capacity)), 0);
      const row = rowsMap.get(rowNumber);
      row.setAttribute("ht", String(Math.min(409, Math.max(Number(row.getAttribute("ht")), lineCount * (size + 5) + 5))));
      row.setAttribute("customHeight", "1");
    }
  };
}

function writeExcelRecordNotes(context, stylesDoc, wrapStyles, record) {
  const conflicts = record.conflicts;
  const details = [];
  if (conflicts && (Object.keys(conflicts.checks).length || Object.keys(conflicts.stamps).length)) {
    details.push("「競」は複数の点検値・押印が競合しています。");
  }
  if (conflicts?.holidays.length) {
    details.push(`休日設定と点検が競合した日 ${conflicts.holidays.join("日、")}日`);
  }
  const notes = Object.entries(record.maintenanceRecordsByDay).sort(([a], [b]) => Number(a) - Number(b));
  if (notes.length) details.push("整備記録");
  if (details.length) excelTextLayout(context, stylesDoc, EXCEL_FOOTNOTE_CELL, wrapStyles, "left").write(details);
  else setWorksheetCellText(context, EXCEL_FOOTNOTE_CELL, "");

  const mergeCells = context.worksheetDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "mergeCells")[0];
  let row = 33;
  for (const [day, note] of notes) {
    const lines = note.split(/\r?\n/);
    lines[0] = `${day}日 ${lines[0]}`;
    // Existing template rows below the legend have no content merges.
    for (const line of lines) {
      const ref = `A${row}`;
      const merge = context.worksheetDoc.createElementNS(EXCEL_SHEET_NAMESPACE, "mergeCell");
      merge.setAttribute("ref", `${ref}:AU${row}`);
      mergeCells.append(merge);
      setWorksheetCellStyle(context, ref, context.cellMap.get(EXCEL_FOOTNOTE_CELL).getAttribute("s"));
      excelTextLayout(context, stylesDoc, ref, wrapStyles, "left").write([line]);
      row += 1;
    }
  }
  if (notes.length) syncWorksheetMergeCount(mergeCells);
}


function populateExcelWorksheet(worksheetDoc, stylesDoc, wrapStyles, { year, month, recordState, driverNames }, vehicle) {
  const daysInMonth = getDaysInMonth(year, month);
  const { checks, conflicts } = recordState;
  const worksheetContext = buildWorksheetContext(worksheetDoc);

  setWorksheetCellText(worksheetContext, "A4", `令和${getReiwaYear(year)}年${month}月`);
  setWorksheetCellText(worksheetContext, "J4", vehicle);
  const namesLayout = excelTextLayout(worksheetContext, stylesDoc, "Z4", wrapStyles);
  namesLayout.write(layoutDriverNames(driverNames, namesLayout.fits));

  setWorksheetCellText(worksheetContext, "AP3", conflicts?.stamps.operationManager ? CONFLICT_MARK : "");
  setWorksheetCellText(worksheetContext, "AS3", conflicts?.stamps.maintenanceManager ? CONFLICT_MARK : "");
  writeExcelRecordNotes(worksheetContext, stylesDoc, wrapStyles, recordState);

  for (let day = 1; day <= EXCEL_DAY_COLUMNS.length; day += 1) {
    const columnLabel = EXCEL_DAY_COLUMNS[day - 1];
    const dayLabel = day <= daysInMonth ? String(day) : "";
    const weekday = day <= daysInMonth
      ? EXCEL_WEEKDAY_LABELS[new Date(year, month - 1, day).getDay()]
      : "";
    setWorksheetCellText(worksheetContext, `${columnLabel}${EXCEL_DAY_LABEL_ROW}`, dayLabel);
    setWorksheetCellText(worksheetContext, `${columnLabel}${EXCEL_WEEKDAY_LABEL_ROW}`, weekday);
    setWorksheetCellText(worksheetContext, `${columnLabel}${EXCEL_BOTTOM_STAMP_ROW}`, conflicts?.stamps[day] ? CONFLICT_MARK : "");

    for (let itemIndex = 0; itemIndex < CHECK_FIELD_ORDER.length; itemIndex += 1) {
      const rawValue = day <= daysInMonth
        ? (checks[checkKey(itemIndex, day)] || "")
        : "";
      const displayValue = rawValue === HOLIDAY_MARK ? "" : rawValue;
      setWorksheetCellText(worksheetContext, `${columnLabel}${EXCEL_CHECK_START_ROW + itemIndex}`, displayValue);
    }
  }
}

function sanitizeBottomStampsByDay(bottomStampsByDay = {}, year, month) {
  const daysInMonth = getDaysInMonth(year, month);
  return Object.fromEntries(
    Object.entries(bottomStampsByDay || {}).filter(([dayText, value]) => {
      const day = Number(dayText);
      return day >= 1 && day <= daysInMonth && typeof value === "string" && value.trim();
    })
  );
}

function buildFiscalYearExcelRecords(driverIdentity) {
  syncCurrentMonthStateToAnnualMap();
  return getCurrentFiscalEntries().map((entry) => {
    const recordState = getRecordStateForMonth(entry.monthKey);
    return {
      ...entry,
      recordState,
      driverNames: isSummaryView()
        ? recordState.driverNames
        : (monthRecordHasContent(recordState) ? [driverIdentity.displayValue] : [])
    };
  });
}


function buildExcelRestorePayload(fiscalYearRecords, vehicle, driverIdentity) {
  return {
    schema: EXCEL_RESTORE_SCHEMA,
    schemaVersion: EXCEL_RESTORE_SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    fiscalYearStart: fiscalYearRecords[0]?.fiscalYearStart || getCurrentFiscalYearStart(),
    vehicle: normalizeVehicleValue(vehicle),
    driver: {
      storageValue: driverIdentity.storageValue,
      displayValue: driverIdentity.displayValue,
      aliases: driverIdentity.aliases,
      normalizedKey: driverIdentity.normalizedKey
    },
    months: fiscalYearRecords.map((entry) => {
      const recordState = cloneRecordState(entry.recordState, entry.monthKey);
      return {
        month: entry.monthKey,
        checks: recordState.checks,
        operationManager: recordState.operationManager,
        maintenanceManager: recordState.maintenanceManager,
        maintenanceBottomByDay: recordState.maintenanceBottomByDay,
        maintenanceRecordsByDay: recordState.maintenanceRecordsByDay,
        holidayDays: recordState.holidayDays
      };
    })
  };
}

function fitExcelMonthToPrintedPage(workbookDoc, worksheetDoc, sheetName, sheetIndex) {
  const pageSetup = worksheetDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "pageSetup")[0];
  const pageSetupProperties = worksheetDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "pageSetUpPr")[0];
  const pageMargins = worksheetDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "pageMargins")[0];
  pageSetupProperties.setAttribute("fitToPage", "1");
  pageSetup.setAttribute("paperSize", "9"); // A4
  pageSetup.setAttribute("orientation", "landscape");
  pageSetup.setAttribute("fitToWidth", "1");
  pageSetup.setAttribute("fitToHeight", "1");
  pageSetup.removeAttribute("scale");
  pageMargins.setAttribute("left", "0.25");
  pageMargins.setAttribute("right", "0.25");
  pageMargins.setAttribute("top", "0.35");
  pageMargins.setAttribute("bottom", "0.35");

  const lastColumn = EXCEL_DAY_COLUMNS.at(-1);
  let lastRow = parseCellReference(EXCEL_FOOTNOTE_CELL).rowNumber;
  // Each line of the maintenance notes is written in a full-width merged cell.
  for (const merge of worksheetDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "mergeCell")) {
    const [start, end] = merge.getAttribute("ref").split(":");
    const { rowNumber } = parseCellReference(start);
    if (start === `A${rowNumber}` && end === `${lastColumn}${rowNumber}`) {
      lastRow = Math.max(lastRow, rowNumber);
    }
  }

  let definedNames = workbookDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "definedNames")[0];
  if (!definedNames) {
    definedNames = workbookDoc.createElementNS(EXCEL_SHEET_NAMESPACE, "definedNames");
    workbookDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "sheets")[0].after(definedNames);
  }
  const printArea = workbookDoc.createElementNS(EXCEL_SHEET_NAMESPACE, "definedName");
  printArea.setAttribute("name", "_xlnm.Print_Area");
  printArea.setAttribute("localSheetId", String(sheetIndex));
  printArea.textContent = `'${sheetName.replaceAll("'", "''")}'!$A$1:$${lastColumn}$${lastRow}`;
  definedNames.append(printArea);
}

async function downloadExcel(options = {}) {
  if (state.view.csvOnly) return;
  const {
    fileName = buildExcelFileName(),
    statusLabel = "スプレッドシート",
    fitPrintPage = false
  } = options;
  const vehicle = vehicleEl.value.trim();
  const driverIdentity = getDriverIdentity();
  if (!vehicle) {
    setStatus(`${statusLabel}保存前に車番を選択してください`, true);
    return;
  }

  const saveTarget = await selectExcelSaveTarget(fileName);
  if (saveTarget.cancelled) {
    setStatus(`${statusLabel}保存をキャンセルしました`);
    return;
  }

  setStatus(`${statusLabel}ファイルを作成しています...`);

  const [JSZip, templateBuffer] = await Promise.all([
    getJsZipModule(),
    fetchExcelTemplateArrayBuffer()
  ]);
  const workbook = await JSZip.loadAsync(templateBuffer);
  const contentTypesDoc = parseXmlDocument(await workbook.file("[Content_Types].xml").async("string"));
  const sharedStringsFile = workbook.file("xl/sharedStrings.xml");
  const sharedStringsDoc = sharedStringsFile
    ? parseXmlDocument(await sharedStringsFile.async("string"))
    : null;
  const stylesDoc = parseXmlDocument(await workbook.file("xl/styles.xml").async("string"));
  const workbookDoc = parseXmlDocument(await workbook.file("xl/workbook.xml").async("string"));
  const workbookRelsDoc = parseXmlDocument(await workbook.file("xl/_rels/workbook.xml.rels").async("string"));
  const selectedMonthKey = state.activeMonthKey || formatMonthKey(getSelectedFiscalYearStart(), 4);
  const annualSheetTargets = await createAnnualExcelSheetTargets(workbook, workbookDoc, workbookRelsDoc, contentTypesDoc);
  const targetSheet = annualSheetTargets.find((sheetTarget) => sheetTarget.monthKey === selectedMonthKey) || annualSheetTargets[0];
  const targetSheetIndex = annualSheetTargets.findIndex((sheetTarget) => sheetTarget.path === targetSheet?.path);
  const styleFillVariantMap = buildStyleFillVariantMap(stylesDoc);
  const wrapStyles = new Map();
  const stampMediaStore = await createExcelStampMediaStore(workbook, contentTypesDoc);
  const fiscalYearRecords = buildFiscalYearExcelRecords(driverIdentity);

  if (!targetSheet) {
    throw new Error("Excelテンプレート内の出力先シートが見つかりません");
  }

  for (const [sheetIndex, sheetTarget] of annualSheetTargets.entries()) {
    const sheetName = sheetTarget.sheet.getAttribute("name");
    const sheetRecord = fiscalYearRecords.find((entry) => entry.sheetName === sheetName);
    const worksheetFile = workbook.file(sheetTarget.path);
    if (!worksheetFile) {
      throw new Error(`Excelテンプレートのワークシートを開けません: ${sheetTarget.path}`);
    }

    const worksheetDoc = parseXmlDocument(await worksheetFile.async("string"));
    const { recordState, year, month } = sheetRecord;
    populateExcelWorksheet(worksheetDoc, stylesDoc, wrapStyles, sheetRecord, vehicle);
    applyHolidayStylesToWorksheetForRecord(worksheetDoc, styleFillVariantMap, {
      year,
      month,
      holidayDays: recordState.holidayDays
    });
    await applyStampImagesToWorksheet(
      workbook,
      worksheetDoc,
      sheetTarget.path,
      getStampPlacementsForRecord(recordState),
      stampMediaStore
    );
    if (fitPrintPage) {
      fitExcelMonthToPrintedPage(workbookDoc, worksheetDoc, sheetName, sheetIndex);
    }
    setWorksheetSelected(worksheetDoc, sheetTarget.path === targetSheet.path);
    workbook.file(sheetTarget.path, serializeXmlDocument(worksheetDoc));
  }

  addExcelRestoreWorksheet(
    workbook,
    workbookDoc,
    workbookRelsDoc,
    contentTypesDoc,
    isSummaryView() ? { schema: EXCEL_SUMMARY_SCHEMA } : buildExcelRestorePayload(fiscalYearRecords, vehicle, driverIdentity)
  );

  workbook.file("[Content_Types].xml", serializeXmlDocument(contentTypesDoc));
  if (sharedStringsDoc) {
    normalizeExcelInspectionLabels(sharedStringsDoc);
    workbook.file("xl/sharedStrings.xml", serializeXmlDocument(sharedStringsDoc));
  }
  workbook.file("xl/styles.xml", serializeXmlDocument(stylesDoc));
  setWorkbookActiveSheet(workbookDoc, targetSheetIndex, 0);
  workbook.file("xl/workbook.xml", serializeXmlDocument(workbookDoc));
  workbook.file("xl/_rels/workbook.xml.rels", serializeXmlDocument(workbookRelsDoc));

  const excelBlob = await workbook.generateAsync({
    type: "blob",
    mimeType: EXCEL_MIME_TYPE
  });

  const savedToSelectedLocation = await saveExcelBlob(excelBlob, fileName, saveTarget.fileHandle);
  setStatus(
    savedToSelectedLocation
      ? `${statusLabel}ファイルを選択した場所に保存しました`
      : `${statusLabel}ファイルをダウンロードしました`
  );
}

function getWorksheetCellText(worksheetDoc, cellRef) {
  const cell = Array.from(worksheetDoc.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "c"))
    .find((candidate) => candidate.getAttribute("r") === cellRef);
  if (!cell) {
    return "";
  }

  return Array.from(cell.getElementsByTagNameNS(EXCEL_SHEET_NAMESPACE, "t"))
    .map((textNode) => textNode.textContent || "")
    .join("");
}

async function readExcelRestorePayload(workbook) {
  const workbookFile = workbook.file("xl/workbook.xml");
  const workbookRelsFile = workbook.file("xl/_rels/workbook.xml.rels");
  if (!workbookFile || !workbookRelsFile) {
    throw new Error("スプレッドシートの構成を確認できません");
  }

  const workbookDoc = parseXmlDocument(await workbookFile.async("string"));
  const workbookRelsDoc = parseXmlDocument(await workbookRelsFile.async("string"));
  const restoreSheetTarget = getWorkbookSheetTarget(workbookDoc, workbookRelsDoc, EXCEL_RESTORE_SHEET_NAME);
  if (!restoreSheetTarget) {
    throw new Error("このファイルには復元データがありません。機能追加後に保存したスプレッドシートを選択してください");
  }

  const restoreSheetFile = workbook.file(restoreSheetTarget.path);
  if (!restoreSheetFile) {
    throw new Error("復元データシートを読み込めません");
  }

  const restoreSheetDoc = parseXmlDocument(await restoreSheetFile.async("string"));
  if (getWorksheetCellText(restoreSheetDoc, "A1") !== EXCEL_RESTORE_SCHEMA) {
    throw new Error("復元データの形式が一致しません");
  }

  const schemaVersion = Number(getWorksheetCellText(restoreSheetDoc, "A2"));
  if (schemaVersion !== EXCEL_RESTORE_SCHEMA_VERSION) {
    throw new Error(`対応していない復元データのバージョンです: ${schemaVersion || "不明"}`);
  }

  const chunkCount = Number(getWorksheetCellText(restoreSheetDoc, "A3"));
  if (!Number.isInteger(chunkCount) || chunkCount < 1 || chunkCount > 1000) {
    throw new Error("復元データの分割情報が正しくありません");
  }

  let serializedPayload = "";
  for (let index = 0; index < chunkCount; index += 1) {
    const chunk = getWorksheetCellText(restoreSheetDoc, `A${index + 4}`);
    if (!chunk) {
      throw new Error("復元データの一部が見つかりません");
    }
    serializedPayload += chunk;
  }

  try {
    return JSON.parse(serializedPayload);
  } catch {
    throw new Error("復元データを解析できません");
  }
}

function sanitizeExcelRestoreChecks(checks, year, month) {
  const daysInMonth = getDaysInMonth(year, month);
  return Object.fromEntries(
    Object.entries(checks && typeof checks === "object" ? checks : {}).filter(([key, value]) => {
      const match = /^(\d+)_(\d+)$/.exec(key);
      if (!match) {
        return false;
      }
      const rowIndex = Number(match[1]);
      const day = Number(match[2]);
      return rowIndex >= 0
        && rowIndex < getInspectionItemCount()
        && day >= 1
        && day <= daysInMonth
        && ((value !== "" && CHECK_STATES.includes(value)) || value === HOLIDAY_MARK);
    })
  );
}

function sanitizeExcelRestoreMonth(rawMonth, expectedMonthKey) {
  const { year, month } = parseYearMonthKey(expectedMonthKey);
  const daysInMonth = getDaysInMonth(year, month);
  const checks = sanitizeExcelRestoreChecks(rawMonth?.checks, year, month);
  const holidayDays = mergeHolidayDays(
    Array.isArray(rawMonth?.holidayDays) ? rawMonth.holidayDays : [],
    checks,
    daysInMonth
  ).filter((day) => day >= 1 && day <= daysInMonth);

  return cloneRecordState({
    month: expectedMonthKey,
    checks,
    operationManager: typeof rawMonth?.operationManager === "string" ? rawMonth.operationManager : "",
    maintenanceManager: typeof rawMonth?.maintenanceManager === "string" ? rawMonth.maintenanceManager : "",
    maintenanceBottomByDay: sanitizeBottomStampsByDay(rawMonth?.maintenanceBottomByDay || {}, year, month),
    maintenanceRecordsByDay: Object.fromEntries(
      Object.entries(sanitizeMaintenanceRecordsByDay(rawMonth?.maintenanceRecordsByDay || {}))
        .filter(([dayText]) => {
          const day = Number(dayText);
          return day >= 1 && day <= daysInMonth;
        })
    ),
    holidayDays,
    loadedDocId: null
  }, expectedMonthKey);
}

function validateExcelRestorePayload(payload) {
  if (payload?.schema === EXCEL_SUMMARY_SCHEMA) {
    throw new Error("全運転者の集約表は閲覧用です。運転者別のスプレッドシートを選択してください");
  }
  if (!payload || payload.schema !== EXCEL_RESTORE_SCHEMA || payload.schemaVersion !== EXCEL_RESTORE_SCHEMA_VERSION) {
    throw new Error("復元データの形式が一致しません");
  }

  const fiscalYearStart = Number(payload.fiscalYearStart);
  if (!Number.isInteger(fiscalYearStart) || fiscalYearStart < 2000 || fiscalYearStart > 2100) {
    throw new Error("対象年度が正しくありません");
  }

  const vehicle = normalizeVehicleValue(payload.vehicle);
  const driverStorageValue = normalizeOptionValue(payload.driver?.storageValue);
  const driverDisplayValue = normalizeDriverDisplayName(payload.driver?.displayValue || driverStorageValue);
  if (!vehicle || !driverStorageValue || !driverDisplayValue) {
    throw new Error("車番または運転者を確認できません");
  }

  const fiscalEntries = getMonthEntriesForFiscalYearStart(fiscalYearStart);
  const rawMonths = Array.isArray(payload.months) ? payload.months : [];
  const rawMonthMap = new Map();
  rawMonths.forEach((rawMonth) => {
    const monthKey = String(rawMonth?.month || "");
    if (rawMonthMap.has(monthKey)) {
      throw new Error(`同じ月の復元データが重複しています: ${monthKey}`);
    }
    rawMonthMap.set(monthKey, rawMonth);
  });

  if (rawMonths.length !== fiscalEntries.length || fiscalEntries.some((entry) => !rawMonthMap.has(entry.monthKey))) {
    throw new Error("年度12か月分の復元データがそろっていません");
  }

  return {
    fiscalYearStart,
    vehicle,
    driverStorageValue,
    driverDisplayValue,
    recordsByMonth: Object.fromEntries(
      fiscalEntries.map((entry) => [
        entry.monthKey,
        sanitizeExcelRestoreMonth(rawMonthMap.get(entry.monthKey), entry.monthKey)
      ])
    )
  };
}

function ensureFiscalYearOption(fiscalYearStart) {
  const yearText = String(fiscalYearStart);
  if (Array.from(monthEl.options).some((option) => option.value === yearText)) {
    return;
  }

  const optionEl = document.createElement("option");
  optionEl.value = yearText;
  optionEl.textContent = `${yearText}年度`;
  monthEl.append(optionEl);
}

async function applyExcelRestorePayload(restoredData) {
  const fiscalEntries = getMonthEntriesForFiscalYearStart(restoredData.fiscalYearStart);
  const firstMonthKey = fiscalEntries[0].monthKey;
  const initialMonthKey = fiscalEntries.find((entry) => monthRecordHasContent(restoredData.recordsByMonth[entry.monthKey]))?.monthKey
    || firstMonthKey;

  const drivers = await loadVehicleDrivers(restoredData.vehicle, restoredData.fiscalYearStart);
  ensureFiscalYearOption(restoredData.fiscalYearStart);
  rememberDriverStorageValue(restoredData.driverStorageValue);
  ensureSelectValue(vehicleEl, restoredData.vehicle, normalizeVehicleValue);
  state.vehicleDrivers = drivers;
  const selected = drivers.get(normalizeDriverLookupKey(restoredData.driverStorageValue));
  const records = Object.fromEntries(Object.entries(restoredData.recordsByMonth).map(([month, record]) => [
    month,
    { ...record, loadedDocId: selected?.recordsByMonth[month]?.loadedDocId || null }
  ]));
  applyInspectionView({
    year: String(restoredData.fiscalYearStart),
    vehicle: restoredData.vehicle,
    driver: selected?.name || restoredData.driverDisplayValue
  }, initialMonthKey, records);
}

async function restoreExcel() {
  const chooseFile = await confirmInPage(
    "「スプレッドシート出力」または「Excelファイル出力」で保存した、運転者別の .xlsx ファイルから、年度12か月分の点検データを復元できます。\n\n"
    + "復元した内容は、画面で確認してから「保存」を押すと反映されます。",
    { titleText: "点検表を復元", confirmText: "ファイルを選ぶ" }
  );
  if (!chooseFile) return;

  const file = await selectExcelRestoreFile();
  if (!file) {
    setStatus("スプレッドシート復元をキャンセルしました");
    return;
  }

  setStatus("スプレッドシートの復元データを確認しています...");
  const JSZip = await getJsZipModule();
  const workbook = await JSZip.loadAsync(await file.arrayBuffer());
  const restoredData = validateExcelRestorePayload(await readExcelRestorePayload(workbook));
  const accepted = await confirmInPage(
    `${restoredData.fiscalYearStart}年度\n`
    + `車番: ${restoredData.vehicle}\n`
    + `運転者: ${restoredData.driverDisplayValue}\n\n`
    + "このスプレッドシートを年度表へ復元しますか？\n現在の表は復元データに置き換わります。"
  );
  if (!accepted) {
    setStatus("スプレッドシート復元をキャンセルしました");
    return;
  }

  await applyExcelRestorePayload(restoredData);
  setStatus("スプレッドシートから12か月分を復元しました。確認後に保存してください。");
}

function buildCsvRows() {
  const driverIdentity = getDriverIdentity();

  const rows = [
    CSV_HEADER,
    ["meta", "month", "", state.activeMonthKey || formatMonthKey(getSelectedFiscalYearStart(), 4)],
    ["meta", "vehicle", "", vehicleEl.value.trim()],
    ["meta", "driver", "", driverIdentity.storageValue],
    ["meta", "driverDisplay", "", driverIdentity.displayValue],
    ["meta", "operationManager", "", state.operationManager],
    ["meta", "maintenanceManager", "", state.maintenanceManager]
  ];

  state.holidayDays
    .slice()
    .sort((left, right) => left - right)
    .forEach((day) => {
      rows.push(["holiday", String(day), "", "1"]);
    });

  const checksByDay = toFirestoreChecksByDay(state.checks);
  Object.entries(checksByDay)
    .sort(([leftDay], [rightDay]) => Number(leftDay) - Number(rightDay))
    .forEach(([day, valuesByField]) => {
      CHECK_FIELD_ORDER.forEach((fieldKey) => {
        const value = valuesByField[fieldKey];
        if (typeof value === "string" && value) {
          rows.push(["check", day, fieldKey, value]);
        }
      });
    });

  Object.entries(state.maintenanceBottomByDay)
    .sort(([leftDay], [rightDay]) => Number(leftDay) - Number(rightDay))
    .forEach(([day, value]) => {
      if (value) {
        rows.push(["bottomStamp", day, "", value]);
      }
    });

  Object.entries(sanitizeMaintenanceRecordsByDay(state.maintenanceRecordsByDay))
    .sort(([leftDay], [rightDay]) => Number(leftDay) - Number(rightDay))
    .forEach(([day, value]) => {
      const normalizedValue = normalizeMaintenanceRecordValue(value);
      if (normalizedValue) {
        rows.push(["maintenanceRecord", day, "", normalizedValue]);
      }
    });

  return rows;
}

function downloadCsv() {
  if (isSummaryView() || state.view.csvOnly) return;
  const csvText = serializeCsv(buildCsvRows());
  const blob = new Blob(["\uFEFF", csvText], { type: "text/csv;charset=utf-8;" });
  const month = state.activeMonthKey || `${getSelectedFiscalYearStart()}年度`;
  const vehicle = sanitizeFileNamePart(vehicleEl.value, "vehicle");
  const driver = sanitizeFileNamePart(stripDriverReading(driverEl.value), "driver");

  downloadBlob(blob, `${month}_${vehicle}_${driver}_inspection.csv`);

  setStatus("CSVファイルを保存しました");
}

function parseImportedCsv(rows) {
  if (!rows.length) {
    throw new Error("CSVにデータがありません");
  }

  const [headerRow, ...dataRows] = rows;
  const normalizedHeader = headerRow.map((value) => normalizeOptionValue(value));
  if (normalizedHeader.join(",") !== CSV_HEADER.join(",")) {
    throw new Error("このCSVは月次日常点検アプリの形式ではありません");
  }

  const imported = {
    month: state.activeMonthKey || formatMonthKey(getSelectedFiscalYearStart(), 4),
    vehicle: vehicleEl.value.trim(),
    driver: getDriverIdentity().storageValue,
    checks: {},
    operationManager: "",
    maintenanceManager: "",
    maintenanceBottomByDay: {},
    maintenanceRecordsByDay: {},
    holidayDays: []
  };

  dataRows.forEach((row) => {
    const [recordType = "", dayOrKey = "", fieldKey = "", value = ""] = row;

    if (recordType === "meta") {
      if (dayOrKey === "month" && /^\d{4}-\d{2}$/.test(value)) {
        imported.month = value;
      } else if (dayOrKey === "vehicle") {
        imported.vehicle = value;
      } else if (dayOrKey === "driver") {
        imported.driver = normalizeOptionValue(value);
      } else if (dayOrKey === "driverDisplay" && !imported.driver) {
        imported.driver = normalizeOptionValue(value);
      } else if (dayOrKey === "operationManager") {
        imported.operationManager = value;
      } else if (dayOrKey === "maintenanceManager") {
        imported.maintenanceManager = value;
      }
      return;
    }

    if (recordType === "holiday") {
      const day = Number(dayOrKey);
      if (Number.isInteger(day) && day >= 1) {
        imported.holidayDays.push(day);
      }
      return;
    }

    if (recordType === "bottomStamp") {
      const day = Number(dayOrKey);
      if (Number.isInteger(day) && day >= 1 && value) {
        imported.maintenanceBottomByDay[String(day)] = value;
      }
      return;
    }

    if (recordType === "maintenanceRecord" || recordType === "maintenanceNote") {
      const day = Number(dayOrKey);
      const normalizedValue = normalizeMaintenanceRecordValue(value);
      if (Number.isInteger(day) && day >= 1 && normalizedValue) {
        imported.maintenanceRecordsByDay[String(day)] = normalizedValue;
      }
      return;
    }

    if (recordType === "check") {
      const day = Number(dayOrKey);
      const rowIndex = CHECK_FIELD_INDEX[fieldKey];
      if (Number.isInteger(day) && day >= 1 && Number.isInteger(rowIndex) && value) {
        imported.checks[checkKey(rowIndex, day)] = value;
      }
    }
  });

  imported.holidayDays = mergeHolidayDays(imported.holidayDays, imported.checks);
  return imported;
}

function applyImportedRecord(imported) {
  if (/^\d{4}-\d{2}$/.test(imported.month)) {
    setMonthInputValue(imported.month);
    state.activeMonthKey = imported.month;
  }

  resetAnnualRecordState(state.activeMonthKey || formatMonthKey(getSelectedFiscalYearStart(), 4));

  rememberDriverStorageValue(imported.driver);
  ensureSelectValue(vehicleEl, imported.vehicle, normalizeVehicleValue);
  ensureSelectValue(driverEl, imported.driver, normalizeDriverDisplayName);

  const daysInMonth = getDaysInSelectedMonth();
  const filteredChecks = {};
  Object.entries(imported.checks).forEach(([key, value]) => {
    const [, dayText] = key.split("_");
    const day = Number(dayText);
    if (day >= 1 && day <= daysInMonth) {
      filteredChecks[key] = value;
    }
  });

  state.checks = filteredChecks;
  state.operationManager = imported.operationManager || "";
  state.maintenanceManager = imported.maintenanceManager || "";
  state.maintenanceBottomByDay = Object.fromEntries(
    Object.entries(imported.maintenanceBottomByDay).filter(([dayText, value]) => {
      const day = Number(dayText);
      return day >= 1 && day <= daysInMonth && Boolean(value);
    })
  );
  state.maintenanceRecordsByDay = Object.fromEntries(
    Object.entries(sanitizeMaintenanceRecordsByDay(imported.maintenanceRecordsByDay)).filter(([dayText]) => {
      const day = Number(dayText);
      return day >= 1 && day <= daysInMonth;
    })
  );
  state.holidayDays = mergeHolidayDays(imported.holidayDays, state.checks).filter((day) => day >= 1 && day <= daysInMonth);

  syncHolidayChecks();
  syncCurrentMonthStateToAnnualMap();
  syncHeaderInfo();
  renderMonthTabs();
  renderDays();
  renderBody();
  renderBottomStampRow();
  setStamp("operationManager", state.operationManager);
  setStamp("maintenanceManager", state.maintenanceManager);
  syncToolbarWidth();
}

async function importCsvFile(file) {
  const text = (await file.text()).replace(/^\uFEFF/, "");
  const rows = parseCsv(text);
  const imported = parseImportedCsv(rows);
  applyImportedRecord(imported);
}

function getSaveLocationMessage(month, vehicle, driver) {
  return `保存先: Firestore / ${FIRESTORE_COLLECTION}\n一致キー: ${buildRecordKey(month, vehicle, driver)}`;
}

function matchesVehicleRecord(record, vehicle) {
  const targetKey = normalizeVehicleValue(vehicle);
  if (!targetKey) {
    return false;
  }

  const candidateKeys = new Set(
    [
      record?.vehicle,
      record?.vehicleRaw,
      record?.vehicleDisplay,
      ...(Array.isArray(record?.vehicleAliases) ? record.vehicleAliases : [])
    ]
      .map((value) => normalizeVehicleValue(value))
      .filter(Boolean)
  );

  const normalizedVehicle = String(record?.vehicleNormalized || "").trim();
  if (normalizedVehicle) {
    candidateKeys.add(normalizedVehicle);
  }

  return candidateKeys.has(targetKey);
}

function toFirestoreChecksByDay(checks) {
  const checksByDay = {};
  Object.entries(checks).forEach(([cellKey, value]) => {
    if (!value) return;
    const [rowIndexText, dayText] = cellKey.split("_");
    const rowIndex = Number(rowIndexText);
    const day = String(Number(dayText));
    const fieldKey = CHECK_FIELD_ORDER[rowIndex];
    if (!fieldKey || !day) return;
    if (!checksByDay[day]) {
      checksByDay[day] = {};
    }
    checksByDay[day][fieldKey] = value;
  });
  return checksByDay;
}

function fromFirestoreChecksByDay(checksByDay = {}, daysInMonth = Number.POSITIVE_INFINITY) {
  const checks = {};
  Object.entries(checksByDay).forEach(([dayText, valuesByField]) => {
    const day = Number(dayText);
    if (!day || day > daysInMonth || typeof valuesByField !== "object" || valuesByField === null) return;
    CHECK_FIELD_ORDER.forEach((fieldKey, rowIndex) => {
      const rawValue = valuesByField[fieldKey];
      const normalizedValue = rawValue === "×" ? "☓" : rawValue;
      if (typeof normalizedValue === "string" && normalizedValue && normalizedValue !== HOLIDAY_MARK && CHECK_STATES.includes(normalizedValue)) {
        checks[checkKey(rowIndex, day)] = normalizedValue;
      }
    });
  });
  return checks;
}

function toEpochMillis(value) {
  if (!value) {
    return 0;
  }
  if (typeof value.toMillis === "function") {
    return value.toMillis();
  }
  if (typeof value.seconds === "number") {
    return (value.seconds * 1000) + Math.floor((value.nanoseconds || 0) / 1_000_000);
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

function shouldReplaceLoadedRecord(existingRecord, nextRecord) {
  const existingUpdatedAt = toEpochMillis(existingRecord?.data?.updatedAt);
  const nextUpdatedAt = toEpochMillis(nextRecord?.data?.updatedAt);
  if (nextUpdatedAt !== existingUpdatedAt) {
    return nextUpdatedAt > existingUpdatedAt;
  }

  const existingDocId = String(existingRecord?.id || "");
  const nextDocId = String(nextRecord?.id || "");
  return nextDocId.localeCompare(existingDocId) > 0;
}

function buildFirestoreRecordState(monthKey, record) {
  if (!record) {
    return createEmptyMonthRecordState(monthKey);
  }

  const { year, month } = parseYearMonthKey(monthKey);
  const daysInMonth = getDaysInMonth(year, month);
  const checks = fromFirestoreChecksByDay(record.data.checksByDay, daysInMonth);
  return cloneRecordState({
    month: monthKey,
    checks,
    operationManager: record.data.operationManager || "",
    maintenanceManager: record.data.maintenanceManager || "",
    maintenanceBottomByDay: sanitizeBottomStampsByDay(record.data.maintenanceBottomByDay || {}, year, month),
    maintenanceRecordsByDay: getMaintenanceRecordsByDayFromSource(record.data),
    holidayDays: extractHolidayDays(record.data, checks, daysInMonth),
    loadedDocId: record.id
  }, monthKey);
}

async function deleteMonthRecord(docId) {
  if (!docId) {
    return;
  }
  await ensureAppAuth();
  await deleteDoc(doc(db, FIRESTORE_COLLECTION, docId));
}

async function listRecordsForVehicle(vehicle) {
  await ensureAppAuth();
  const recordsRef = collection(db, FIRESTORE_COLLECTION);
  const normalizedVehicle = normalizeVehicleValue(vehicle);
  const lookups = [
    ["vehicleNormalized", "==", normalizedVehicle],
    ["vehicle", "==", normalizedVehicle],
    ["vehicleRaw", "==", normalizedVehicle],
    ["vehicleDisplay", "==", normalizedVehicle],
    ["vehicleAliases", "array-contains", normalizedVehicle]
  ];
  const snapshots = await Promise.all(lookups.map(([field, operator, value]) =>
    getDocs(query(recordsRef, where(field, operator, value)))
  ));
  const records = new Map();
  for (const snapshot of snapshots) {
    for (const record of snapshot.docs) {
      if (records.has(record.id)) continue;
      const data = record.data();
      if (matchesVehicleRecord(data, normalizedVehicle)) records.set(record.id, { id: record.id, data });
    }
  }
  return records.values();
}

async function loadVehicleDrivers(vehicle, year) {
  const drivers = new Map();
  if (!vehicle) return drivers;
  const fiscalMonthKeys = new Set(getMonthEntriesForFiscalYearStart(year).map(({ monthKey }) => monthKey));

  for (const record of await listRecordsForVehicle(vehicle)) {
    const month = record.data.month;
    if (!fiscalMonthKeys.has(month)) continue;
    const { driver, driverRaw, driverDisplay, driverNormalized } = record.data;
    const name = extractDriverDisplayName(driverDisplay || driver || driverRaw || driverNormalized);
    const key = normalizeDriverLookupKey(name) || `unknown:${record.id}`;
    if (!drivers.has(key)) drivers.set(key, { name, latest: new Map(), recordsByMonth: {}, sourceByMonth: {} });
    const entry = drivers.get(key);
    if (!entry.latest.has(month) || shouldReplaceLoadedRecord(entry.latest.get(month), record)) {
      entry.latest.set(month, record);
    }
    // The roster and legacy documents can store the same name with or without a space.
    const rosterName = state.driverOptions.find((value) => normalizeDriverLookupKey(value) === key);
    if (rosterName && !/\s/.test(entry.name)) entry.name = rosterName;
    if (/\s/.test(name) && !/\s/.test(entry.name)) entry.name = name;
  }

  for (const [key, entry] of drivers) {
    for (const [month, source] of entry.latest) {
      const record = buildFirestoreRecordState(month, source);
      // Keep empty documents for existing individual save/restore semantics.
      entry.recordsByMonth[month] = record;
      entry.sourceByMonth[month] = source.data;
    }
    delete entry.latest;
    if (!Object.values(entry.recordsByMonth).some(monthRecordHasContent)) drivers.delete(key);
  }
  return drivers;
}


async function findRecord(month, vehicle, driver) {
  await ensureAppAuth();
  const recordsRef = collection(db, FIRESTORE_COLLECTION);
  const normalizedVehicle = normalizeVehicleValue(vehicle);
  const recordQuery = query(
    recordsRef,
    where("month", "==", month),
    where("vehicleNormalized", "==", normalizedVehicle),
    where("driver", "==", driver),
    limit(1)
  );
  const snapshot = await getDocs(recordQuery);
  if (snapshot.empty) {
    const fallbackQuery = query(
      recordsRef,
      where("month", "==", month),
      where("vehicle", "==", normalizedVehicle),
      limit(50)
    );
    const fallbackSnapshot = await getDocs(fallbackQuery);
    if (fallbackSnapshot.empty) {
      return null;
    }

    const targetDriverKey = normalizeDriverLookupKey(driver);
    const matchedDoc = fallbackSnapshot.docs.find((recordDoc) => {
      const recordData = recordDoc.data();
      const candidateValues = [
        recordData.driver,
        recordData.driverRaw,
        recordData.driverDisplay,
        ...(Array.isArray(recordData.driverAliases) ? recordData.driverAliases : [])
      ];
      return matchesVehicleRecord(recordData, normalizedVehicle)
        && candidateValues.some((candidate) => normalizeDriverLookupKey(candidate || "") === targetDriverKey);
    });

    if (!matchedDoc) {
      return null;
    }

    return {
      id: matchedDoc.id,
      data: matchedDoc.data()
    };
  }
  const recordDoc = snapshot.docs[0];
  return {
    id: recordDoc.id,
    data: recordDoc.data()
  };
}

function isSummaryView() {
  return !state.view.driver;
}

function canEditInspection() {
  return !state.busy && !isSummaryView() && !state.view.csvOnly && Boolean(state.view.vehicle);
}

function newDriverOptions() {
  const activeKey = state.view.csvOnly ? "" : normalizeDriverLookupKey(state.view.driver);
  return state.driverOptions.filter((name) => {
    const key = normalizeDriverLookupKey(name);
    return key !== activeKey && !state.vehicleDrivers.has(key);
  });
}

function updateInspectionControls() {
  const locked = state.busy || Boolean(maintenanceNoteDialogResolve);
  if (locked) dailyBulkCheckClicks = null;
  const hasVehicle = Boolean(state.view.vehicle);
  const excelExportDisabled = locked || !hasVehicle || Boolean(state.view.csvOnly);
  monthEl.disabled = locked;
  vehicleEl.disabled = locked || state.referenceLoading;
  driverEl.disabled = locked || !hasVehicle;
  loadBtnEl.disabled = locked || !hasVehicle;
  saveBtnEl.disabled = locked || !canEditInspection();
  newDriverBtnEl.disabled = locked || !hasVehicle || !newDriverOptions().length;
  downloadExcelBtnEl.disabled = excelExportDisabled;
  exportExcelBtnEl.disabled = excelExportDisabled;
  restoreExcelBtnEl.disabled = locked;
  inspectionTableEl.classList.toggle("is-readonly", !canEditInspection() || locked);
}

function csvDriversForScope(view = state.view) {
  const months = getMonthEntriesForFiscalYearStart(Number(view.year)).map(({ monthKey }) => monthKey);
  return operationDriversForMonths(operationCsvResult, months, view.vehicle);
}

function savedDriverForName(drivers, name) {
  const entry = drivers.get(normalizeDriverLookupKey(name));
  return entry && operationIdentityKey(entry.name) === operationIdentityKey(name) ? entry : undefined;
}

function syncInspectionSelectors() {
  monthEl.value = state.view.year;
  vehicleEl.value = state.view.vehicle;
  const names = csvDriversForScope();
  for (const { name } of state.vehicleDrivers.values()) {
    if (name) names.set(operationIdentityKey(name), name);
  }
  if (state.view.driver) names.set(operationIdentityKey(state.view.driver), state.view.driver);
  setSelectOptions(driverEl, sortDriverOptions([...names.values()]), "全運転者", state.view.driver, normalizeWhitespace);
  for (const option of driverEl.options) {
    if (!option.value || savedDriverForName(state.vehicleDrivers, option.value)) continue;
    if (option.value === state.view.driver && !state.view.csvOnly) continue;
    option.textContent = `${option.value}（日報車両明細CSV）`;
  }
}

function contributorsForMonth(monthKey) {
  const contributors = [];
  for (const entry of state.vehicleDrivers.values()) {
    const record = entry.recordsByMonth[monthKey];
    if (record && monthRecordHasContent(record)) contributors.push({ name: entry.name || "運転者不明", record });
  }
  return contributors;
}

function applyInspectionView(next, monthKey, records = null) {
  dailyBulkCheckHistory.clear();
  state.view = next;
  syncInspectionSelectors();
  const selected = next.csvOnly ? undefined : savedDriverForName(state.vehicleDrivers, next.driver);
  state.recordsByMonth = records || (next.driver
    ? { ...selected?.recordsByMonth }
    : Object.fromEntries(getCurrentFiscalEntries().map(({ monthKey: key }) => [
        key, summarizeVehicleMonth(key, contributorsForMonth(key))
      ])));
  state.savedMonths = { ...state.recordsByMonth };
  state.restoredFromSpreadsheet = Boolean(records);
  operationManagerClickCount = 0;
  maintenanceManagerClickCount = 0;
  switchActiveMonth(monthKey, { preserveCurrent: false });
}

function inspectionSignature(record) {
  const fields = ["checks", "maintenanceBottomByDay", "maintenanceRecordsByDay"];
  const maps = fields.map((key) => Object.entries(record[key] || {}).sort(([a], [b]) => a.localeCompare(b)));
  // Older records can represent holidays as flags or as 休 cells.
  maps[0] = maps[0].filter(([, value]) => value !== HOLIDAY_MARK);
  return JSON.stringify([maps, record.operationManager || "", record.maintenanceManager || "", [...(record.holidayDays || [])].sort()]);
}

function hasUnsavedInspection() {
  if (isSummaryView() || state.view.csvOnly) return false;
  if (state.restoredFromSpreadsheet) return true;
  const active = snapshotCurrentMonthState();
  const current = { ...state.recordsByMonth, [active.month]: active };
  return Object.entries(current).some(([monthKey, record]) =>
    inspectionSignature(record) !== inspectionSignature(state.savedMonths[monthKey] || {}));
}

async function confirmDiscardInspection() {
  return !hasUnsavedInspection() || confirmInPage("未保存の点検記録があります。変更を破棄して表示を切り替えますか？");
}

async function runInspectionAction(action, errorLabel) {
  if (state.busy || maintenanceNoteDialogResolve) return;
  state.busy = true;
  updateInspectionControls();
  try {
    await action();
  } catch (error) {
    setStatus(`${errorLabel}：${error.message}`, true);
  } finally {
    state.busy = false;
    updateInspectionControls();
  }
}

async function changeInspectionVehicle(next, monthKey) {
  if (!await confirmDiscardInspection()) return;
  setStatus(next.vehicle ? "車両の年度記録を読み込んでいます…" : "");
  const drivers = await loadVehicleDrivers(next.vehicle, Number(next.year));
  const selected = savedDriverForName(drivers, next.driver);
  const csvName = csvDriversForScope(next).get(operationIdentityKey(next.driver));
  next.driver = selected?.name || csvName || "";
  next.csvOnly = !selected && Boolean(csvName);
  state.vehicleDrivers = drivers;
  applyInspectionView(next, monthKey);
  setStatus(next.vehicle ? (drivers.size ? "年度読込完了" : "この車両・年度の点検記録はありません。") : "車番を選択してください。");
}

async function changeInspectionDriver(driver, startEntry = false) {
  if (driver === state.view.driver && !(startEntry && state.view.csvOnly)) return;
  if (!await confirmDiscardInspection()) return;
  const csvOnly = Boolean(driver && !startEntry && !savedDriverForName(state.vehicleDrivers, driver));
  if (csvOnly && !csvDriversForScope().has(operationIdentityKey(driver))) return;
  applyInspectionView({ ...state.view, driver, csvOnly }, state.activeMonthKey);
  setStatus("");
}


async function saveMonthRecord(monthKey, vehicle, driverIdentity, recordState) {
  const driver = driverIdentity.storageValue;
  const normalizedVehicle = normalizeVehicleValue(vehicle);
  const monthState = cloneRecordState(recordState, monthKey);
  const { year, month } = parseYearMonthKey(monthKey);
  const holidayPayload = buildHolidayPayload(monthState.holidayDays, monthState.checks, getDaysInMonth(year, month));
  const rawDocId = buildRecordKey(monthKey, normalizedVehicle, driverIdentity.storageValue);
  const basePayload = {
    month: monthKey,
    vehicle: normalizedVehicle,
    vehicleRaw: normalizedVehicle,
    vehicleDisplay: normalizedVehicle,
    vehicleAliases: [normalizedVehicle].filter(Boolean),
    vehicleNormalized: normalizeVehicleValue(normalizedVehicle),
    driver,
    driverRaw: driverIdentity.storageValue,
    driverDisplay: driverIdentity.displayValue,
    driverAliases: driverIdentity.aliases,
    driverNormalized: driverIdentity.normalizedKey,
    checksByDay: toFirestoreChecksByDay(monthState.checks),
    operationManager: monthState.operationManager,
    maintenanceManager: monthState.maintenanceManager,
    maintenanceBottomByDay: monthState.maintenanceBottomByDay,
    maintenanceRecordsByDay: sanitizeMaintenanceRecordsByDay(monthState.maintenanceRecordsByDay),
    maintenanceNotesByDay: sanitizeMaintenanceRecordsByDay(monthState.maintenanceRecordsByDay),
    ...holidayPayload,
    updatedAt: serverTimestamp()
  };

  const selected = state.vehicleDrivers.get(driverIdentity.normalizedKey);
  const existingRecord = monthState.loadedDocId
    ? { id: monthState.loadedDocId, data: selected?.sourceByMonth[monthKey] }
    : await findRecord(monthKey, normalizedVehicle, driver);
  for (const field of ["driver", "driverRaw", "driverDisplay", "driverAliases", "driverNormalized"]) {
    if (existingRecord?.data?.[field]) basePayload[field] = existingRecord.data[field];
  }
  if (existingRecord?.data && !state.restoredFromSpreadsheet) {
    const originalNotes = getMaintenanceRecordsByDayFromSource(existingRecord.data);
    if (JSON.stringify(originalNotes) === JSON.stringify(basePayload.maintenanceRecordsByDay)) {
      delete basePayload.maintenanceRecordsByDay;
      delete basePayload.maintenanceNotesByDay;
    }
  }
  const targetDocId = existingRecord?.id || rawDocId;
  await ensureAppAuth();
  await setDoc(doc(db, FIRESTORE_COLLECTION, targetDocId), basePayload, { mergeFields: Object.keys(basePayload) });
  return { id: targetDocId, data: { ...existingRecord?.data, ...basePayload } };
}

async function saveRecord() {
  if (isSummaryView() || state.view.csvOnly) return;
  syncCurrentMonthStateToAnnualMap();
  const fiscalEntries = getCurrentFiscalEntries();
  const vehicle = normalizeVehicleValue(vehicleEl.value);
  const driverIdentity = getDriverIdentity();
  const driver = driverIdentity.storageValue;
  if (!vehicle || !driver) {
    setStatus("保存前に車番・運転者を入力してください", true);
    return;
  }

  const incompleteEntries = fiscalEntries
    .map((entry) => {
      const monthState = state.recordsByMonth[entry.monthKey] || createEmptyMonthRecordState(entry.monthKey);
      return {
        monthKey: entry.monthKey,
        days: collectIncompleteInspectionDays(entry.monthKey, monthState)
      };
    })
    .filter((entry) => entry.days.length);

  if (incompleteEntries.length) {
    const message = buildIncompleteInspectionSaveMessage(incompleteEntries);
    await alertInPage(message);
    return;
  }

  const saveLocationMessage = `保存先: Firestore / ${FIRESTORE_COLLECTION}\n対象年度: ${fiscalEntries[0]?.monthKey} 〜 ${fiscalEntries[fiscalEntries.length - 1]?.monthKey}\n一致キー: ${vehicle} / ${driver}`;
  const accepted = await confirmInPage(`保存先を確認してください。\n\n${saveLocationMessage}\n\nこの年度の編集内容を保存しますか？`);
  if (!accepted) {
    setStatus("保存をキャンセルしました");
    return;
  }

  let savedCount = 0;
  let deletedCount = 0;
  const key = driverIdentity.normalizedKey;
  const driverEntry = state.vehicleDrivers.get(key) || { name: driverIdentity.displayValue, recordsByMonth: {}, sourceByMonth: {} };
  for (const entry of fiscalEntries) {
    const monthState = state.recordsByMonth[entry.monthKey] || createEmptyMonthRecordState(entry.monthKey);
    if (!state.restoredFromSpreadsheet && inspectionSignature(monthState) === inspectionSignature(state.savedMonths[entry.monthKey] || {})) {
      continue;
    }
    if (!monthRecordHasContent(monthState)) {
      const existingRecord = monthState.loadedDocId
        ? { id: monthState.loadedDocId }
        : (state.restoredFromSpreadsheet ? await findRecord(entry.monthKey, vehicle, driver) : null);
      if (existingRecord?.id) {
        await deleteMonthRecord(existingRecord.id);
        deletedCount += 1;
      }
      delete driverEntry.recordsByMonth[entry.monthKey];
      delete driverEntry.sourceByMonth[entry.monthKey];
      state.recordsByMonth[entry.monthKey] = createEmptyMonthRecordState(entry.monthKey);
      state.savedMonths[entry.monthKey] = state.recordsByMonth[entry.monthKey];
      if (entry.monthKey === state.activeMonthKey) state.loadedDocId = null;
      continue;
    }
    const saved = await saveMonthRecord(entry.monthKey, vehicle, driverIdentity, monthState);
    const savedState = {
      ...cloneRecordState(monthState, entry.monthKey),
      loadedDocId: saved.id
    };
    state.recordsByMonth[entry.monthKey] = savedState;
    state.savedMonths[entry.monthKey] = savedState;
    driverEntry.recordsByMonth[entry.monthKey] = savedState;
    driverEntry.sourceByMonth[entry.monthKey] = saved.data;
    state.vehicleDrivers.set(key, driverEntry);
    if (entry.monthKey === state.activeMonthKey) state.loadedDocId = saved.id;
    savedCount += 1;
  }

  state.restoredFromSpreadsheet = false;
  if (!Object.values(driverEntry.recordsByMonth).some(monthRecordHasContent)) {
    state.vehicleDrivers.delete(key);
    if (deletedCount) applyInspectionView({ ...state.view, driver: "" }, state.activeMonthKey);
  }
  syncInspectionSelectors();
  setStatus(
    savedCount || deletedCount
      ? `年度保存完了 (保存 ${savedCount}か月 / 削除 ${deletedCount}か月)`
      : "保存対象の月がありません"
  );
}

monthEl.addEventListener("change", requestInspectionScope);
vehicleEl.addEventListener("change", requestInspectionScope);

function requestInspectionScope() {
  const next = { ...state.view, year: monthEl.value, vehicle: vehicleEl.value };
  syncInspectionSelectors();
  if (next.year === state.view.year && next.vehicle === state.view.vehicle) return;
  const monthKey = formatMonthKey(Number(next.year), 4);
  void runInspectionAction(() => changeInspectionVehicle(next, monthKey), "読込失敗");
}

driverEl.addEventListener("change", () => {
  const driver = driverEl.value;
  driverEl.value = state.view.driver;
  void runInspectionAction(() => changeInspectionDriver(driver), "運転者の切替に失敗しました");
});

newDriverBtnEl.addEventListener("click", () => {
  setSelectOptions(newDriverSelectEl, newDriverOptions(), "運転者を選択");
  newDriverDialogEl.returnValue = "";
  newDriverDialogEl.showModal();
});

newDriverDialogEl.addEventListener("close", () => {
  const driver = newDriverSelectEl.value;
  if (newDriverDialogEl.returnValue === "open" && driver) {
    void runInspectionAction(() => changeInspectionDriver(driver, true), "新規入力を開けませんでした");
  }
});

window.addEventListener("beforeunload", (event) => {
  if (hasUnsavedInspection()) {
    event.preventDefault();
    event.returnValue = true;
  }
});
window.addEventListener("resize", syncToolbarWidth);
window.addEventListener("resize", hideOperationDriverTooltip);
window.addEventListener("scroll", hideOperationDriverTooltip, { capture: true });


operationCsvImportEl.disabled = false;
operationCsvImportEl.addEventListener("click", () => operationCsvFilesEl.click());
operationCsvFilesEl.addEventListener("change", () => {
  const files = Array.from(operationCsvFilesEl.files);
  operationCsvFilesEl.value = "";
  if (files.length) void applyOperationCsv(files);
});
operationCsvClearEl.addEventListener("click", clearOperationCsv);
window.addEventListener("pagehide", (event) => {
  if (event.persisted) clearOperationCsv();
});

loadBtnEl.addEventListener("click", () => {
  void runInspectionAction(() => changeInspectionVehicle({ ...state.view }, state.activeMonthKey), "読込失敗");
});

helpBtnEl.addEventListener("click", () => {
  showHelp();
});

saveBtnEl.addEventListener("click", () => {
  void runInspectionAction(saveRecord, "保存失敗");
});

document.getElementById("operationManagerSlot").addEventListener("click", handleOperationManagerClick);
document.getElementById("maintenanceManagerSlot").addEventListener("click", handleMaintenanceManagerClick);

downloadExcelBtnEl.addEventListener("click", () => {
  void runInspectionAction(() => downloadExcel({ statusLabel: "Excel", fitPrintPage: true }), "Excelファイル出力失敗");
});

exportExcelBtnEl.addEventListener("click", () => {
  void runInspectionAction(downloadExcel, "スプレッドシート保存失敗");
});

restoreExcelBtnEl.addEventListener("click", () => {
  void runInspectionAction(restoreExcel, "スプレッドシート復元失敗");
});

maintenanceNoteSaveBtnEl.addEventListener("click", () => {
  closeMaintenanceNoteDialog(maintenanceNoteInputEl.value);
});

maintenanceNoteCancelBtnEl.addEventListener("click", () => {
  closeMaintenanceNoteDialog(null);
});

maintenanceNoteModalEl.addEventListener("click", (event) => {
  if (event.target === maintenanceNoteModalEl) {
    closeMaintenanceNoteDialog(null);
  }
});

maintenanceNoteInputEl.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    closeMaintenanceNoteDialog(null);
    return;
  }

  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    closeMaintenanceNoteDialog(maintenanceNoteInputEl.value);
  }
});

applyInspectionView(state.view, state.activeMonthKey);
loadReferenceOptions().catch((err) => setStatus(`候補一覧の取得に失敗しました: ${err.message}`, true));
