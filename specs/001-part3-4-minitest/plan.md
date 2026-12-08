# Technical Plan: TOEIC Part 3 & Part 4 Mini Test (32–100)

- `config.js`: `TOTAL_QUESTIONS: 69`, `QUESTION_START: 32`, `QUESTION_END: 100`, `SHEET_NAME: "650_Mini test Part 3-4_Test 1_69Qs"`, `APPS_SCRIPT_URL` (no frontend passcode).
- `images/graphic-*.png`: 5 high-resolution cropped diagrams/tables from pages 3, 4, and 7 of the exam PDF with intrinsic dimensions mapped to prevent CLS.
- `data.js`: `PARTS` structure (`part3` with directions & 13 groups `32–70`; `part4` with directions & 10 groups `71–100`) and `ANSWER_KEY` (`32`–`100`).
- `index.html`, `styles.css`, `app.js`: Student name modal with Admin shortcut, Part 3 / Part 4 navigation & filtered progress pills, grouped 3-question cards with optional graphic display, detailed green/red grading review, verified CORS Google Sheets sync, and server-authenticated Admin scoreboard.
