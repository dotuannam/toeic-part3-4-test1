// Application configuration for ETS 2026 TOEIC Listening Part 3 & Part 4 (Test 1 – Test 6)
// Security note: Admin passcode is NEVER stored in frontend code; authentication is verified server-side via Google Apps Script.
window.APP_CONFIG = {
  APP_TITLE: "ETS 2026 TOEIC Listening Part 3 & Part 4 (Test 1 – Test 6)",
  TOTAL_QUESTIONS: 69,
  QUESTION_START: 32,
  QUESTION_END: 100,
  PART3_START: 32,
  PART3_END: 70,
  PART3_COUNT: 39,
  PART4_START: 71,
  PART4_END: 100,
  PART4_COUNT: 30,
  SHEET_NAME: "650_Mini test Part 3-4_Test 1_69Qs",
  CONFIG_KEY: "ets2026_part34_unlocked_tests",
  GRADING_CONFIG_KEY: "ets2026_part34_grading_modes",
  DEFAULT_GRADING_MODE: "show_answers",
  DEFAULT_UNLOCKED: ["test1"],
  APPS_SCRIPT_URL: "https://script.google.com/macros/s/AKfycbzTyp0NFa1SbLwz_fSdT4-XnjBzO9A5npU2dApcTuYHIIpxskJ97TYLcTgFTyr2-yiC/exec"
};
