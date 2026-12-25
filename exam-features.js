/* ==========================================================================
   Shared Exam Features Module:
     1) Student Start Gate + Hidden Duration Timer (bấm "Bắt đầu làm bài" -> đếm giờ ẩn)
     2) Admin Email Notification ON/OFF Toggle + Recipient Settings (Apps Script v4.2)
     3) Question Breakdown Builder + Shared Code.gs v4.2 Source
   Security: Passcode is ONLY kept in private closure during active Admin session & wiped on lock.
   ========================================================================== */
(() => {
  const SHARED_GAS_V44_CODE = `// Google Apps Script Web App v4.4 — Dùng chung cho toàn bộ hệ thống TOEIC Web Quiz & TOEIC PRACTICE HUB:
//   - Phân quyền 2 cấp hoàn toàn ở phía máy chủ bằng SHA-256 có salt (KHÔNG lưu bất kỳ mật khẩu nào ở frontend):
//       + Super Admin (TOEIC PRACTICE HUB): Mở khóa trang tổng hợp & có toàn quyền trên tất cả các trang con.
//       + Page Admin: Mở khóa quản trị trên từng trang bài tập con.
//   - Phân luồng dữ liệu theo từng tab (?sheet=...) + đồng bộ mở khóa đề, danh mục Hub & cấu hình Email qua tab "_AppConfig".
//   - API tổng hợp "hubOverview", "setBatchEmailConfig", "saveHubCatalog" giúp TOEIC PRACTICE HUB tải/điều khiển toàn hệ thống tức thì.
//   - Tự động lưu cột Duration (Thời lượng làm bài), Details (chi tiết đúng/sai từng câu) và gửi Email HTML chi tiết.
//   - Sử dụng LockService chống xung đột dữ liệu khi cả lớp bấm Nộp bài cùng lúc.

const BACKEND_VERSION = "4.4";
const DEFAULT_SHEET_NAME = "650_Mini test Part 7 Đơn_ 29Qs";
const CONFIG_SHEET_NAME = "_AppConfig";
const EMAIL_CFG_PREFIX = "email_notify_cfg::";
const HUB_CATALOG_CFG_KEY = "toeic_hub_custom_catalog_v1";

const PASSCODE_SALT = "toeic-admin-v4:";
const DEFAULT_PASSCODE_SHA256 = "b82fa24a24dd2ee388a17b259f398bffb9e5c3ce62923c0512e0df2d077d4bc7";

const SUPER_PASSCODE_SALT = "toeic-super-v4:";
const SUPER_ADMIN_PASSCODE_SHA256 = "214715f273f4f9bb144aa93c6f44cfe9e2b8fc9b97f550d9a8c732b1e09ac71d";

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

function isSuperAdminPasscode(candidate) {
  const val = String(candidate || "").trim();
  if (!val) return false;
  const customSuper = PropertiesService.getScriptProperties().getProperty("SUPER_ADMIN_PASSCODE");
  if (customSuper) {
    return val === String(customSuper).trim();
  }
  return sha256Hex(SUPER_PASSCODE_SALT + val) === SUPER_ADMIN_PASSCODE_SHA256;
}

function isValidAdminPasscode(candidate) {
  const val = String(candidate || "").trim();
  if (!val) return false;
  if (isSuperAdminPasscode(val)) return true;
  const customProp = PropertiesService.getScriptProperties().getProperty("ADMIN_PASSCODE");
  if (customProp) {
    return val === String(customProp).trim();
  }
  return sha256Hex(PASSCODE_SALT + val) === DEFAULT_PASSCODE_SHA256;
}

function isProtectedConfigKey_(key) {
  const k = String(key || "");
  return k.indexOf(EMAIL_CFG_PREFIX) === 0 || k === HUB_CATALOG_CFG_KEY;
}

function escapeHtmlServer_(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatDurationVn_(sec) {
  const n = Math.max(0, Math.round(Number(sec || 0)));
  if (!n) return "—";
  const hrs = Math.floor(n / 3600);
  const mins = Math.floor((n % 3600) / 60);
  const secs = n % 60;
  const parts = [];
  if (hrs > 0) parts.push(hrs + " giờ");
  if (mins > 0 || hrs > 0) parts.push((hrs > 0 && mins < 10 ? "0" + mins : mins) + " phút");
  parts.push(((mins > 0 || hrs > 0) && secs < 10 ? "0" + secs : secs) + " giây");
  return parts.join(" ");
}

function encodeQuestionDetails_(details) {
  if (!Array.isArray(details) || details.length === 0) return "";
  const compact = [];
  for (let i = 0; i < details.length; i++) {
    const it = details[i];
    if (!it || typeof it !== "object") continue;
    const qNum = Number(it.q);
    if (!Number.isFinite(qNum) || qNum <= 0) continue;
    const chosen = it.chosen ? String(it.chosen).trim().toUpperCase() : "";
    const correct = it.correct ? String(it.correct).trim().toUpperCase() : "";
    const ok = it.isCorrect ? 1 : 0;
    compact.push([Math.round(qNum), chosen, correct, ok]);
  }
  return compact.length ? JSON.stringify(compact) : "";
}

function parseQuestionDetailsCell_(raw) {
  if (!raw) return null;
  let parsed = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed || (trimmed[0] !== "[" && trimmed[0] !== "{")) return null;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      return null;
    }
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return null;
  const out = [];
  for (let i = 0; i < parsed.length; i++) {
    const entry = parsed[i];
    if (Array.isArray(entry)) {
      const qNum = Number(entry[0]);
      if (!Number.isFinite(qNum) || qNum <= 0) continue;
      const chosen = entry[1] ? String(entry[1]).trim().toUpperCase() : "";
      const correct = entry[2] ? String(entry[2]).trim().toUpperCase() : "";
      const ok = Number(entry[3]) === 1 ? 1 : 0;
      out.push([Math.round(qNum), chosen, correct, ok]);
    } else if (entry && typeof entry === "object") {
      const qNum = Number(entry.q);
      if (!Number.isFinite(qNum) || qNum <= 0) continue;
      const chosen = entry.chosen ? String(entry.chosen).trim().toUpperCase() : "";
      const correct = entry.correct ? String(entry.correct).trim().toUpperCase() : "";
      const ok = entry.isCorrect ? 1 : 0;
      out.push([Math.round(qNum), chosen, correct, ok]);
    }
  }
  return out.length ? out : null;
}

function getOrCreateSheet(sheetName, hasTestCol, hasDurationCol, hasDetailsCol) {
  const targetName = String(sheetName || DEFAULT_SHEET_NAME).trim() || DEFAULT_SHEET_NAME;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(targetName);
  if (!sheet) {
    sheet = ss.insertSheet(targetName);
  }
  if (sheet.getLastRow() === 0) {
    const header = ["ID", "Timestamp", "Name", "Score", "Total", "Percentage"];
    if (hasTestCol) header.push("Test");
    if (hasDurationCol) header.push("Duration");
    if (hasDetailsCol) header.push("Details");
    sheet.appendRow(header);
  }
  return sheet;
}

function getSheetColumnMap(sheet) {
  const map = { id: 0, timestamp: 1, name: 2, score: 3, total: 4, percentage: 5, test: -1, duration: -1, details: -1, maxCol: 6 };
  if (!sheet || sheet.getLastRow() === 0) return map;
  const lastCol = Math.max(1, sheet.getLastColumn());
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  map.maxCol = headers.length;
  for (let c = 0; c < headers.length; c++) {
    const h = String(headers[c] || "").trim().toLowerCase();
    if (h === "id") map.id = c;
    else if (h === "timestamp") map.timestamp = c;
    else if (h === "name") map.name = c;
    else if (h === "score") map.score = c;
    else if (h === "total") map.total = c;
    else if (h === "percentage") map.percentage = c;
    else if (h === "test") map.test = c;
    else if (h === "duration" || h === "thời lượng" || h === "thoi luong") map.duration = c;
    else if (h === "details" || h === "questiondetails" || h === "chi tiết câu" || h === "chi tiet cau") map.details = c;
  }
  return map;
}

function readSheetResults_(sheet) {
  if (!sheet || sheet.getLastRow() <= 1) return [];
  const colMap = getSheetColumnMap(sheet);
  const rows = sheet.getDataRange().getValues();
  const sheetTitle = sheet.getName();
  const results = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const nameVal = r[colMap.name];
    if (!nameVal) continue;
    const item = {
      id: String(r[colMap.id] || ""),
      timestamp: normalizeTimestamp(r[colMap.timestamp]),
      name: String(nameVal),
      score: Number(r[colMap.score] || 0),
      total: Number(r[colMap.total] || 0),
      percentage: Number(r[colMap.percentage] || 0),
      sheet: sheetTitle,
      source: "Cloud"
    };
    if (colMap.test !== -1 && r[colMap.test]) {
      item.testTitle = String(r[colMap.test]);
    }
    if (colMap.duration !== -1 && r[colMap.duration]) {
      item.durationFormatted = String(r[colMap.duration]);
    }
    if (colMap.details !== -1 && r[colMap.details]) {
      const parsedDetails = parseQuestionDetailsCell_(r[colMap.details]);
      if (parsedDetails) item.qd = parsedDetails;
    }
    results.push(item);
  }
  return results.reverse();
}

function ensureColumn_(sheet, headerName) {
  const lastCol = Math.max(1, sheet.getLastColumn());
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  const targetLower = headerName.toLowerCase();
  for (let c = 0; c < headers.length; c++) {
    const h = String(headers[c] || "").trim().toLowerCase();
    if (
      h === targetLower ||
      (targetLower === "duration" && (h === "thời lượng" || h === "thoi luong")) ||
      (targetLower === "details" && (h === "questiondetails" || h === "chi tiết câu" || h === "chi tiet cau"))
    ) {
      return c;
    }
  }
  const newColIdx = headers.length;
  sheet.getRange(1, newColIdx + 1).setValue(headerName).setFontWeight("bold");
  return newColIdx;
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

function readAllConfigMap_() {
  const sheet = getConfigSheet();
  const rows = sheet.getDataRange().getValues();
  const out = {};
  for (let i = 1; i < rows.length; i++) {
    const k = String(rows[i][0] || "");
    if (!k) continue;
    try {
      out[k] = JSON.parse(rows[i][1]);
    } catch (err) {
      out[k] = rows[i][1];
    }
  }
  return out;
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

function normalizeTimestamp(ts) {
  if (ts instanceof Date) {
    return ts.toISOString();
  }
  return String(ts || "");
}

function getDefaultAdminEmail_() {
  try {
    const eff = Session.getEffectiveUser().getEmail();
    if (eff) return String(eff).trim();
  } catch (e) {}
  try {
    const owner = SpreadsheetApp.getActiveSpreadsheet().getOwner();
    if (owner && owner.getEmail()) return String(owner.getEmail()).trim();
  } catch (e2) {}
  return "";
}

function resolveEmailConfigFromMap_(sheetName, cfgMap, ownerEmailOverride) {
  const key = EMAIL_CFG_PREFIX + sheetName;
  const saved = cfgMap ? cfgMap[key] : readConfigValue(key);
  const enabled = (saved && typeof saved.enabled === "boolean") ? saved.enabled : true;
  const recipient = (saved && typeof saved.recipient === "string") ? saved.recipient.trim() : "";
  const ownerEmail = ownerEmailOverride !== undefined ? ownerEmailOverride : getDefaultAdminEmail_();
  const effectiveRecipient = recipient || ownerEmail;
  return {
    enabled: enabled,
    recipient: recipient,
    ownerEmail: ownerEmail,
    effectiveRecipient: effectiveRecipient
  };
}

function resolveEmailConfig_(sheetName) {
  return resolveEmailConfigFromMap_(sheetName, null, undefined);
}

function buildHubOverviewPayload_(appsInput) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cfgMap = readAllConfigMap_();
  const ownerEmail = getDefaultAdminEmail_();
  const customCatalog = Array.isArray(cfgMap[HUB_CATALOG_CFG_KEY]) ? cfgMap[HUB_CATALOG_CFG_KEY] : [];

  const requestedSheets = {};
  const requestedConfigKeys = {};
  const list = Array.isArray(appsInput) ? appsInput : [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i] || {};
    if (a.sheet) requestedSheets[String(a.sheet).trim()] = true;
    if (a.configKey) requestedConfigKeys[String(a.configKey).trim()] = true;
  }
  for (let j = 0; j < customCatalog.length; j++) {
    const c = customCatalog[j] || {};
    if (c.sheetName) requestedSheets[String(c.sheetName).trim()] = true;
    if (c.configKey) requestedConfigKeys[String(c.configKey).trim()] = true;
  }

  const allSheets = ss.getSheets();
  const sheetMetaByName = {};
  for (let s = 0; s < allSheets.length; s++) {
    const sh = allSheets[s];
    const nm = sh.getName();
    if (nm === CONFIG_SHEET_NAME) continue;
    sheetMetaByName[nm] = {
      sheetId: sh.getSheetId(),
      rowCount: Math.max(0, sh.getLastRow() - 1),
      sheetRef: sh
    };
  }

  const sheetsData = {};
  const sheetNamesToRead = Object.keys(requestedSheets);
  if (sheetNamesToRead.length === 0) {
    for (const nm in sheetMetaByName) {
      if (nm !== "Results") sheetNamesToRead.push(nm);
    }
  }

  for (let k = 0; k < sheetNamesToRead.length; k++) {
    const sName = sheetNamesToRead[k];
    if (!sName || sName === CONFIG_SHEET_NAME) continue;
    const meta = sheetMetaByName[sName];
    const results = meta ? readSheetResults_(meta.sheetRef) : [];
    sheetsData[sName] = {
      exists: Boolean(meta),
      sheetId: meta ? meta.sheetId : null,
      emailConfig: resolveEmailConfigFromMap_(sName, cfgMap, ownerEmail),
      results: results
    };
  }

  const unlockedConfigs = {};
  for (const ck in requestedConfigKeys) {
    if (!ck || isProtectedConfigKey_(ck)) continue;
    unlockedConfigs[ck] = Array.isArray(cfgMap[ck]) ? cfgMap[ck] : null;
  }

  const availableTabs = [];
  for (const tabName in sheetMetaByName) {
    availableTabs.push({
      title: tabName,
      sheetId: sheetMetaByName[tabName].sheetId,
      rowCount: sheetMetaByName[tabName].rowCount
    });
  }

  return {
    status: "ok",
    version: BACKEND_VERSION,
    superAdmin: true,
    multiTab: true,
    configSupported: true,
    emailNotifySupported: true,
    questionStatsSupported: true,
    ownerEmail: ownerEmail,
    spreadsheetId: ss.getId(),
    customCatalog: customCatalog,
    unlockedConfigs: unlockedConfigs,
    sheetsData: sheetsData,
    availableTabs: availableTabs
  };
}

function buildSubmissionEmail_(data, sheetName) {
  const name = String(data.name || "Học viên");
  const examTitle = String(data.examLabel || data.testTitle || sheetName);
  const score = Number(data.score || 0);
  const total = Number(data.total || 0);
  const wrongCount = Math.max(0, total - score);
  const percentage = data.percentage != null ? Number(data.percentage) : (total ? Math.round((score / total) * 100) : 0);
  const durationText = String(data.durationFormatted || "").trim() || formatDurationVn_(data.durationSeconds);

  let submittedTimeVN = "";
  try {
    const dt = data.timestamp ? new Date(data.timestamp) : new Date();
    submittedTimeVN = Utilities.formatDate(dt, "Asia/Ho_Chi_Minh", "HH:mm:ss dd/MM/yyyy");
  } catch (e) {
    submittedTimeVN = String(data.timestamp || new Date().toISOString());
  }

  const subParts = [];
  if (data.part1 != null && data.part2 != null) {
    subParts.push("Part 1: " + data.part1 + "/6 | Part 2: " + data.part2 + "/25");
  }
  if (data.part3 != null && data.part4 != null) {
    subParts.push("Part 3: " + data.part3 + "/39 | Part 4: " + data.part4 + "/30");
  }

  const details = Array.isArray(data.questionDetails) ? data.questionDetails : [];
  const rightList = [];
  const wrongList = [];
  const rowsHtml = [];
  const textLines = [];

  for (let i = 0; i < details.length; i++) {
    const item = details[i];
    const qNum = item.q != null ? item.q : (i + 1);
    const chosen = item.chosen ? String(item.chosen) : "Chưa chọn";
    const correct = item.correct ? String(item.correct) : "—";
    const ok = Boolean(item.isCorrect);

    if (ok) {
      rightList.push(String(qNum));
    } else {
      wrongList.push("Câu " + qNum + " (" + chosen + " → " + correct + ")");
    }

    const rowBg = ok ? "#f0fdf4" : "#fef2f2";
    const statusText = ok ? "✓ Đúng" : "✗ Sai";
    const statusColor = ok ? "#15803d" : "#b91c1c";

    rowsHtml.push(
      '<tr style="background:' + rowBg + ';">' +
        '<td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;font-weight:700;">Câu ' + escapeHtmlServer_(qNum) + '</td>' +
        '<td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;font-weight:700;color:' + statusColor + ';">' + statusText + '</td>' +
        '<td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;">' + escapeHtmlServer_(chosen) + '</td>' +
        '<td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;font-weight:700;">' + escapeHtmlServer_(correct) + '</td>' +
      '</tr>'
    );
    textLines.push("  - Câu " + qNum + ": " + statusText + " | Chọn: " + chosen + " | Đáp án: " + correct);
  }

  const subject = "[TOEIC] Bài nộp mới: " + name + " (" + score + "/" + total + " - " + percentage + "%) — " + examTitle;

  const subPartsHtml = subParts.length
    ? '<p style="margin:6px 0 0;font-size:13px;color:#1e40af;font-weight:700;">' + escapeHtmlServer_(subParts.join(" • ")) + '</p>'
    : "";

  const detailsBlockHtml = details.length
    ? '<div style="margin-top:18px;">' +
        '<h3 style="margin:0 0 8px;font-size:15px;color:#0f172a;">Chi tiết Đúng / Sai từng câu (' + details.length + ' câu)</h3>' +
        '<p style="margin:0 0 10px;font-size:13px;color:#334155;">' +
          '<strong>Câu đúng (' + rightList.length + '):</strong> ' + (rightList.length ? escapeHtmlServer_(rightList.join(", ")) : "Không có") + '<br/>' +
          '<strong>Câu sai / bỏ trống (' + wrongList.length + '):</strong> ' + (wrongList.length ? escapeHtmlServer_(wrongList.join(", ")) : "Không có") +
        '</p>' +
        '<table style="width:100%;border-collapse:collapse;font-size:13px;border:1px solid #cbd5e1;">' +
          '<thead>' +
            '<tr style="background:#eff6ff;color:#1e3a8a;text-align:left;">' +
              '<th style="padding:8px 10px;border-bottom:1px solid #cbd5e1;">Câu</th>' +
              '<th style="padding:8px 10px;border-bottom:1px solid #cbd5e1;">Kết quả</th>' +
              '<th style="padding:8px 10px;border-bottom:1px solid #cbd5e1;">Học viên chọn</th>' +
              '<th style="padding:8px 10px;border-bottom:1px solid #cbd5e1;">Đáp án đúng</th>' +
            '</tr>' +
          '</thead>' +
          '<tbody>' + rowsHtml.join("") + '</tbody>' +
        '</table>' +
      '</div>'
    : '<p style="margin-top:14px;color:#64748b;font-size:13px;">(Không có dữ liệu chi tiết từng câu)</p>';

  const htmlBody =
    '<div style="font-family:Segoe UI,Arial,sans-serif;max-width:680px;margin:0 auto;background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;border-radius:12px;overflow:hidden;">' +
      '<div style="background:#1e3a8a;color:#ffffff;padding:18px 22px;">' +
        '<div style="font-size:12px;letter-spacing:0.06em;opacity:0.85;font-weight:700;">THÔNG BÁO BÀI NỘP TOEIC</div>' +
        '<h2 style="margin:4px 0 0;font-size:19px;">' + escapeHtmlServer_(examTitle) + '</h2>' +
      '</div>' +
      '<div style="padding:20px 22px;">' +
        '<table style="width:100%;border-collapse:collapse;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:14px;">' +
          '<tr><td style="padding:9px 14px;border-bottom:1px solid #e2e8f0;width:42%;color:#475569;"><strong>Họ và tên học viên</strong></td><td style="padding:9px 14px;border-bottom:1px solid #e2e8f0;font-weight:800;font-size:15px;">' + escapeHtmlServer_(name) + '</td></tr>' +
          '<tr><td style="padding:9px 14px;border-bottom:1px solid #e2e8f0;color:#475569;"><strong>Tổng điểm</strong></td><td style="padding:9px 14px;border-bottom:1px solid #e2e8f0;"><strong style="color:#1d4ed8;font-size:16px;">' + score + ' / ' + total + ' (' + percentage + '%)</strong> — Đúng ' + score + ', Sai ' + wrongCount + subPartsHtml + '</td></tr>' +
          '<tr><td style="padding:9px 14px;border-bottom:1px solid #e2e8f0;color:#475569;"><strong>Tổng thời lượng làm bài</strong></td><td style="padding:9px 14px;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0f172a;">⏱ ' + escapeHtmlServer_(durationText) + '</td></tr>' +
          '<tr><td style="padding:9px 14px;border-bottom:1px solid #e2e8f0;color:#475569;"><strong>Thời gian nộp</strong></td><td style="padding:9px 14px;border-bottom:1px solid #e2e8f0;">' + escapeHtmlServer_(submittedTimeVN) + '</td></tr>' +
          '<tr><td style="padding:9px 14px;color:#475569;"><strong>Tab Google Sheet</strong></td><td style="padding:9px 14px;"><code>' + escapeHtmlServer_(sheetName) + '</code></td></tr>' +
        '</table>' +
        detailsBlockHtml +
      '</div>' +
    '</div>';

  const plainBody = [
    "THONG BAO BAI NOP TOEIC: " + examTitle,
    "Ho ten hoc vien: " + name,
    "Tong diem: " + score + "/" + total + " (" + percentage + "%) - Dung: " + score + ", Sai: " + wrongCount,
    subParts.length ? "Chi tiet phan: " + subParts.join(" | ") : "",
    "Tong thoi luong lam bai: " + durationText,
    "Thoi gian nop: " + submittedTimeVN,
    "Tab Google Sheet: " + sheetName,
    "",
    "CHI TIET DUNG / SAI TUNG CAU:",
    textLines.join("\\n")
  ].filter(Boolean).join("\\n");

  return { subject: subject, htmlBody: htmlBody, plainBody: plainBody };
}

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action) : "";
  if (action === "getConfig") {
    const key = (e && e.parameter && e.parameter.key) ? String(e.parameter.key) : "";
    if (isProtectedConfigKey_(key)) {
      return jsonResponse({ status: "unauthorized", message: "Protected config key" });
    }
    const val = readConfigValue(key);
    return jsonResponse({
      status: "ok",
      version: BACKEND_VERSION,
      multiTab: true,
      configSupported: true,
      emailNotifySupported: true,
      questionStatsSupported: true,
      key: key,
      value: val
    });
  }

  const providedPass = (e && e.parameter && e.parameter.passcode) ? e.parameter.passcode : "";
  if (action === "hubOverview") {
    if (!isSuperAdminPasscode(providedPass)) {
      return jsonResponse({ status: "unauthorized", message: "Super Admin passcode required" });
    }
    return jsonResponse(buildHubOverviewPayload_([]));
  }

  const requireSuper = (e && e.parameter && e.parameter.requireSuper === "1");
  if (requireSuper ? !isSuperAdminPasscode(providedPass) : !isValidAdminPasscode(providedPass)) {
    return jsonResponse({ status: "unauthorized", message: "Invalid passcode" });
  }

  const requestedSheet = (e && e.parameter && e.parameter.sheet) ? String(e.parameter.sheet).trim() : DEFAULT_SHEET_NAME;
  if (requestedSheet === CONFIG_SHEET_NAME) {
    return jsonResponse({ status: "error", message: "Reserved sheet name" });
  }

  const sheet = getOrCreateSheet(requestedSheet, false, false);
  const results = readSheetResults_(sheet);

  return jsonResponse({
    status: "ok",
    version: BACKEND_VERSION,
    superAdmin: isSuperAdminPasscode(providedPass),
    multiTab: true,
    configSupported: true,
    emailNotifySupported: true,
    questionStatsSupported: true,
    emailConfig: resolveEmailConfig_(sheet.getName()),
    sheet: sheet.getName(),
    results: results
  });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const data = JSON.parse(e.postData.contents);
    const targetSheet = String(data.sheet || (e && e.parameter && e.parameter.sheet) || DEFAULT_SHEET_NAME).trim() || DEFAULT_SHEET_NAME;

    if (data.action === "hubOverview") {
      if (!isSuperAdminPasscode(data.passcode)) {
        return jsonResponse({ status: "unauthorized", message: "Super Admin passcode required" });
      }
      return jsonResponse(buildHubOverviewPayload_(data.apps));
    }

    if (data.action === "saveHubCatalog") {
      if (!isSuperAdminPasscode(data.passcode)) {
        return jsonResponse({ status: "unauthorized", message: "Super Admin passcode required" });
      }
      const catalogList = Array.isArray(data.catalog) ? data.catalog : [];
      writeConfigValue(HUB_CATALOG_CFG_KEY, catalogList);
      return jsonResponse({
        status: "ok",
        version: BACKEND_VERSION,
        superAdmin: true,
        customCatalog: catalogList
      });
    }

    if (data.action === "setBatchEmailConfig") {
      if (!isSuperAdminPasscode(data.passcode)) {
        return jsonResponse({ status: "unauthorized", message: "Super Admin passcode required" });
      }
      const recipientStr = String(data.recipient || "").trim();
      if (recipientStr && recipientStr.indexOf("@") === -1) {
        return jsonResponse({ status: "error", message: "Địa chỉ email không hợp lệ." });
      }
      const sheetsList = Array.isArray(data.sheets) ? data.sheets : [];
      const updated = {};
      for (let i = 0; i < sheetsList.length; i++) {
        const sName = String(sheetsList[i] || "").trim();
        if (!sName || sName === CONFIG_SHEET_NAME) continue;
        const prev = readConfigValue(EMAIL_CFG_PREFIX + sName);
        const nextRecipient = data.keepExistingRecipient
          ? ((prev && typeof prev.recipient === "string") ? prev.recipient : "")
          : recipientStr;
        writeConfigValue(EMAIL_CFG_PREFIX + sName, {
          enabled: Boolean(data.enabled),
          recipient: nextRecipient
        });
        updated[sName] = resolveEmailConfig_(sName);
      }
      return jsonResponse({
        status: "ok",
        version: BACKEND_VERSION,
        superAdmin: true,
        emailNotifySupported: true,
        updatedConfigs: updated
      });
    }

    if (data.action === "setConfig") {
      if (!isValidAdminPasscode(data.passcode)) {
        return jsonResponse({ status: "unauthorized", message: "Invalid passcode" });
      }
      const cfgKey = String(data.key || "");
      if (cfgKey.indexOf(EMAIL_CFG_PREFIX) === 0) {
        return jsonResponse({ status: "error", message: "Use setEmailConfig" });
      }
      if (cfgKey === HUB_CATALOG_CFG_KEY && !isSuperAdminPasscode(data.passcode)) {
        return jsonResponse({ status: "unauthorized", message: "Super Admin passcode required" });
      }
      writeConfigValue(cfgKey, data.value);
      return jsonResponse({
        status: "ok",
        version: BACKEND_VERSION,
        multiTab: true,
        configSupported: true,
        emailNotifySupported: true,
        questionStatsSupported: true,
        key: cfgKey,
        value: data.value
      });
    }

    if (data.action === "setEmailConfig") {
      if (!isValidAdminPasscode(data.passcode)) {
        return jsonResponse({ status: "unauthorized", message: "Invalid passcode" });
      }
      const recipientStr = String(data.recipient || "").trim();
      if (recipientStr && recipientStr.indexOf("@") === -1) {
        return jsonResponse({ status: "error", message: "Địa chỉ email không hợp lệ." });
      }
      writeConfigValue(EMAIL_CFG_PREFIX + targetSheet, {
        enabled: Boolean(data.enabled),
        recipient: recipientStr
      });
      return jsonResponse({
        status: "ok",
        version: BACKEND_VERSION,
        multiTab: true,
        configSupported: true,
        emailNotifySupported: true,
        questionStatsSupported: true,
        emailConfig: resolveEmailConfig_(targetSheet)
      });
    }

    if (data.action === "testEmail") {
      if (!isValidAdminPasscode(data.passcode)) {
        return jsonResponse({ status: "unauthorized", message: "Invalid passcode" });
      }
      const cfg = resolveEmailConfig_(targetSheet);
      const dest = String(data.recipient || "").trim() || cfg.effectiveRecipient;
      if (!dest) {
        return jsonResponse({ status: "error", message: "Chưa có địa chỉ email người nhận." });
      }
      MailApp.sendEmail({
        to: dest,
        subject: "[TOEIC] Email kiểm tra thông báo nộp bài — " + targetSheet,
        body: "Hệ thống thông báo bài nộp TOEIC cho tab \\"" + targetSheet + "\\" đã được kết nối thành công.\\nNgười nhận: " + dest
      });
      return jsonResponse({ status: "ok", version: BACKEND_VERSION, sentTo: dest, emailNotifySupported: true, questionStatsSupported: true });
    }

    if (targetSheet === CONFIG_SHEET_NAME) {
      return jsonResponse({ status: "error", message: "Reserved sheet name" });
    }

    const wantsTestCol = Boolean(data.testTitle);
    const hasDuration = Boolean(data.durationFormatted || Number(data.durationSeconds || 0) > 0);
    const encodedDetails = encodeQuestionDetails_(data.questionDetails);
    const hasDetails = Boolean(encodedDetails);
    const sheet = getOrCreateSheet(targetSheet, wantsTestCol, hasDuration, hasDetails);
    if (wantsTestCol) ensureColumn_(sheet, "Test");
    if (hasDuration) ensureColumn_(sheet, "Duration");
    if (hasDetails) ensureColumn_(sheet, "Details");

    const colMap = getSheetColumnMap(sheet);
    const rowArr = [];
    for (let c = 0; c < colMap.maxCol; c++) rowArr.push("");

    rowArr[colMap.id] = data.id || Utilities.getUuid();
    rowArr[colMap.timestamp] = data.timestamp || new Date().toISOString();
    rowArr[colMap.name] = data.name || "Unknown";
    rowArr[colMap.score] = Number(data.score || 0);
    rowArr[colMap.total] = Number(data.total || 0);
    rowArr[colMap.percentage] = Number(data.percentage || 0);
    if (colMap.test !== -1) rowArr[colMap.test] = data.testTitle || "Test 1";
    if (colMap.duration !== -1) {
      rowArr[colMap.duration] = String(data.durationFormatted || formatDurationVn_(data.durationSeconds));
    }
    if (colMap.details !== -1 && encodedDetails) {
      rowArr[colMap.details] = encodedDetails;
    }

    sheet.appendRow(rowArr);

    let emailSent = false;
    let emailError = "";
    const emailCfg = resolveEmailConfig_(sheet.getName());
    if (emailCfg.enabled && emailCfg.effectiveRecipient) {
      try {
        const mail = buildSubmissionEmail_(data, sheet.getName());
        MailApp.sendEmail({
          to: emailCfg.effectiveRecipient,
          subject: mail.subject,
          body: mail.plainBody,
          htmlBody: mail.htmlBody
        });
        emailSent = true;
      } catch (mailErr) {
        emailError = mailErr && mailErr.message ? mailErr.message : String(mailErr);
      }
    }

    return jsonResponse({
      status: "ok",
      version: BACKEND_VERSION,
      multiTab: true,
      configSupported: true,
      emailNotifySupported: true,
      questionStatsSupported: true,
      emailSent: emailSent,
      emailError: emailError,
      sheet: sheet.getName()
    });
  } catch (err) {
    return jsonResponse({ status: "error", message: err.message });
  } finally {
    lock.releaseLock();
  }
}
`;
  const CFG = window.APP_CONFIG || {};
  const SHEET_NAME = CFG.SHEET_NAME || document.title || "TOEIC_Test";
  const STORAGE_KEY_TIMERS = `toeic_hidden_timers_v1_${String(SHEET_NAME).replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  const STORAGE_KEY_EMAIL_CACHE = `toeic_email_cfg_cache_v1_${String(SHEET_NAME).replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  const STORAGE_KEY_AUDIO_CACHE = `toeic_audio_links_cache_v1_${String(SHEET_NAME).replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  const AUDIO_CONFIG_KEY = `audio_links::${SHEET_NAME}`;
  const GRADING_CONFIG_KEY = CFG.GRADING_CONFIG_KEY || "";
  const DEFAULT_GRADING_MODE = CFG.DEFAULT_GRADING_MODE || "show_answers";
  const VALID_GRADING_MODES = new Set(["show_answers", "right_wrong_only", "score_only"]);
  const STORAGE_KEY_GRADING_CACHE = `toeic_ef_grading_cache_v1_${String(SHEET_NAME).replace(/[^a-zA-Z0-9_-]/g, "_")}`;

  // Admin passcode is strictly kept in private closure memory during active unlocked session and wiped on lock
  let activePasscode = "";
  let emailNotifySupported = true;
  let questionStatsSupported = true;
  let cachedCloudResults = [];
  let wrongStatsFilterState = {
    test: "ALL",
    minAttempts: 1,
    limit: "top10",
    sort: "rate_desc",
    collapsed: false
  };
  let emailConfigState = loadCachedEmailConfig();
  let audioLinksState = loadCachedAudioLinks();
  let lastAudioFetchAt = 0;
  let gradingModesState = loadCachedGradingModes();
  const gradingListeners = [];
  let timerState = loadTimerState();
  let activeStartHandler = null;

  function loadTimerState() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY_TIMERS) || "{}");
      if (raw && typeof raw === "object") {
        return {
          student: String(raw.student || ""),
          startedAtByKey: (raw.startedAtByKey && typeof raw.startedAtByKey === "object") ? raw.startedAtByKey : {}
        };
      }
    } catch {
      // Ignore
    }
    return { student: "", startedAtByKey: {} };
  }

  function saveTimerState() {
    try {
      localStorage.setItem(STORAGE_KEY_TIMERS, JSON.stringify(timerState));
    } catch {
      // Ignore quota
    }
  }

  function loadCachedEmailConfig() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY_EMAIL_CACHE) || "null");
      if (raw && typeof raw === "object") {
        return {
          enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
          recipient: String(raw.recipient || ""),
          ownerEmail: String(raw.ownerEmail || "")
        };
      }
    } catch {
      // Ignore
    }
    return { enabled: true, recipient: "", ownerEmail: "" };
  }

  function saveCachedEmailConfig() {
    try {
      localStorage.setItem(STORAGE_KEY_EMAIL_CACHE, JSON.stringify(emailConfigState));
    } catch {
      // Ignore
    }
  }

  function formatDuration(totalSeconds) {
    const n = Math.max(0, Math.round(Number(totalSeconds || 0)));
    if (!n) return "—";
    const hrs = Math.floor(n / 3600);
    const mins = Math.floor((n % 3600) / 60);
    const secs = n % 60;
    const parts = [];
    if (hrs > 0) parts.push(`${hrs} giờ`);
    if (mins > 0 || hrs > 0) parts.push(`${hrs > 0 && mins < 10 ? "0" + mins : mins} phút`);
    parts.push(`${(mins > 0 || hrs > 0) && secs < 10 ? "0" + secs : secs} giây`);
    return parts.join(" ");
  }

  function formatDurationCompact(totalSeconds) {
    const n = Math.max(0, Math.round(Number(totalSeconds || 0)));
    if (!n) return "—";
    const hrs = Math.floor(n / 3600);
    const mins = Math.floor((n % 3600) / 60);
    const secs = n % 60;
    if (hrs > 0) return `${hrs}h${String(mins).padStart(2, "0")}p${String(secs).padStart(2, "0")}s`;
    if (mins > 0) return `${mins}p${String(secs).padStart(2, "0")}s`;
    return `${secs}s`;
  }

  // ---------- Hidden Timer Management ----------
  function ensureStudent(name) {
    const norm = String(name || "").trim().toLowerCase();
    if (norm && timerState.student !== norm) {
      timerState = { student: norm, startedAtByKey: {} };
      saveTimerState();
    }
  }

  function isStarted(scopeKey) {
    const ts = timerState.startedAtByKey[scopeKey];
    return typeof ts === "number" && ts > 0;
  }

  function startTimer(scopeKey) {
    const now = Date.now();
    timerState.startedAtByKey[scopeKey] = now;
    saveTimerState();
    return now;
  }

  function getElapsedSeconds(scopeKey) {
    const ts = timerState.startedAtByKey[scopeKey];
    if (typeof ts !== "number" || ts <= 0) return 0;
    return Math.max(1, Math.round((Date.now() - ts) / 1000));
  }

  function clearTimer(scopeKey) {
    delete timerState.startedAtByKey[scopeKey];
    saveTimerState();
  }

  function clearAllTimers() {
    timerState.startedAtByKey = {};
    saveTimerState();
  }

  // ---------- Start Gate UI ----------
  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function syncStartGate(opts) {
    const testTab = document.getElementById("testTab");
    const gate = document.getElementById("testStartGate");
    if (!testTab || !gate) return;

    const alreadyActiveOrDone = Boolean(opts && opts.isActiveOrDone);
    if (alreadyActiveOrDone) {
      testTab.classList.remove("awaiting-start");
      gate.classList.add("hidden");
      activeStartHandler = null;
      if (isListeningApp()) renderStudentAudioBanner();
      return;
    }

    const badge = (opts && opts.badge) || "SẴN SÀNG LÀM BÀI";
    const title = (opts && opts.title) || "Sẵn sàng bắt đầu làm bài";
    const subtitle =
      (opts && opts.subtitle) ||
      "Nhấn nút bên dưới để mở đề và bắt đầu làm bài. Hệ thống sẽ ghi nhận thời lượng làm bài của bạn khi nộp.";
    const chips = Array.isArray(opts && opts.chips) ? opts.chips : [];
    const btnText = (opts && opts.buttonText) || "▶ Bắt đầu làm bài";

    const chipsHtml = chips
      .map((c) => `<span class="start-gate-chip">${escapeHtml(c)}</span>`)
      .join("");

    gate.innerHTML = `
      <div class="start-gate-card">
        <div class="start-gate-badge">${escapeHtml(badge)}</div>
        <h2>${escapeHtml(title)}</h2>
        <p class="start-gate-sub">${escapeHtml(subtitle)}</p>
        ${chipsHtml ? `<div class="start-gate-meta">${chipsHtml}</div>` : ""}
        <button id="startTestBtn" type="button" class="start-gate-btn">${escapeHtml(btnText)}</button>
      </div>
    `;

    activeStartHandler = typeof (opts && opts.onStart) === "function" ? opts.onStart : null;
    const btn = document.getElementById("startTestBtn");
    if (btn) {
      btn.addEventListener("click", () => {
        if (activeStartHandler) activeStartHandler();
      });
    }

    gate.classList.remove("hidden");
    testTab.classList.add("awaiting-start");
    if (isListeningApp()) renderStudentAudioBanner();
  }

  // ---------- Question Breakdown Builder ----------
  function buildQuestionDetails(questionsOrNumbers, chosenMap, keyMapOrField) {
    if (!Array.isArray(questionsOrNumbers)) return [];
    return questionsOrNumbers.map((item, idx) => {
      let qNum;
      let correct = "";
      if (typeof item === "number" || typeof item === "string") {
        qNum = Number(item);
        correct = keyMapOrField ? String(keyMapOrField[String(qNum)] || keyMapOrField[qNum] || "") : "";
      } else {
        qNum = Number(item.number != null ? item.number : (item.id != null ? item.id : idx + 1));
        correct = item.a
          ? String(item.a)
          : keyMapOrField
            ? String(keyMapOrField[String(qNum)] || keyMapOrField[qNum] || "")
            : "";
      }
      const chosen = chosenMap && (chosenMap[qNum] || chosenMap[String(qNum)]) ? String(chosenMap[qNum] || chosenMap[String(qNum)]) : null;
      return {
        q: qNum,
        chosen,
        correct,
        isCorrect: Boolean(chosen && correct && chosen === correct)
      };
    });
  }

  // ---------- Admin Email Notification UI ----------
  function getAppsScriptUrl() {
    if (CFG.SYNC_URL_STORAGE_KEY) {
      const customVal = localStorage.getItem(CFG.SYNC_URL_STORAGE_KEY);
      if (customVal) return customVal;
    }
    const lsKeys = [
      "ybm2026_part12_apps_script_url",
      "ybm2026_part5_apps_script_url",
      "ybm2026_part6_apps_script_url",
      "ybm2026_part7_apps_script_url",
      "toeic_part6_practice_apps_script_url",
      "toeic_part7_apps_script_url",
      "toeic_part5_hk3_test1_apps_script_url",
      "ets2026_part5_apps_script_url",
      "toeic_part34_apps_script_url",
      "toeic_part12_apps_script_url",
      "toeic_part34_easyedu_no2_apps_script_url"
    ];
    for (const k of lsKeys) {
      const val = localStorage.getItem(k);
      if (val) return val;
    }
    return CFG.APPS_SCRIPT_URL || "";
  }

  function ensureSlotWrappers() {
    const slot = document.getElementById("adminEmailNotifySlot");
    if (!slot) return { emailWrap: null, audioWrap: null };
    let emailWrap = document.getElementById("efEmailSlotWrap");
    let audioWrap = document.getElementById("efAudioSlotWrap");
    if (!emailWrap || !audioWrap) {
      slot.innerHTML = `<div id="efEmailSlotWrap"></div><div id="efAudioSlotWrap"></div>`;
      emailWrap = document.getElementById("efEmailSlotWrap");
      audioWrap = document.getElementById("efAudioSlotWrap");
    }
    return { emailWrap, audioWrap };
  }

  function isListeningApp() {
    const qEnd = Number(CFG.QUESTION_END || 0);
    if (qEnd > 0 && qEnd <= 100) return true;
    if (Array.isArray(window.TEST_PARTS) && window.TEST_PARTS.some((p) => /^part[1234]$/i.test(String(p.id || "")))) {
      return true;
    }
    if (
      Array.isArray(window.ALL_TESTS) &&
      window.ALL_TESTS[0] &&
      Array.isArray(window.ALL_TESTS[0].parts) &&
      window.ALL_TESTS[0].parts.some((p) => /^part[1234]$/i.test(String(p.id || "")))
    ) {
      return true;
    }
    return false;
  }

  function getAudioTestEntries() {
    if (Array.isArray(window.ALL_TESTS) && window.ALL_TESTS.length > 0) {
      return window.ALL_TESTS.map((t) => ({ id: t.id, label: t.adminTitle || t.title }));
    }
    return [{ id: "default", label: CFG.TEST_TITLE || CFG.APP_TITLE || document.title || "Bài thi Listening" }];
  }

  function normalizeAudioUrl(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return "";
    if (/^(javascript|data|vbscript|file):/i.test(trimmed)) return "";
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && trimmed.includes(".")) {
      return `https://${trimmed}`;
    }
    return "";
  }

  function isDirectAudioUrl(url) {
    return /\.(mp3|wav|m4a|ogg|aac|opus)(\?.*|#.*)?$/i.test(String(url || ""));
  }

  function getCurrentAudioTestEntry() {
    if (Array.isArray(window.ALL_TESTS) && window.ALL_TESTS.length > 0) {
      const activeChip = document.querySelector("#testSelectorBar .test-chip.active");
      if (activeChip && activeChip.id) {
        const m = activeChip.id.match(/^select-(.+)$/);
        if (m) {
          const found = window.ALL_TESTS.find((t) => t.id === m[1]);
          if (found) return { id: found.id, label: found.title };
        }
      }
      const badgeEl = document.getElementById("activeTestBadge");
      const badgeText = badgeEl ? badgeEl.textContent.trim() : "";
      if (badgeText) {
        const foundByTitle = window.ALL_TESTS.find((t) => t.title === badgeText);
        if (foundByTitle) return { id: foundByTitle.id, label: foundByTitle.title };
      }
      return { id: window.ALL_TESTS[0].id, label: window.ALL_TESTS[0].title };
    }
    return { id: "default", label: CFG.TEST_TITLE || CFG.APP_TITLE || document.title || "Bài thi Listening" };
  }

  function ensureStudentAudioBannerEl() {
    let el = document.getElementById("studentAudioBanner");
    if (el) return el;
    const testTab = document.getElementById("testTab");
    if (!testTab) return null;
    el = document.createElement("div");
    el.id = "studentAudioBanner";
    el.className = "student-audio-banner hidden";
    const gate = document.getElementById("testStartGate");
    if (gate && gate.parentElement === testTab) {
      gate.insertAdjacentElement("afterend", el);
    } else {
      testTab.prepend(el);
    }
    return el;
  }

  function getAudioLinkForId(id) {
    const direct = audioLinksState[id];
    if (direct) return direct;
    if (id === "test1" && audioLinksState.default) return audioLinksState.default;
    return "";
  }

  function renderStudentAudioBanner() {
    if (!isListeningApp()) return;
    const bannerEl = ensureStudentAudioBannerEl();
    if (!bannerEl) return;

    const entry = getCurrentAudioTestEntry();
    const isMultiTest = Array.isArray(window.ALL_TESTS) && window.ALL_TESTS.length > 0;
    const safeUrl = normalizeAudioUrl(getAudioLinkForId(entry.id));

    if (!safeUrl) {
      bannerEl.innerHTML = "";
      bannerEl.classList.add("hidden");
      return;
    }

    const titleText = isMultiTest ? `🎧 File nghe — ${entry.label}` : "🎧 File nghe";
    const playerHtml = isDirectAudioUrl(safeUrl)
      ? `<audio class="student-audio-player" controls preload="none" src="${escapeHtml(safeUrl)}"></audio>`
      : "";

    bannerEl.innerHTML = `
      <div class="student-audio-main">
        <div class="student-audio-info">
          <div class="student-audio-title">${escapeHtml(titleText)}</div>
          <a class="student-audio-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(safeUrl)}">${escapeHtml(safeUrl)}</a>
        </div>
        <div class="student-audio-actions">
          <a class="btn btn-primary btn-sm student-audio-open-btn" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">▶ Mở file nghe</a>
          <button type="button" class="btn btn-outline btn-sm student-audio-copy-btn">📋 Copy link</button>
        </div>
      </div>
      ${playerHtml}
      <p class="student-audio-copy-feedback hidden"></p>
    `;
    bannerEl.classList.remove("hidden");

    const copyBtn = bannerEl.querySelector(".student-audio-copy-btn");
    const feedbackEl = bannerEl.querySelector(".student-audio-copy-feedback");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(safeUrl);
          const orig = copyBtn.textContent;
          copyBtn.textContent = "✓ Đã copy!";
          if (feedbackEl) {
            feedbackEl.textContent = "✓ Đã sao chép link file nghe!";
            feedbackEl.classList.remove("hidden");
          }
          setTimeout(() => {
            copyBtn.textContent = orig;
            if (feedbackEl) feedbackEl.classList.add("hidden");
          }, 1800);
        } catch {
          prompt("Sao chép link file nghe:", safeUrl);
        }
      });
    }
  }

  function loadCachedAudioLinks() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY_AUDIO_CACHE) || "null");
      if (raw && typeof raw === "object") return { ...raw };
    } catch {
      // Ignore
    }
    return {};
  }

  function saveCachedAudioLinks() {
    try {
      localStorage.setItem(STORAGE_KEY_AUDIO_CACHE, JSON.stringify(audioLinksState));
    } catch {
      // Ignore quota
    }
  }

  function loadCachedGradingModes() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY_GRADING_CACHE) || "null");
      if (raw && typeof raw === "object") return { ...raw };
    } catch {
      // Ignore
    }
    return {};
  }

  function saveCachedGradingModes() {
    try {
      localStorage.setItem(STORAGE_KEY_GRADING_CACHE, JSON.stringify(gradingModesState));
    } catch {
      // Ignore quota
    }
  }

  function getGradingMode(testId) {
    const id = String(testId || "default").trim() || "default";
    let mode = gradingModesState[id];
    if (!mode && id === "test1") mode = gradingModesState.default;
    if (!mode && id === "default") mode = gradingModesState.test1;
    if (VALID_GRADING_MODES.has(mode)) return mode;
    return VALID_GRADING_MODES.has(DEFAULT_GRADING_MODE) ? DEFAULT_GRADING_MODE : "show_answers";
  }

  function onGradingModesUpdated(cb) {
    if (typeof cb === "function") gradingListeners.push(cb);
  }

  async function loadCloudGradingModes() {
    if (!GRADING_CONFIG_KEY) return;
    const baseUrl = getAppsScriptUrl();
    if (!baseUrl) return;
    try {
      const sep = baseUrl.includes("?") ? "&" : "?";
      const res = await fetch(`${baseUrl}${sep}action=getConfig&key=${encodeURIComponent(GRADING_CONFIG_KEY)}&_t=${Date.now()}`);
      const data = await res.json().catch(() => null);
      if (data && data.status === "ok" && data.value && typeof data.value === "object") {
        gradingModesState = { ...data.value };
        saveCachedGradingModes();
        gradingListeners.forEach((cb) => {
          try {
            cb(gradingModesState);
          } catch {
            // Ignore listener errors
          }
        });
      }
    } catch {
      // Offline -> keep cached grading modes
    }
  }

  async function loadCloudAudioLinks() {
    if (!isListeningApp()) return;
    const baseUrl = getAppsScriptUrl();
    if (!baseUrl) return;
    lastAudioFetchAt = Date.now();
    try {
      const sep = baseUrl.includes("?") ? "&" : "?";
      const res = await fetch(`${baseUrl}${sep}action=getConfig&key=${encodeURIComponent(AUDIO_CONFIG_KEY)}&_t=${Date.now()}`);
      const data = await res.json().catch(() => null);
      if (data && data.status === "ok") {
        if (data.value && typeof data.value === "object") {
          audioLinksState = { ...data.value };
          saveCachedAudioLinks();
        }
        renderStudentAudioBanner();
        if (activePasscode) renderAdminAudioCard();
      }
    } catch {
      // Offline -> keep cached audio links
    }
  }

  async function saveAudioLinksToCloud(labelDesc) {
    saveCachedAudioLinks();
    renderStudentAudioBanner();
    const statusEl = document.getElementById("adminAudioStatusMsg");
    const baseUrl = getAppsScriptUrl();
    if (!baseUrl || !activePasscode) {
      if (statusEl) {
        statusEl.className = "admin-audio-status is-warn";
        statusEl.textContent = "Đã lưu tạm cục bộ (chưa kết nối được Google Sheets).";
      }
      return;
    }
    if (statusEl) {
      statusEl.className = "admin-audio-status";
      statusEl.textContent = `Đang lưu ${labelDesc || "link file nghe"} lên Google Sheets...`;
    }
    try {
      const res = await fetch(baseUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "setConfig",
          passcode: activePasscode,
          key: AUDIO_CONFIG_KEY,
          value: audioLinksState
        })
      });
      const data = await res.json().catch(() => null);
      if (data && data.status === "unauthorized") {
        const lockBtn = document.getElementById("lockAdminBtn");
        if (lockBtn) lockBtn.click();
        return;
      }
      if (data && data.status === "ok") {
        renderStudentAudioBanner();
        if (statusEl) {
          statusEl.className = "admin-audio-status is-ok";
          statusEl.textContent = `✓ Đã lưu & đồng bộ ${labelDesc || "link file nghe"} lên Google Sheets!`;
        }
      } else if (statusEl) {
        statusEl.className = "admin-audio-status is-warn";
        statusEl.textContent = "Đã lưu cục bộ (máy chủ chưa hỗ trợ đồng bộ cấu hình).";
      }
    } catch {
      if (statusEl) {
        statusEl.className = "admin-audio-status is-err";
        statusEl.textContent = "Lỗi kết nối Google Sheets khi lưu link file nghe.";
      }
    }
  }

  function renderAdminAudioCard() {
    if (!isListeningApp() || !activePasscode) return;
    const { audioWrap } = ensureSlotWrappers();
    if (!audioWrap) return;

    const entries = getAudioTestEntries();
    const rowsHtml = entries
      .map((ent) => {
        const val = getAudioLinkForId(ent.id);
        return `
          <div class="admin-audio-row" data-audio-row="${escapeHtml(ent.id)}">
            <span class="admin-audio-label">${escapeHtml(ent.label)}</span>
            <input
              type="url"
              class="admin-audio-input"
              data-audio-input="${escapeHtml(ent.id)}"
              value="${escapeHtml(val)}"
              placeholder="Dán link file nghe cho ${escapeHtml(ent.label)} (Google Drive / MP3 / ...)"
            />
            <div class="admin-audio-actions">
              <button type="button" class="btn btn-secondary btn-sm admin-audio-save-btn" data-audio-id="${escapeHtml(ent.id)}">💾 Lưu</button>
              <button type="button" class="btn btn-outline btn-sm admin-audio-copy-btn" data-audio-id="${escapeHtml(ent.id)}">📋 Copy link</button>
              <button type="button" class="btn btn-outline btn-sm admin-audio-open-btn" data-audio-id="${escapeHtml(ent.id)}" title="Mở link nghe ở tab mới">↗ Mở</button>
            </div>
          </div>
        `;
      })
      .join("");

    audioWrap.innerHTML = `
      <div id="adminAudioLinksCard" class="admin-audio-card">
        <div class="admin-audio-header">
          <div>
            <h3>🎧 Link File Nghe (Listening Audio Links)</h3>
            <p class="admin-email-desc">
              Lưu trữ và sao chép nhanh đường dẫn file nghe cho từng bài thi Listening (đồng bộ qua Google Sheets và tự động hiển thị trên giao diện làm bài của học viên).
            </p>
          </div>
          ${entries.length > 1 ? `<button id="adminAudioSaveAllBtn" type="button" class="btn btn-primary btn-sm">💾 Lưu tất cả link nghe</button>` : ""}
        </div>
        <div class="admin-audio-list">${rowsHtml}</div>
        <p id="adminAudioStatusMsg" class="admin-audio-status"></p>
      </div>
    `;

    const statusEl = document.getElementById("adminAudioStatusMsg");

    audioWrap.querySelectorAll(".admin-audio-save-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.audioId;
        const inp = audioWrap.querySelector(`.admin-audio-input[data-audio-input="${id}"]`);
        const ent = entries.find((e) => e.id === id);
        audioLinksState[id] = inp ? inp.value.trim() : "";
        if (id === "test1") delete audioLinksState.default;
        saveAudioLinksToCloud(ent ? ent.label : id);
      });
    });

    audioWrap.querySelectorAll(".admin-audio-copy-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.audioId;
        const inp = audioWrap.querySelector(`.admin-audio-input[data-audio-input="${id}"]`);
        const val = inp ? inp.value.trim() : "";
        if (!val) {
          if (statusEl) {
            statusEl.className = "admin-audio-status is-warn";
            statusEl.textContent = "Ô link file nghe đang trống. Hãy dán link trước khi copy.";
          }
          if (inp) inp.focus();
          return;
        }
        try {
          await navigator.clipboard.writeText(val);
          const orig = btn.textContent;
          btn.textContent = "✓ Đã copy!";
          setTimeout(() => {
            btn.textContent = orig;
          }, 1600);
          if (statusEl) {
            statusEl.className = "admin-audio-status is-ok";
            statusEl.textContent = `✓ Đã copy link file nghe: ${val}`;
          }
        } catch {
          prompt("Sao chép link file nghe:", val);
        }
      });
    });

    audioWrap.querySelectorAll(".admin-audio-open-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.audioId;
        const inp = audioWrap.querySelector(`.admin-audio-input[data-audio-input="${id}"]`);
        const val = normalizeAudioUrl(inp ? inp.value.trim() : "");
        if (!val) {
          if (statusEl) {
            statusEl.className = "admin-audio-status is-warn";
            statusEl.textContent = "Link file nghe chưa hợp lệ hoặc đang trống.";
          }
          return;
        }
        window.open(val, "_blank", "noopener,noreferrer");
      });
    });

    const saveAllBtn = document.getElementById("adminAudioSaveAllBtn");
    if (saveAllBtn) {
      saveAllBtn.addEventListener("click", () => {
        audioWrap.querySelectorAll(".admin-audio-input").forEach((inp) => {
          const id = inp.dataset.audioInput;
          if (id) {
            audioLinksState[id] = inp.value.trim();
            if (id === "test1") delete audioLinksState.default;
          }
        });
        saveAudioLinksToCloud("toàn bộ link file nghe");
      });
    }
  }

  function renderAdminEmailCard() {
    const { emailWrap } = ensureSlotWrappers();
    if (!emailWrap) return;

    const isOn = Boolean(emailConfigState.enabled);
    const effective = emailConfigState.recipient || emailConfigState.ownerEmail;
    const ownerPlaceholder = emailConfigState.ownerEmail
      ? `Mặc định: ${emailConfigState.ownerEmail}`
      : "Mặc định: Email chủ Google Sheet";

    emailWrap.innerHTML = `
      <div id="adminEmailNotifyCard" class="admin-email-card">
        <div class="admin-email-header">
          <div class="admin-email-title-wrap">
            <div class="admin-email-title-row">
              <h3>📧 Thông báo Email khi học viên nộp bài</h3>
              <span id="adminEmailStatePill" class="email-state-pill ${isOn ? "is-on" : "is-off"}">
                ${isOn ? "Đang BẬT" : "Đang TẮT"}
              </span>
            </div>
            <p class="admin-email-desc">
              Khi bật, hệ thống tự động gửi email chứa <strong>họ tên, tổng điểm, chi tiết đúng/sai từng câu và tổng thời lượng làm bài</strong> của học viên ngay khi nộp bài.
            </p>
          </div>
          <label class="email-switch-label" title="Bật / Tắt thông báo Email cho trang này">
            <input id="adminEmailToggle" type="checkbox" class="email-switch-input" ${isOn ? "checked" : ""} />
            <span class="email-switch-slider"></span>
            <span id="adminEmailSwitchText">${isOn ? "Bật nhận email" : "Tắt nhận email"}</span>
          </label>
        </div>

        <div class="admin-email-config-row">
          <label for="adminEmailRecipientInput">Email nhận:</label>
          <input
            id="adminEmailRecipientInput"
            type="email"
            class="admin-email-input"
            value="${escapeHtml(emailConfigState.recipient)}"
            placeholder="${escapeHtml(ownerPlaceholder)}"
          />
          <button id="adminEmailSaveBtn" type="button" class="btn btn-secondary">Lưu email</button>
          <button id="adminEmailTestBtn" type="button" class="btn btn-outline">📨 Gửi email thử</button>
        </div>

        <p id="adminEmailStatusMsg" class="admin-email-status ${emailNotifySupported ? (isOn ? "is-ok" : "") : "is-warn"}"></p>
        <div id="adminEmailUpgradeRow" class="admin-email-upgrade-row${emailNotifySupported ? " hidden" : ""}">
          <button id="adminEmailCopyGasBtn" type="button" class="btn btn-primary">📋 Sao chép mã Code.gs v4.4 (hỗ trợ Email, Thời lượng &amp; Thống kê câu sai)</button>
        </div>
      </div>
    `;

    const statusEl = document.getElementById("adminEmailStatusMsg");
    if (!emailNotifySupported) {
      statusEl.textContent =
        "⚠ Google Apps Script đang chạy bản cũ (chưa có hàm gửi email & ghi Thời lượng). Hãy bấm nút bên dưới để sao chép Code.gs v4.2, dán vào Apps Script -> Deploy -> New version (và cho phép quyền gửi email).";
    } else if (isOn) {
      statusEl.textContent = effective
        ? `✓ Đang BẬT — Email sẽ gửi về: ${effective}`
        : "✓ Đang BẬT — Sẽ gửi về email chủ Google Sheet khi có bài nộp mới.";
    } else {
      statusEl.textContent = "Đang TẮT — Sẽ chỉ lưu điểm vào Google Sheet mà không gửi email.";
    }

    const toggleEl = document.getElementById("adminEmailToggle");
    const saveBtn = document.getElementById("adminEmailSaveBtn");
    const testBtn = document.getElementById("adminEmailTestBtn");
    const copyBtn = document.getElementById("adminEmailCopyGasBtn");

    if (toggleEl) {
      toggleEl.addEventListener("change", () => saveEmailConfig(toggleEl.checked, undefined));
    }
    if (saveBtn) {
      saveBtn.addEventListener("click", () => {
        const inputVal = (document.getElementById("adminEmailRecipientInput").value || "").trim();
        if (inputVal && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inputVal)) {
          statusEl.className = "admin-email-status is-err";
          statusEl.textContent = "Địa chỉ email không hợp lệ. Vui lòng kiểm tra lại.";
          return;
        }
        saveEmailConfig(Boolean(document.getElementById("adminEmailToggle").checked), inputVal);
      });
    }
    if (testBtn) {
      testBtn.addEventListener("click", () => sendTestEmail());
    }
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(SHARED_GAS_V42_CODE);
          statusEl.className = "admin-email-status is-ok";
          statusEl.textContent =
            "✓ Đã sao chép mã Code.gs v4.4! Vào Google Sheet -> Tiện ích mở rộng -> Apps Script -> dán đè -> Deploy -> Edit -> New version -> Deploy.";
        } catch {
          statusEl.className = "admin-email-status is-warn";
          statusEl.textContent = "Không thể sao chép tự động. Vui lòng mở tệp google-apps-script/Code.gs trong mã nguồn.";
        }
      });
    }
  }

  async function saveEmailConfig(enabled, recipientOverride) {
    const baseUrl = getAppsScriptUrl();
    const statusEl = document.getElementById("adminEmailStatusMsg");
    const toggleEl = document.getElementById("adminEmailToggle");
    const recipientVal =
      recipientOverride !== undefined
        ? recipientOverride
        : ((document.getElementById("adminEmailRecipientInput") && document.getElementById("adminEmailRecipientInput").value) || emailConfigState.recipient).trim();

    emailConfigState.enabled = Boolean(enabled);
    emailConfigState.recipient = recipientVal;
    saveCachedEmailConfig();

    const pill = document.getElementById("adminEmailStatePill");
    const swText = document.getElementById("adminEmailSwitchText");
    if (pill) {
      pill.className = `email-state-pill ${emailConfigState.enabled ? "is-on" : "is-off"}`;
      pill.textContent = emailConfigState.enabled ? "Đang BẬT" : "Đang TẮT";
    }
    if (swText) {
      swText.textContent = emailConfigState.enabled ? "Bật nhận email" : "Tắt nhận email";
    }

    if (!baseUrl || !activePasscode) {
      if (statusEl) {
        statusEl.className = "admin-email-status is-warn";
        statusEl.textContent = "Chưa kết nối được máy chủ Apps Script để lưu cấu hình.";
      }
      return;
    }

    if (toggleEl) toggleEl.disabled = true;
    if (statusEl) {
      statusEl.className = "admin-email-status";
      statusEl.textContent = "Đang lưu cài đặt thông báo email lên máy chủ...";
    }

    try {
      const res = await fetch(baseUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "setEmailConfig",
          passcode: activePasscode,
          sheet: SHEET_NAME,
          enabled: emailConfigState.enabled,
          recipient: recipientVal
        })
      });
      const data = await res.json().catch(() => null);
      if (data && data.status === "ok" && data.emailNotifySupported) {
        emailNotifySupported = true;
        if (data.emailConfig) {
          emailConfigState = {
            enabled: Boolean(data.emailConfig.enabled),
            recipient: String(data.emailConfig.recipient || ""),
            ownerEmail: String(data.emailConfig.ownerEmail || "")
          };
          saveCachedEmailConfig();
        }
        renderAdminEmailCard();
      } else if (data && data.status === "unauthorized") {
        const lockBtn = document.getElementById("lockAdminBtn");
        if (lockBtn) lockBtn.click();
      } else {
        emailNotifySupported = false;
        renderAdminEmailCard();
      }
    } catch {
      if (statusEl) {
        statusEl.className = "admin-email-status is-err";
        statusEl.textContent = "Lỗi kết nối Google Sheets khi lưu cấu hình email.";
      }
    } finally {
      const t = document.getElementById("adminEmailToggle");
      if (t) t.disabled = false;
    }
  }

  async function sendTestEmail() {
    const baseUrl = getAppsScriptUrl();
    const statusEl = document.getElementById("adminEmailStatusMsg");
    const btn = document.getElementById("adminEmailTestBtn");
    const recipientVal = ((document.getElementById("adminEmailRecipientInput") && document.getElementById("adminEmailRecipientInput").value) || "").trim();

    if (!baseUrl || !activePasscode) return;
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Đang gửi...";
    }
    if (statusEl) {
      statusEl.className = "admin-email-status";
      statusEl.textContent = "Đang gửi email kiểm tra qua Google Apps Script...";
    }

    try {
      const res = await fetch(baseUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "testEmail",
          passcode: activePasscode,
          sheet: SHEET_NAME,
          recipient: recipientVal
        })
      });
      const data = await res.json().catch(() => null);
      if (data && data.status === "ok" && data.emailNotifySupported) {
        statusEl.className = "admin-email-status is-ok";
        statusEl.textContent = `✓ Đã gửi email thử thành công tới ${data.sentTo}! Hãy kiểm tra hộp thư đến (hoặc Spam).`;
      } else if (data && data.status === "error" && data.message) {
        statusEl.className = "admin-email-status is-err";
        statusEl.textContent = `Không gửi được email: ${data.message}`;
      } else {
        emailNotifySupported = false;
        renderAdminEmailCard();
      }
    } catch {
      if (statusEl) {
        statusEl.className = "admin-email-status is-err";
        statusEl.textContent = "Không thể kết nối máy chủ Apps Script để gửi email thử.";
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = "📨 Gửi email thử";
      }
    }
  }

  // ---------- Admin Most-Missed Questions Analytics ----------
  function sanitizeCsvCell(val) {
    let s = String(val ?? "").replace(/"/g, '""');
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return `"${s}"`;
  }

  function normalizeBaseTestLabel(rawTestTitle) {
    const raw = String(rawTestTitle || "").trim();
    const isMulti = Array.isArray(window.ALL_TESTS) && window.ALL_TESTS.length > 0;
    if (!raw) {
      return isMulti ? (window.ALL_TESTS[0].adminTitle || window.ALL_TESTS[0].title || "Test 1") : "Đề chuẩn";
    }
    const base = raw.split(/\s*[•|]\s*/)[0].trim() || raw;
    if (isMulti) {
      const matched = window.ALL_TESTS.find(
        (t) => t.adminTitle === base || t.title === base || t.id === base
      );
      if (matched) return matched.adminTitle || matched.title || base;
    }
    return base;
  }

  function extractRowQuestionDetails(row) {
    if (!row || typeof row !== "object") return [];
    const src = Array.isArray(row.qd) ? row.qd : (Array.isArray(row.questionDetails) ? row.questionDetails : []);
    const out = [];
    for (let i = 0; i < src.length; i++) {
      const item = src[i];
      if (Array.isArray(item)) {
        const qNum = Number(item[0]);
        if (!Number.isFinite(qNum) || qNum <= 0) continue;
        const chosen = item[1] ? String(item[1]).trim().toUpperCase() : "";
        const correct = item[2] ? String(item[2]).trim().toUpperCase() : "";
        const isCorrect = Number(item[3]) === 1;
        out.push({ q: Math.round(qNum), chosen, correct, isCorrect });
      } else if (item && typeof item === "object") {
        const qNum = Number(item.q);
        if (!Number.isFinite(qNum) || qNum <= 0) continue;
        const chosen = item.chosen ? String(item.chosen).trim().toUpperCase() : "";
        const correct = item.correct ? String(item.correct).trim().toUpperCase() : "";
        const isCorrect = Boolean(item.isCorrect);
        out.push({ q: Math.round(qNum), chosen, correct, isCorrect });
      }
    }
    return out;
  }

  function isPart2Question(qNum) {
    return isListeningApp() && qNum >= 7 && qNum <= 31;
  }

  function lookupFallbackAnswerKey(baseTestLabel, qNum) {
    if (Array.isArray(window.ALL_TESTS) && window.ALL_TESTS.length > 0) {
      const t = window.ALL_TESTS.find(
        (item) => (item.adminTitle || item.title) === baseTestLabel || item.title === baseTestLabel
      );
      if (t) {
        if (t.answerKey) {
          const k = t.answerKey[qNum] || t.answerKey[String(qNum)];
          if (k) return String(k).toUpperCase();
        }
        if (Array.isArray(t.questions)) {
          const qObj = t.questions.find((q) => Number(q.id != null ? q.id : q.number) === qNum);
          if (qObj && qObj.a) return String(qObj.a).toUpperCase();
        }
      }
    }
    if (window.ANSWER_KEY) {
      const k = window.ANSWER_KEY[qNum] || window.ANSWER_KEY[String(qNum)];
      if (k) return String(k).toUpperCase();
    }
    return "";
  }

  function computeWrongQuestionStats(results, opts) {
    const options = opts || {};
    const testFilter = options.test || "ALL";
    const minAttempts = Math.max(1, Number(options.minAttempts || 1));
    const limitMode = options.limit || "top10";
    const sortMode = options.sort || "rate_desc";

    const list = Array.isArray(results) ? results : [];
    const deduped = [];
    const seen = new Set();
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (!r || typeof r !== "object") continue;
      const key = r.id ? `id:${r.id}` : `fp:${r.testTitle || ""}|${r.name || ""}|${r.timestamp || ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(r);
    }

    const testOptionsSet = new Set();
    if (Array.isArray(window.ALL_TESTS)) {
      window.ALL_TESTS.forEach((t) => testOptionsSet.add(t.adminTitle || t.title));
    }

    let totalSubmissions = deduped.length;
    let detailedSubmissions = 0;
    let filteredDetailedSubmissions = 0;
    const agg = new Map();

    for (let i = 0; i < deduped.length; i++) {
      const row = deduped[i];
      const baseTest = normalizeBaseTestLabel(row.testTitle);
      testOptionsSet.add(baseTest);
      const qd = extractRowQuestionDetails(row);
      if (!qd.length) continue;
      detailedSubmissions++;

      if (testFilter !== "ALL" && baseTest !== testFilter) continue;
      filteredDetailedSubmissions++;

      for (let j = 0; j < qd.length; j++) {
        const d = qd[j];
        const mapKey = `${baseTest}||${d.q}`;
        let rec = agg.get(mapKey);
        if (!rec) {
          rec = {
            testLabel: baseTest,
            q: d.q,
            attempts: 0,
            wrong: 0,
            right: 0,
            blank: 0,
            correct: d.correct || lookupFallbackAnswerKey(baseTest, d.q),
            choices: { A: 0, B: 0, C: 0, D: 0, "": 0 }
          };
          agg.set(mapKey, rec);
        }
        if (!rec.correct && d.correct) rec.correct = d.correct;
        rec.attempts++;
        if (d.isCorrect) rec.right++;
        else rec.wrong++;
        if (!d.chosen) {
          rec.blank++;
          rec.choices[""] = (rec.choices[""] || 0) + 1;
        } else {
          rec.choices[d.chosen] = (rec.choices[d.chosen] || 0) + 1;
        }
      }
    }

    const allItems = [];
    agg.forEach((rec) => {
      if (rec.attempts < minAttempts) return;
      const wrongRate = rec.attempts > 0 ? (rec.wrong / rec.attempts) * 100 : 0;
      const distractors = Object.keys(rec.choices)
        .filter((ch) => rec.choices[ch] > 0 && ch !== rec.correct)
        .map((ch) => ({
          choice: ch || "Bỏ trống",
          rawChoice: ch,
          count: rec.choices[ch],
          pct: Math.round((rec.choices[ch] / rec.attempts) * 100)
        }))
        .sort((a, b) => b.count - a.count);

      allItems.push({
        ...rec,
        wrongRate,
        wrongRateRounded: Math.round(wrongRate * 10) / 10,
        topDistractors: distractors
      });
    });

    const sortedByRate = allItems.slice().sort((a, b) => {
      if (b.wrongRate !== a.wrongRate) return b.wrongRate - a.wrongRate;
      if (b.wrong !== a.wrong) return b.wrong - a.wrong;
      if (b.attempts !== a.attempts) return b.attempts - a.attempts;
      return a.q - b.q;
    });
    const hardestItem = sortedByRate[0] || null;
    const alertCount = allItems.filter((it) => it.wrongRate >= 50).length;

    let sortedRows = sortedByRate;
    if (sortMode === "wrong_desc") {
      sortedRows = allItems.slice().sort((a, b) => {
        if (b.wrong !== a.wrong) return b.wrong - a.wrong;
        if (b.wrongRate !== a.wrongRate) return b.wrongRate - a.wrongRate;
        return a.q - b.q;
      });
    } else if (sortMode === "q_asc") {
      sortedRows = allItems.slice().sort((a, b) => {
        if (a.testLabel !== b.testLabel) return a.testLabel.localeCompare(b.testLabel, "vi");
        return a.q - b.q;
      });
    }

    let finalRows = sortedRows;
    if (limitMode === "top10") finalRows = sortedRows.slice(0, 10);
    else if (limitMode === "top20") finalRows = sortedRows.slice(0, 20);
    else if (limitMode === "alert50") finalRows = sortedRows.filter((it) => it.wrongRate >= 50);

    return {
      totalSubmissions,
      detailedSubmissions,
      filteredDetailedSubmissions,
      allItemsCount: allItems.length,
      alertCount,
      hardestItem,
      rows: finalRows,
      testOptions: Array.from(testOptionsSet)
    };
  }

  function ensureWrongStatsSlot() {
    let slot = document.getElementById("efWrongStatsSlot");
    if (slot) return slot;
    const pane = document.getElementById("adminScoresPane");
    if (!pane) return null;
    slot = document.createElement("div");
    slot.id = "efWrongStatsSlot";
    const statsGrid = pane.querySelector(".stats-grid");
    if (statsGrid) {
      statsGrid.insertAdjacentElement("afterend", slot);
    } else {
      const emailSlot = document.getElementById("adminEmailNotifySlot");
      if (emailSlot) emailSlot.insertAdjacentElement("afterend", slot);
      else pane.prepend(slot);
    }
    return slot;
  }

  function renderAdminWrongStatsCard() {
    if (!activePasscode) return;
    const slot = ensureWrongStatsSlot();
    if (!slot) return;

    const isMultiTest = Array.isArray(window.ALL_TESTS) && window.ALL_TESTS.length > 1;
    const stats = computeWrongQuestionStats(cachedCloudResults, wrongStatsFilterState);
    if (wrongStatsFilterState.test !== "ALL" && !stats.testOptions.includes(wrongStatsFilterState.test)) {
      wrongStatsFilterState.test = "ALL";
    }

    const showTestCol = isMultiTest && wrongStatsFilterState.test === "ALL";
    const hardestText = stats.hardestItem
      ? `${isMultiTest ? stats.hardestItem.testLabel + " • " : ""}Câu ${stats.hardestItem.q} (${stats.hardestItem.wrongRateRounded}% sai)`
      : "Chưa có dữ liệu";

    const testSelectHtml = (isMultiTest || stats.testOptions.length > 1)
      ? `<select id="efWrongTestFilter" class="wrong-stats-select" title="Lọc theo bài Test">
          <option value="ALL">Tất cả bài Test (${stats.testOptions.length})</option>
          ${stats.testOptions.map((t) => `<option value="${escapeHtml(t)}"${wrongStatsFilterState.test === t ? " selected" : ""}>${escapeHtml(t)}</option>`).join("")}
        </select>`
      : "";

    const upgradeBannerHtml = !questionStatsSupported
      ? `<div class="wrong-stats-upgrade-banner">
          <div>
            <strong>⚠ Google Apps Script đang chạy bản cũ (chưa có cột <code>Details</code>):</strong>
            Hãy cập nhật <strong>Code.gs v4.4</strong> để hệ thống tự động lưu chi tiết từng câu mỗi khi học viên nộp bài.
          </div>
          <button id="efWrongCopyGasBtn" type="button" class="btn btn-primary btn-sm">📋 Sao chép mã Code.gs v4.4</button>
        </div>`
      : "";

    let tableAreaHtml = "";
    if (stats.detailedSubmissions === 0) {
      tableAreaHtml = `
        <div class="wrong-stats-empty">
          <strong>Chưa có bài nộp nào kèm dữ liệu chi tiết từng câu.</strong><br/>
          Các bài nộp cũ trước khi nâng cấp <code>Code.gs v4.4</code> chỉ lưu điểm tổng. Từ khi bật <code>Code.gs v4.4</code>, mọi lượt nộp bài mới sẽ tự động thống kê tỉ lệ sai từng câu tại đây!
        </div>
      `;
    } else if (stats.rows.length === 0) {
      tableAreaHtml = `
        <div class="wrong-stats-empty">
          Không có câu hỏi nào khớp bộ lọc hiện tại (thử giảm ngưỡng lượt làm hoặc chuyển sang <em>Tất cả câu</em>).
        </div>
      `;
    } else {
      const rowsHtml = stats.rows.map((it, idx) => {
        const rank = idx + 1;
        const rankClass = rank <= 3 ? ` rank-${rank}` : "";
        const rateClass = it.wrongRate >= 60 ? "is-high" : (it.wrongRate >= 35 ? "is-mid" : "is-low");
        const barWidth = Math.max(4, Math.min(100, Math.round(it.wrongRate)));
        const topTrap = it.topDistractors[0]
          ? `<span class="choice-chip is-trap">${escapeHtml(it.topDistractors[0].choice)} (${it.topDistractors[0].count} lượt • ${it.topDistractors[0].pct}%)</span>`
          : `<span style="color:#64748b;">Không có</span>`;

        const letters = isPart2Question(it.q) && !it.choices.D ? ["A", "B", "C"] : ["A", "B", "C", "D"];
        const distChips = letters.map((L) => {
          const cnt = it.choices[L] || 0;
          const isKey = L === it.correct;
          const isTopTrap = !isKey && it.topDistractors[0] && it.topDistractors[0].rawChoice === L;
          const cls = isKey ? " is-key" : (isTopTrap ? " is-trap" : "");
          return `<span class="choice-chip${cls}">${L}: ${cnt}</span>`;
        });
        if (it.blank > 0) {
          distChips.push(`<span class="choice-chip">—: ${it.blank}</span>`);
        }

        return `
          <tr>
            <td><span class="rank-badge${rankClass}">#${rank}</span></td>
            ${showTestCol ? `<td>${escapeHtml(it.testLabel)}</td>` : ""}
            <td><strong>Câu ${it.q}</strong></td>
            <td><span class="answer-key-pill">${escapeHtml(it.correct || "—")}</span></td>
            <td class="wrong-rate-cell">
              <div class="wrong-rate-top">
                <span class="wrong-rate-pct ${rateClass}">${it.wrongRateRounded}%</span>
                <span style="font-size:0.76rem;color:#64748b;">Đúng ${it.right}</span>
              </div>
              <div class="wrong-rate-bar-track">
                <div class="wrong-rate-bar-fill ${rateClass}" style="width:${barWidth}%"></div>
              </div>
            </td>
            <td><strong>${it.wrong}</strong> / ${it.attempts}</td>
            <td>${topTrap}</td>
            <td><div class="choice-dist-chips">${distChips.join("")}</div></td>
          </tr>
        `;
      }).join("");

      tableAreaHtml = `
        <div class="wrong-stats-table-wrap">
          <table class="wrong-stats-table">
            <thead>
              <tr>
                <th>Hạng</th>
                ${showTestCol ? "<th>Bài Test</th>" : ""}
                <th>Câu</th>
                <th>Đáp án</th>
                <th>Tỉ lệ sai</th>
                <th>Sai / Tổng</th>
                <th>Hay chọn nhầm (Bẫy)</th>
                <th>Phân bố đáp án</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      `;
    }

    const hasReviewBtn = Boolean(document.getElementById("adminModeReviewBtn"));

    slot.innerHTML = `
      <div id="adminWrongStatsCard" class="admin-wrong-stats-card">
        <div class="wrong-stats-header">
          <div>
            <div class="wrong-stats-title-row">
              <h3>📉 Thống kê các câu có tỉ lệ sai nhiều nhất</h3>
              <span class="wrong-stats-coverage-pill">Phân tích từ ${stats.detailedSubmissions} / ${stats.totalSubmissions} lượt nộp có chi tiết</span>
            </div>
            <p class="wrong-stats-desc">
              Giúp giáo viên xác định nhanh các câu học viên sai nhiều nhất và đáp án bẫy được chọn nhiều nhất để ưu tiên chữa bài.
            </p>
          </div>
          <div class="wrong-stats-header-actions">
            ${hasReviewBtn ? `<button id="efWrongOpenReviewBtn" type="button" class="btn btn-secondary btn-sm">🖍️ Mở Sửa bài</button>` : ""}
            <button id="efWrongCollapseBtn" type="button" class="btn btn-outline btn-sm">${wrongStatsFilterState.collapsed ? "Mở rộng ▼" : "Thu gọn ▲"}</button>
          </div>
        </div>

        ${upgradeBannerHtml}

        <div id="efWrongStatsBody" class="wrong-stats-body${wrongStatsFilterState.collapsed ? " hidden" : ""}">
          <div class="wrong-stats-kpis">
            <div class="wrong-stats-kpi">
              <div class="wrong-stats-kpi-label">Câu sai nhiều nhất</div>
              <div class="wrong-stats-kpi-value${stats.hardestItem ? " is-danger" : ""}">${escapeHtml(hardestText)}</div>
            </div>
            <div class="wrong-stats-kpi">
              <div class="wrong-stats-kpi-label">Số câu báo động (sai ≥ 50%)</div>
              <div class="wrong-stats-kpi-value${stats.alertCount > 0 ? " is-danger" : ""}">${stats.alertCount} câu</div>
            </div>
            <div class="wrong-stats-kpi">
              <div class="wrong-stats-kpi-label">Lượt nộp có chi tiết (đang lọc)</div>
              <div class="wrong-stats-kpi-value">${stats.filteredDetailedSubmissions} lượt</div>
            </div>
          </div>

          <div class="wrong-stats-toolbar">
            ${testSelectHtml}
            <select id="efWrongMinAttemptsFilter" class="wrong-stats-select" title="Ngưỡng số lượt làm tối thiểu">
              <option value="1"${wrongStatsFilterState.minAttempts === 1 ? " selected" : ""}>Tối thiểu ≥ 1 lượt</option>
              <option value="2"${wrongStatsFilterState.minAttempts === 2 ? " selected" : ""}>Tối thiểu ≥ 2 lượt</option>
              <option value="3"${wrongStatsFilterState.minAttempts === 3 ? " selected" : ""}>Tối thiểu ≥ 3 lượt</option>
              <option value="5"${wrongStatsFilterState.minAttempts === 5 ? " selected" : ""}>Tối thiểu ≥ 5 lượt</option>
            </select>
            <select id="efWrongLimitFilter" class="wrong-stats-select" title="Số câu hiển thị">
              <option value="top10"${wrongStatsFilterState.limit === "top10" ? " selected" : ""}>Top 10 sai nhiều nhất</option>
              <option value="top20"${wrongStatsFilterState.limit === "top20" ? " selected" : ""}>Top 20 sai nhiều nhất</option>
              <option value="alert50"${wrongStatsFilterState.limit === "alert50" ? " selected" : ""}>Chỉ câu sai ≥ 50%</option>
              <option value="all"${wrongStatsFilterState.limit === "all" ? " selected" : ""}>Tất cả câu (${stats.allItemsCount})</option>
            </select>
            <select id="efWrongSortFilter" class="wrong-stats-select" title="Sắp xếp">
              <option value="rate_desc"${wrongStatsFilterState.sort === "rate_desc" ? " selected" : ""}>Sắp xếp: Tỉ lệ sai giảm dần</option>
              <option value="wrong_desc"${wrongStatsFilterState.sort === "wrong_desc" ? " selected" : ""}>Sắp xếp: Số lượt sai giảm dần</option>
              <option value="q_asc"${wrongStatsFilterState.sort === "q_asc" ? " selected" : ""}>Sắp xếp: Thứ tự câu tăng dần</option>
            </select>

            <div class="wrong-stats-toolbar-actions">
              <button id="efWrongCopyBtn" type="button" class="btn btn-outline btn-sm">📋 Copy câu cần chữa</button>
              <button id="efWrongExportCsvBtn" type="button" class="btn btn-secondary btn-sm">📥 Xuất CSV câu sai</button>
            </div>
          </div>

          ${tableAreaHtml}
          <p id="efWrongCopyFeedback" class="wrong-stats-copy-msg hidden"></p>
        </div>
      </div>
    `;

    const collapseBtn = document.getElementById("efWrongCollapseBtn");
    if (collapseBtn) {
      collapseBtn.addEventListener("click", () => {
        wrongStatsFilterState.collapsed = !wrongStatsFilterState.collapsed;
        renderAdminWrongStatsCard();
      });
    }

    const openReviewBtn = document.getElementById("efWrongOpenReviewBtn");
    if (openReviewBtn) {
      openReviewBtn.addEventListener("click", () => {
        const revBtn = document.getElementById("adminModeReviewBtn");
        if (revBtn) revBtn.click();
      });
    }

    const copyGasBtn = document.getElementById("efWrongCopyGasBtn");
    if (copyGasBtn) {
      copyGasBtn.addEventListener("click", async () => {
        const fb = document.getElementById("efWrongCopyFeedback");
        try {
          await navigator.clipboard.writeText(SHARED_GAS_V44_CODE);
          if (fb) {
            fb.textContent = "✓ Đã sao chép mã Code.gs v4.4! Dán đè vào Apps Script -> Deploy -> Manage deployments -> New version.";
            fb.classList.remove("hidden");
          }
        } catch {
          alert("Không thể sao chép tự động. Vui lòng mở tệp google-apps-script/Code.gs trong mã nguồn.");
        }
      });
    }

    const testSel = document.getElementById("efWrongTestFilter");
    if (testSel) {
      testSel.addEventListener("change", () => {
        wrongStatsFilterState.test = testSel.value;
        renderAdminWrongStatsCard();
      });
    }

    const minSel = document.getElementById("efWrongMinAttemptsFilter");
    if (minSel) {
      minSel.addEventListener("change", () => {
        wrongStatsFilterState.minAttempts = Number(minSel.value || 1);
        renderAdminWrongStatsCard();
      });
    }

    const limitSel = document.getElementById("efWrongLimitFilter");
    if (limitSel) {
      limitSel.addEventListener("change", () => {
        wrongStatsFilterState.limit = limitSel.value;
        renderAdminWrongStatsCard();
      });
    }

    const sortSel = document.getElementById("efWrongSortFilter");
    if (sortSel) {
      sortSel.addEventListener("change", () => {
        wrongStatsFilterState.sort = sortSel.value;
        renderAdminWrongStatsCard();
      });
    }

    const copyBtn = document.getElementById("efWrongCopyBtn");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        if (!stats.rows.length) return;
        const lines = stats.rows.map((it, idx) => {
          const trap = it.topDistractors[0] ? ` | Bẫy: ${it.topDistractors[0].choice} (${it.topDistractors[0].count})` : "";
          const tPrefix = isMultiTest ? `[${it.testLabel}] ` : "";
          return `${idx + 1}. ${tPrefix}Câu ${it.q} (Đáp án ${it.correct || "—"}): sai ${it.wrong}/${it.attempts} (${it.wrongRateRounded}%)${trap}`;
        });
        const text = `THỐNG KÊ CÂU SAI NHIỀU NHẤT — ${CFG.APP_TITLE || SHEET_NAME}\n` + lines.join("\n");
        const fb = document.getElementById("efWrongCopyFeedback");
        try {
          await navigator.clipboard.writeText(text);
          if (fb) {
            fb.textContent = `✓ Đã sao chép danh sách ${stats.rows.length} câu cần chữa!`;
            fb.classList.remove("hidden");
            setTimeout(() => fb.classList.add("hidden"), 2500);
          }
        } catch {
          prompt("Sao chép danh sách câu cần chữa:", text);
        }
      });
    }

    const csvBtn = document.getElementById("efWrongExportCsvBtn");
    if (csvBtn) {
      csvBtn.addEventListener("click", () => {
        if (!stats.rows.length) {
          alert("Chưa có dữ liệu chi tiết câu để xuất CSV.");
          return;
        }
        const header = ["Hang", "Bai Test", "Cau", "Dap an dung", "Ti le sai (%)", "So luot sai", "Tong luot lam", "Dap an hay chon nham", "A", "B", "C", "D", "Bo trong"];
        const lines = stats.rows.map((it, i) => [
          i + 1,
          sanitizeCsvCell(it.testLabel),
          it.q,
          sanitizeCsvCell(it.correct || ""),
          it.wrongRateRounded,
          it.wrong,
          it.attempts,
          sanitizeCsvCell(it.topDistractors[0] ? `${it.topDistractors[0].choice} (${it.topDistractors[0].count})` : ""),
          it.choices.A || 0,
          it.choices.B || 0,
          it.choices.C || 0,
          it.choices.D || 0,
          it.blank || 0
        ]);
        const csv = "\uFEFF" + [header.join(","), ...lines.map((l) => l.join(","))].join("\n");
        const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `thong-ke-cau-sai-${String(SHEET_NAME).replace(/[^a-zA-Z0-9_-]/g, "_")}-${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
      });
    }
  }

  function onAdminUnlocked(passcode, cloudPayload) {
    activePasscode = String(passcode || "");
    if (cloudPayload && typeof cloudPayload === "object") {
      applyCloudMetadata(cloudPayload);
    }
    renderAdminEmailCard();
    renderAdminWrongStatsCard();
    if (isListeningApp()) {
      renderAdminAudioCard();
      loadCloudAudioLinks();
    }
  }

  function applyCloudMetadata(cloudPayload) {
    if (!cloudPayload || typeof cloudPayload !== "object") return;
    if (typeof cloudPayload.emailNotifySupported === "boolean") {
      emailNotifySupported = cloudPayload.emailNotifySupported;
    } else if (cloudPayload.results) {
      // Payload from older Apps Script without emailNotifySupported flag
      emailNotifySupported = false;
    }
    if (typeof cloudPayload.questionStatsSupported === "boolean") {
      questionStatsSupported = cloudPayload.questionStatsSupported;
    } else if (cloudPayload.results) {
      questionStatsSupported = false;
    }
    if (Array.isArray(cloudPayload.results)) {
      cachedCloudResults = cloudPayload.results.slice();
    }
    if (cloudPayload.emailConfig && typeof cloudPayload.emailConfig === "object") {
      emailConfigState = {
        enabled: typeof cloudPayload.emailConfig.enabled === "boolean" ? cloudPayload.emailConfig.enabled : true,
        recipient: String(cloudPayload.emailConfig.recipient || ""),
        ownerEmail: String(cloudPayload.emailConfig.ownerEmail || "")
      };
      saveCachedEmailConfig();
    }
    if (activePasscode) {
      renderAdminEmailCard();
      renderAdminWrongStatsCard();
    }
  }

  function onAdminLocked() {
    activePasscode = "";
    cachedCloudResults = [];
    questionStatsSupported = true;
    const slot = document.getElementById("adminEmailNotifySlot");
    if (slot) slot.innerHTML = "";
    const wrongSlot = document.getElementById("efWrongStatsSlot");
    if (wrongSlot) wrongSlot.innerHTML = "";
  }

  // Wipe slot automatically if #adminDashboard becomes hidden
  const adminDashboard = document.getElementById("adminDashboard");
  if (adminDashboard) {
    const obs = new MutationObserver(() => {
      if (adminDashboard.classList.contains("hidden")) {
        onAdminLocked();
      }
    });
    obs.observe(adminDashboard, { attributes: true, attributeFilter: ["class"] });
  }

  if (isListeningApp()) {
    renderStudentAudioBanner();
    loadCloudAudioLinks();

    const selectorBar = document.getElementById("testSelectorBar");
    if (selectorBar) {
      const selObs = new MutationObserver(() => renderStudentAudioBanner());
      selObs.observe(selectorBar, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    }

    const activeBadgeEl = document.getElementById("activeTestBadge");
    if (activeBadgeEl) {
      const badgeObs = new MutationObserver(() => renderStudentAudioBanner());
      badgeObs.observe(activeBadgeEl, { childList: true, characterData: true, subtree: true });
    }

    const refreshStudentBtn = document.getElementById("refreshUnlockStudentBtn");
    if (refreshStudentBtn) {
      refreshStudentBtn.addEventListener("click", () => loadCloudAudioLinks());
    }

    const tabTestBtn = document.getElementById("tabTestBtn");
    if (tabTestBtn) {
      tabTestBtn.addEventListener("click", () => {
        renderStudentAudioBanner();
        if (Date.now() - lastAudioFetchAt > 5000) {
          loadCloudAudioLinks();
        }
      });
    }
  }

  if (GRADING_CONFIG_KEY) {
    loadCloudGradingModes();
  }

  window.TOEIC_SHARED_GAS_CODE = SHARED_GAS_V44_CODE;
  window.ToeicExamFeatures = {
    formatDuration,
    formatDurationCompact,
    ensureStudent,
    isStarted,
    startTimer,
    getElapsedSeconds,
    clearTimer,
    clearAllTimers,
    syncStartGate,
    buildQuestionDetails,
    computeWrongQuestionStats,
    renderStudentAudioBanner,
    loadCloudAudioLinks,
    getGradingMode,
    loadCloudGradingModes,
    onGradingModesUpdated,
    onAdminUnlocked,
    applyCloudMetadata,
    onAdminLocked
  };
})();
