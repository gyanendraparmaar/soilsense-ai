/**
 * Agreement metrics for categorical validation (used by scripts/validate.js).
 * - confusion matrix, overall accuracy, per-class precision/recall
 * - Cohen's kappa (Cohen 1960); linear-weighted kappa for ordered classes
 * - quantity and allocation disagreement (Pontius & Millones 2011)
 */

function confusion(pairs, classes) {
    const idx = new Map(classes.map((c, i) => [c, i]));
    const m = classes.map(() => classes.map(() => 0));
    for (const [ref, pred] of pairs) {
        if (!idx.has(ref) || !idx.has(pred)) continue;
        m[idx.get(ref)][idx.get(pred)]++; // rows = reference, columns = prediction
    }
    return m;
}

function summarize(matrix, classes, ordinal = false) {
    const k = classes.length;
    const n = matrix.flat().reduce((a, b) => a + b, 0);
    if (n === 0) return { n: 0 };
    const row = matrix.map(r => r.reduce((a, b) => a + b, 0));
    const col = classes.map((_, j) => matrix.reduce((a, r) => a + r[j], 0));
    const diag = matrix.reduce((a, r, i) => a + r[i], 0);
    const po = diag / n;
    const pe = row.reduce((a, r, i) => a + r * col[i], 0) / (n * n);
    const kappa = pe === 1 ? null : (po - pe) / (1 - pe);

    let weightedKappa = null;
    if (ordinal && k > 1) {
        let obs = 0, exp = 0;
        for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
            const w = Math.abs(i - j) / (k - 1); // linear disagreement weight
            obs += w * matrix[i][j] / n;
            exp += w * row[i] * col[j] / (n * n);
        }
        weightedKappa = exp === 0 ? null : 1 - obs / exp;
    }

    // Pontius & Millones (2011): total disagreement = quantity + allocation
    let quantity = 0;
    for (let i = 0; i < k; i++) quantity += Math.abs(row[i] - col[i]);
    quantity = quantity / 2 / n;
    const allocation = (1 - po) - quantity;

    const perClass = classes.map((c, i) => ({
        class: c,
        reference: row[i],
        predicted: col[i],
        precision: col[i] ? matrix[i][i] / col[i] : null,
        recall: row[i] ? matrix[i][i] / row[i] : null
    }));
    return {
        n, overallAccuracy: po, kappa, weightedKappa,
        quantityDisagreement: quantity, allocationDisagreement: allocation, perClass
    };
}

module.exports = { confusion, summarize };
