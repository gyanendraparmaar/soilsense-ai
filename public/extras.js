/**
 * SoilSense AI — optional panels shown under the results:
 *  1. "I have a Soil Health Card": measured values replace the estimates.
 *  2. Feedback (System Usability Scale + comprehension quiz) for pilot studies.
 * Depends on globals from app.js: API_BASE, answers, escapeHtml, sessionStart.
 */

function renderExtras(container, prediction) {
  const box = document.createElement('div');
  box.className = 'message bot';
  box.innerHTML = `
    <div class="message-avatar">🧾</div>
    <div class="message-content">
      <div class="results-container">
        <details class="result-section extra-panel">
          <summary><strong>📇 I have a Soil Health Card / मेरे पास मृदा स्वास्थ्य कार्ड है</strong></summary>
          <p class="hindi-text">Type the values printed on your card. Leave blank what you do not have. / कार्ड पर लिखी मात्रा भरें। जो न हो उसे खाली छोड़ें।</p>
          <form id="shcForm" class="extra-form">
            <label>pH <input name="ph" inputmode="decimal" placeholder="e.g. 6.8"></label>
            <label>EC (dS/m) <input name="ec_ds_m" inputmode="decimal" placeholder="e.g. 0.4"></label>
            <label>Organic carbon / जैविक कार्बन (%) <input name="oc_pct" inputmode="decimal" placeholder="e.g. 0.45"></label>
            <label>Available N / नाइट्रोजन (kg/ha) <input name="n_kg_ha" inputmode="decimal" placeholder="e.g. 230"></label>
            <label>Available P / फॉस्फोरस (kg/ha) <input name="p_kg_ha" inputmode="decimal" placeholder="e.g. 14"></label>
            <label>Available K / पोटैशियम (kg/ha) <input name="k_kg_ha" inputmode="decimal" placeholder="e.g. 160"></label>
            <label class="consent"><input type="checkbox" name="consent"> Share these values anonymously to help test SoilSense (no name or phone is stored). / इन मात्राओं को बिना नाम के SoilSense की जाँच के लिए साझा करें।</label>
            <button type="submit" class="download-btn">Show my card ratings / मेरी रेटिंग दिखाएँ</button>
          </form>
          <div id="shcResult"></div>
        </details>

        <details class="result-section extra-panel">
          <summary><strong>📝 Give feedback (2 minutes) / अपनी राय दें (2 मिनट)</strong></summary>
          <form id="fbForm" class="extra-form"><p>Loading... / लोड हो रहा है...</p></form>
          <div id="fbResult"></div>
        </details>
      </div>
    </div>`;
  container.after(box);

  // ---- Soil Health Card panel ----
  box.querySelector('#shcForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const values = {};
    for (const k of ['ph', 'ec_ds_m', 'oc_pct', 'n_kg_ha', 'p_kg_ha', 'k_kg_ha']) {
      const v = String(fd.get(k) || '').trim();
      if (v) values[k] = v;
    }
    const out = box.querySelector('#shcResult');
    try {
      const res = await fetch(`${API_BASE}/api/shc`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values, answers, consent: fd.get('consent') === 'on' })
      });
      const d = await res.json();
      if (!d.success) { out.innerHTML = `<p class="error-text">⚠️ ${escapeHtml((d.details || [d.error]).join('; '))}</p>`; return; }
      const names = { ph: 'pH', ec_ds_m: 'EC', oc_pct: 'Organic carbon', n_kg_ha: 'Nitrogen (N)', p_kg_ha: 'Phosphorus (P)', k_kg_ha: 'Potassium (K)' };
      const rows = Object.entries(d.ratings).map(([k, r]) =>
        `<tr><td>${names[k]}</td><td>${escapeHtml(r.value)}</td><td>${escapeHtml(r.en)} / <span class="hindi-text">${escapeHtml(r.hi)}</span></td></tr>`).join('');
      const cmp = d.comparison.length ? `<p><strong>SoilSense estimate vs your card / अनुमान बनाम कार्ड:</strong></p><ul class="tips-list">${
        d.comparison.map(c => `<li><div>${escapeHtml(c.item)}: estimate ${escapeHtml(c.estimate)}, card ${escapeHtml(c.measured)} — ${c.agree ? '✅ same' : '❌ different (trust the card)'}</div></li>`).join('')}</ul>` : '';
      out.innerHTML = `<table class="shc-table"><tr><th>Item</th><th>Card value</th><th>Rating (ICAR limits)</th></tr>${rows}</table>
        ${cmp}<p class="index-note">${escapeHtml(d.note.en)}<br><span class="hindi-text">${escapeHtml(d.note.hi)}</span></p>`;
    } catch (err) {
      out.innerHTML = '<p class="error-text">⚠️ Network error / इंटरनेट की समस्या</p>';
    }
  });

  // ---- Feedback panel ----
  loadFeedbackForm(box, prediction);
}

