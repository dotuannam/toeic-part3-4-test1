// Google Apps Script Web App v4 — Dùng chung cho hệ thống Mini Test TOEIC (Part 7, Part 5, Part 3–4)
// Hỗ trợ:
// 1. Xác thực passcode Admin hoàn toàn ở phía máy chủ (Server-side SHA-256 / Script Properties) — KHÔNG lưu passcode ở frontend.
// 2. Tự động phân luồng dữ liệu theo tên tab (`?sheet=...` / `data.sheet`).
// 3. Tự động ghi thêm cột `Test` đối với tab có cột `Test`, và quản lý `_AppConfig` cho tính năng mở khóa đề.
//
// HƯỚNG DẪN CẬP NHẬT TRÊN GOOGLE SHEET (30 giây):
// 1. Trên Google Sheet -> Tiện ích mở rộng (Extensions) -> Apps Script
// 2. Dán đè toàn bộ nội dung file này vào Code.gs và bấm Lưu (Ctrl + S)
// 3. Chọn Triển khai (Deploy) -> Quản lý tệp triển khai (Manage deployments)
// 4. Bấm biểu tượng Chỉnh sửa (cây bút) -> Phiên bản (Version): chọn "Phiên bản mới" (New version) -> bấm Triển khai (Deploy)

const DEFAULT_SHEET_NAME = "650_Mini test Part 7 Đơn_ 29Qs";
const CONFIG_SHEET_NAME = "_AppConfig";
const PASSCODE_SALT = "toeic-admin-v4:";
const DEFAULT_PASSCODE_SHA256 = "b82fa24a24dd2ee388a17b259f398bffb9e5c3ce62923c0512e0df2d077d4bc7";

function sha256Hex(input) {
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    input,
    Utilities.Charset.UTF_8
  );
  let hex = "";
  for (let i = 0; i < digest.length; i++) {
    hex += ("0" + (digest[i] & 0xff).toString(16)).slice(-2);
  }
  return hex;
}

function isValidAdminPasscode(candidate) {
  const val = String(candidate || "").trim();
  if (!val) return false;
  const customProp = PropertiesService.getScriptProperties().getProperty("ADMIN_PASSCODE");
  if (customProp) {
    return val === String(customProp).trim();
  }
  return sha256Hex(PASSCODE_SALT + val) === DEFAULT_PASSCODE_SHA256;
}

function getOrCreateSheet(sheetName, hasTestCol) {
  const targetName = String(sheetName || DEFAULT_SHEET_NAME).trim() || DEFAULT_SHEET_NAME;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(targetName);
  if (!sheet) {
    sheet = ss.insertSheet(targetName);
  }
  if (sheet.getLastRow() === 0) {
    if (hasTestCol) {
      sheet.appendRow(["ID", "Timestamp", "Name", "Score", "Total", "Percentage", "Test"]);
    } else {
      sheet.appendRow(["ID", "Timestamp", "Name", "Score", "Total", "Percentage"]);
    }
  }
  return sheet;
}

function getConfigSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(CONFIG_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG_SHEET_NAME);
    sheet.appendRow(["Key", "Value", "UpdatedAt"]);
  }
  return sheet;
}

function readConfigValue(key) {
  const sheet = getConfigSheet();
  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(key)) {
      try {
        return JSON.parse(rows[i][1]);
      } catch (err) {
        return rows[i][1];
      }
    }
  }
  return null;
}

function writeConfigValue(key, value) {
  const sheet = getConfigSheet();
  const rows = sheet.getDataRange().getValues();
  const serialized = JSON.stringify(value);
  const now = new Date().toISOString();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(key)) {
      sheet.getRange(i + 1, 2, 1, 2).setValues([[serialized, now]]);
      return;
    }
  }
  sheet.appendRow([String(key), serialized, now]);
}

function sheetHasTestColumn(sheet) {
  if (sheet.getLastRow() === 0) return false;
  const headers = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getValues()[0];
  return headers.map(function (h) { return String(h).trim().toLowerCase(); }).indexOf("test") !== -1;
}

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action) : "";
  if (action === "getConfig") {
    const key = (e && e.parameter && e.parameter.key) ? String(e.parameter.key) : "";
    const val = readConfigValue(key);
    return ContentService
      .createTextOutput(JSON.stringify({ status: "ok", configSupported: true, key: key, value: val }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  const providedPass = (e && e.parameter && e.parameter.passcode) ? e.parameter.passcode : "";
  if (!isValidAdminPasscode(providedPass)) {
    return ContentService
      .createTextOutput(JSON.stringify({ status: "unauthorized", message: "Invalid passcode" }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  const requestedSheet = (e && e.parameter && e.parameter.sheet) ? e.parameter.sheet : DEFAULT_SHEET_NAME;
  const sheet = getOrCreateSheet(requestedSheet, false);
  const hasTest = sheetHasTestColumn(sheet);
  const rows = sheet.getDataRange().getValues();
  const results = [];

  for (let i = 1; i < rows.length; i++) {
    const [id, timestamp, name, score, total, percentage, testCol] = rows[i];
    if (!name) continue;
    const item = {
      id: String(id),
      timestamp: String(timestamp),
      name: String(name),
      score: Number(score),
      total: Number(total),
      percentage: Number(percentage),
      sheet: sheet.getName(),
      source: "Cloud"
    };
    if (hasTest && testCol) {
      item.testTitle = String(testCol);
    }
    results.push(item);
  }

  return ContentService
    .createTextOutput(JSON.stringify({
      status: "ok",
      multiTab: true,
      configSupported: true,
      sheet: sheet.getName(),
      results: results.reverse()
    }))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);

    if (data.action === "setConfig") {
      if (!isValidAdminPasscode(data.passcode)) {
        return ContentService
          .createTextOutput(JSON.stringify({ status: "unauthorized", message: "Invalid passcode" }))
          .setMimeType(ContentService.MimeType.JSON);
      }
      writeConfigValue(data.key, data.value);
      return ContentService
        .createTextOutput(JSON.stringify({ status: "ok", configSupported: true, key: data.key, value: data.value }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    const targetSheet = data.sheet || (e && e.parameter && e.parameter.sheet) || DEFAULT_SHEET_NAME;
    const wantsTestCol = Boolean(data.testTitle);
    const sheet = getOrCreateSheet(targetSheet, wantsTestCol);
    const hasTest = sheetHasTestColumn(sheet);

    if (hasTest) {
      sheet.appendRow([
        data.id || Utilities.getUuid(),
        data.timestamp || new Date().toISOString(),
        data.name || "Unknown",
        Number(data.score || 0),
        Number(data.total || 69),
        Number(data.percentage || 0),
        data.testTitle || "Test 1"
      ]);
    } else {
      sheet.appendRow([
        data.id || Utilities.getUuid(),
        data.timestamp || new Date().toISOString(),
        data.name || "Unknown",
        Number(data.score || 0),
        Number(data.total || 69),
        Number(data.percentage || 0)
      ]);
    }

    return ContentService
      .createTextOutput(JSON.stringify({ status: "ok", multiTab: true, configSupported: true, sheet: sheet.getName() }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ status: "error", message: err.message }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
