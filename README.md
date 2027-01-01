# SoilSense AI (v1.3.0)

A bilingual (English + Hindi) **soil screening prototype** for small and marginal farmers.
The user answers five questions (terrain, slope, elevation, annual rainfall, vegetation cover).
A fixed rule engine returns a probable soil class, a characteristic pH range, relative N/P/K
indices, an organic-carbon screening class (Soil Health Card scale: 0.0–0.5 / 0.5–0.75 /
0.75–1.0 % OC), an erosion screening class, a water-retention class and candidate crops. An optional
Google Gemini layer rewrites this result as simple English and Hindi advice. Every model reply is
checked; if a check fails, or no API key is set, a fixed bilingual text is used instead.

> **Status: research prototype.** Outputs come from authored rules. They have **not** been
> validated against field or laboratory soil data, and no farmer-impact study has been done.
> N/P/K values are relative indices (0–100), **not %** and **not kg/ha**. Do not use them to
> decide fertilizer doses.

- Public demo: https://soilsenseai.pages.dev/ (Cloudflare Pages)
- The paper for manuscript 1993435 reports release **v1.2.0** (tag `v1.2.0`).
- Rule specification (generated from code): [`docs/RULES.md`](docs/RULES.md)
- Change log: [`CHANGELOG.md`](CHANGELOG.md)

## Requirements

| Item | Version used for the reported results |
| --- | --- |
| Node.js | 22.16.0 (minimum 18; tests need Node ≥ 20 for `--test` globbing and coverage) |
| npm | 10.9.2 |
| express | 4.22.1 |
| @google/generative-ai | 0.21.0 |
| OS tested | Windows 11; the code has no OS-specific parts |

## Run

```bash
npm ci
cp .env.example .env      # optional: add GEMINI_API_KEY for the live language layer
npm start                 # http://localhost:3000
```

| Function | Needs `GEMINI_API_KEY`? |
| --- | --- |
| Questions, rule engine, all numeric/class outputs, caveats | No |
| Deterministic bilingual advice text (fallback) | No |
| Gemini-written advice text | Yes |

Model rotation (v1.3.0, `engine/geminiRouter.js`): the app lists the text models the key can use
(cached 6 h), tries Flash-Lite first, then Flash, then Gemma, and the least-used model inside a
tier. A model that fails (429, 503, timeout, retired, or a reply that fails the checks) is cooled
down and the next model is asked at once; a model slower than 4 s gets a parallel request to the
next model. After 6 attempts or 45 s the fixed text is used. On Cloudflare the cooldowns and
counters are shared through D1 (`app_state`). `GEMINI_MODELS` (optional, comma-separated) replaces
the model list.

## Reproduce the results in the paper

```bash
npm test            # 38 tests (rules, boundaries, metamorphic relations, API, AI-output guards)
npm run coverage    # same tests with line/branch coverage
npm run scenarios   # writes artifacts/model-scenario-analysis.csv (576 rows), model-scenario-summary.json, sample-run-output.json
npm run rules       # regenerates docs/RULES.md from the code
npm run validate -- records.csv   # validation against measured soil tests (docs/VALIDATION.md)
```

## API

`GET /api/questions` returns the five questions and allowed options.

`POST /api/predict` with body `{"answers": {"terrain": "plain", "slope": "flat", "elevation": "low", "rainfall": "moderate", "vegetation": "dense"}}`
returns `prediction` (rule output, `rulesVersion`, `soilRuleId`, `caveats`), `geminiAnalysis`,
`geminiSuccess`, `geminiStatus` (`ok` | `no_api_key` | `api_error` | `invalid_json` | `failed_checks`)
and `geminiModel`. Missing or unknown values return HTTP 400 with details.

## Optional panels (v1.2.0)

- **Soil Health Card**: measured values replace the estimates; ICAR ratings in `engine/shcRatings.js`.
- **Feedback**: SUS + comprehension quiz for pilot studies. Records are anonymous. Locally they are
  JSON lines in `DATA_DIR` (default `./data`); on Cloudflare they go to the D1 database. Export with
  `curl -H "x-admin-token: $ADMIN_TOKEN" https://<host>/api/export/feedback`.

## Safeguards in the language layer

- Only validated categorical values reach the prompt (no free text, so no prompt-injection path).
- JSON output is enforced (`responseMimeType` + `responseSchema`), temperature 0.2.
- Each reply is checked: required fields, Hindi in Devanagari, equal English/Hindi tip counts,
  crops only from the rule-engine list, no fertilizer/manure doses or quantities, no "%" wording.
- Any failed check returns the deterministic fallback text instead.
- AI text is HTML-escaped before display.

## Licence

MIT

## Deploy on Cloudflare Pages (v1.3.0)

The UI is static (`public/`). The API runs as a Pages Function (`functions/api/[[path]].js`) that
uses the same engine modules. Records are stored in Cloudflare D1.

```bash
npm ci
npx wrangler d1 create soilsense-db                      # once; put the id in wrangler.toml
npx wrangler d1 migrations apply soilsense-db --remote   # once, and after new migrations
npx wrangler pages deploy                                # uses wrangler.toml
# optional secrets (Pages > Settings > Variables and Secrets, or):
npx wrangler pages secret put GEMINI_API_KEY --project-name soilsenseai
npx wrangler pages secret put ADMIN_TOKEN --project-name soilsenseai
```

Local test of the Cloudflare build: `npx wrangler d1 migrations apply soilsense-db --local`, then
`npx wrangler pages dev`.
