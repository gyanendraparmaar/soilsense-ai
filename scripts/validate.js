#!/usr/bin/env node
/**
 * Validate SoilSense AI estimates against measured soil-test records.
 *
 * Usage: node scripts/validate.js <records.csv> [--out <dir>] [--holdout-column district]
 *
 * One row per sampled plot. Required columns (the five SoilSense answers for that plot):
 *   terrain, slope, elevation, rainfall, vegetation      (values as in docs/RULES.md)
 * Optional reference columns (any subset):
 *   soil_group   one of the 8 SoilSense classes (e.g. from NBSS&LUP map or a soil scientist)
 *   ph           measured pH (1:2.5 soil:water)
 *   n_kg_ha, p_kg_ha, k_kg_ha   measured available N, P, K (kg/ha), as on the Soil Health Card
 *   oc_pct       measured organic carbon (%, Walkley-Black), as on the Soil Health Card
 *   any other columns (id, district, state, lat, lon, source, ...) are carried through.
 * Do NOT include names, phone numbers, Aadhaar or other personal data.
 *
 * Outputs (default ./validation-output): report.md, report.json, rows.csv
 *
 * Note on calibration: if the rules are ever tuned on these records, report metrics on
 * records that were NOT used for tuning (e.g. --holdout-column district reports each
 * district separately so that tuned and untuned districts can be told apart).
 */
const fs = require('fs');
const path = require('path');
const { predictSoil, validateAnswers, SOIL_CLASSES, RULES_VERSION } = require('../engine/soilPredictor');
const { rate3, SHC_LIMITS } = require('../engine/shcRatings');
const { confusion, summarize } = require('../engine/metrics');

function parseCsv(text) {
    const rows = [];
    let field = '', row = [], q = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (q) {
            if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
            else if (ch === '"') q = false;
            else field += ch;
        } else if (ch === '"') q = true;
        else if (ch === ',') { row.push(field); field = ''; }
        else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && text[i + 1] === '\n') i++;
            row.push(field); field = '';
            if (row.some(v => v.trim() !== '')) rows.push(row);
            row = [];
        } else field += ch;
    }
    row.push(field);
    if (row.some(v => v.trim() !== '')) rows.push(row);
    const header = rows.shift().map(h => h.trim().toLowerCase().replace(/^﻿/, ''));
    return rows.map(r => Object.fromEntries(header.map((h, i) => [h, (r[i] || '').trim()])));
}

const ALIASES = { 'n': 'n_kg_ha', 'p': 'p_kg_ha', 'k': 'k_kg_ha', 'nitrogen': 'n_kg_ha', 'phosphorus': 'p_kg_ha', 'potassium': 'k_kg_ha', 'oc': 'oc_pct', 'organic_carbon': 'oc_pct', 'soil_type': 'soil_group' };
const num = v => (v === undefined || v === '' ? null : Number(v));
const pct = v => (v === null || v === undefined ? 'n/a' : (100 * v).toFixed(1) + '%');
const f3 = v => (v === null || v === undefined ? 'n/a' : v.toFixed(3));

function evaluate(records) {
    const classes = Object.keys(SOIL_CLASSES);
    const lmh = ['Low', 'Medium', 'High'];
    const out = { rowsUsed: 0, rowsRejected: [], soil: [], ph: [], n: [], p: [], k: [], oc: [], rows: [] };
    records.forEach((raw, i) => {
        const r = {};
        for (const [k, v] of Object.entries(raw)) r[ALIASES[k] || k] = v;
        const answers = {};
        for (const f of ['terrain', 'slope', 'elevation', 'rainfall', 'vegetation']) answers[f] = (r[f] || '').toLowerCase();
        const chk = validateAnswers(answers);
        if (!chk.valid) { out.rowsRejected.push({ row: i + 2, errors: chk.errors }); return; }
        const pred = predictSoil(answers);
        out.rowsUsed++;
        const row = { ...raw, est_soil_group: pred.soilType, est_ph_min: pred.pH.min, est_ph_max: pred.pH.max,
            est_n: pred.nutrients.nitrogenLabel.en, est_p: pred.nutrients.phosphorusLabel.en, est_k: pred.nutrients.potassiumLabel.en, est_oc: pred.organicCarbon.class };
        if (r.soil_group) out.soil.push([r.soil_group, pred.soilType]);
        const ph = num(r.ph);
        if (ph !== null && Number.isFinite(ph)) {
            const inside = ph >= pred.pH.min && ph <= pred.pH.max;
            const mid = (pred.pH.min + pred.pH.max) / 2;
            out.ph.push({ ph, inside, err: ph - mid, dist: inside ? 0 : Math.min(Math.abs(ph - pred.pH.min), Math.abs(ph - pred.pH.max)) });
            row.ph_inside_range = inside;
        }
        for (const [key, field, lab] of [['n', 'n_kg_ha', 'est_n'], ['p', 'p_kg_ha', 'est_p'], ['k', 'k_kg_ha', 'est_k'], ['oc', 'oc_pct', 'est_oc']]) {
            const v = num(r[field]);
            if (v !== null && Number.isFinite(v)) {
                const ref = rate3(v, SHC_LIMITS[field]);
                out[key].push([ref, row[lab]]);
                row[key + '_measured_class'] = ref;
            }
        }
        out.rows.push(row);
    });
    const res = {
        rulesVersion: RULES_VERSION, rowsUsed: out.rowsUsed, rowsRejected: out.rowsRejected.length,
        soilGroup: out.soil.length ? { classes, matrix: confusion(out.soil, classes), ...summarize(confusion(out.soil, classes), classes) } : null,
        ph: out.ph.length ? {
            n: out.ph.length,
            insideRange: out.ph.filter(x => x.inside).length / out.ph.length,
            biasVsMidpoint: out.ph.reduce((a, x) => a + x.err, 0) / out.ph.length,
            maeVsMidpoint: out.ph.reduce((a, x) => a + Math.abs(x.err), 0) / out.ph.length,
            meanDistanceOutside: out.ph.reduce((a, x) => a + x.dist, 0) / out.ph.length
        } : null
    };
    for (const key of ['n', 'p', 'k', 'oc']) {
        res[key] = out[key].length ? { classes: lmh, matrix: confusion(out[key], lmh), ...summarize(confusion(out[key], lmh), lmh, true) } : null;
    }
    return { res, rows: out.rows, rejected: out.rowsRejected };
}

