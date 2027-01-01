// End-to-end API tests: start the Express app on a free port and call it over HTTP.
const test = require('node:test');
const assert = require('node:assert/strict');
delete process.env.GEMINI_API_KEY;
const app = require('../server');

let server, base;
test.before(async () => {
    await new Promise(r => { server = app.listen(0, r); });
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

async function post(body) {
    const res = await fetch(base + '/api/predict', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    return { status: res.status, json: await res.json() };
}

test('GET /api/questions returns 5 questions with physical thresholds', async () => {
    const res = await fetch(base + '/api/questions');
    const j = await res.json();
    assert.equal(res.status, 200);
    assert.equal(j.questions.length, 5);
    const labels = JSON.stringify(j.questions);
    for (const t of ['0–5°', '<', '500m', 'mm/yr']) assert.ok(labels.includes(t), t);
});

test('POST /api/predict with valid answers -> 200, fallback text, no "%" in nutrient text', async () => {
    const { status, json } = await post({ answers: { terrain: 'plain', slope: 'flat', elevation: 'low', rainfall: 'moderate', vegetation: 'dense' } });
    assert.equal(status, 200);
    assert.equal(json.prediction.soilType, 'Alluvial');
    assert.equal(json.geminiSuccess, false);
    assert.equal(json.geminiStatus, 'no_api_key');
    assert.equal(json.rulesVersion, '1.2.0');
    // the only allowed "%" is the organic-carbon range; N/P/K are never written as %
    const oc = json.prediction.organicCarbon;
    assert.equal(oc.class, 'Medium');
    assert.equal(oc.range, '0.5–0.75');
    const withoutOc = json.geminiAnalysis.nutrientInsights.split(`${oc.range} %`).join('');
    assert.ok(!/\d\s*%/.test(withoutOc));
    assert.ok(json.prediction.caveats.length >= 3);
});

test('POST /api/predict with unknown or missing values -> 400 with details', async () => {
    let r = await post({ answers: { terrain: 'xyz', slope: 'flat', elevation: 'low', rainfall: 'moderate', vegetation: 'dense' } });
    assert.equal(r.status, 400);
    assert.match(r.json.details.join(' '), /terrain/);
    r = await post({ answers: { terrain: 'plain' } });
    assert.equal(r.status, 400);
    assert.equal(r.json.details.length, 4);
    r = await post({});
    assert.equal(r.status, 400);
});

test('oversized request body is refused', async () => {
    const res = await fetch(base + '/api/predict', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers: { terrain: 'plain' }, pad: 'x'.repeat(20000) })
    });
    assert.equal(res.status, 413);
});
