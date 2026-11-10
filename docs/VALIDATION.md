# Validating SoilSense AI against measured soil tests

`node scripts/validate.js <records.csv> [--out dir] [--holdout-column district]`

Start from `templates/validation-template.csv`. One row = one sampled plot with a laboratory
(Soil Health Card) or KrishiRASTAA test.

| Column | How to fill it |
| --- | --- |
| id, source, state, district | Free identifiers. `source` = SHC / KrishiRASTAA / other. |
| lat, lon | Plot location (kept for maps; not used by the rules). |
| terrain, slope, elevation, rainfall, vegetation | The five SoilSense answers for that plot (see docs/RULES.md). Record them in the field, or derive slope/elevation from a DEM and rainfall from long-term IMD/NASA POWER data. Say which in the paper. |
| soil_group | Reference soil group, one of the 8 SoilSense classes, from the NBSS&LUP map or a soil scientist. Leave blank if unknown. |
| ph | Measured pH (1:2.5 soil:water). |
| n_kg_ha, p_kg_ha, k_kg_ha | Measured available N, P, K in kg/ha as printed on the card. |

**Never include names, phone numbers, Aadhaar or addresses.** Use a plot id only.

Outputs (`validation-output/`): `report.md` (tables for the paper), `report.json`, `rows.csv`
(each row with its estimate). Metrics: confusion matrix, overall agreement, class-wise precision and
recall, Cohen's kappa, quantity and allocation disagreement (Pontius & Millones 2011); share of
measured pH inside the estimated range, bias and MAE; N/P/K class agreement with ICAR limits
(engine/shcRatings.js) with linear-weighted kappa.

**Do not tune and test on the same records.** If the rules are changed using some of these
records, report results only for records (districts) that were not used, and say so.
