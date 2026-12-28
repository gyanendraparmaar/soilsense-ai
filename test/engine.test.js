// Software verification tests for the rule engine (node --test).
// These tests check that the code does what the published rules say.
// They do NOT validate the rules against field or laboratory soil data.

const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../engine/soilPredictor');
const V1 = require('./fixtures/soilPredictor.v1.0.0');

const D = E.INPUT_DOMAIN;
const ORDER = {
    slope: D.slope,                      // flat < gentle < moderate < steep
    vegetation: D.vegetation,            // bare < sparse < moderate < dense
    rainfall: ['low', 'moderate', 'high']
};

function allCombos() {
    const out = [];
    for (const terrain of D.terrain) for (const slope of D.slope) for (const elevation of D.elevation)
        for (const rainfall of D.rainfall) for (const vegetation of D.vegetation)
            out.push({ terrain, slope, elevation, rainfall, vegetation });
    return out;
}
const COMBOS = allCombos();

test('input space has 4x4x3x3x4 = 576 combinations', () => {
    assert.equal(COMBOS.length, 576);
});

test('regression: v1.1.0 numeric/class outputs are identical to v1.0.0 for all 576 inputs', () => {
    for (const a of COMBOS) {
        const n = E.predictSoil(a), o = V1.predictSoil(a);
        assert.equal(n.soilType, o.soilType, JSON.stringify(a));
        assert.deepEqual([n.pH.min, n.pH.max, n.pH.label], [o.pH.min, o.pH.max, o.pH.label]);
        for (const k of ['nitrogen', 'phosphorus', 'potassium']) {
            assert.equal(n.nutrients[k], o.nutrients[k]);
            assert.equal(n.nutrients[k + 'Label'].en, o.nutrients[k + 'Label'].en);
        }
        assert.equal(n.erosionScore, o.erosionScore);
        assert.equal(n.erosionRisk, o.erosionRisk);
        assert.equal(n.waterRetention, o.waterRetention);
        assert.deepEqual(n.recommendedCrops, o.recommendedCrops);
    }
});

test('exhaustive: every valid input returns a complete, bounded output', () => {
    const classes = new Set(Object.keys(E.SOIL_CLASSES));
    for (const a of COMBOS) {
        const r = E.predictSoil(a);
        assert.ok(classes.has(r.soilType), 'class in the 8-class set');
        assert.ok(r.pH.min < r.pH.max && r.pH.min >= 4 && r.pH.max <= 9);
        for (const k of ['nitrogen', 'phosphorus', 'potassium']) {
            assert.ok(Number.isInteger(r.nutrients[k]));
            assert.ok(r.nutrients[k] >= E.NPK_CLAMP.min && r.nutrients[k] <= E.NPK_CLAMP.max);
        }
        assert.ok(r.erosionScore >= 0 && r.erosionScore <= 100);
        assert.ok(['Low', 'Medium', 'High'].includes(r.erosionRisk));
        assert.ok(['Low', 'Low to Medium', 'Medium', 'High'].includes(r.waterRetention));
        assert.ok(r.recommendedCrops.length >= 1);
        assert.ok(r.caveats.some(c => c === E.CAVEATS.screening), 'screening caveat always present');
        assert.ok(r.caveats.some(c => c === E.CAVEATS.npkIndex), 'NPK-index caveat always present');
    }
});

test('rule coverage: each of R1-R10 fires; no default/Loamy class exists', () => {
    const fired = new Set(COMBOS.map(a => E.predictSoil(a).soilRuleId));
    assert.deepEqual([...fired].sort(), E.SOIL_RULES.map(r => r.id).sort());
    assert.ok(!('Loamy' in E.SOIL_CLASSES));
    assert.ok(COMBOS.every(a => E.predictSoil(a).soilType !== 'Loamy'));
});

test('decision table: expected class, rule and pH for one example per rule', () => {
    const base = { slope: 'flat', elevation: 'low', vegetation: 'dense' };
    const cases = [
        [{ terrain: 'coastal', rainfall: 'moderate' }, 'R1', 'Sandy', 7.0, 8.5],
        [{ terrain: 'plain', rainfall: 'high' }, 'R2', 'Alluvial', 6.5, 7.5],
        [{ terrain: 'plain', rainfall: 'low' }, 'R3', 'Arid / Desert', 7.0, 8.5],
        [{ terrain: 'plateau', rainfall: 'moderate' }, 'R4', 'Black (Regur)', 7.0, 8.0],
        [{ terrain: 'plateau', rainfall: 'low' }, 'R5', 'Red Soil', 5.5, 6.5],
        [{ terrain: 'hilly', rainfall: 'high', elevation: 'high' }, 'R6', 'Mountain / Podzol', 4.5, 5.5],
        [{ terrain: 'hilly', rainfall: 'high', elevation: 'mid' }, 'R7', 'Laterite', 5.0, 6.0],
        [{ terrain: 'hilly', rainfall: 'high', elevation: 'low' }, 'R8', 'Red Loamy', 5.5, 6.5],
        [{ terrain: 'plain', rainfall: 'moderate' }, 'R9', 'Alluvial', 6.5, 7.5],
        [{ terrain: 'plateau', rainfall: 'high' }, 'R10', 'Black (Regur)', 7.0, 8.0]
    ];
    for (const [over, rule, cls, lo, hi] of cases) {
        const r = E.predictSoil({ ...base, ...over });
        assert.equal(r.soilRuleId, rule);
        assert.equal(r.soilType, cls);
        assert.deepEqual([r.pH.min, r.pH.max], [lo, hi]);
    }
});

