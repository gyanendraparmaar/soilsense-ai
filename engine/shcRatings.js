/**
 * Soil-test rating limits (Soil Health Card / ICAR style) used to
 *  (a) interpret values a farmer types from a Soil Health Card, and
 *  (b) score SoilSense estimates against measured values (scripts/validate.js).
 *
 * Limits below follow the widely used ICAR soil-test ratings:
 *  available N (alkaline KMnO4, Subbiah & Asija 1956): <280 low, 280-560 medium, >560 high kg/ha
 *  available P (Olsen):                               <10 low, 10-25 medium, >25 high kg/ha
 *  available K (1N NH4OAc):                           <120 low, 120-280 medium, >280 high kg/ha
 *  organic carbon (Walkley-Black):                    <0.5 low, 0.5-0.75 medium, >0.75 high %
 *  EC (1:2 soil:water):                               <1 normal, 1-2 critical for germination,
 *                                                     2-3 critical for sensitive crops, >3 injurious dS/m
 * AUTHORS: confirm these limits against the current SHC portal before publication.
 * Some state SHC programmes use K <108 kg/ha or P 11/22 kg/ha; change them here if so.
 */

const SHC_LIMITS = {
    n_kg_ha: { low: 280, high: 560 },
    p_kg_ha: { low: 10, high: 25 },
    k_kg_ha: { low: 120, high: 280 },
    oc_pct: { low: 0.5, high: 0.75 }
};

const PH_CLASSES = [
    { max: 4.5, en: 'Extremely acidic', hi: 'अत्यधिक तेज़ाबी' },
    { max: 5.5, en: 'Strongly acidic', hi: 'बहुत तेज़ाबी' },
    { max: 6.5, en: 'Moderately acidic', hi: 'मध्यम तेज़ाबी' },
    { max: 7.5, en: 'Neutral', hi: 'सामान्य' },
    { max: 8.5, en: 'Moderately alkaline', hi: 'मध्यम क्षारीय' },
    { max: Infinity, en: 'Strongly alkaline', hi: 'बहुत क्षारीय' }
];

const EC_CLASSES = [
    { max: 1, en: 'Normal', hi: 'सामान्य' },
    { max: 2, en: 'Critical for germination', hi: 'अंकुरण के लिए जोखिम' },
    { max: 3, en: 'Critical for salt-sensitive crops', hi: 'नमक-संवेदनशील फसलों के लिए जोखिम' },
    { max: Infinity, en: 'Injurious to most crops', hi: 'ज़्यादातर फसलों के लिए हानिकारक' }
];

// Plausible input ranges (values outside are rejected as typing errors)
const RANGES = {
    ph: [2, 11], ec_ds_m: [0, 20], oc_pct: [0, 10],
    n_kg_ha: [0, 2000], p_kg_ha: [0, 500], k_kg_ha: [0, 3000]
};

const LABEL_HI = { Low: 'कम', Medium: 'मध्यम', High: 'अधिक' };

function rate3(value, limits) {
    if (value < limits.low) return 'Low';
    if (value <= limits.high) return 'Medium';
    return 'High';
}

function classify(value, classes) {
    return classes.find(c => value < c.max || c.max === Infinity);
}

function toNumber(v) {
    if (v === undefined || v === null || v === '') return null;
    const n = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'));
    return Number.isFinite(n) ? n : NaN;
}

/**
 * Validate and rate a set of measured values. All fields are optional, but at
 * least one must be given. Returns { valid, errors, ratings }.
 */
function rateSoilTest(values) {
    const errors = [];
    const ratings = {};
    if (!values || typeof values !== 'object' || Array.isArray(values)) {
        return { valid: false, errors: ['values must be an object'], ratings };
    }
    let count = 0;
    for (const [field, [lo, hi]] of Object.entries(RANGES)) {
        const v = toNumber(values[field]);
        if (v === null) continue;
        if (Number.isNaN(v) || v < lo || v > hi) {
            errors.push(`${field} must be a number between ${lo} and ${hi}`);
            continue;
        }
        count++;
        if (field === 'ph') { const c = classify(v, PH_CLASSES); ratings.ph = { value: v, en: c.en, hi: c.hi }; }
        else if (field === 'ec_ds_m') { const c = classify(v, EC_CLASSES); ratings.ec_ds_m = { value: v, en: c.en, hi: c.hi }; }
        else { const l = rate3(v, SHC_LIMITS[field]); ratings[field] = { value: v, en: l, hi: LABEL_HI[l] }; }
    }
    if (count === 0 && errors.length === 0) errors.push('enter at least one value');
    return { valid: errors.length === 0, errors, ratings };
}

/**
 * Compare SoilSense screening estimates with measured ratings.
 * Returns a list of { item, estimate, measured, agree }.
 */
function compareWithEstimate(prediction, ratings) {
    const out = [];
    const map = { n_kg_ha: 'nitrogen', p_kg_ha: 'phosphorus', k_kg_ha: 'potassium' };
    for (const [field, key] of Object.entries(map)) {
        if (!ratings[field]) continue;
        const est = prediction.nutrients[key + 'Label'].en;
        out.push({ item: key, estimate: est, measured: ratings[field].en, agree: est === ratings[field].en });
    }
    if (ratings.oc_pct && prediction.organicCarbon) {
        const est = prediction.organicCarbon.class;
        out.push({ item: 'organicCarbon', estimate: `${est} (${prediction.organicCarbon.range} %)`, measured: `${ratings.oc_pct.en} (${ratings.oc_pct.value} %)`, agree: est === ratings.oc_pct.en });
    }
    if (ratings.ph) {
        const v = ratings.ph.value;
        out.push({
            item: 'pH', estimate: `${prediction.pH.min}–${prediction.pH.max}`, measured: String(v),
            agree: v >= prediction.pH.min && v <= prediction.pH.max
        });
    }
    return out;
}

module.exports = { rateSoilTest, compareWithEstimate, rate3, SHC_LIMITS, PH_CLASSES, EC_CLASSES, RANGES };
