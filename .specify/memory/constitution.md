# Constitution — TOEIC Listening Part 3 & Part 4 Mini Test (Questions 32–100)

## 1. Tech Stack & Deployment
- Pure static HTML5, CSS3, and Vanilla JavaScript (ES6+), hosted on GitHub Pages (`dotuannam/toeic-part3-4-test1`).
- Responsive card layout clearly divided into **Part 3 (Conversations: Questions 32–70)** and **Part 4 (Talks: Questions 71–100)**, grouped by 3-question sets matching the official test booklet.
- Dual persistence: browser `localStorage` + Google Sheets sync (`650_Mini test Part 3-4_Test 1_69Qs`) via shared Google Apps Script Web App.

## 2. Exam Experience & Security Conventions
- Require student full name (`Họ và tên`) before starting, while providing a direct Admin link for teachers.
- Embed crisp visual graphics with reserved intrinsic dimensions above the 5 `"Look at the graphic"` question sets (`62–64`, `65–67`, `68–70`, `95–97`, `98–100`).
- On submit (`Nộp bài`), display total score `X / 69` (with Part 3 `/ 39` and Part 4 `/ 30` sub-scores) AND highlight correct/incorrect choices with detailed answer key feedback on every question.
- Protect Admin tab with server-verified passcode authentication via Google Apps Script; never store the passcode in frontend code.
