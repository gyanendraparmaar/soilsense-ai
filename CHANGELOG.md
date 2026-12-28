# Changelog

## 1.2.0

Rule values unchanged (rules version 1.1.0).

### Added
- "I have a Soil Health Card" panel and `POST /api/shc`: farmer types measured pH, EC, OC, N, P, K;
  the app shows ICAR ratings from the measured values (engine/shcRatings.js) and compares them with
  the SoilSense estimate. With consent, the anonymous comparison is stored for validation.
- Feedback panel and `POST /api/feedback`: System Usability Scale (10 items, EN + draft HI) and a
  5-question comprehension quiz, time on task; anonymous, consent required. `GET /api/export/:kind`
  (CSV, needs `x-admin-token` = ADMIN_TOKEN).
- `scripts/validate.js` + `engine/metrics.js`: validation against measured soil tests (confusion
  matrix, accuracy, precision/recall, Cohen's and weighted kappa, quantity/allocation disagreement,
  pH-in-range, N/P/K class agreement). Template in `templates/`, guide in `docs/VALIDATION.md`.
- 9 more tests (38 in total).

## 1.1.0 — revision for manuscript 1993435

Rule outputs (soil class, pH range, N/P/K indices, erosion score/class, water retention, crops)
are unchanged for all 576 valid inputs; a regression test compares v1.1.0 with v1.0.0.

### Fixed
- API accepted any value; an unknown terrain returned the hidden "Loamy" class. Inputs are now
  validated against the allowed categories (HTTP 400 otherwise). The unreachable "Loamy" default was
  removed; the engine has exactly 8 output classes.
- N/P/K indices were shown with a "%" sign in the web page, PDF report and fallback text. They are
  now shown as "x/100 (relative index)" with a warning that they are not %, not kg/ha and not for
  fertilizer doses.
- Retired Gemini model names (`gemini-1.5-flash`, `gemini-2.0-flash`) replaced; model list is now
  configurable with `GEMINI_MODELS`.
- The prompt contained a Hindi example telling the farmer to apply urea. Removed.
- AI text was inserted into the page as raw HTML. It is now escaped.
- Dependency vulnerabilities (`npm audit`: 1 critical, 2 high, 1 moderate) fixed; `npm audit` reports 0.

### Added
- Rule tables in code (`engine/soilPredictor.js`) and generated specification `docs/RULES.md`.
- Rule IDs (R1–R10) and `rulesVersion` in every response.
- Caveats / uncertainty flags in English and Hindi with every result (screening notice, NPK-index
  notice, low-N notice, coastal, plateau and plain soil-class notices, crop notice).
- Gemini output safeguards: JSON schema, temperature 0.2, request timeout, output checks
  (schema, Devanagari, crop list, dose/quantity block, "%" block), status codes.
- Test suite (`npm test`, 29 tests): 576-input regression and bound checks, rule coverage,
  decision-table cases, boundary tests, six metamorphic relations, invalid-input tests, API tests,
  AI-output guard tests with a mocked model.
- `scripts/run-scenarios.js` (re-creates the CSV/JSON artifacts cited in the paper) and the artifacts.
- README with versions, run steps and which functions need an API key.
- Request body size limit (10 kB).