async function loadFeedbackForm(box, prediction) {
  const form = box.querySelector('#fbForm');
  let def;
  try { def = await (await fetch(`${API_BASE}/api/feedback-form`)).json(); } catch (e) { form.innerHTML = '<p>⚠️ Could not load form.</p>'; return; }
  const scale = def.scale;
  const susHtml = def.sus.map((it, i) => `
    <fieldset class="sus-item"><legend>${i + 1}. ${escapeHtml(it.en)}<br><span class="hindi-text">${escapeHtml(it.hi)}</span></legend>
      ${scale.map(s => `<label><input type="radio" name="sus${i}" value="${s.value}" required> ${s.value}</label>`).join(' ')}
    </fieldset>`).join('');
  const classes = ['Alluvial', 'Black (Regur)', 'Red Soil', 'Red Loamy', 'Laterite', 'Mountain / Podzol', 'Sandy', 'Arid / Desert'];
  const quizHtml = def.quiz.map(q => {
    const opts = q.options === 'soilClasses' ? classes.map(c => ({ v: c, en: c, hi: '' })) : q.options;
    return `<fieldset class="sus-item"><legend>${escapeHtml(q.en)}<br><span class="hindi-text">${escapeHtml(q.hi)}</span></legend>
      ${opts.map(o => `<label><input type="radio" name="${q.id}" value="${escapeHtml(o.v)}"> ${escapeHtml(o.en)}${o.hi ? ' / ' + escapeHtml(o.hi) : ''}</label>`).join('<br>')}
    </fieldset>`;
  }).join('');
  form.innerHTML = `
    <p><strong>Part 1:</strong> 1 = ${escapeHtml(scale[0].en)} / ${escapeHtml(scale[0].hi)}, 5 = ${escapeHtml(scale[4].en)} / ${escapeHtml(scale[4].hi)}</p>
    ${susHtml}
    <p><strong>Part 2 / भाग 2:</strong></p>
    ${quizHtml}
    <label class="consent"><input type="checkbox" name="consent" required> I agree to share these answers anonymously for research (no name or phone is stored). / मैं बिना नाम के अपने जवाब शोध के लिए साझा करने को सहमत हूँ।</label>
    <button type="submit" class="download-btn">Submit / भेजें</button>`;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const sus = def.sus.map((_, i) => Number(fd.get('sus' + i)));
    const quiz = {};
    def.quiz.forEach(q => { const v = fd.get(q.id); if (v) quiz[q.id] = v; });
    const out = box.querySelector('#fbResult');
    try {
      const res = await fetch(`${API_BASE}/api/feedback`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers, sus, quiz, consent: fd.get('consent') === 'on', seconds: (Date.now() - sessionStart) / 1000 })
      });
      const d = await res.json();
      out.innerHTML = d.success
        ? `<p>✅ Thank you! / धन्यवाद! (${d.quiz ? d.quiz.correct + '/' + d.quiz.answered + ' correct' : ''})</p>`
        : `<p class="error-text">⚠️ ${escapeHtml(d.error)}</p>`;
      if (d.success) form.querySelector('button').disabled = true;
    } catch (err) {
      out.innerHTML = '<p class="error-text">⚠️ Network error / इंटरनेट की समस्या</p>';
    }
  });
}
