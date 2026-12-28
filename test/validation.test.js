// Tests for SHC ratings, agreement metrics, the validation script, and the feedback/SHC API.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'soilsense-'));
process.env.ADMIN_TOKEN = 'test-token-123';
delete process.env.GEMINI_API_KEY;

const S = require('../engine/shcRatings');
const M = require('../engine/metrics');
const V = require('../scripts/validate');
const F = require('../engine/feedback');
const { predictSoil } = require('../engine/soilPredictor');

test('ICAR rating limits: boundaries for N, P, K and OC', () => {
    assert.equal(S.rate3(279, S.SHC_LIMITS.n_kg_ha), 'Low');
    assert.equal(S.rate3(280, S.SHC_LIMITS.n_kg_ha), 'Medium');
    assert.equal(S.rate3(560, S.SHC_LIMITS.n_kg_ha), 'Medium');
    assert.equal(S.rate3(561, S.SHC_LIMITS.n_kg_ha), 'High');
    assert.equal(S.rate3(9.9, S.SHC_LIMITS.p_kg_ha), 'Low');
    assert.equal(S.rate3(25, S.SHC_LIMITS.p_kg_ha), 'Medium');
    assert.equal(S.rate3(119, S.SHC_LIMITS.k_kg_ha), 'Low');
    assert.equal(S.rate3(281, S.SHC_LIMITS.k_kg_ha), 'High');
    assert.equal(S.rate3(0.49, S.SHC_LIMITS.oc_pct), 'Low');
});

test('rateSoilTest: accepts partial input, rejects bad numbers and empty input', () => {
    const r = S.rateSoilTest({ ph: '6.8', n_kg_ha: 230 });
    assert.equal(r.valid, true);
    assert.equal(r.ratings.ph.en, 'Neutral');
    assert.equal(r.ratings.n_kg_ha.en, 'Low');
    assert.equal(S.rateSoilTest({}).valid, false);
    assert.equal(S.rateSoilTest({ ph: 'abc' }).valid, false);
    assert.equal(S.rateSoilTest({ ph: 15 }).valid, false);
    assert.equal(S.rateSoilTest(null).valid, false);
    assert.equal(S.rateSoilTest({ ec_ds_m: 2.5 }).ratings.ec_ds_m.en, 'Critical for salt-sensitive crops');
});

test('compareWithEstimate: flags agreement and disagreement', () => {
    const p = predictSoil({ terrain: 'plain', slope: 'flat', elevation: 'low', rainfall: 'moderate', vegetation: 'dense' }); // N 90 High, pH 6.5-7.5
    const c = S.compareWithEstimate(p, S.rateSoilTest({ ph: 7.0, n_kg_ha: 230 }).ratings);
    assert.deepEqual(c.find(x => x.item === 'nitrogen'), { item: 'nitrogen', estimate: 'High', measured: 'Low', agree: false });
    assert.equal(c.find(x => x.item === 'pH').agree, true);
});

test('metrics: perfect agreement, chance agreement, and quantity/allocation split', () => {
    const cls = ['A', 'B'];
    const perfect = M.summarize(M.confusion([['A', 'A'], ['B', 'B'], ['A', 'A'], ['B', 'B']], cls), cls);
    assert.equal(perfect.overallAccuracy, 1);
    assert.equal(perfect.kappa, 1);
    // ref A,A,B,B vs pred A,B,A,B -> po 0.5, pe 0.5 -> kappa 0
    const chance = M.summarize(M.confusion([['A', 'A'], ['A', 'B'], ['B', 'A'], ['B', 'B']], cls), cls);
    assert.equal(chance.kappa, 0);
    assert.equal(chance.quantityDisagreement, 0);
    assert.equal(chance.allocationDisagreement, 0.5);
    // all predicted A: quantity disagreement 0.5, allocation 0
    const q = M.summarize(M.confusion([['A', 'A'], ['A', 'A'], ['B', 'A'], ['B', 'A']], cls), cls);
    assert.equal(q.quantityDisagreement, 0.5);
    assert.equal(q.allocationDisagreement, 0);
    assert.equal(q.perClass[1].recall, 0);
});

test('weighted kappa penalises Low-vs-High more than Low-vs-Medium', () => {
    const c = ['Low', 'Medium', 'High'];
    const near = M.summarize(M.confusion([['Low', 'Medium'], ['Medium', 'Medium'], ['High', 'High'], ['Low', 'Low']], c), c, true);
    const far = M.summarize(M.confusion([['Low', 'High'], ['Medium', 'Medium'], ['High', 'High'], ['Low', 'Low']], c), c, true);
    assert.ok(near.weightedKappa > far.weightedKappa);
});

