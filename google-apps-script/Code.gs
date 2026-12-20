// Google Apps Script Web App v4.2 — Dùng chung cho toàn bộ hệ thống Mini Test TOEIC:
//   - Xác thực passcode Admin hoàn toàn ở phía máy chủ (SHA-256 có salt hoặc Script Properties) — KHÔNG lưu passcode ở frontend.
//   - Phân luồng dữ liệu theo từng tab (?sheet=...) + đồng bộ mở khóa đề & cấu hình Email thông báo qua tab "_AppConfig".
//   - Tự động lưu cột Duration (Thời lượng làm bài) và gửi Email HTML chi tiết (họ tên, tổng điểm, đúng/sai từng câu, thời lượng).
//   - Sử dụng LockService chống xung đột dữ liệu khi cả lớp bấm Nộp bài cùng lúc.
//
// HƯỚNG DẪN CẬP NHẬT TRÊN GOOGLE SHEET (1 lần duy nhất cho toàn bộ các trang):
// 1. Trên Google Sheet -> Tiện ích mở rộng (Extensions) -> Apps Script
// 2. Dán đè toàn bộ nội dung file này vào Code.gs và bấm Lưu (Ctrl + S)
// 3. Chọn Triển khai (Deploy) -> Quản lý tệp triển khai (Manage deployments)
// 4. Bấm biểu tượng Chỉnh sửa (cây bút) -> Phiên bản (Version): chọn "Phiên bản mới" (New version) -> bấm Triển khai (Deploy)
// 5. Nếu Google hỏi cấp quyền gửi Email (MailApp), bấm Xem lại quyền (Review permissions) -> Cho phép (Allow).

const DEFAULT_SHEET_NAME = "650_Mini test Part 7 Đơn_ 29Qs";
const CONFIG_SHEET_NAME = "_AppConfig";
const EMAIL_CFG_PREFIX = "email_notify_cfg::";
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

function getOrCreateSheet(sheetName, hasTestCol, hasDurationCol) {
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
    sheet.appendRow(header);
  }
  return sheet;
}

function getSheetColumnMap(sheet) {
  const map = { id: 0, timestamp: 1, name: 2, score: 3, total: 4, percentage: 5, test: -1, duration: -1, maxCol: 6 };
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
  }
  return map;
}

function ensureColumn_(sheet, headerName) {
  const lastCol = Math.max(1, sheet.getLastColumn());
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  const targetLower = headerName.toLowerCase();
  for (let c = 0; c < headers.length; c++) {
    const h = String(headers[c] || "").trim().toLowerCase();
    if (h === targetLower || (targetLower === "duration" && (h === "thời lượng" || h === "thoi luong"))) {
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

function resolveEmailConfig_(sheetName) {
  const key = EMAIL_CFG_PREFIX + sheetName;
  const saved = readConfigValue(key);
  const enabled = (saved && typeof saved.enabled === "boolean") ? saved.enabled : true; // Mặc định BẬT
  const recipient = (saved && typeof saved.recipient === "string") ? saved.recipient.trim() : "";
  const ownerEmail = getDefaultAdminEmail_();
  const effectiveRecipient = recipient || ownerEmail;
  return {
    enabled: enabled,
    recipient: recipient,
    ownerEmail: ownerEmail,
    effectiveRecipient: effectiveRecipient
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
    textLines.join("\n")
  ].filter(Boolean).join("\n");

  return { subject: subject, htmlBody: htmlBody, plainBody: plainBody };
}

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action) : "";
  if (action === "getConfig") {
    const key = (e && e.parameter && e.parameter.key) ? String(e.parameter.key) : "";
    if (key.indexOf(EMAIL_CFG_PREFIX) === 0) {
      return jsonResponse({ status: "unauthorized", message: "Protected config key" });
    }
    const val = readConfigValue(key);
    return jsonResponse({ status: "ok", multiTab: true, configSupported: true, emailNotifySupported: true, key: key, value: val });
  }

  const providedPass = (e && e.parameter && e.parameter.passcode) ? e.parameter.passcode : "";
  if (!isValidAdminPasscode(providedPass)) {
    return jsonResponse({ status: "unauthorized", message: "Invalid passcode" });
  }

  const requestedSheet = (e && e.parameter && e.parameter.sheet) ? String(e.parameter.sheet).trim() : DEFAULT_SHEET_NAME;
  if (requestedSheet === CONFIG_SHEET_NAME) {
    return jsonResponse({ status: "error", message: "Reserved sheet name" });
  }

  const sheet = getOrCreateSheet(requestedSheet, false, false);
  const colMap = getSheetColumnMap(sheet);
  const rows = sheet.getDataRange().getValues();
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
      sheet: sheet.getName(),
      source: "Cloud"
    };
    if (colMap.test !== -1 && r[colMap.test]) {
      item.testTitle = String(r[colMap.test]);
    }
    if (colMap.duration !== -1 && r[colMap.duration]) {
      item.durationFormatted = String(r[colMap.duration]);
    }
    results.push(item);
  }

  return jsonResponse({
    status: "ok",
    multiTab: true,
    configSupported: true,
    emailNotifySupported: true,
    emailConfig: resolveEmailConfig_(sheet.getName()),
    sheet: sheet.getName(),
    results: results.reverse()
  });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const data = JSON.parse(e.postData.contents);
    const targetSheet = String(data.sheet || (e && e.parameter && e.parameter.sheet) || DEFAULT_SHEET_NAME).trim() || DEFAULT_SHEET_NAME;

    if (data.action === "setConfig") {
      if (!isValidAdminPasscode(data.passcode)) {
        return jsonResponse({ status: "unauthorized", message: "Invalid passcode" });
      }
      if (String(data.key || "").indexOf(EMAIL_CFG_PREFIX) === 0) {
        return jsonResponse({ status: "error", message: "Use setEmailConfig" });
      }
      writeConfigValue(data.key, data.value);
      return jsonResponse({ status: "ok", multiTab: true, configSupported: true, emailNotifySupported: true, key: data.key, value: data.value });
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
        multiTab: true,
        configSupported: true,
        emailNotifySupported: true,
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
        body: "Hệ thống thông báo bài nộp TOEIC cho tab \"" + targetSheet + "\" đã được kết nối thành công.\nNgười nhận: " + dest
      });
      return jsonResponse({ status: "ok", sentTo: dest, emailNotifySupported: true });
    }

    if (targetSheet === CONFIG_SHEET_NAME) {
      return jsonResponse({ status: "error", message: "Reserved sheet name" });
    }

    const wantsTestCol = Boolean(data.testTitle);
    const hasDuration = Boolean(data.durationFormatted || Number(data.durationSeconds || 0) > 0);
    const sheet = getOrCreateSheet(targetSheet, wantsTestCol, hasDuration);
    if (wantsTestCol) ensureColumn_(sheet, "Test");
    if (hasDuration) ensureColumn_(sheet, "Duration");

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
      multiTab: true,
      configSupported: true,
      emailNotifySupported: true,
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
