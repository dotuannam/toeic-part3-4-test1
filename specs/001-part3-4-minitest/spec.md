# Specification: ETS 2026 TOEIC Part 3 & Part 4 Hub — Test 1 to Test 6

## 1. Overview
Multi-test GitHub Pages web application hosting **6 TOEIC Listening Part 3 & Part 4 tests** (`Test 1` → `Test 6`, Questions 32–100, 69 questions + 5 visual graphics per test = 414 questions and 30 graphics total), corresponding to ETS 2026 Tests 1, 3, 4, 5, 9, and 10.

## 2. Functional Requirements
1. **Student Name Modal & Auto-Saved Session**:
   - Require student full name before starting, with a direct link to Admin for teachers and a `Đổi tên` switcher in the header.
   - Auto-save submitted parts/tests (`selectedAnswers`, scores, statuses) in `localStorage` so refreshing (`F5`) or switching tests preserves completed work.
2. **Sequential Test Selector (`Test 1` – `Test 6`)**:
   - Student UI displays `Test 1` through `Test 6` (only `Test 1` unlocked by default; `Test 2`–`Test 6` locked `🔒` until unlocked in Admin via `_AppConfig` key `ets2026_part34_unlocked_tests`).
   - Admin UI & Google Sheet `Test` column display explicit ETS mappings: `Test 1 (Test 1 ETS)`, `Test 2 (Test 3 ETS)`, `Test 3 (Test 4 ETS)`, `Test 4 (Test 5 ETS)`, `Test 5 (Test 9 ETS)`, `Test 6 (Test 10 ETS)`.
3. **Flexible Partial or Full Submission with Post-Submit Answer Keys**:
   - Clear division between **Part 3 (32–70, 39 Qs)** and **Part 4 (71–100, 30 Qs)**.
   - Students can choose **Nộp riêng Part 3**, **Nộp riêng Part 4**, or **Nộp cả Test (69 câu)**.
   - Submitting a part locks that part, displays total right/wrong, **reveals the exact correct answer `(A)/(B)/(C)/(D)`** for every question in that part, and syncs to Google Sheets (`• Part 3`, `• Part 4`, or `• Cả Test`), while keeping the other part open.
4. **Server-Verified Admin Dashboard**:
   - Server-side passcode verification via Google Apps Script (`Code.gs` v4.1; zero passcode in frontend), sequential unlock manager, filter by Test and Submission Scope (`Cả Test`, `Part 3`, `Part 4`), search, and formula-safe CSV export.
