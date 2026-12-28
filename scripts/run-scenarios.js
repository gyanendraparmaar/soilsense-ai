#!/usr/bin/env node
// Re-creates the exhaustive scenario evaluation reported in the paper.
// Output: artifacts/model-scenario-analysis.csv (576 rows),
//         artifacts/model-scenario-summary.json, artifacts/sample-run-output.json
const fs = require('fs');
const path = require('path');
const { predictSoil, INPUT_DOMAIN: D, RULES_VERSION } = require('../engine/soilPredictor');
const { fallbackAnalysis } = require('../engine/geminiService');

const outDir = path.join(__dirname, '..', 'artifacts');
fs.mkdirSync(outDir, { recursive: true });

const header = ['terrain', 'slope', 'elevation', 'rainfall', 'vegetation', 'soil_rule', 'soil_class',
    'ph_min', 'ph_max', 'n_index', 'n_class', 'p_index', 'p_class', 'k_index', 'k_class',
    'erosion_score', 'erosion_class', 'water_retention', 'crops'];
const rows = [header.join(',')];
const count = (o, k) => { o[k] = (o[k] || 0) + 1; };
const s = { soil: {}, erosion: {}, water: {}, n: [], p: [], k: [], nClass: {}, pClass: {}, kClass: {}, rules: {} };

for (const terrain of D.terrain) for (const slope of D.slope) for (const elevation of D.elevation)
    for (const rainfall of D.rainfall) for (const vegetation of D.vegetation) {
        const r = predictSoil({ terrain, slope, elevation, rainfall, vegetation });
        const nu = r.nutrients;
        rows.push([terrain, slope, elevation, rainfall, vegetation, r.soilRuleId, `"${r.soilType}"`,
            r.pH.min, r.pH.max, nu.nitrogen, nu.nitrogenLabel.en, nu.phosphorus, nu.phosphorusLabel.en,
            nu.potassium, nu.potassiumLabel.en, r.erosionScore, r.erosionRisk, `"${r.waterRetention}"`,
            `"${r.recommendedCrops.join('; ')}"`].join(','));
        count(s.soil, r.soilType); count(s.erosion, r.erosionRisk); count(s.water, r.waterRetention);
        count(s.rules, r.soilRuleId);
        count(s.nClass, nu.nitrogenLabel.en); count(s.pClass, nu.phosphorusLabel.en); count(s.kClass, nu.potassiumLabel.en);
        s.n.push(nu.nitrogen); s.p.push(nu.phosphorus); s.k.push(nu.potassium);
    }

const stat = a => ({ min: Math.min(...a), max: Math.max(...a), mean: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) });
const pct = (o, n) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { n: v, share: +(100 * v / n).toFixed(1) }]));
const N = rows.length - 1;
const summary = {
    rulesVersion: RULES_VERSION, scenarios: N,
    soilClass: pct(s.soil, N), soilRuleFired: s.rules, erosionClass: pct(s.erosion, N), waterRetention: pct(s.water, N),
    nitrogenIndex: stat(s.n), phosphorusIndex: stat(s.p), potassiumIndex: stat(s.k),
    nitrogenClass: s.nClass, phosphorusClass: s.pClass, potassiumClass: s.kClass,
    note: 'Descriptive properties of the authored rules over an unweighted grid. Not soil prevalence, not accuracy.'
};
fs.writeFileSync(path.join(outDir, 'model-scenario-analysis.csv'), rows.join('\n') + '\n');
fs.writeFileSync(path.join(outDir, 'model-scenario-summary.json'), JSON.stringify(summary, null, 2) + '\n');

const sampleIn = { terrain: 'plain', slope: 'flat', elevation: 'low', rainfall: 'moderate', vegetation: 'dense' };
const sample = predictSoil(sampleIn);
fs.writeFileSync(path.join(outDir, 'sample-run-output.json'), JSON.stringify({
    input: sampleIn, prediction: sample, geminiAnalysis: fallbackAnalysis(sample), geminiSuccess: false,
    geminiStatus: 'no_api_key'
}, null, 2) + '\n');
console.log(`Wrote ${N} scenarios to ${outDir}`);
console.log(JSON.stringify({ soil: s.soil, erosion: s.erosion, water: s.water, N: stat(s.n), P: stat(s.p), K: stat(s.k) }));
