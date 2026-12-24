(() => {
  const STORAGE_KEY_RESULTS = "toeic_part34_results_v2";
  const LEGACY_KEY_RESULTS = "toeic_part34_test1_results_v1";
  const STORAGE_KEY_SYNC_URL = "toeic_part34_apps_script_url";
  const STORAGE_KEY_UNLOCKED = "ets2026_part34_unlocked_cache_v1";
  const STORAGE_KEY_STUDENT_SESSION = "ets2026_part34_student_session_v1";

  const CFG = window.APP_CONFIG;
  const TOTAL = CFG.TOTAL_QUESTIONS || 69;
  const P3_START = CFG.PART3_START || 32;
  const P3_END = CFG.PART3_END || 70;
  const P3_TOTAL = CFG.PART3_COUNT || 39;
  const P4_START = CFG.PART4_START || 71;
  const P4_END = CFG.PART4_END || 100;
  const P4_TOTAL = CFG.PART4_COUNT || 30;
  const SHEET_NAME = CFG.SHEET_NAME || "650_Mini test Part 3-4_Test 1_69Qs";
  const CONFIG_KEY = CFG.CONFIG_KEY || "ets2026_part34_unlocked_tests";
  const GRAPHIC_DIMS = window.GRAPHIC_DIMS || {};
  const EF = window.ToeicExamFeatures;

  const SHARED_GAS_V4_CODE = `// Google Apps Script Web App v4.1 — Dùng chung cho toàn bộ hệ thống Mini Test TOEIC
// Cập nhật: Deploy -> Manage deployments -> Edit (biểu tượng cây bút) -> Version: New version -> Deploy

const DEFAULT_SHEET_NAME = "650_Mini test Part 7 Đơn_ 29Qs";
const CONFIG_SHEET_NAME = "_AppConfig";
const PASSCODE_SALT = "toeic-admin-v4:";
const DEFAULT_PASSCODE_SHA256 = "b82fa24a24dd2ee388a17b259f398bffb9e5c3ce62923c0512e0df2d077d4bc7";

function jsonResponse(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}

function sha256Hex(input) {
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, input, Utilities.Charset.UTF_8);
  let hex = "";
  for (let i = 0; i < digest.length; i++) hex += ("0" + (digest[i] & 0xff).toString(16)).slice(-2);
  return hex;
}

function isValidAdminPasscode(candidate) {
  const val = String(candidate || "").trim();
  if (!val) return false;
  const customProp = PropertiesService.getScriptProperties().getProperty("ADMIN_PASSCODE");
  if (customProp) return val === String(customProp).trim();
  return sha256Hex(PASSCODE_SALT + val) === DEFAULT_PASSCODE_SHA256;
}

function getOrCreateSheet(sheetName, hasTestCol) {
  const targetName = String(sheetName || DEFAULT_SHEET_NAME).trim() || DEFAULT_SHEET_NAME;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(targetName);
  if (!sheet) sheet = ss.insertSheet(targetName);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(hasTestCol
      ? ["ID", "Timestamp", "Name", "Score", "Total", "Percentage", "Test"]
      : ["ID", "Timestamp", "Name", "Score", "Total", "Percentage"]);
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
  const rows = getConfigSheet().getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(key)) {
      try { return JSON.parse(rows[i][1]); } catch (err) { return rows[i][1]; }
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
  return (ts instanceof Date) ? ts.toISOString() : String(ts || "");
}

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action) : "";
  if (action === "getConfig") {
    const key = (e && e.parameter && e.parameter.key) ? String(e.parameter.key) : "";
    return jsonResponse({ status: "ok", multiTab: true, configSupported: true, key: key, value: readConfigValue(key) });
  }
  const providedPass = (e && e.parameter && e.parameter.passcode) ? e.parameter.passcode : "";
  if (!isValidAdminPasscode(providedPass)) {
    return jsonResponse({ status: "unauthorized", message: "Invalid passcode" });
  }
  const requestedSheet = (e && e.parameter && e.parameter.sheet) ? String(e.parameter.sheet).trim() : DEFAULT_SHEET_NAME;
  if (requestedSheet === CONFIG_SHEET_NAME) return jsonResponse({ status: "error", message: "Reserved sheet name" });
  const sheet = getOrCreateSheet(requestedSheet, false);
  const hasTest = sheetHasTestColumn(sheet);
  const rows = sheet.getDataRange().getValues();
  const results = [];
  for (let i = 1; i < rows.length; i++) {
    const [id, timestamp, name, score, total, percentage, testCol] = rows[i];
    if (!name) continue;
    const item = { id: String(id), timestamp: normalizeTimestamp(timestamp), name: String(name), score: Number(score), total: Number(total), percentage: Number(percentage), sheet: sheet.getName(), source: "Cloud" };
    if (hasTest && testCol) item.testTitle = String(testCol);
    results.push(item);
  }
  return jsonResponse({ status: "ok", multiTab: true, configSupported: true, sheet: sheet.getName(), results: results.reverse() });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const data = JSON.parse(e.postData.contents);
    if (data.action === "setConfig") {
      if (!isValidAdminPasscode(data.passcode)) return jsonResponse({ status: "unauthorized", message: "Invalid passcode" });
      writeConfigValue(data.key, data.value);
      return jsonResponse({ status: "ok", multiTab: true, configSupported: true, key: data.key, value: data.value });
    }
    const targetSheet = String(data.sheet || (e && e.parameter && e.parameter.sheet) || DEFAULT_SHEET_NAME).trim() || DEFAULT_SHEET_NAME;
    if (targetSheet === CONFIG_SHEET_NAME) return jsonResponse({ status: "error", message: "Reserved sheet name" });
    const sheet = getOrCreateSheet(targetSheet, Boolean(data.testTitle));
    const rowBase = [data.id || Utilities.getUuid(), data.timestamp || new Date().toISOString(), data.name || "Unknown", Number(data.score || 0), Number(data.total || 0), Number(data.percentage || 0)];
    if (sheetHasTestColumn(sheet)) rowBase.push(data.testTitle || "Test 1");
    sheet.appendRow(rowBase);
    return jsonResponse({ status: "ok", multiTab: true, configSupported: true, sheet: sheet.getName() });
  } catch (err) {
    return jsonResponse({ status: "error", message: err.message });
  } finally {
    lock.releaseLock();
  }
}`;

  const testsList = window.ALL_TESTS || [];
  const testsById = {};
  const adminTitleByAlias = {};
  testsList.forEach((t) => {
    testsById[t.id] = t;
    const adm = t.adminTitle || t.title;
    adminTitleByAlias[t.id.toLowerCase()] = adm;
    adminTitleByAlias[t.title.toLowerCase()] = adm;
    adminTitleByAlias[adm.toLowerCase()] = adm;
  });

  function getAdminBaseLabel(testObj) {
    if (!testObj) return "Test 1 (Test 1 ETS)";
    return testObj.adminTitle || testObj.title || "Test 1 (Test 1 ETS)";
  }

  function formatScopeSuffix(scopeOrTotal) {
    if (scopeOrTotal === "part3" || Number(scopeOrTotal) === P3_TOTAL) return "Part 3";
    if (scopeOrTotal === "part4" || Number(scopeOrTotal) === P4_TOTAL) return "Part 4";
    return "Cả Test";
  }

  function normalizeAdminFullTestCol(rawTestTitle, fallbackTestId, totalNum) {
    const raw = String(rawTestTitle || "").trim();
    const suffix = formatScopeSuffix(totalNum);
    if (raw.includes("•")) {
      const [leftPart, rightPart] = raw.split("•").map((s) => s.trim());
      const base = adminTitleByAlias[leftPart.toLowerCase()] || leftPart;
      return `${base} • ${rightPart || suffix}`;
    }
    if (fallbackTestId && testsById[fallbackTestId]) {
      return `${getAdminBaseLabel(testsById[fallbackTestId])} • ${suffix}`;
    }
    if (raw && adminTitleByAlias[raw.toLowerCase()]) {
      return `${adminTitleByAlias[raw.toLowerCase()]} • ${suffix}`;
    }
    if (!raw) {
      return `Test 1 (Test 1 ETS) • ${suffix}`;
    }
    return raw;
  }

  let studentName = "";
  let currentTestId = "test1";
  let unlockedTestIds = new Set(["test1"]);
  let activeFilter = "all";

  // Per-test working answers & per-part submissions:
  // submissionsByTest[testId] = { part3: null | {...}, part4: null | {...} }
  const answersByTest = {};
  const submissionsByTest = {};
  testsList.forEach((t) => {
    answersByTest[t.id] = {};
    submissionsByTest[t.id] = { part3: null, part4: null };
  });

  let adminUnlocked = false;
  // Held strictly in private closure memory after server verification; never persisted in config, DOM, or Web Storage
  let adminSessionPasscode = "";
  let cachedResults = [];
  let cloudConfigSupported = true;

  const $ = (id) => document.getElementById(id);
  const nameModal = $("nameModal");
  const studentNameInput = $("studentNameInput");
  const partsContainer = $("partsContainer");
  const pillsEl = $("questionNavPills");

  if ($("targetSheetLabel")) $("targetSheetLabel").textContent = SHEET_NAME;
  if ($("syncSheetCode")) $("syncSheetCode").textContent = SHEET_NAME;

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function sanitizeCsvCell(val) {
    let s = String(val ?? "").replace(/"/g, '""');
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return `"${s}"`;
  }

  function partOf(num) {
    return num <= P3_END ? "part3" : "part4";
  }

  function getAppsScriptUrl() {
    return localStorage.getItem(STORAGE_KEY_SYNC_URL) || CFG.APPS_SCRIPT_URL || "";
  }

  function buildSheetSyncUrl(baseUrl) {
    if (!baseUrl) return "";
    const sep = baseUrl.includes("?") ? "&" : "?";
    return `${baseUrl}${sep}sheet=${encodeURIComponent(SHEET_NAME)}`;
  }

  function buildGetConfigUrl(baseUrl) {
    if (!baseUrl) return "";
    const sep = baseUrl.includes("?") ? "&" : "?";
    return `${baseUrl}${sep}action=getConfig&key=${encodeURIComponent(CONFIG_KEY)}&_t=${Date.now()}`;
  }

  // ---------- Cloud Unlock Config ----------
  function loadCachedUnlocked() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY_UNLOCKED) || "null");
      if (Array.isArray(raw) && raw.length > 0) {
        const valid = raw.filter((id) => Boolean(testsById[id]));
        if (!valid.includes("test1")) valid.unshift("test1");
        unlockedTestIds = new Set(valid);
      }
    } catch {
      unlockedTestIds = new Set(["test1"]);
    }
  }

  function persistCachedUnlocked() {
    localStorage.setItem(STORAGE_KEY_UNLOCKED, JSON.stringify(Array.from(unlockedTestIds)));
  }

  async function fetchCloudUnlockedConfig() {
    const baseUrl = getAppsScriptUrl();
    if (!baseUrl) return false;
    try {
      const res = await fetch(buildGetConfigUrl(baseUrl));
      const data = await res.json();
      if (data && data.configSupported) {
        cloudConfigSupported = true;
        if (Array.isArray(data.value) && data.value.length > 0) {
          const valid = data.value.filter((id) => Boolean(testsById[id]));
          if (!valid.includes("test1")) valid.unshift("test1");
          unlockedTestIds = new Set(valid);
          persistCachedUnlocked();
        } else {
          unlockedTestIds = new Set(["test1"]);
          persistCachedUnlocked();
        }
        if (!unlockedTestIds.has(currentTestId)) {
          currentTestId = "test1";
          saveStudentSession();
          renderCurrentTest();
        }
        renderTestSelector();
        if (adminUnlocked) renderAdminUnlockManager();
        if (EF && EF.loadCloudGradingModes) EF.loadCloudGradingModes();
        return true;
      } else {
        cloudConfigSupported = false;
      }
    } catch {
      // Offline -> keep cached unlocked state
    }
    return false;
  }

  async function saveUnlockedConfigToCloud(newUnlockedArray) {
    const valid = newUnlockedArray.filter((id) => Boolean(testsById[id]));
    if (!valid.includes("test1")) valid.unshift("test1");

    unlockedTestIds = new Set(valid);
    persistCachedUnlocked();
    if (!unlockedTestIds.has(currentTestId)) {
      currentTestId = "test1";
      saveStudentSession();
      renderCurrentTest();
    }
    renderTestSelector();
    renderAdminUnlockManager();

    const baseUrl = getAppsScriptUrl();
    if (!baseUrl) {
      $("unlockSyncStatus").textContent = "Đã lưu trạng thái mở khóa cục bộ (chưa cấu hình URL Google Sheets).";
      return;
    }

    $("unlockSyncStatus").textContent = "Đang đồng bộ trạng thái mở khóa lên Google Sheets cho toàn bộ học viên...";
    try {
      const res = await fetch(baseUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "setConfig",
          passcode: adminSessionPasscode,
          key: CONFIG_KEY,
          value: Array.from(unlockedTestIds)
        })
      });
      const respData = await res.json().catch(() => null);
      if (respData && respData.status === "unauthorized") {
        $("lockAdminBtn").click();
        return;
      }

      const verified = await fetchCloudUnlockedConfig();
      if (verified && cloudConfigSupported) {
        const names = testsList.filter((t) => unlockedTestIds.has(t.id)).map((t) => getAdminBaseLabel(t)).join(", ");
        $("unlockSyncStatus").textContent = `✓ Đã đồng bộ lên Google Sheets! Các đề đang mở: ${names}.`;
      } else {
        $("unlockSyncStatus").textContent = "Đã lưu cục bộ. Lưu ý: Hãy cập nhật mã Code.gs v4.1 trên Apps Script để đồng bộ mở khóa sang máy học viên.";
        $("v1UpgradeBanner").classList.remove("hidden");
      }
    } catch {
      $("unlockSyncStatus").textContent = "Đã lưu cục bộ (không thể kết nối Google Sheets).";
    }
  }

  // ---------- Local Results & Auto-Save Student Session ----------
  function getLocalResults() {
    try {
      const v2 = JSON.parse(localStorage.getItem(STORAGE_KEY_RESULTS) || "[]");
      const v1 = JSON.parse(localStorage.getItem(LEGACY_KEY_RESULTS) || "[]");
      return [...v2, ...v1];
    } catch {
      return [];
    }
  }

  function saveLocalResult(entry) {
    let existing = [];
    try {
      existing = JSON.parse(localStorage.getItem(STORAGE_KEY_RESULTS) || "[]");
    } catch {
      existing = [];
    }
    existing.unshift(entry);
    localStorage.setItem(STORAGE_KEY_RESULTS, JSON.stringify(existing));
  }

  function markLocalEntrySynced(id) {
    try {
      const list = JSON.parse(localStorage.getItem(STORAGE_KEY_RESULTS) || "[]");
      let changed = false;
      list.forEach((item) => {
        if (item.id === id) {
          item.source = "Cloud";
          changed = true;
        }
      });
      if (changed) localStorage.setItem(STORAGE_KEY_RESULTS, JSON.stringify(list));
    } catch {
      // Ignore
    }
  }

  function saveStudentSession() {
    try {
      const submittedTests = {};
      const partialDrafts = {};
      testsList.forEach((t) => {
        const st = submissionsByTest[t.id];
        if (st && (st.part3 || st.part4)) {
          submittedTests[t.id] = st;
          // Also keep any unsubmitted part's selections on a partially submitted test
          if (!(st.part3 && st.part4) && answersByTest[t.id]) {
            partialDrafts[t.id] = answersByTest[t.id];
          }
        }
      });
      localStorage.setItem(
        STORAGE_KEY_STUDENT_SESSION,
        JSON.stringify({
          studentName,
          currentTestId,
          submittedTests,
          partialDrafts,
          updatedAt: new Date().toISOString()
        })
      );
    } catch {
      // Ignore quota errors
    }
  }

  function loadStudentSession() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY_STUDENT_SESSION) || "null");
      if (!raw || typeof raw !== "object") return;
      if (typeof raw.studentName === "string" && raw.studentName.trim().length >= 2) {
        studentName = raw.studentName.trim();
        if (EF) EF.ensureStudent(studentName);
        $("studentNameDisplay").textContent = studentName;
        $("studentBadge").classList.remove("hidden");
        nameModal.classList.add("hidden");
      }
      if (raw.submittedTests && typeof raw.submittedTests === "object") {
        testsList.forEach((t) => {
          const st = raw.submittedTests[t.id];
          if (st && typeof st === "object") {
            submissionsByTest[t.id] = {
              part3: st.part3 || null,
              part4: st.part4 || null
            };
            const restoredAns = { ...((raw.partialDrafts && raw.partialDrafts[t.id]) || {}) };
            if (st.part3 && st.part3.selectedAnswers) Object.assign(restoredAns, st.part3.selectedAnswers);
            if (st.part4 && st.part4.selectedAnswers) Object.assign(restoredAns, st.part4.selectedAnswers);
            answersByTest[t.id] = restoredAns;
          }
        });
      }
      if (raw.currentTestId && testsById[raw.currentTestId] && unlockedTestIds.has(raw.currentTestId)) {
        currentTestId = raw.currentTestId;
      }
    } catch {
      // Ignore malformed session
    }
  }

  // ---------- Tabs ----------
  function switchTab(tab) {
    const isTest = tab === "test";
    $("tabTestBtn").classList.toggle("active", isTest);
    $("tabAdminBtn").classList.toggle("active", !isTest);
    $("testTab").classList.toggle("hidden", !isTest);
    $("adminTab").classList.toggle("hidden", isTest);
    if (!isTest) {
      nameModal.classList.add("hidden");
      if (adminUnlocked) {
        renderAdminUnlockManager();
        fetchCloudUnlockedConfig();
        loadAdminResults();
      } else {
        setTimeout(() => $("adminPasscodeInput").focus(), 50);
      }
    } else {
      fetchCloudUnlockedConfig();
      if (!studentName) {
        nameModal.classList.remove("hidden");
      }
    }
  }

  $("tabTestBtn").addEventListener("click", () => switchTab("test"));
  $("tabAdminBtn").addEventListener("click", () => switchTab("admin"));
  $("modalAdminBtn").addEventListener("click", () => switchTab("admin"));

  // ---------- Name Modal ----------
  $("nameForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const val = studentNameInput.value.trim();
    if (val.length < 2) {
      $("nameError").classList.remove("hidden");
      return;
    }
    $("nameError").classList.add("hidden");
    const prev = studentName;
    studentName = val;
    if (EF) EF.ensureStudent(val);
    if (prev && prev.toLowerCase() !== val.toLowerCase()) {
      testsList.forEach((t) => {
        answersByTest[t.id] = {};
        submissionsByTest[t.id] = { part3: null, part4: null };
      });
      currentTestId = "test1";
    }
    $("studentNameDisplay").textContent = val;
    $("studentBadge").classList.remove("hidden");
    nameModal.classList.add("hidden");
    saveStudentSession();
    renderTestSelector();
    renderCurrentTest();
  });

  $("changeStudentBtn").addEventListener("click", () => {
    studentNameInput.value = studentName;
    $("nameError").classList.add("hidden");
    nameModal.classList.remove("hidden");
    setTimeout(() => {
      studentNameInput.focus();
      studentNameInput.select();
    }, 30);
  });

  // ---------- Sequential Test Selector ----------
  let toastTimer = null;
  function showLockedMessage(msg) {
    const el = $("lockedToast");
    el.textContent = msg;
    el.classList.remove("hidden");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 4000);
  }

  function renderTestSelector() {
    const bar = $("testSelectorBar");
    bar.innerHTML = "";
    testsList.forEach((t) => {
      const isUnlocked = unlockedTestIds.has(t.id);
      const isActive = t.id === currentTestId;
      const st = submissionsByTest[t.id] || { part3: null, part4: null };

      const btn = document.createElement("button");
      btn.type = "button";
      btn.id = `select-${t.id}`;
      btn.className = `test-chip${isActive ? " active" : ""}${!isUnlocked ? " locked" : ""}`;

      const icon = isUnlocked ? "" : "🔒 ";
      let html = `<span>${icon}${escapeHtml(t.title)}</span>`;
      if (st.part3 && st.part4) {
        html += `<span class="test-chip-done">✓ ${st.part3.score + st.part4.score}/69</span>`;
      } else if (st.part3) {
        html += `<span class="test-chip-partial">P3: ${st.part3.score}/39</span>`;
      } else if (st.part4) {
        html += `<span class="test-chip-partial">P4: ${st.part4.score}/30</span>`;
      }
      btn.innerHTML = html;

      btn.addEventListener("click", async () => {
        if (!unlockedTestIds.has(t.id)) {
          btn.disabled = true;
          await fetchCloudUnlockedConfig();
          btn.disabled = false;
          if (!unlockedTestIds.has(t.id)) {
            showLockedMessage(`🔒 ${t.title} hiện đang khóa. Vui lòng hoàn thành đề đang mở và đợi giảng viên mở khóa ${t.title}.`);
            return;
          }
        }
        $("lockedToast").classList.add("hidden");
        if (currentTestId !== t.id) {
          currentTestId = t.id;
          activeFilter = "all";
          saveStudentSession();
          renderTestSelector();
          renderCurrentTest();
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      });

      bar.appendChild(btn);
    });
  }

  $("refreshUnlockStudentBtn").addEventListener("click", async () => {
    const btn = $("refreshUnlockStudentBtn");
    btn.textContent = "Đang kiểm tra...";
    await fetchCloudUnlockedConfig();
    btn.textContent = "✓ Đã cập nhật";
    setTimeout(() => {
      btn.textContent = "↻ Cập nhật trạng thái đề";
    }, 1800);
  });

  // ---------- Part Filter ----------
  function applyPartFilter(f, shouldScroll) {
    activeFilter = f;
    document.querySelectorAll(".part-filter-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.filter === f);
    });
    ["part3", "part4"].forEach((pid) => {
      const sec = $(`section-${pid}`);
      if (sec) sec.classList.toggle("hidden", f !== "all" && f !== pid);
    });
    pillsEl.querySelectorAll("[data-part]").forEach((el) => {
      el.classList.toggle("hidden", f !== "all" && el.dataset.part !== f);
    });
    if (shouldScroll) {
      const target = f === "all" ? partsContainer : $(`section-${f}`);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  document.querySelectorAll(".part-filter-btn").forEach((btn) => {
    btn.addEventListener("click", () => applyPartFilter(btn.dataset.filter, true));
  });

  // ---------- Render Active Test ----------
  function countAnsweredInRange(ansMap, startQ, endQ) {
    let c = 0;
    for (let n = startQ; n <= endQ; n++) {
      if (ansMap[n]) c++;
    }
    return c;
  }

  function renderCurrentTest() {
    const test = testsById[currentTestId];
    if (!test) return;

    const currentAnswers = answersByTest[currentTestId] || {};
    const st = submissionsByTest[currentTestId] || { part3: null, part4: null };

    $("activeTestBadge").textContent = test.title;
    $("submitTestLabel").textContent = test.title;

    partsContainer.innerHTML = "";
    pillsEl.innerHTML = "";

    test.parts.forEach((part) => {
      const isPartSubmitted = Boolean(st[part.id]);

      const label = document.createElement("div");
      label.className = "pill-group-label";
      label.dataset.part = part.id;
      label.textContent = `${part.title} (${part.start}–${part.end})`;
      pillsEl.appendChild(label);

      const section = document.createElement("section");
      section.className = "part-section";
      section.id = `section-${part.id}`;
      section.innerHTML = `
        <div class="part-header">
          <div class="part-header-top">
            <h2>${escapeHtml(test.title)} • ${escapeHtml(part.title)}</h2>
            <span class="part-badge">${escapeHtml(part.badge)}</span>
          </div>
          <p class="part-directions">${escapeHtml(part.directions)}</p>
        </div>
      `;

      const list = document.createElement("div");
      list.className = "groups-list";

      part.groups.forEach((group) => {
        const card = document.createElement("article");
        card.className = "group-card";
        card.innerHTML = `<div class="group-header">${escapeHtml(group.title)}</div>`;

        if (group.graphic) {
          const dims = GRAPHIC_DIMS[group.graphic];
          const dimAttrs = dims ? ` width="${dims.w}" height="${dims.h}"` : "";
          const gwrap = document.createElement("div");
          gwrap.className = "group-graphic";
          gwrap.innerHTML = `<div class="group-graphic-label">Graphic (Questions ${escapeHtml(group.range)})</div>
            <img src="${escapeHtml(group.graphic)}" alt="Graphic for questions ${escapeHtml(group.range)}"${dimAttrs} loading="lazy" />`;
          card.appendChild(gwrap);
        }

        const qGrid = document.createElement("div");
        qGrid.className = "group-questions";

        group.questions.forEach((q) => {
          const pill = document.createElement("button");
          pill.type = "button";
          pill.className = "q-pill";
          pill.id = `pill-${q.number}`;
          pill.dataset.part = part.id;
          pill.textContent = q.number;
          pill.addEventListener("click", () => {
            const pId = partOf(q.number);
            const sec = $(`section-${pId}`);
            if (sec && sec.classList.contains("hidden")) {
              applyPartFilter("all", false);
            }
            $(`question-${q.number}`).scrollIntoView({ behavior: "smooth", block: "center" });
          });
          pillsEl.appendChild(pill);

          const item = document.createElement("div");
          item.className = "question-item";
          item.id = `question-${q.number}`;

          const prompt = document.createElement("div");
          prompt.className = "question-prompt";
          prompt.innerHTML = `<span class="question-num">${q.number}.</span> ${escapeHtml(q.prompt)}`;
          item.appendChild(prompt);

          const opts = document.createElement("div");
          opts.className = "options-list";
          ["A", "B", "C", "D"].forEach((L) => {
            const lbl = document.createElement("label");
            lbl.className = `option-label${isPartSubmitted ? " locked" : ""}`;
            lbl.id = `opt-${q.number}-${L}`;
            const radio = document.createElement("input");
            radio.type = "radio";
            radio.name = `q_${currentTestId}_${q.number}`;
            radio.value = L;
            radio.checked = currentAnswers[q.number] === L;
            radio.disabled = isPartSubmitted;
            radio.addEventListener("change", () => {
              if (submissionsByTest[currentTestId][part.id]) return;
              answersByTest[currentTestId][q.number] = L;
              updateProgressAndControls();
            });
            const span = document.createElement("span");
            span.textContent = `(${L}) ${q.options[L]}`;
            lbl.appendChild(radio);
            lbl.appendChild(span);
            opts.appendChild(lbl);
          });
          item.appendChild(opts);

          const fb = document.createElement("div");
          fb.className = "question-feedback hidden";
          fb.id = `feedback-${q.number}`;
          item.appendChild(fb);

          qGrid.appendChild(item);
        });

        card.appendChild(qGrid);
        list.appendChild(card);
      });

      section.appendChild(list);

      // Per-Part inline submit / status footer
      const partFooter = document.createElement("div");
      partFooter.className = "part-submit-footer";
      partFooter.id = `partFooter-${part.id}`;
      const partTotal = part.id === "part3" ? P3_TOTAL : P4_TOTAL;
      const partLabel = part.id === "part3" ? "Part 3" : "Part 4";
      partFooter.innerHTML = `
        <div id="partFooterInfo-${part.id}" class="part-submit-info">
          ${partLabel}: Đã chọn 0 / ${partTotal} câu
        </div>
        <div id="partFooterActions-${part.id}"></div>
      `;
      section.appendChild(partFooter);

      partsContainer.appendChild(section);
    });

    applyPartFilter(activeFilter, false);

    // Apply answer-key review UI ONLY to submitted part(s)
    if (st.part3) applyPartAnswerKeyReview(test, "part3", currentAnswers);
    if (st.part4) applyPartAnswerKeyReview(test, "part4", currentAnswers);

    updateProgressAndControls();
    renderResultBanner();
    refreshStartGate();
  }

  function refreshStartGate() {
    if (!EF) return;
    const test = testsById[currentTestId];
    const st = submissionsByTest[currentTestId] || { part3: null, part4: null };
    const hasStartedOrSubmitted = Boolean(st.part3 || st.part4 || EF.isStarted(currentTestId));
    const label = test ? test.title : currentTestId;
    EF.syncStartGate({
      isActiveOrDone: hasStartedOrSubmitted,
      badge: `ETS 2026 PART 3 & PART 4 • ${label.toUpperCase()}`,
      title: `Sẵn sàng làm ${label}`,
      subtitle: `${label} gồm 69 câu hỏi (Part 3: 32–70 • Part 4: 71–100). Nhấn Bắt đầu làm bài để mở đề và tính thời gian làm bài.`,
      chips: [`Học viên: ${studentName || "Chưa nhập"}`, label, "Part 3 (39) + Part 4 (30)"],
      buttonText: `▶ Bắt đầu làm bài (${label})`,
      onStart: () => {
        EF.startTimer(currentTestId);
        EF.startTimer(`${currentTestId}_p3`);
        EF.startTimer(`${currentTestId}_p4`);
        refreshStartGate();
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });
  }

  // Applies grading review UI according to cloud grading mode (show_answers | right_wrong_only | score_only)
  function applyPartAnswerKeyReview(test, partId, chosenAnswers) {
    const startQ = partId === "part3" ? P3_START : P4_START;
    const endQ = partId === "part3" ? P3_END : P4_END;
    const keyMap = test.answerKey;
    const mode = EF && EF.getGradingMode ? EF.getGradingMode(test.id) : "show_answers";

    for (let n = startQ; n <= endQ; n++) {
      const correct = keyMap[String(n)];
      const chosen = chosenAnswers[n] || null;
      const ok = chosen === correct;

      document.querySelectorAll(`input[name="q_${test.id}_${n}"]`).forEach((i) => (i.disabled = true));
      ["A", "B", "C", "D"].forEach((L) => {
        const lbl = $(`opt-${n}-${L}`);
        if (lbl) {
          lbl.classList.add("locked");
          lbl.classList.remove("correct-answer", "wrong-selected", "chosen-correct", "chosen-wrong");
        }
      });

      const qEl = $(`question-${n}`);
      if (qEl) qEl.classList.remove("is-correct", "is-wrong");

      const pill = $(`pill-${n}`);
      if (pill) pill.classList.remove("answered", "correct", "wrong");

      const fb = $(`feedback-${n}`);
      if (mode === "score_only") {
        if (pill) pill.classList.toggle("answered", Boolean(chosen));
        if (fb) {
          fb.textContent = "";
          fb.classList.add("hidden");
        }
        continue;
      }

      if (qEl) qEl.classList.add(ok ? "is-correct" : "is-wrong");
      if (pill) pill.classList.add(ok ? "correct" : "wrong");

      if (mode === "right_wrong_only") {
        if (chosen) {
          const chosenOpt = $(`opt-${n}-${chosen}`);
          if (chosenOpt) chosenOpt.classList.add(ok ? "chosen-correct" : "chosen-wrong");
        }
        if (fb) {
          fb.classList.remove("hidden");
          fb.textContent = ok
            ? `✓ Đúng — Bạn chọn (${chosen})`
            : chosen
              ? `✗ Sai — Bạn chọn (${chosen})`
              : "✗ Sai — Chưa chọn đáp án";
        }
      } else {
        const correctOpt = $(`opt-${n}-${correct}`);
        if (correctOpt) correctOpt.classList.add("correct-answer");
        if (!ok && chosen) {
          const wrongOpt = $(`opt-${n}-${chosen}`);
          if (wrongOpt) wrongOpt.classList.add("wrong-selected");
        }
        if (fb) {
          fb.classList.remove("hidden");
          fb.textContent = ok
            ? `✓ Chính xác (${correct})`
            : chosen
              ? `✗ Bạn chọn (${chosen}) — Đáp án đúng: (${correct})`
              : `✗ Chưa chọn — Đáp án đúng: (${correct})`;
        }
      }
    }
  }

  function updateProgressAndControls() {
    const test = testsById[currentTestId];
    if (!test) return;
    const ans = answersByTest[currentTestId] || {};
    const st = submissionsByTest[currentTestId] || { part3: null, part4: null };

    const p3Ans = countAnsweredInRange(ans, P3_START, P3_END);
    const p4Ans = countAnsweredInRange(ans, P4_START, P4_END);
    const totalAns = p3Ans + p4Ans;

    $("answeredCount").textContent = totalAns;
    $("answeredP3Count").textContent = p3Ans;
    $("answeredP4Count").textContent = p4Ans;
    $("answeredCountBottom").textContent = totalAns;
    $("bottomSubCounts").textContent = `Part 3: ${p3Ans}/39 • Part 4: ${p4Ans}/30`;
    $("progressFill").style.width = `${Math.round((totalAns / TOTAL) * 100)}%`;

    // Update nav pills for unsubmitted parts only
    if (!st.part3) {
      for (let n = P3_START; n <= P3_END; n++) {
        const pill = $(`pill-${n}`);
        if (pill) pill.classList.toggle("answered", Boolean(ans[n]));
      }
    }
    if (!st.part4) {
      for (let n = P4_START; n <= P4_END; n++) {
        const pill = $(`pill-${n}`);
        if (pill) pill.classList.toggle("answered", Boolean(ans[n]));
      }
    }

    // Update per-part footers
    updateSinglePartFooter("part3", "Part 3", p3Ans, P3_TOTAL, st.part3);
    updateSinglePartFooter("part4", "Part 4", p4Ans, P4_TOTAL, st.part4);

    // Update main bottom submit bar
    const p3Btn = $("submitPart3Btn");
    const p4Btn = $("submitPart4Btn");
    const fullBtn = $("submitFullTestBtn");

    if (st.part3 && st.part4) {
      $("submitBar").classList.add("hidden");
    } else {
      $("submitBar").classList.remove("hidden");
      if (!st.part3 && !st.part4) {
        p3Btn.classList.remove("hidden");
        p4Btn.classList.remove("hidden");
        fullBtn.classList.remove("hidden");
        p3Btn.disabled = false;
        p4Btn.disabled = false;
        fullBtn.disabled = false;
        p3Btn.textContent = `Nộp riêng Part 3 (${p3Ans}/39)`;
        p4Btn.textContent = `Nộp riêng Part 4 (${p4Ans}/30)`;
        fullBtn.textContent = "Nộp cả Test (69 câu)";
      } else if (st.part3 && !st.part4) {
        p3Btn.classList.remove("hidden");
        p3Btn.disabled = true;
        p3Btn.textContent = `✓ Part 3 đã nộp (${st.part3.score}/39)`;
        p4Btn.classList.add("hidden");
        fullBtn.classList.remove("hidden");
        fullBtn.disabled = false;
        fullBtn.textContent = `Nộp tiếp Part 4 (${p4Ans}/30 câu)`;
      } else if (!st.part3 && st.part4) {
        p4Btn.classList.remove("hidden");
        p4Btn.disabled = true;
        p4Btn.textContent = `✓ Part 4 đã nộp (${st.part4.score}/30)`;
        p3Btn.classList.add("hidden");
        fullBtn.classList.remove("hidden");
        fullBtn.disabled = false;
        fullBtn.textContent = `Nộp tiếp Part 3 (${p3Ans}/39 câu)`;
      }
    }
  }

  function updateSinglePartFooter(partId, partLabel, ansCount, partTotal, partSub) {
    const footer = $(`partFooter-${partId}`);
    const info = $(`partFooterInfo-${partId}`);
    const actions = $(`partFooterActions-${partId}`);
    if (!footer || !info || !actions) return;

    actions.innerHTML = "";
    if (partSub) {
      footer.classList.add("is-submitted");
      const wrong = partTotal - partSub.score;
      info.textContent = `✓ Đã nộp ${partLabel}: Đúng ${partSub.score}/${partTotal} câu • Sai ${wrong} câu (${partSub.percentage}%) — Đã hiển thị đáp án đúng ở trên.`;
      const retakePartBtn = document.createElement("button");
      retakePartBtn.type = "button";
      retakePartBtn.className = "btn btn-sm btn-secondary";
      retakePartBtn.textContent = `Làm lại ${partLabel}`;
      retakePartBtn.addEventListener("click", () => retakeScope(partId));
      actions.appendChild(retakePartBtn);
    } else {
      footer.classList.remove("is-submitted");
      info.textContent = `${partLabel}: Đã chọn ${ansCount} / ${partTotal} câu (chỉ hiện đáp án đúng sau khi nộp)`;
      const submitPartBtn = document.createElement("button");
      submitPartBtn.type = "button";
      submitPartBtn.className = "btn btn-sm btn-outline-primary";
      submitPartBtn.textContent = `Nộp riêng ${partLabel} (${partTotal} câu)`;
      submitPartBtn.addEventListener("click", () => handleSubmitScope(partId));
      actions.appendChild(submitPartBtn);
    }
  }

  function renderResultBanner() {
    const test = testsById[currentTestId];
    if (!test) return;
    const st = submissionsByTest[currentTestId] || { part3: null, part4: null };

    if (!st.part3 && !st.part4) {
      $("resultBanner").classList.add("hidden");
      $("cloudStatusBadge").textContent = "Sẵn sàng";
      return;
    }

    $("resultBanner").classList.remove("hidden");
    $("cloudStatusBadge").textContent = st.part3 && st.part4 ? "Đã nộp đủ 2 phần" : "Đã nộp 1 phần";
    $("resultStudentName").textContent = (st.part3 && st.part3.name) || (st.part4 && st.part4.name) || studentName;
    $("resultTestName").textContent = test.title;

    const chips = $("resultBreakdownChips");
    const retakeWrap = $("resultRetakeActions");
    chips.innerHTML = "";
    retakeWrap.innerHTML = "";

    if (st.part3 && st.part4) {
      const combinedScore = st.part3.score + st.part4.score;
      const combinedWrong = TOTAL - combinedScore;
      const pct = Math.round((combinedScore / TOTAL) * 100);
      $("resultBannerTitle").textContent = `KẾT QUẢ ${test.title.toUpperCase()} (CẢ TEST)`;
      $("finalScore").textContent = combinedScore;
      $("finalTotal").textContent = TOTAL;
      $("finalPercent").textContent = `${pct}%`;
      chips.innerHTML = `
        <span class="sub-score-chip is-right">✓ Tổng đúng: ${combinedScore} / 69</span>
        <span class="sub-score-chip is-wrong">✗ Tổng sai: ${combinedWrong} / 69</span>
        <span class="sub-score-chip">Part 3: ${st.part3.score} / 39</span>
        <span class="sub-score-chip">Part 4: ${st.part4.score} / 30</span>
      `;
      $("saveStatusText").textContent = st.part4.saveStatus || st.part3.saveStatus || "Đã tự động lưu bài làm.";
      const modeFull = EF && EF.getGradingMode ? EF.getGradingMode(test.id) : "show_answers";
      $("resultHintNote").textContent =
        modeFull === "score_only"
          ? "Chế độ hiện tại chỉ hiển thị tổng điểm bài làm."
          : modeFull === "right_wrong_only"
            ? "Kéo xuống để xem câu Đúng/Sai của 69 câu (đáp án đúng đang được ẩn)."
            : "Kéo xuống để xem đáp án đúng của toàn bộ 69 câu (Part 3 & Part 4): câu đúng tô xanh, câu sai tô đỏ kèm đáp án đúng.";

      addRetakeBtn(retakeWrap, "Làm lại cả đề này", "full", "btn-primary");
      addRetakeBtn(retakeWrap, "Chỉ làm lại Part 3", "part3", "btn-secondary");
      addRetakeBtn(retakeWrap, "Chỉ làm lại Part 4", "part4", "btn-secondary");
    } else if (st.part3) {
      const wrong = P3_TOTAL - st.part3.score;
      $("resultBannerTitle").textContent = `KẾT QUẢ ${test.title.toUpperCase()} • PART 3`;
      $("finalScore").textContent = st.part3.score;
      $("finalTotal").textContent = P3_TOTAL;
      $("finalPercent").textContent = `${st.part3.percentage}%`;
      chips.innerHTML = `
        <span class="sub-score-chip is-right">✓ Part 3 đúng: ${st.part3.score} / 39</span>
        <span class="sub-score-chip is-wrong">✗ Part 3 sai: ${wrong} / 39</span>
        <span class="sub-score-chip">Part 4 (30 câu): Đang mở để làm tiếp</span>
      `;
      $("saveStatusText").textContent = st.part3.saveStatus || "Đã tự động lưu Part 3.";
      const modeP3 = EF && EF.getGradingMode ? EF.getGradingMode(test.id) : "show_answers";
      $("resultHintNote").textContent =
        modeP3 === "score_only"
          ? "Đã lưu Part 3 (chế độ chỉ hiện tổng điểm). Part 4 (71–100) vẫn đang mở bên dưới."
          : modeP3 === "right_wrong_only"
            ? "Đã hiện Đúng/Sai cho Part 3 (đáp án đúng đang ẩn). Part 4 (71–100) vẫn đang mở bên dưới."
            : "Đã mở đáp án chi tiết cho Part 3 (32–70). Part 4 (71–100) vẫn đang mở bên dưới để bạn làm tiếp.";
      addRetakeBtn(retakeWrap, "Làm lại Part 3", "part3", "btn-secondary");
    } else if (st.part4) {
      const wrong = P4_TOTAL - st.part4.score;
      $("resultBannerTitle").textContent = `KẾT QUẢ ${test.title.toUpperCase()} • PART 4`;
      $("finalScore").textContent = st.part4.score;
      $("finalTotal").textContent = P4_TOTAL;
      $("finalPercent").textContent = `${st.part4.percentage}%`;
      chips.innerHTML = `
        <span class="sub-score-chip is-right">✓ Part 4 đúng: ${st.part4.score} / 30</span>
        <span class="sub-score-chip is-wrong">✗ Part 4 sai: ${wrong} / 30</span>
        <span class="sub-score-chip">Part 3 (39 câu): Đang mở để làm tiếp</span>
      `;
      $("saveStatusText").textContent = st.part4.saveStatus || "Đã tự động lưu Part 4.";
      $("resultHintNote").textContent = "Đã mở đáp án chi tiết cho Part 4 (71–100). Part 3 (32–70) vẫn đang mở để bạn làm tiếp.";
      const modeP4 = EF && EF.getGradingMode ? EF.getGradingMode(test.id) : "show_answers";
      if (modeP4 === "score_only") {
        $("resultHintNote").textContent = "Đã lưu Part 4 (chế độ chỉ hiện tổng điểm). Part 3 (32–70) vẫn đang mở bên dưới.";
      } else if (modeP4 === "right_wrong_only") {
        $("resultHintNote").textContent = "Đã hiện Đúng/Sai cho Part 4 (đáp án đúng đang ẩn). Part 3 (32–70) vẫn đang mở bên dưới.";
      }
      addRetakeBtn(retakeWrap, "Làm lại Part 4", "part4", "btn-secondary");
    }
  }

  function addRetakeBtn(container, text, scope, btnClass) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `btn btn-sm ${btnClass}`;
    b.textContent = text;
    b.addEventListener("click", () => retakeScope(scope));
    container.appendChild(b);
  }

  // ---------- Submit Handler (Part 3 Only / Part 4 Only / Full Test) ----------
  function scoreRange(test, ans, startQ, endQ) {
    let s = 0;
    const snap = {};
    for (let n = startQ; n <= endQ; n++) {
      if (ans[n]) snap[n] = ans[n];
      if (ans[n] && ans[n] === test.answerKey[String(n)]) s++;
    }
    return { score: s, selectedAnswers: snap };
  }

  async function handleSubmitScope(requestedScope) {
    if (!studentName) {
      nameModal.classList.remove("hidden");
      return;
    }
    if (!unlockedTestIds.has(currentTestId)) {
      showLockedMessage("Đề thi này hiện đang khóa.");
      return;
    }

    const test = testsById[currentTestId];
    const st = submissionsByTest[currentTestId];
    const ans = answersByTest[currentTestId] || {};

    // Resolve effective scope if one part was already submitted
    let scope = requestedScope;
    if (scope === "full") {
      if (st.part3 && st.part4) return;
      if (st.part3 && !st.part4) scope = "part4";
      else if (!st.part3 && st.part4) scope = "part3";
    } else if (scope === "part3" && st.part3) {
      return;
    } else if (scope === "part4" && st.part4) {
      return;
    }

    const submittedTestId = currentTestId;
    const adminBase = getAdminBaseLabel(test);
    let entryToSync = null;
    let detailsQuestions = [];

    function collectPartQuestions(partId) {
      const list = [];
      (test.parts || []).forEach((pt) => {
        if (partId === "full" || pt.id === partId) {
          pt.groups.forEach((g) => g.questions.forEach((q) => list.push(q)));
        }
      });
      return list;
    }

    if (scope === "part3") {
      const answered = countAnsweredInRange(ans, P3_START, P3_END);
      if (answered < P3_TOTAL && !confirm(`Bạn mới trả lời ${answered}/${P3_TOTAL} câu của Part 3 (${test.title}). Bạn vẫn muốn nộp riêng Part 3 chứ?`)) return;

      const { score, selectedAnswers } = scoreRange(test, ans, P3_START, P3_END);
      const percentage = Math.round((score / P3_TOTAL) * 100);
      const durationSeconds = EF ? (EF.getElapsedSeconds(`${submittedTestId}_p3`) || EF.getElapsedSeconds(submittedTestId)) : 0;
      const durationFormatted = EF ? EF.formatDuration(durationSeconds) : "";
      if (EF) {
        EF.clearTimer(`${submittedTestId}_p3`);
        if (!st.part4) EF.startTimer(`${submittedTestId}_p4`);
      }
      detailsQuestions = EF ? EF.buildQuestionDetails(collectPartQuestions("part3"), ans, test.answerKey) : [];

      entryToSync = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        testId: test.id,
        scope: "part3",
        testTitle: `${adminBase} • Part 3`,
        name: studentName,
        score,
        total: P3_TOTAL,
        percentage,
        durationSeconds,
        durationFormatted,
        sheet: SHEET_NAME,
        timestamp: new Date().toISOString(),
        source: "Local"
      };
      st.part3 = { ...entryToSync, selectedAnswers, saveStatus: "Đã tự động lưu bài làm • Đang đồng bộ Google Sheets..." };
      applyPartAnswerKeyReview(test, "part3", ans);
    } else if (scope === "part4") {
      const answered = countAnsweredInRange(ans, P4_START, P4_END);
      if (answered < P4_TOTAL && !confirm(`Bạn mới trả lời ${answered}/${P4_TOTAL} câu của Part 4 (${test.title}). Bạn vẫn muốn nộp riêng Part 4 chứ?`)) return;

      const { score, selectedAnswers } = scoreRange(test, ans, P4_START, P4_END);
      const percentage = Math.round((score / P4_TOTAL) * 100);
      const durationSeconds = EF ? (EF.getElapsedSeconds(`${submittedTestId}_p4`) || EF.getElapsedSeconds(submittedTestId)) : 0;
      const durationFormatted = EF ? EF.formatDuration(durationSeconds) : "";
      if (EF) {
        EF.clearTimer(`${submittedTestId}_p4`);
        if (!st.part3) EF.startTimer(`${submittedTestId}_p3`);
      }
      detailsQuestions = EF ? EF.buildQuestionDetails(collectPartQuestions("part4"), ans, test.answerKey) : [];

      entryToSync = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        testId: test.id,
        scope: "part4",
        testTitle: `${adminBase} • Part 4`,
        name: studentName,
        score,
        total: P4_TOTAL,
        percentage,
        durationSeconds,
        durationFormatted,
        sheet: SHEET_NAME,
        timestamp: new Date().toISOString(),
        source: "Local"
      };
      st.part4 = { ...entryToSync, selectedAnswers, saveStatus: "Đã tự động lưu bài làm • Đang đồng bộ Google Sheets..." };
      applyPartAnswerKeyReview(test, "part4", ans);
    } else {
      // Full test (69 questions)
      const answered = countAnsweredInRange(ans, P3_START, P4_END);
      if (answered < TOTAL && !confirm(`Bạn mới trả lời ${answered}/${TOTAL} câu của ${test.title}. Bạn vẫn muốn nộp cả Test chứ?`)) return;

      const r3 = scoreRange(test, ans, P3_START, P3_END);
      const r4 = scoreRange(test, ans, P4_START, P4_END);
      const totalScore = r3.score + r4.score;
      const percentage = Math.round((totalScore / TOTAL) * 100);
      const nowIso = new Date().toISOString();
      const durationSeconds = EF ? EF.getElapsedSeconds(submittedTestId) : 0;
      const durationFormatted = EF ? EF.formatDuration(durationSeconds) : "";
      if (EF) {
        EF.clearTimer(submittedTestId);
        EF.clearTimer(`${submittedTestId}_p3`);
        EF.clearTimer(`${submittedTestId}_p4`);
      }
      detailsQuestions = EF ? EF.buildQuestionDetails(collectPartQuestions("full"), ans, test.answerKey) : [];

      entryToSync = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        testId: test.id,
        scope: "full",
        testTitle: `${adminBase} • Cả Test`,
        name: studentName,
        score: totalScore,
        part3: r3.score,
        part4: r4.score,
        total: TOTAL,
        percentage,
        durationSeconds,
        durationFormatted,
        sheet: SHEET_NAME,
        timestamp: nowIso,
        source: "Local"
      };

      const initMsg = "Đã tự động lưu bài làm • Đang đồng bộ Google Sheets...";
      st.part3 = {
        id: `${entryToSync.id}-p3`,
        name: studentName,
        score: r3.score,
        total: P3_TOTAL,
        percentage: Math.round((r3.score / P3_TOTAL) * 100),
        selectedAnswers: r3.selectedAnswers,
        timestamp: nowIso,
        saveStatus: initMsg
      };
      st.part4 = {
        id: `${entryToSync.id}-p4`,
        name: studentName,
        score: r4.score,
        total: P4_TOTAL,
        percentage: Math.round((r4.score / P4_TOTAL) * 100),
        selectedAnswers: r4.selectedAnswers,
        timestamp: nowIso,
        saveStatus: initMsg
      };
      applyPartAnswerKeyReview(test, "part3", ans);
      applyPartAnswerKeyReview(test, "part4", ans);
    }

    saveLocalResult(entryToSync);
    saveStudentSession();
    renderTestSelector();
    updateProgressAndControls();
    renderResultBanner();
    window.scrollTo({ top: 0, behavior: "smooth" });

    // Sync to Google Sheets
    const baseUrl = getAppsScriptUrl();
    const updateStatus = (msg) => {
      const targetSub = submissionsByTest[submittedTestId];
      if (!targetSub) return;
      if (scope === "part3" && targetSub.part3) targetSub.part3.saveStatus = msg;
      else if (scope === "part4" && targetSub.part4) targetSub.part4.saveStatus = msg;
      else {
        if (targetSub.part3) targetSub.part3.saveStatus = msg;
        if (targetSub.part4) targetSub.part4.saveStatus = msg;
      }
      saveStudentSession();
      if (currentTestId === submittedTestId) renderResultBanner();
    };

    if (baseUrl) {
      $("cloudStatusBadge").textContent = "Đang đồng bộ...";
      try {
        const res = await fetch(buildSheetSyncUrl(baseUrl), {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({
            ...entryToSync,
            examLabel: `ETS 2026 Part 3 & Part 4 — ${entryToSync.testTitle}`,
            questionDetails: detailsQuestions
          })
        });
        const respData = await res.json().catch(() => null);
        const ok = res.ok && (!respData || respData.status === "ok" || respData.result === "success");
        if (ok) {
          markLocalEntrySynced(entryToSync.id);
          updateStatus("Đã tự động lưu bài làm trên trình duyệt & đồng bộ Google Sheets.");
        } else {
          updateStatus("Đã tự động lưu bài làm trên trình duyệt (Google Sheets phản hồi lỗi đồng bộ).");
        }
      } catch {
        updateStatus("Đã tự động lưu bài làm trên trình duyệt (không thể kết nối Google Sheets).");
      }
    } else {
      updateStatus("Đã tự động lưu bài làm trên trình duyệt này.");
    }
  }

  $("submitPart3Btn").addEventListener("click", () => handleSubmitScope("part3"));
  $("submitPart4Btn").addEventListener("click", () => handleSubmitScope("part4"));
  $("submitFullTestBtn").addEventListener("click", () => handleSubmitScope("full"));

  function retakeScope(scope) {
    const test = testsById[currentTestId];
    if (!test) return;
    const scopeName = scope === "part3" ? `Part 3 của ${test.title}` : scope === "part4" ? `Part 4 của ${test.title}` : `toàn bộ ${test.title}`;
    if (!confirm(`Bạn muốn xóa bài làm đã lưu của ${scopeName} để làm lại từ đầu chứ?`)) return;

    const st = submissionsByTest[currentTestId];
    const ans = answersByTest[currentTestId] || {};
    if (scope === "part3" || scope === "full") {
      st.part3 = null;
      for (let n = P3_START; n <= P3_END; n++) delete ans[n];
      if (EF) {
        if (scope === "full" || !st.part4) EF.clearTimer(`${currentTestId}_p3`);
        else EF.startTimer(`${currentTestId}_p3`);
      }
    }
    if (scope === "part4" || scope === "full") {
      st.part4 = null;
      for (let n = P4_START; n <= P4_END; n++) delete ans[n];
      if (EF) {
        if (scope === "full" || !st.part3) EF.clearTimer(`${currentTestId}_p4`);
        else EF.startTimer(`${currentTestId}_p4`);
      }
    }
    if (EF && !st.part3 && !st.part4) {
      EF.clearTimer(currentTestId);
    }
    saveStudentSession();
    renderTestSelector();
    renderCurrentTest();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ---------- Admin Sequential Unlock Manager & Server-Side Auth ----------
  function renderAdminUnlockManager() {
    const grid = $("adminUnlockGrid");
    if (!grid) return;
    grid.innerHTML = "";

    const nextLocked = testsList.find((t) => !unlockedTestIds.has(t.id));
    if (nextLocked) {
      $("unlockNextBtn").disabled = false;
      $("unlockNextBtn").textContent = `🔓 Mở khóa tiếp theo (${getAdminBaseLabel(nextLocked)})`;
    } else {
      $("unlockNextBtn").disabled = true;
      $("unlockNextBtn").textContent = `✓ Đã mở khóa đủ Test 1 – Test ${testsList.length}`;
    }

    testsList.forEach((t, idx) => {
      const isOpen = unlockedTestIds.has(t.id);
      const adminLabel = getAdminBaseLabel(t);
      const item = document.createElement("div");
      item.className = `unlock-item${isOpen ? " is-open" : ""}`;

      const topRow = document.createElement("div");
      topRow.className = "unlock-item-top";
      topRow.innerHTML = `
        <span class="unlock-test-name">${escapeHtml(adminLabel)}</span>
        <span class="unlock-badge ${isOpen ? "open" : "closed"}">${isOpen ? "Đang mở" : "Đang khóa 🔒"}</span>
      `;
      item.appendChild(topRow);

      if (t.id === "test1") {
        const fixedBtn = document.createElement("button");
        fixedBtn.type = "button";
        fixedBtn.className = "btn btn-sm btn-secondary";
        fixedBtn.disabled = true;
        fixedBtn.textContent = "Mở mặc định";
        item.appendChild(fixedBtn);
      } else {
        const prevTest = testsList[idx - 1];
        const prevOpen = prevTest ? unlockedTestIds.has(prevTest.id) : true;
        const actionBtn = document.createElement("button");
        actionBtn.type = "button";
        if (isOpen) {
          actionBtn.className = "btn btn-sm btn-outline";
          actionBtn.textContent = `Khóa ${adminLabel}`;
          actionBtn.addEventListener("click", () => {
            const keep = testsList.slice(0, idx).map((x) => x.id).filter((id) => unlockedTestIds.has(id));
            saveUnlockedConfigToCloud(keep);
          });
        } else {
          actionBtn.className = `btn btn-sm ${prevOpen ? "btn-primary" : "btn-secondary"}`;
          actionBtn.textContent = prevOpen ? `🔓 Mở khóa ${adminLabel}` : `Mở theo thứ tự (đến ${adminLabel})`;
          actionBtn.addEventListener("click", () => {
            const openUpToHere = testsList.slice(0, idx + 1).map((x) => x.id);
            saveUnlockedConfigToCloud(openUpToHere);
          });
        }
        item.appendChild(actionBtn);
      }

      grid.appendChild(item);
    });
  }

  $("unlockNextBtn").addEventListener("click", () => {
    const nextIdx = testsList.findIndex((t) => !unlockedTestIds.has(t.id));
    if (nextIdx !== -1) {
      saveUnlockedConfigToCloud(testsList.slice(0, nextIdx + 1).map((x) => x.id));
    }
  });

  $("resetToTest1Btn").addEventListener("click", () => {
    saveUnlockedConfigToCloud(["test1"]);
  });

  function setAdminSyncStatus(message, level) {
    const el = $("adminSyncStatus");
    el.textContent = message;
    el.className = `sync-status-line${level ? ` is-${level}` : ""}`;
  }

  function buildFingerprint(item) {
    const normName = String(item.name || "").trim().toLowerCase();
    const t = new Date(item.timestamp).getTime();
    const bucket = Number.isFinite(t) ? Math.floor(t / 10000) : String(item.timestamp || "");
    return `${normName}|${Number(item.score)}|${Number(item.total || TOTAL)}|${bucket}`;
  }

  function mergeAndCacheResults(cloudRows) {
    const local = getLocalResults();
    const localById = {};
    local.forEach((it) => {
      if (it.id) localById[it.id] = it;
    });

    const seenIds = new Set();
    const seenPrints = new Set();
    const merged = [];

    [...cloudRows, ...local].forEach((it) => {
      const idKey = String(it.id || "").trim();
      const fpKey = buildFingerprint(it);
      if ((idKey && seenIds.has(idKey)) || seenPrints.has(fpKey)) return;
      if (idKey) seenIds.add(idKey);
      seenPrints.add(fpKey);
      const loc = idKey ? localById[idKey] : null;
      const tot = Number(it.total || TOTAL);
      merged.push({
        ...it,
        total: tot,
        testTitle: normalizeAdminFullTestCol(
          it.testTitle || (loc && loc.testTitle),
          it.testId || (loc && loc.testId),
          tot
        )
      });
    });

    merged.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    cachedResults = merged;
    renderAdminTable();
  }

  async function fetchCloudAdminData(passcode) {
    const baseUrl = getAppsScriptUrl();
    if (!baseUrl) return { ok: false, reason: "no_url" };
    const endpoint = `${buildSheetSyncUrl(baseUrl)}&passcode=${encodeURIComponent(passcode)}&_t=${Date.now()}`;
    const res = await fetch(endpoint);
    const data = await res.json();
    if (data && data.status === "unauthorized") {
      return { ok: false, reason: "unauthorized" };
    }
    if (data && data.status === "ok" && Array.isArray(data.results)) {
      const isMultiTab = Boolean(data.multiTab);
      // On legacy v1 (shared Results tab), only accept valid Part 3/4 totals (69 or 39) to avoid mixing 29-Q Part 7 rows
      const validTotals = new Set([TOTAL, P3_TOTAL, P4_TOTAL]);
      const rows = (isMultiTab ? data.results : data.results.filter((r) => validTotals.has(Number(r.total)))).map((r) => ({
        ...r,
        source: "Cloud"
      }));
      return { ok: true, multiTab: isMultiTab, configSupported: Boolean(data.configSupported), rawPayload: data, rows };
    }
    return { ok: false, reason: "invalid_payload" };
  }

  function applyCloudPayloadToAdmin(outcome) {
    if (outcome.multiTab && outcome.configSupported) {
      $("v1UpgradeBanner").classList.add("hidden");
      setAdminSyncStatus(`✓ Đã đồng bộ Google Sheets (${outcome.rows.length} bản ghi Cloud)`, "ok");
    } else {
      $("v1UpgradeBanner").classList.remove("hidden");
      setAdminSyncStatus(`✓ Đã kết nối Cloud qua Apps Script v1 (${outcome.rows.length} bản ghi)`, "warn");
    }
    mergeAndCacheResults(outcome.rows);
  }

  $("adminPasscodeForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const entered = $("adminPasscodeInput").value.trim();
    if (!entered) return;

    const unlockBtn = $("adminUnlockBtn");
    const errEl = $("passcodeError");
    errEl.classList.add("hidden");
    unlockBtn.disabled = true;
    const origLabel = unlockBtn.textContent;
    unlockBtn.textContent = "Đang xác thực...";

    try {
      const outcome = await fetchCloudAdminData(entered);
      if (outcome.ok) {
        adminUnlocked = true;
        adminSessionPasscode = entered;
        $("adminPasscodeInput").value = "";
        $("adminLockCard").classList.add("hidden");
        $("adminDashboard").classList.remove("hidden");
        $("appsScriptUrlInput").value = getAppsScriptUrl();
        renderAdminUnlockManager();
        fetchCloudUnlockedConfig();
        if (EF) EF.onAdminUnlocked(entered, outcome.rawPayload);
        applyCloudPayloadToAdmin(outcome);
      } else if (outcome.reason === "unauthorized") {
        errEl.textContent = "Passcode không đúng. Vui lòng thử lại.";
        errEl.classList.remove("hidden");
      } else {
        errEl.textContent = "Máy chủ xác thực trả về dữ liệu không hợp lệ. Vui lòng thử lại.";
        errEl.classList.remove("hidden");
      }
    } catch {
      errEl.textContent = "Không thể kết nối máy chủ xác thực Google Sheets. Vui lòng kiểm tra kết nối mạng.";
      errEl.classList.remove("hidden");
    } finally {
      unlockBtn.disabled = false;
      unlockBtn.textContent = origLabel;
    }
  });

  $("lockAdminBtn").addEventListener("click", () => {
    adminUnlocked = false;
    adminSessionPasscode = "";
    cachedResults = [];
    if (EF) EF.onAdminLocked();
    $("adminDashboard").classList.add("hidden");
    $("adminLockCard").classList.remove("hidden");
  });

  async function loadAdminResults() {
    if (!adminUnlocked || !adminSessionPasscode) return;
    if (!cachedResults.length) mergeAndCacheResults([]);
    setAdminSyncStatus("Đang đồng bộ dữ liệu từ Google Sheets...", "");
    $("refreshResultsBtn").disabled = true;
    try {
      const outcome = await fetchCloudAdminData(adminSessionPasscode);
      if (outcome.ok) {
        if (EF) EF.applyCloudMetadata(outcome.rawPayload);
        applyCloudPayloadToAdmin(outcome);
      } else if (outcome.reason === "unauthorized") {
        $("lockAdminBtn").click();
      } else {
        setAdminSyncStatus("Không thể đọc dữ liệu Cloud — đang hiển thị dữ liệu cục bộ.", "err");
        mergeAndCacheResults([]);
      }
    } catch {
      setAdminSyncStatus("Lỗi kết nối Google Sheets — đang hiển thị dữ liệu cục bộ.", "err");
      mergeAndCacheResults([]);
    } finally {
      $("refreshResultsBtn").disabled = false;
    }
  }

  function detectRowScope(r) {
    const label = String(r.testTitle || "").toLowerCase();
    const tot = Number(r.total || TOTAL);
    if (label.includes("part 3") || tot === P3_TOTAL) return "PART3";
    if (label.includes("part 4") || tot === P4_TOTAL) return "PART4";
    return "FULL";
  }

  function filteredResults() {
    const fTest = $("adminTestFilter").value;
    const fScope = $("adminScopeFilter").value;
    const q = $("adminSearchInput").value.trim().toLowerCase();

    return cachedResults.filter((r) => {
      const colLabel = String(r.testTitle || "Test 1 (Test 1 ETS) • Cả Test");
      const matchTest = fTest === "ALL" || colLabel.startsWith(fTest);
      const matchScope = fScope === "ALL" || detectRowScope(r) === fScope;
      const matchName = String(r.name || "").toLowerCase().includes(q);
      return matchTest && matchScope && matchName;
    });
  }

  function renderAdminTable() {
    const rows = filteredResults();
    const statsSource = ($("adminTestFilter").value === "ALL" && $("adminScopeFilter").value === "ALL") ? cachedResults : rows;

    $("statTotalCount").textContent = statsSource.length;
    if (statsSource.length) {
      const pcts = statsSource.map((r) => r.percentage ?? Math.round((Number(r.score) / Number(r.total || TOTAL)) * 100));
      const avgPct = (pcts.reduce((a, b) => a + b, 0) / pcts.length).toFixed(1);
      $("statAvgScore").textContent = `${avgPct}%`;

      // Best attempt by percentage then raw score
      const best = [...statsSource].sort((a, b) => {
        const pa = a.percentage ?? (Number(a.score) / Number(a.total || TOTAL)) * 100;
        const pb = b.percentage ?? (Number(b.score) / Number(b.total || TOTAL)) * 100;
        return pb - pa || Number(b.score) - Number(a.score);
      })[0];
      const bestPct = best.percentage ?? Math.round((Number(best.score) / Number(best.total || TOTAL)) * 100);
      $("statMaxScore").textContent = `${best.score}/${best.total || TOTAL} (${bestPct}%)`;
    } else {
      $("statAvgScore").textContent = "0%";
      $("statMaxScore").textContent = "—";
    }

    const body = $("resultsTableBody");
    if (!rows.length) {
      const msg = cachedResults.length ? "Không tìm thấy kết quả phù hợp với bộ lọc." : "Chưa có dữ liệu bài làm.";
      body.innerHTML = `<tr><td colspan="8" class="empty-cell">${msg}</td></tr>`;
      return;
    }

    body.innerHTML = rows
      .map((r, i) => {
        const tot = Number(r.total || TOTAL);
        const pct = r.percentage ?? Math.round((Number(r.score) / tot) * 100);
        const dur = r.durationFormatted || (EF && r.durationSeconds ? EF.formatDurationCompact(r.durationSeconds) : "—");
        const src = r.source === "Cloud" ? "Cloud" : "Local";
        const srcClass = src === "Cloud" ? "cloud" : "local";
        return `<tr>
          <td>${i + 1}</td>
          <td><span class="test-pill-cell">${escapeHtml(r.testTitle)}</span></td>
          <td><strong>${escapeHtml(r.name)}</strong></td>
          <td><strong>${Number(r.score)} / ${tot}</strong></td>
          <td>${pct}%</td>
          <td>${escapeHtml(dur)}</td>
          <td>${escapeHtml(new Date(r.timestamp).toLocaleString("vi-VN"))}</td>
          <td><span class="source-chip ${srcClass}">${src}</span></td>
        </tr>`;
      })
      .join("");
  }

  $("adminTestFilter").addEventListener("change", renderAdminTable);
  $("adminScopeFilter").addEventListener("change", renderAdminTable);
  $("adminSearchInput").addEventListener("input", renderAdminTable);
  $("refreshResultsBtn").addEventListener("click", () => {
    fetchCloudUnlockedConfig();
    loadAdminResults();
  });

  $("clearLocalBtn").addEventListener("click", () => {
    if (confirm("Xóa toàn bộ kết quả lưu cục bộ trên trình duyệt này?")) {
      localStorage.removeItem(STORAGE_KEY_RESULTS);
      localStorage.removeItem(LEGACY_KEY_RESULTS);
      loadAdminResults();
    }
  });

  $("exportCsvBtn").addEventListener("click", () => {
    const rows = filteredResults();
    if (!rows.length) {
      alert("Chưa có dữ liệu để xuất.");
      return;
    }
    const header = ["STT", "De / Phan nop", "Ho ten", "Diem", "Tong cau", "Ti le (%)", "Thoi luong", "Thoi gian", "Nguon"];
    const lines = rows.map((r, i) => {
      const tot = Number(r.total || TOTAL);
      return [
        i + 1,
        sanitizeCsvCell(r.testTitle || ""),
        sanitizeCsvCell(r.name || ""),
        Number(r.score),
        tot,
        r.percentage ?? Math.round((Number(r.score) / tot) * 100),
        sanitizeCsvCell(r.durationFormatted || (EF && r.durationSeconds ? EF.formatDurationCompact(r.durationSeconds) : "")),
        sanitizeCsvCell(new Date(r.timestamp).toLocaleString("vi-VN")),
        sanitizeCsvCell(r.source || "Local")
      ].join(",");
    });
    const csv = "\uFEFF" + [header.join(","), ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `ets2026-part3-4-results-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  $("saveSyncUrlBtn").addEventListener("click", () => {
    const val = $("appsScriptUrlInput").value.trim();
    if (val) {
      localStorage.setItem(STORAGE_KEY_SYNC_URL, val);
      $("syncSaveMsg").textContent = "Đã lưu URL Google Apps Script. Đang tải lại dữ liệu...";
    } else {
      localStorage.removeItem(STORAGE_KEY_SYNC_URL);
      $("syncSaveMsg").textContent = "Đã xóa URL cấu hình cục bộ (dùng mặc định từ config.js).";
    }
    fetchCloudUnlockedConfig();
    loadAdminResults();
  });

  $("copyGasCodeBtn").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(window.TOEIC_SHARED_GAS_CODE || SHARED_GAS_V4_CODE);
      $("syncSaveMsg").textContent = "✓ Đã sao chép mã Code.gs v4.2 dùng chung! Hãy dán vào Extensions → Apps Script trên Google Sheet và bấm Deploy → Manage deployments → Edit → New version.";
    } catch {
      $("syncSaveMsg").textContent = "Không thể sao chép tự động. Vui lòng mở file google-apps-script/Code.gs trong mã nguồn.";
    }
  });

  // ---------- Initialize ----------
  if (EF && EF.onGradingModesUpdated) {
    EF.onGradingModesUpdated(() => {
      const t = testsById[currentTestId];
      const st = submissionsByTest[currentTestId] || {};
      if (t && (st.part3 || st.part4)) {
        if (st.part3) applyPartAnswerKeyReview(t, "part3", st.part3.selectedAnswers || {});
        if (st.part4) applyPartAnswerKeyReview(t, "part4", st.part4.selectedAnswers || {});
        renderResultBanner();
      }
    });
  }
  loadCachedUnlocked();
  loadStudentSession();
  renderTestSelector();
  renderCurrentTest();
  fetchCloudUnlockedConfig();
})();
