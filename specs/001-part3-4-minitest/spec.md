# Specification: TOEIC Part 3 & Part 4 Mini Test — Test 1 (Questions 32–100)

## 1. Overview
Build and deploy a GitHub Pages web application for a 69-question TOEIC Listening Part 3 & Part 4 Mini Test (Test 1, Questions 32–100), clearly organized into **Part 3** (39 questions, 13 conversations) and **Part 4** (30 questions, 10 talks), syncing results to tab `650_Mini test Part 3-4_Test 1_69Qs` in Google Sheet `1XXzjtG_wcGkewVJnswNJz_WLQqipMdx0dIQKAyr1S1c`.

## 2. Functional Requirements
1. **Student Name Modal**: Require full name entry prior to starting the test, with a direct link to the Admin tab for teachers.
2. **Clear Part 3 & Part 4 Structure**:
   - Quick section filter/jump bar (`Tất cả (69 câu)`, `Part 3 (32–70)`, `Part 4 (71–100)`) synchronized with question jump pills.
   - Official **PART 3 Directions** header + 13 conversation cards (`32–34` through `68–70`), including embedded graphics for `62–64`, `65–67`, and `68–70`.
   - Official **PART 4 Directions** header + 10 talk cards (`71–73` through `98–100`), including embedded graphics for `95–97` and `98–100`.
3. **Submission & Answer Review**:
   - Grade all 69 questions against the official answer key (`32–100`).
   - Show overall score `X / 69` (`%`) plus sub-scores (`Part 3: A / 39`, `Part 4: B / 30`).
   - Mark each question card and navigation pill as correct (green) or wrong (red) and display the correct answer `(A)/(B)/(C)/(D)`.
4. **Admin Tab (Server-Verified Passcode)**:
   - Server-side passcode verification via Google Apps Script (no passcode stored in frontend), summary stats (`/ 69`), search by student name, formula-safe CSV export, and merged Cloud + Local results table.