test('representative run reported in the paper (plain, flat, low, moderate rain, dense)', () => {
    const r = E.predictSoil({ terrain: 'plain', slope: 'flat', elevation: 'low', rainfall: 'moderate', vegetation: 'dense' });
    assert.equal(r.soilType, 'Alluvial');
    assert.deepEqual([r.nutrients.nitrogen, r.nutrients.phosphorus, r.nutrients.potassium], [90, 70, 70]);
    assert.equal(r.erosionScore, 10);
    assert.equal(r.erosionRisk, 'Low');
    assert.equal(r.waterRetention, 'High');
});

test('boundary tests: nutrient label cut-offs (40, 70) and erosion cut-offs (30, 60)', () => {
    assert.equal(E.nutrientLabel(39).en, 'Low');
    assert.equal(E.nutrientLabel(40).en, 'Medium');
    assert.equal(E.nutrientLabel(69).en, 'Medium');
    assert.equal(E.nutrientLabel(70).en, 'High');
    assert.equal(E.erosionClass(29).en, 'Low');
    assert.equal(E.erosionClass(30).en, 'Medium');
    assert.equal(E.erosionClass(59).en, 'Medium');
    assert.equal(E.erosionClass(60).en, 'High');
    assert.equal(E.erosionClass(100).en, 'High');
});

// ---- Metamorphic relations: change one input, check the direction of change ----
function stepUp(field, a) {
    const order = ORDER[field];
    const i = order.indexOf(a[field]);
    return i < order.length - 1 ? { ...a, [field]: order[i + 1] } : null;
}

test('MR1: steeper slope never lowers erosion score and never raises N, P or K', () => {
    for (const a of COMBOS) {
        const b = stepUp('slope', a); if (!b) continue;
        const ra = E.predictSoil(a), rb = E.predictSoil(b);
        assert.ok(rb.erosionScore >= ra.erosionScore);
        for (const k of ['nitrogen', 'phosphorus', 'potassium']) assert.ok(rb.nutrients[k] <= ra.nutrients[k]);
    }
});

test('MR2: more vegetation cover never raises erosion and never lowers N, P or K', () => {
    for (const a of COMBOS) {
        const b = stepUp('vegetation', a); if (!b) continue;
        const ra = E.predictSoil(a), rb = E.predictSoil(b);
        assert.ok(rb.erosionScore <= ra.erosionScore);
        for (const k of ['nitrogen', 'phosphorus', 'potassium']) assert.ok(rb.nutrients[k] >= ra.nutrients[k]);
    }
});

test('MR3: more rainfall never lowers the erosion score', () => {
    for (const a of COMBOS) {
        const b = stepUp('rainfall', a); if (!b) continue;
        assert.ok(E.predictSoil(b).erosionScore >= E.predictSoil(a).erosionScore);
    }
});

test('MR4: slope and vegetation never change soil class or pH (they are not class inputs)', () => {
    for (const a of COMBOS) {
        const ref = E.predictSoil({ ...a, slope: 'flat', vegetation: 'dense' });
        const r = E.predictSoil(a);
        assert.equal(r.soilType, ref.soilType);
        assert.deepEqual(r.pH, ref.pH);
    }
});

test('MR5: elevation changes soil class only on hilly terrain', () => {
    for (const a of COMBOS) {
        if (a.terrain === 'hilly') continue;
        const classes = new Set(D.elevation.map(e => E.predictSoil({ ...a, elevation: e }).soilType));
        assert.equal(classes.size, 1);
    }
});

test('MR6: steep slope always gives Low water retention', () => {
    for (const a of COMBOS.filter(x => x.slope === 'steep')) assert.equal(E.predictSoil(a).waterRetention, 'Low');
});

test('determinism: the same input gives the same output', () => {
    for (const a of COMBOS.slice(0, 50)) assert.deepEqual(E.predictSoil(a), E.predictSoil({ ...a }));
});

// ---- Invalid input handling ----
test('invalid input is rejected (missing, unknown value, wrong type)', () => {
    const ok = { terrain: 'plain', slope: 'flat', elevation: 'low', rainfall: 'high', vegetation: 'dense' };
    assert.equal(E.validateAnswers(ok).valid, true);
    assert.equal(E.validateAnswers(null).valid, false);
    assert.equal(E.validateAnswers([]).valid, false);
    assert.equal(E.validateAnswers('plain').valid, false);
    for (const f of Object.keys(ok)) {
        const missing = { ...ok }; delete missing[f];
        assert.equal(E.validateAnswers(missing).valid, false, 'missing ' + f);
        assert.equal(E.validateAnswers({ ...ok, [f]: 'xyz' }).valid, false, 'unknown ' + f);
        assert.equal(E.validateAnswers({ ...ok, [f]: 'Plain ' }).valid, false, 'case/space ' + f);
    }
    assert.throws(() => E.predictSoil({ ...ok, terrain: 'xyz' }), err => err.code === 'INVALID_INPUT');
});
