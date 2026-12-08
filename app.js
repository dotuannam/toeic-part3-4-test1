(() => {
  const STORAGE_KEY_RESULTS = "toeic_part34_test1_results_v1";
  const CFG = window.APP_CONFIG;
  const TOTAL = CFG.TOTAL_QUESTIONS;
  const SHEET_NAME = CFG.SHEET_NAME;
  const PARTS = window.TEST_PARTS;
  const KEY = window.ANSWER_KEY;

  // Intrinsic dimensions of the 5 graphics to reserve aspect-ratio boxes and eliminate layout shift (CLS)
  const GRAPHIC_DIMS = {
    "images/graphic-62-64.png": { w: 673, h: 202 },
    "images/graphic-65-67.png": { w: 633, h: 419 },
    "images/graphic-68-70.png": { w: 645, h: 534 },
    "images/graphic-95-97.png": { w: 622, h: 381 },
    "images/graphic-98-100.png": { w: 530, h: 217 }
  };

  let studentName = "";
  let selected = {};
  let isSubmitted = false;
  let activeFilter = "all";
  let adminUnlocked = false;
  // Held strictly in private closure memory after server verification; never persisted in config, DOM, or Web Storage
  let adminSessionPasscode = "";
  let cachedResults = [];

  const $ = (id) => document.getElementById(id);
  const nameModal = $("nameModal");
  const studentNameInput = $("studentNameInput");
  const partsContainer = $("partsContainer");
  const pillsEl = $("questionNavPills");

  $("targetSheetLabel").textContent = SHEET_NAME;

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function sanitizeCsvCell(val) {
    let s = String(val ?? "").replace(/"/g, '""');
    if (/^[=+\-@\t\r]/.test(s)) {
      s = "'" + s;
    }
    return `"${s}"`;
  }

  function partOf(num) {
    return num <= 70 ? "part3" : "part4";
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
        loadAdminResults();
      } else {
        setTimeout(() => $("adminPasscodeInput").focus(), 50);
      }
    } else if (!studentName && !isSubmitted) {
      nameModal.classList.remove("hidden");
    }
  }

  $("tabTestBtn").addEventListener("click", () => switchTab("test"));
  $("tabAdminBtn").addEventListener("click", () => switchTab("admin"));
  $("modalAdminBtn").addEventListener("click", () => switchTab("admin"));

  // ---------- Name ----------
  $("nameForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const val = studentNameInput.value.trim();
    if (val.length < 2) {
      $("nameError").classList.remove("hidden");
      return;
    }
    $("nameError").classList.add("hidden");
    studentName = val;
    $("studentNameDisplay").textContent = val;
    $("studentBadge").classList.remove("hidden");
    nameModal.classList.add("hidden");
  });

  // ---------- Part filter ----------
  function applyPartFilter(f, shouldScroll) {
    activeFilter = f;
    document.querySelectorAll(".part-filter-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.filter === f);
    });
    PARTS.forEach((p) => {
      const sec = $(`section-${p.id}`);
      if (sec) sec.classList.toggle("hidden", f !== "all" && f !== p.id);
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

  // ---------- Render ----------
  function renderTest() {
    partsContainer.innerHTML = "";
    pillsEl.innerHTML = "";

    PARTS.forEach((part) => {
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
            <h2>${escapeHtml(part.title)}</h2>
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
            lbl.className = "option-label";
            lbl.id = `opt-${q.number}-${L}`;
            const radio = document.createElement("input");
            radio.type = "radio";
            radio.name = `q_${q.number}`;
            radio.value = L;
            radio.addEventListener("change", () => {
              if (isSubmitted) return;
              selected[q.number] = L;
              updateProgress();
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
      partsContainer.appendChild(section);
    });

    applyPartFilter(activeFilter, false);
    updateProgress();
  }

  function updateProgress() {
    const count = Object.keys(selected).length;
    $("answeredCount").textContent = count;
    $("answeredCountBottom").textContent = count;
    $("progressFill").style.width = `${Math.round((count / TOTAL) * 100)}%`;
    if (isSubmitted) return;
    for (let n = CFG.QUESTION_START; n <= CFG.QUESTION_END; n++) {
      const pill = $(`pill-${n}`);
      if (pill) pill.classList.toggle("answered", Boolean(selected[n]));
    }
  }

  // ---------- Local Storage Helpers ----------
  function getLocalResults() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY_RESULTS) || "[]");
    } catch {
      return [];
    }
  }

  function saveLocalResults(list) {
    localStorage.setItem(STORAGE_KEY_RESULTS, JSON.stringify(list));
  }

  function markLocalEntrySynced(id) {
    const list = getLocalResults();
    let changed = false;
    list.forEach((item) => {
      if (item.id === id) {
        item.source = "Cloud";
        changed = true;
      }
    });
    if (changed) saveLocalResults(list);
  }

  // ---------- Submit ----------
  $("submitTestBtn").addEventListener("click", async () => {
    if (!studentName) {
      nameModal.classList.remove("hidden");
      return;
    }
    if (isSubmitted) return;
    const answered = Object.keys(selected).length;
    if (answered < TOTAL && !confirm(`Bạn mới trả lời ${answered}/${TOTAL} câu. Bạn vẫn muốn nộp bài chứ?`)) return;

    isSubmitted = true;
    let score = 0, p3 = 0, p4 = 0;

    for (let n = CFG.QUESTION_START; n <= CFG.QUESTION_END; n++) {
      const correct = KEY[String(n)];
      const chosen = selected[n] || null;
      const ok = chosen === correct;
      if (ok) {
        score++;
        if (n <= 70) p3++; else p4++;
      }
      document.querySelectorAll(`input[name="q_${n}"]`).forEach((i) => (i.disabled = true));
      ["A", "B", "C", "D"].forEach((L) => $(`opt-${n}-${L}`).classList.add("locked"));
      $(`question-${n}`).classList.add(ok ? "is-correct" : "is-wrong");
      const pill = $(`pill-${n}`);
      pill.classList.remove("answered");
      pill.classList.add(ok ? "correct" : "wrong");
      $(`opt-${n}-${correct}`).classList.add("correct-answer");
      if (!ok && chosen) $(`opt-${n}-${chosen}`).classList.add("wrong-selected");
      const fb = $(`feedback-${n}`);
      fb.classList.remove("hidden");
      fb.textContent = ok
        ? `✓ Chính xác (${correct})`
        : chosen
          ? `✗ Bạn chọn (${chosen}) — Đáp án đúng: (${correct})`
          : `✗ Chưa chọn — Đáp án đúng: (${correct})`;
    }

    const percentage = Math.round((score / TOTAL) * 100);
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: studentName,
      score,
      total: TOTAL,
      percentage,
      part3: p3,
      part4: p4,
      sheet: SHEET_NAME,
      timestamp: new Date().toISOString(),
      source: "Local"
    };
    const local = getLocalResults();
    local.unshift(entry);
    saveLocalResults(local);

    $("finalScore").textContent = score;
    $("finalTotal").textContent = TOTAL;
    $("finalPercent").textContent = `${percentage}%`;
    $("scorePart3").textContent = p3;
    $("scorePart4").textContent = p4;
    $("resultStudentName").textContent = studentName;
    $("resultBanner").classList.remove("hidden");
    $("submitBar").classList.add("hidden");
    window.scrollTo({ top: 0, behavior: "smooth" });

    const url = CFG.APPS_SCRIPT_URL;
    if (url) {
      $("saveStatusText").textContent = "Đang đồng bộ lên Google Sheets...";
      $("cloudStatusBadge").textContent = "Đang đồng bộ...";
      try {
        const res = await fetch(`${url}?sheet=${encodeURIComponent(SHEET_NAME)}`, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify(entry)
        });
        const respData = await res.json().catch(() => null);
        const ok = res.ok && (!respData || respData.status === "ok" || respData.result === "success");
        if (ok) {
          markLocalEntrySynced(entry.id);
          $("saveStatusText").textContent = "Đã lưu trên trang web & xác nhận đồng bộ Google Sheets.";
          $("cloudStatusBadge").textContent = "Đã nộp bài";
        } else {
          $("saveStatusText").textContent = "Đã lưu cục bộ (Google Sheets phản hồi lỗi khi ghi dữ liệu).";
          $("cloudStatusBadge").textContent = "Đã lưu cục bộ";
        }
      } catch {
        $("saveStatusText").textContent = "Đã lưu trên trang web (không thể kết nối Google Sheets).";
        $("cloudStatusBadge").textContent = "Đã lưu cục bộ";
      }
    } else {
      $("saveStatusText").textContent = "Đã lưu trên trình duyệt này.";
      $("cloudStatusBadge").textContent = "Đã nộp bài";
    }
  });

  $("retakeBtn").addEventListener("click", () => {
    isSubmitted = false;
    selected = {};
    studentName = "";
    activeFilter = "all";
    studentNameInput.value = "";
    $("studentBadge").classList.add("hidden");
    $("resultBanner").classList.add("hidden");
    $("submitBar").classList.remove("hidden");
    $("cloudStatusBadge").textContent = "Sẵn sàng";
    renderTest();
    window.scrollTo({ top: 0 });
    nameModal.classList.remove("hidden");
  });

  // ---------- Admin (Server-Side Passcode Verification via Google Apps Script) ----------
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
    const seenIds = new Set();
    const seenPrints = new Set();
    const merged = [];

    [...cloudRows, ...local].forEach((it) => {
      const idKey = String(it.id || "").trim();
      const fpKey = buildFingerprint(it);
      if ((idKey && seenIds.has(idKey)) || seenPrints.has(fpKey)) return;
      if (idKey) seenIds.add(idKey);
      seenPrints.add(fpKey);
      merged.push(it);
    });

    merged.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    cachedResults = merged;
    renderAdminTable();
  }

  async function fetchCloudAdminData(passcode) {
    if (!CFG.APPS_SCRIPT_URL) {
      return { ok: false, reason: "no_url" };
    }
    const endpoint = `${CFG.APPS_SCRIPT_URL}?sheet=${encodeURIComponent(SHEET_NAME)}&passcode=${encodeURIComponent(passcode)}&_t=${Date.now()}`;
    const res = await fetch(endpoint);
    const data = await res.json();
    if (data && data.status === "unauthorized") {
      return { ok: false, reason: "unauthorized" };
    }
    if (data && data.status === "ok" && Array.isArray(data.results)) {
      const isMultiTab = Boolean(data.multiTab);
      const rows = (isMultiTab ? data.results : data.results.filter((r) => Number(r.total) === TOTAL)).map((r) => ({
        ...r,
        source: "Cloud"
      }));
      return { ok: true, multiTab: isMultiTab, rows };
    }
    return { ok: false, reason: "invalid_payload" };
  }

  function applyCloudPayloadToAdmin(outcome) {
    if (outcome.multiTab) {
      $("v1UpgradeBanner").classList.add("hidden");
      setAdminSyncStatus(`✓ Đã đồng bộ Google Sheets (${outcome.rows.length} bản ghi Cloud)`, "ok");
    } else {
      $("v1UpgradeBanner").classList.remove("hidden");
      setAdminSyncStatus(`✓ Đã kết nối Cloud qua tab Results (${outcome.rows.length} bản ghi 69 câu)`, "warn");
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
    $("adminDashboard").classList.add("hidden");
    $("adminLockCard").classList.remove("hidden");
  });

  async function loadAdminResults() {
    if (!adminUnlocked || !adminSessionPasscode) return;
    // Immediately display local/cached data while syncing from Cloud so Admin never flashes an empty table
    if (!cachedResults.length) {
      mergeAndCacheResults([]);
    }
    setAdminSyncStatus("Đang đồng bộ dữ liệu từ Google Sheets...", "");
    $("refreshResultsBtn").disabled = true;
    try {
      const outcome = await fetchCloudAdminData(adminSessionPasscode);
      if (outcome.ok) {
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

  function filteredResults() {
    const q = $("adminSearchInput").value.trim().toLowerCase();
    return cachedResults.filter((r) => String(r.name || "").toLowerCase().includes(q));
  }

  function renderAdminTable() {
    // Overall statistics always reflect all submissions (cachedResults), unaffected by search box typing
    $("statTotalCount").textContent = cachedResults.length;
    if (cachedResults.length) {
      const sum = cachedResults.reduce((a, r) => a + Number(r.score || 0), 0);
      const max = Math.max(...cachedResults.map((r) => Number(r.score || 0)));
      $("statAvgScore").textContent = `${(sum / cachedResults.length).toFixed(1)} / ${TOTAL}`;
      $("statMaxScore").textContent = `${max} / ${TOTAL}`;
    } else {
      $("statAvgScore").textContent = `0 / ${TOTAL}`;
      $("statMaxScore").textContent = `0 / ${TOTAL}`;
    }

    const rows = filteredResults();
    const body = $("resultsTableBody");
    if (!rows.length) {
      const msg = cachedResults.length
        ? "Không tìm thấy học viên phù hợp với từ khóa."
        : "Chưa có dữ liệu bài làm.";
      body.innerHTML = `<tr><td colspan="6" class="empty-cell">${msg}</td></tr>`;
      return;
    }
    body.innerHTML = rows
      .map((r, i) => {
        const pct = r.percentage ?? Math.round((Number(r.score) / TOTAL) * 100);
        const src = r.source === "Cloud" ? "Cloud" : "Local";
        const srcClass = src === "Cloud" ? "cloud" : "local";
        return `<tr>
          <td>${i + 1}</td>
          <td><strong>${escapeHtml(r.name)}</strong></td>
          <td><strong>${Number(r.score)} / ${Number(r.total || TOTAL)}</strong></td>
          <td>${pct}%</td>
          <td>${escapeHtml(new Date(r.timestamp).toLocaleString("vi-VN"))}</td>
          <td><span class="source-chip ${srcClass}">${src}</span></td>
        </tr>`;
      })
      .join("");
  }

  $("adminSearchInput").addEventListener("input", renderAdminTable);
  $("refreshResultsBtn").addEventListener("click", loadAdminResults);
  $("clearLocalBtn").addEventListener("click", () => {
    if (confirm("Xóa toàn bộ kết quả lưu cục bộ trên trình duyệt này?")) {
      localStorage.removeItem(STORAGE_KEY_RESULTS);
      loadAdminResults();
    }
  });

  $("exportCsvBtn").addEventListener("click", () => {
    const rows = filteredResults();
    if (!rows.length) {
      alert("Chưa có dữ liệu để xuất.");
      return;
    }
    const header = ["STT", "Ho ten", "Diem", "Tong cau", "Ti le (%)", "Thoi gian", "Nguon"];
    const lines = rows.map((r, i) => [
      i + 1,
      sanitizeCsvCell(r.name || ""),
      Number(r.score),
      Number(r.total || TOTAL),
      r.percentage ?? Math.round((Number(r.score) / TOTAL) * 100),
      sanitizeCsvCell(new Date(r.timestamp).toLocaleString("vi-VN")),
      sanitizeCsvCell(r.source || "Local")
    ].join(","));
    const csv = "\uFEFF" + [header.join(","), ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `toeic-part3-4-test1-results-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  renderTest();
})();
