// Google Apps Script Web App v4.1 — Dùng chung cho toàn bộ 4 trang Mini Test TOEIC:
//   1. toeic-part7-minitest     -> Tab: "650_Mini test Part 7 Đơn_ 29Qs" (29 câu, 6 cột)
//   2. toeic-part5-hk3-test1    -> Tab: "650_Mini test Part 5_HK3 Test 1_30Qs" (30 câu, 6 cột)
//   3. ets2026-part5-tests      -> Tab: "ETS2026_Part 5_Tests 1-5" (30 câu/đề, 7 cột có cột Test) + Tab "_AppConfig" (mở khóa đề)
//   4. toeic-part3-4-test1      -> Tab: "650_Mini test Part 3-4_Test 1_69Qs" (69 câu, 6 cột)
//
// Bảo mật & An toàn đồng thời:
// - Xác thực passcode Admin hoàn toàn ở phía máy chủ (SHA-256 có salt hoặc Script Properties) — KHÔNG lưu passcode ở frontend.
// - Sử dụng LockService chống xung đột dữ liệu khi cả lớp bấm Nộp bài cùng lúc.
//
// HƯỚNG DẪN CẬP NHẬT TRÊN GOOGLE SHEET (1 lần duy nhất cho cả 4 web):
// 1. Trên Google Sheet -> Tiện ích mở rộng (Extensions) -> Apps Script
// 2. Dán đè toàn bộ nội dung file này vào Code.gs và bấm Lưu (Ctrl + S)
// 3. Chọn Triển khai (Deploy) -> Quản lý tệp triển khai (Manage deployments)
// 4. Bấm biểu tượng Chỉnh sửa (cây bút) -> Phiên bản (Version): chọn "Phiên bản mới" (New version) -> bấm Triển khai (Deploy)

const DEFAULT_SHEET_NAME = "650_Mini test Part 7 Đơn_ 29Qs";
const CONFIG_SHEET_NAME = "_AppConfig";
const PASSCODE_SALT = "toeic-admin-v4:";
const DEFAULT_PASSCODE_SHA256 = "b82fa24a24dd2ee388a17b259f398bffb9e5c3ce62923c0512e0df2d077d4bc7";

function jsonResponse(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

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

function normalizeTimestamp(ts) {
  if (ts instanceof Date) {
    return ts.toISOString();
  }
  return String(ts || "");
}

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action) : "";
  if (action === "getConfig") {
    const key = (e && e.parameter && e.parameter.key) ? String(e.parameter.key) : "";
    const val = readConfigValue(key);
    return jsonResponse({ status: "ok", multiTab: true, configSupported: true, key: key, value: val });
  }

  const providedPass = (e && e.parameter && e.parameter.passcode) ? e.parameter.passcode : "";
  if (!isValidAdminPasscode(providedPass)) {
    return jsonResponse({ status: "unauthorized", message: "Invalid passcode" });
  }

  const requestedSheet = (e && e.parameter && e.parameter.sheet) ? String(e.parameter.sheet).trim() : DEFAULT_SHEET_NAME;
  if (requestedSheet === CONFIG_SHEET_NAME) {
    return jsonResponse({ status: "error", message: "Reserved sheet name" });
  }

  const sheet = getOrCreateSheet(requestedSheet, false);
  const hasTest = sheetHasTestColumn(sheet);
  const rows = sheet.getDataRange().getValues();
  const results = [];

  for (let i = 1; i < rows.length; i++) {
    const [id, timestamp, name, score, total, percentage, testCol] = rows[i];
    if (!name) continue;
    const item = {
      id: String(id),
      timestamp: normalizeTimestamp(timestamp),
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

  return jsonResponse({
    status: "ok",
    multiTab: true,
    configSupported: true,
    sheet: sheet.getName(),
    results: results.reverse()
  });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const data = JSON.parse(e.postData.contents);

    if (data.action === "setConfig") {
      if (!isValidAdminPasscode(data.passcode)) {
        return jsonResponse({ status: "unauthorized", message: "Invalid passcode" });
      }
      writeConfigValue(data.key, data.value);
      return jsonResponse({ status: "ok", multiTab: true, configSupported: true, key: data.key, value: data.value });
    }

    const targetSheet = String(data.sheet || (e && e.parameter && e.parameter.sheet) || DEFAULT_SHEET_NAME).trim() || DEFAULT_SHEET_NAME;
    if (targetSheet === CONFIG_SHEET_NAME) {
      return jsonResponse({ status: "error", message: "Reserved sheet name" });
    }

    const wantsTestCol = Boolean(data.testTitle);
    const sheet = getOrCreateSheet(targetSheet, wantsTestCol);
    const hasTest = sheetHasTestColumn(sheet);

    const rowBase = [
      data.id || Utilities.getUuid(),
      data.timestamp || new Date().toISOString(),
      data.name || "Unknown",
      Number(data.score || 0),
      Number(data.total || 0),
      Number(data.percentage || 0)
    ];

    if (hasTest) {
      rowBase.push(data.testTitle || "Test 1");
    }
    sheet.appendRow(rowBase);

    return jsonResponse({ status: "ok", multiTab: true, configSupported: true, sheet: sheet.getName() });
  } catch (err) {
    return jsonResponse({ status: "error", message: err.message });
  } finally {
    lock.releaseLock();
  }
}