function matrixMd(title, s) {
    const L = [`### ${title}`, '', `n = ${s.n}; overall agreement ${pct(s.overallAccuracy)}; Cohen's kappa ${f3(s.kappa)}` +
        (s.weightedKappa !== null && s.weightedKappa !== undefined ? `; linear-weighted kappa ${f3(s.weightedKappa)}` : '') +
        `; quantity disagreement ${pct(s.quantityDisagreement)}; allocation disagreement ${pct(s.allocationDisagreement)}`, '',
        '| Reference \\ Estimate | ' + s.classes.join(' | ') + ' | Recall |', '|' + ' --- |'.repeat(s.classes.length + 2)];
    s.matrix.forEach((r, i) => L.push(`| ${s.classes[i]} | ${r.join(' | ')} | ${pct(s.perClass[i].recall)} |`));
    L.push('| Precision | ' + s.perClass.map(c => pct(c.precision)).join(' | ') + ' | |', '');
    return L.join('\n');
}

function report(res, rejected) {
    const L = [`# SoilSense AI validation report (rules ${res.rulesVersion})`, '',
        `Rows used: ${res.rowsUsed}. Rows rejected (invalid answers): ${res.rowsRejected}.`, ''];
    if (res.soilGroup) L.push(matrixMd('Soil group', res.soilGroup));
    if (res.ph) L.push('### pH', '', `n = ${res.ph.n}; measured pH inside the estimated range: ${pct(res.ph.insideRange)}; ` +
        `bias vs range midpoint ${res.ph.biasVsMidpoint.toFixed(2)}; MAE vs midpoint ${res.ph.maeVsMidpoint.toFixed(2)}; ` +
        `mean distance outside range ${res.ph.meanDistanceOutside.toFixed(2)} pH units`, '');
    for (const [key, name] of [['n', 'Available N'], ['p', 'Available P'], ['k', 'Available K'], ['oc', 'Organic carbon']]) {
        if (res[key]) L.push(matrixMd(`${name} class (measured, ICAR limits) vs SoilSense index class`, res[key]));
    }
    if (rejected.length) L.push('### Rejected rows', '', ...rejected.slice(0, 50).map(r => `- row ${r.row}: ${r.errors.join('; ')}`), '');
    return L.join('\n');
}

function toCsv(rows) {
    if (!rows.length) return '';
    const cols = [...new Set(rows.flatMap(r => Object.keys(r)))];
    const esc = v => { const s = v === undefined || v === null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    return [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n') + '\n';
}

function main() {
    const args = process.argv.slice(2);
    if (!args[0]) { console.error('Usage: node scripts/validate.js <records.csv> [--out dir] [--holdout-column col]'); process.exit(1); }
    const outDir = args.includes('--out') ? args[args.indexOf('--out') + 1] : 'validation-output';
    const group = args.includes('--holdout-column') ? args[args.indexOf('--holdout-column') + 1].toLowerCase() : null;
    const records = parseCsv(fs.readFileSync(args[0], 'utf8'));
    fs.mkdirSync(outDir, { recursive: true });
    const all = evaluate(records);
    let md = report(all.res, all.rejected);
    const json = { all: all.res };
    if (group) {
        json.byGroup = {};
        const keys = [...new Set(records.map(r => r[group] || '(blank)'))];
        for (const g of keys) {
            const e = evaluate(records.filter(r => (r[group] || '(blank)') === g));
            json.byGroup[g] = e.res;
            md += `\n\n## ${group} = ${g}\n\n` + report(e.res, e.rejected).split('\n').slice(2).join('\n');
        }
    }
    fs.writeFileSync(path.join(outDir, 'report.md'), md);
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(json, null, 2));
    fs.writeFileSync(path.join(outDir, 'rows.csv'), toCsv(all.rows));
    console.log(md);
    console.log(`\nWrote ${outDir}/report.md, report.json, rows.csv`);
}

if (require.main === module) main();
module.exports = { parseCsv, evaluate, report };