test('validate.js: parses CSV (quotes, aliases, BOM), scores rows, rejects invalid rows', () => {
    const csv = '﻿id,district,terrain,slope,elevation,rainfall,vegetation,soil_group,pH,N,P,K\n' +
        '1,Jamui,plain,flat,low,high,dense,Alluvial,7.0,230,14,160\n' +
        '2,Jamui,plateau,gentle,mid,moderate,sparse,"Red Soil",6.0,300,8,300\n' +
        '3,Jamui,mountain,flat,low,high,dense,Alluvial,7,200,10,100\n';
    const recs = V.parseCsv(csv);
    assert.equal(recs.length, 3);
    const { res } = V.evaluate(recs);
    assert.equal(res.rowsUsed, 2);
    assert.equal(res.rowsRejected, 1);
    assert.equal(res.soilGroup.n, 2);
    assert.equal(res.soilGroup.overallAccuracy, 0.5); // row 2 predicted Black (Regur)
    assert.equal(res.ph.n, 2);
    assert.equal(res.ph.insideRange, 0.5);          // 7.0 in 6.5-7.5; 6.0 not in 7.0-8.0
    assert.equal(res.n.n, 2);
    assert.match(V.report(res, []), /Soil group/);
});

test('feedback: SUS scoring follows Brooke (1996)', () => {
    assert.equal(F.susScore([5, 1, 5, 1, 5, 1, 5, 1, 5, 1]), 100);
    assert.equal(F.susScore([1, 5, 1, 5, 1, 5, 1, 5, 1, 5]), 0);
    assert.equal(F.susScore([3, 3, 3, 3, 3, 3, 3, 3, 3, 3]), 50);
    assert.equal(F.susScore([3, 3, 3]), null);
    assert.equal(F.susScore([0, 3, 3, 3, 3, 3, 3, 3, 3, 3]), null);
});

// ---- API ----
const app = require('../server');
let server, base;
test.before(async () => { await new Promise(r => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server.close());
const post = async (url, body) => { const r = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() }; };
const ANS = { terrain: 'plain', slope: 'flat', elevation: 'low', rainfall: 'moderate', vegetation: 'dense' };

test('POST /api/shc rates card values, compares, stores only with consent', async () => {
    let r = await post('/api/shc', { values: { ph: 7.1, n_kg_ha: 240 }, answers: ANS });
    assert.equal(r.status, 200);
    assert.equal(r.json.ratings.n_kg_ha.en, 'Low');
    assert.equal(r.json.comparison.length, 2);
    assert.equal(F.readRecords('shc').length, 0, 'nothing stored without consent');
    r = await post('/api/shc', { values: { ph: 7.1 }, answers: ANS, consent: true });
    assert.equal(F.readRecords('shc').length, 1);
    r = await post('/api/shc', { values: { ph: 'x' } });
    assert.equal(r.status, 400);
});

test('POST /api/feedback needs consent and valid SUS; stores anonymous record; export needs token', async () => {
    const sus = [4, 2, 4, 2, 4, 2, 4, 2, 4, 2];
    let r = await post('/api/feedback', { answers: ANS, sus, quiz: { q1: 'no' } });
    assert.equal(r.status, 400);
    r = await post('/api/feedback', { answers: ANS, sus, quiz: { q1: 'no', q2: 'yes', q4: 'Alluvial', q5: 'Low' }, consent: true, seconds: 95 });
    assert.equal(r.status, 200);
    assert.equal(r.json.susScore, 75);
    assert.deepEqual([r.json.quiz.answered, r.json.quiz.correct], [4, 3]);
    const rec = F.readRecords('feedback')[0];
    assert.equal(rec.secondsToComplete, 95);
    assert.ok(!('name' in rec) && !('phone' in rec));
    let e = await fetch(base + '/api/export/feedback');
    assert.equal(e.status, 403);
    e = await fetch(base + '/api/export/feedback', { headers: { 'x-admin-token': 'wrong-token-12' } });
    assert.equal(e.status, 403);
    e = await fetch(base + '/api/export/feedback', { headers: { 'x-admin-token': 'test-token-123' } });
    assert.equal(e.status, 200);
    assert.match(await e.text(), /susScore/);
});
