// Software verification tests for the organic-carbon (OC) screening class (rules 1.2.0).
// They check that the code does what docs/RULES.md says. They do NOT validate the
// OC class against measured Soil Health Card values (use scripts/validate.js for that).

const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../engine/soilPredictor');
const S = require('../engine/shcRatings');
const G = require('../engine/geminiService');

const D = E.INPUT_DOMAIN;
const COMBOS = [];
for (const terrain of D.terrain) for (const slope of D.slope) for (const elevation of D.elevation)
    for (const rainfall of D.rainfall) for (const vegetation of D.vegetation)
        COMBOS.push({ terrain, slope, elevation, rainfall, vegetation });

const RANK = { Low: 0, Medium: 1, High: 2 };
const oc = a => E.predictSoil(a).organicCarbon;

test('OC cut-offs: score <=-1 Low, 0..1 Medium, >=2 High, with SHC ranges', () => {
    assert.equal(E.carbonClass(-6).en, 'Low');
    assert.equal(E.carbonClass(-1).en, 'Low');
    assert.equal(E.carbonClass(0).en, 'Medium');
    assert.equal(E.carbonClass(1).en, 'Medium');
    assert.equal(E.carbonClass(2).en, 'High');
    assert.equal(E.carbonClass(4).en, 'High');
    assert.equal(E.CARBON_CLASSES.Low.range, '0.0–0.5');
    assert.equal(E.CARBON_CLASSES.Medium.range, '0.5–0.75');
    assert.equal(E.CARBON_CLASSES.High.range, '0.75–1.0');
});

test('OC ranges use the same limits as the Soil Health Card rating (0.5 / 0.75 %)', () => {
    assert.equal(E.CARBON_CLASSES.Low.max, S.SHC_LIMITS.oc_pct.low);
    assert.equal(E.CARBON_CLASSES.Medium.min, S.SHC_LIMITS.oc_pct.low);
    assert.equal(E.CARBON_CLASSES.Medium.max, S.SHC_LIMITS.oc_pct.high);
    assert.equal(E.CARBON_CLASSES.High.min, S.SHC_LIMITS.oc_pct.high);
});

test('exhaustive: every input has a complete OC output; grid counts 344/194/38', () => {
    const count = { Low: 0, Medium: 0, High: 0 };
    for (const a of COMBOS) {
        const r = E.predictSoil(a);
        const c = r.organicCarbon;
        assert.ok(['Low', 'Medium', 'High'].includes(c.class));
        assert.equal(c.range, E.CARBON_CLASSES[c.class].range);
        assert.ok(c.min < c.max);
        assert.ok(Number.isInteger(c.score) && c.score >= -6 && c.score <= 4);
        assert.ok(r.caveats.includes(E.CAVEATS.organicCarbon), 'OC caveat always present');
        count[c.class]++;
    }
    assert.deepEqual(count, { Low: 344, Medium: 194, High: 38 });
});

test('representative run: plain, flat, low, moderate rain, dense -> OC Medium 0.5–0.75', () => {
    const c = oc({ terrain: 'plain', slope: 'flat', elevation: 'low', rainfall: 'moderate', vegetation: 'dense' });
    assert.equal(c.class, 'Medium');
    assert.equal(c.range, '0.5–0.75');
    assert.equal(c.score, 1);
});

test('MR7: more vegetation cover never lowers the OC class', () => {
    for (const a of COMBOS) {
        const i = D.vegetation.indexOf(a.vegetation);
        if (i === D.vegetation.length - 1) continue;
        assert.ok(RANK[oc({ ...a, vegetation: D.vegetation[i + 1] }).class] >= RANK[oc(a).class], JSON.stringify(a));
    }
});

test('MR8: more rainfall never lowers the OC class', () => {
    const order = ['low', 'moderate', 'high'];
    for (const a of COMBOS) {
        const i = order.indexOf(a.rainfall);
        if (i === 2) continue;
        assert.ok(RANK[oc({ ...a, rainfall: order[i + 1] }).class] >= RANK[oc(a).class], JSON.stringify(a));
    }
});

test('MR9: steeper slope never raises the OC class', () => {
    for (const a of COMBOS) {
        const i = D.slope.indexOf(a.slope);
        if (i === D.slope.length - 1) continue;
        assert.ok(RANK[oc({ ...a, slope: D.slope[i + 1] }).class] <= RANK[oc(a).class], JSON.stringify(a));
    }
});

test('SHC comparison includes organic carbon when the card value is given', () => {
    const p = E.predictSoil({ terrain: 'plain', slope: 'flat', elevation: 'low', rainfall: 'moderate', vegetation: 'dense' });
    const rated = S.rateSoilTest({ oc_pct: 0.42 });
    const cmp = S.compareWithEstimate(p, rated.ratings);
    const row = cmp.find(c => c.item === 'organicCarbon');
    assert.ok(row);
    assert.equal(row.agree, false);
    assert.match(row.measured, /^Low/);
});

test('language-layer check: only the predicted OC range may carry "%"', () => {
    const p = E.predictSoil({ terrain: 'plain', slope: 'flat', elevation: 'low', rainfall: 'moderate', vegetation: 'dense' });
    const good = G.fallbackAnalysis(p);
    assert.ok(G.validateGeminiOutput(good, p).ok);
    const wrongRange = { ...good, nutrientInsights: 'Organic carbon is 0.75–1.0 % here.' };
    assert.ok(!G.validateGeminiOutput(wrongRange, p).ok);
    const npkPercent = { ...good, nutrientInsights: 'Organic carbon 0.5–0.75 %, nitrogen 90%.' };
    assert.ok(!G.validateGeminiOutput(npkPercent, p).ok);
});
