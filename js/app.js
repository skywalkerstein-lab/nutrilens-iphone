import {
  addMeal,
  deleteMeal,
  getMealsByDate,
  getAllMeals,
  clearAllMeals,
  getSettings,
  saveSettings,
  getWaterForDate,
  setWaterForDate,
  exportBackupJSON,
  importBackupJSON
} from './db.js';
import {
  compressImageFile,
  analyzeFoodPhoto,
  sumItemsNutrients,
  getDemoAnalysis,
  lookupLocalFoodPer100g,
  estimateFoodNutrientsByText
} from './gemini.js';
import {
  renderCalorieRing,
  renderMacroDonut,
  renderCalorieTrendChart,
  renderMealDistributionBars,
  renderGoalCalendar
} from './charts.js';
import {
  getSuggestedMealTypeNow,
  rankMealsForRemainingNutrients,
  buildRecipeLinks
} from './meals.js';

const MEAL_LABELS = {
  breakfast: { label: 'Frühstück', icon: 'F' },
  lunch: { label: 'Mittagessen', icon: 'M' },
  dinner: { label: 'Abendessen', icon: 'A' },
  snack: { label: 'Snacks', icon: 'S' }
};

let currentDateKey = toDateKey(new Date());
let activeView = 'diary';
let analyticsDays = 7;
let calendarMode = 'month';
let mealFilterType = 'auto';
let mealDietFilter = 'all';
let pendingSuggestedMeal = null;
let pendingScan = null;
let pendingBaseItems = null;
let lastDeletedMeal = null;
let toastTimer = null;

// Register Service Worker for iPhone PWA offline support
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// Init
document.addEventListener('DOMContentLoaded', async () => {
  applySavedBranding();
  bindNavigation();
  bindDateControls();
  bindWaterControls();
  bindScanFlow();
  bindManualForm();
  bindDetailSheet();
  bindSuggestedSheet();
  bindSettings();
  await renderDiary();
});

/* ---------------- DATE HELPERS ---------------- */
function toDateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function shiftDateKey(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d + deltaDays);
  return toDateKey(dt);
}

function formatDateLabel(dateKey) {
  const today = toDateKey(new Date());
  const yesterday = shiftDateKey(today, -1);
  if (dateKey === today) return 'Heute';
  if (dateKey === yesterday) return 'Gestern';
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('de-DE', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });
}

function guessMealTypeByTime() {
  const h = new Date().getHours();
  if (h < 11) return 'breakfast';
  if (h < 15) return 'lunch';
  if (h < 18) return 'snack';
  return 'dinner';
}

/* ---------------- NAVIGATION ---------------- */
function bindNavigation() {
  document.querySelectorAll('.tab-btn[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  document.getElementById('tab-scan-btn').addEventListener('click', openScanSheet);
}

async function switchView(view) {
  activeView = view;
  document.querySelectorAll('.tab-btn[data-view]').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === view);
  });
  document.querySelectorAll('.view-section').forEach((sec) => {
    sec.classList.toggle('hidden', sec.id !== `view-${view}`);
  });
  document.getElementById('date-nav-bar').classList.toggle('hidden', view !== 'diary');

  if (view === 'diary') await renderDiary();
  if (view === 'meals') await renderMealsView();
  if (view === 'analytics') await renderAnalytics();
  if (view === 'settings') loadSettingsForm();
}

/* ---------------- DATE CONTROLS ---------------- */
function bindDateControls() {
  const picker = document.getElementById('date-picker-input');
  document.getElementById('btn-prev-day').addEventListener('click', async () => {
    currentDateKey = shiftDateKey(currentDateKey, -1);
    await renderDiary();
  });
  document.getElementById('btn-next-day').addEventListener('click', async () => {
    currentDateKey = shiftDateKey(currentDateKey, 1);
    await renderDiary();
  });
  document.getElementById('btn-today-jump').addEventListener('click', async () => {
    currentDateKey = toDateKey(new Date());
    await renderDiary();
  });
  picker.addEventListener('change', async (e) => {
    if (e.target.value) {
      currentDateKey = e.target.value;
      await renderDiary();
    }
  });
}

/* ---------------- WATER TRACKER ---------------- */
function bindWaterControls() {
  const updateWater = async (delta) => {
    const cur = getWaterForDate(currentDateKey);
    setWaterForDate(currentDateKey, cur + delta);
    renderWater();
  };
  document.getElementById('btn-water-minus').addEventListener('click', () => updateWater(-250));
  document.getElementById('btn-water-250').addEventListener('click', () => updateWater(250));
  document.getElementById('btn-water-500').addEventListener('click', () => updateWater(500));
}

function renderWater() {
  const settings = getSettings();
  const ml = getWaterForDate(currentDateKey);
  const goal = Math.max(1, settings.goals.waterMl || 2500);
  const pct = Math.min(100, Math.round((ml / goal) * 100));
  document.getElementById('water-text').textContent = `${ml} / ${goal} ml`;
  const fillEl = document.getElementById('water-battery-fill');
  const pctEl = document.getElementById('water-battery-pct');
  if (fillEl) fillEl.style.width = `${pct}%`;
  if (pctEl) pctEl.textContent = `${pct}%`;
}

/* ---------------- DIARY RENDERING ---------------- */
async function renderDiary() {
  const today = toDateKey(new Date());
  document.getElementById('date-label').textContent = formatDateLabel(currentDateKey);
  document.getElementById('date-picker-input').value = currentDateKey;
  document.getElementById('btn-today-jump').classList.toggle('hidden', currentDateKey === today);

  const settings = getSettings();
  const meals = await getMealsByDate(currentDateKey);
  renderWater();

  const totals = meals.reduce(
    (acc, m) => {
      const n = m.nutrients || {};
      acc.calories += Number(n.calories || 0);
      acc.protein += Number(n.protein || 0);
      acc.carbs += Number(n.carbs || 0);
      acc.fat += Number(n.fat || 0);
      acc.fiber += Number(n.fiber || 0);
      acc.sugar += Number(n.sugar || 0);
      acc.salt += Number(n.salt || 0);
      return acc;
    },
    { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, salt: 0 }
  );

  const g = settings.goals;
  const proteinBlocks = (val, goal) => {
    const pct = Math.min(100, Math.round((val / Math.max(1, goal)) * 100));
    const filledCount = Math.min(10, Math.round((val / Math.max(1, goal)) * 10));
    const blocks = Array.from({ length: 10 }, (_, i) =>
      `<span class="macro-block ${i < filledCount ? 'filled' : ''}"></span>`
    ).join('');
    return `
      <div>
        <div class="macro-row-head">
          <span>Eiweiß</span>
          <span><strong>${Math.round(val)}</strong> / ${goal} g</span>
        </div>
        <div class="macro-blocks">${blocks}<span class="macro-gauge-pct">${pct}%</span></div>
      </div>
    `;
  };
  const macroBar = (label, val, goal, extraClass, innerHtml = '') => {
    const pct = Math.min(100, Math.round((val / Math.max(1, goal)) * 100));
    return `
      <div>
        <div class="macro-row-head">
          <span>${label}</span>
          <span><strong>${Math.round(val)}</strong> / ${goal} g</span>
        </div>
        <div class="macro-gauge">
          <div class="macro-gauge-fill ${extraClass}" style="width:${pct}%;">${innerHtml}</div>
          <span class="macro-gauge-pct">${pct}%</span>
        </div>
      </div>
    `;
  };

  document.getElementById('daily-summary-card').innerHTML = `
    <div class="hero-summary">
      ${renderCalorieRing(totals.calories, g.calories)}
      <div class="macro-bars">
        ${proteinBlocks(totals.protein, g.protein)}
        ${macroBar('Kohlenhydrate', totals.carbs, g.carbs, 'carbs-energy')}
        ${macroBar('Fett', totals.fat, g.fat, 'fat-gloss', '<span class="fat-drop d1"></span><span class="fat-drop d2"></span><span class="fat-drop d3"></span>')}
        ${macroBar('Ballaststoffe', totals.fiber, g.fiber, 'fiber-nature')}
      </div>
    </div>
    <div class="micro-chips">
      <span class="chip">Zucker: <strong>${totals.sugar.toFixed(1)} g</strong></span>
      <span class="chip">Salz: <strong>${totals.salt.toFixed(2)} g</strong></span>
      <span class="chip">Einträge: <strong>${meals.length}</strong></span>
    </div>
  `;

  const listEl = document.getElementById('meals-list-container');
  if (meals.length === 0) {
    listEl.innerHTML = `
      <div class="card empty-state">
        <div style="font-weight:700; color:var(--text);">Noch keine Einträge für ${formatDateLabel(currentDateKey)}</div>
        <div class="small" style="margin-top:4px;">Fotografiere dein Essen oder trage eine Mahlzeit manuell ein.</div>
      </div>
    `;
    return;
  }

  const groups = { breakfast: [], lunch: [], dinner: [], snack: [] };
  for (const m of meals) {
    const key = groups[m.mealType] ? m.mealType : 'snack';
    groups[key].push(m);
  }

  listEl.innerHTML = Object.entries(groups)
    .filter(([, arr]) => arr.length > 0)
    .map(([type, arr]) => {
      const meta = MEAL_LABELS[type];
      const groupKcal = arr.reduce((s, m) => s + Number(m.nutrients?.calories || 0), 0);
      return `
        <div class="meal-group">
          <div class="meal-group-header">
            <span>${meta.label}</span>
            <span>${Math.round(groupKcal)} kcal</span>
          </div>
          ${arr
            .map(
              (m) => `
            <div class="meal-item" data-meal-id="${m.id}">
              ${
                m.imageThumb
                  ? `<img class="meal-thumb" src="${m.imageThumb}" alt="" />`
                  : `<div class="meal-thumb" style="font-size:16px; font-weight:700; color:var(--text-dim);">${meta.icon}</div>`
              }
              <div class="meal-info">
                <div class="meal-title">${escapeHtml(m.title)}</div>
                <div class="meal-meta">
                  ${m.totalWeightGrams ? `${m.totalWeightGrams} g · ` : ''}P ${Math.round(m.nutrients?.protein || 0)}g · K ${Math.round(m.nutrients?.carbs || 0)}g · F ${Math.round(m.nutrients?.fat || 0)}g
                </div>
              </div>
              <div class="meal-right">
                <div>
                  <div class="meal-kcal">${Math.round(m.nutrients?.calories || 0)}</div>
                  <div class="small text-dim">kcal</div>
                </div>
                <button class="meal-delete-btn" data-delete-id="${m.id}" title="Fehlerhaften Eintrag entfernen" aria-label="Löschen">✕</button>
              </div>
            </div>
          `
            )
            .join('')}
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('.meal-delete-btn').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.deleteId;
      const meal = meals.find((x) => x.id === id);
      if (meal) await removeMealWithUndo(meal);
    });
  });

  listEl.querySelectorAll('.meal-item').forEach((row) => {
    row.addEventListener('click', () => {
      const meal = meals.find((x) => x.id === row.dataset.mealId);
      if (meal) openDetailSheet(meal);
    });
  });
}

async function removeMealWithUndo(meal) {
  await deleteMeal(meal.id);
  lastDeletedMeal = meal;
  await renderDiary();
  showToast(`„${meal.title}“ entfernt`, 'Rückgängig', async () => {
    if (lastDeletedMeal) {
      await addMeal(lastDeletedMeal);
      lastDeletedMeal = null;
      await renderDiary();
    }
  });
}

/* ---------------- KI FOTO SCAN FLOW ---------------- */
function bindScanFlow() {
  document.getElementById('btn-open-scan').addEventListener('click', openScanSheet);
  document.getElementById('btn-close-scan').addEventListener('click', closeScanSheet);
  document.getElementById('btn-discard-scan').addEventListener('click', closeScanSheet);

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await runPhotoScan(file);
  };
  document.getElementById('input-camera').addEventListener('change', handleFile);
  document.getElementById('input-gallery').addEventListener('change', handleFile);

  document.getElementById('btn-demo-scan').addEventListener('click', () => {
    const demo = getDemoAnalysis();
    pendingScan = {
      ...demo,
      source: 'demo_scan',
      imageThumb: ''
    };
    pendingBaseItems = structuredClone(demo.items);
    showScanReview();
  });

  document.querySelectorAll('.scale-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!pendingScan || !pendingBaseItems) return;
      const factor = Number(btn.dataset.scale);
      pendingScan.items = pendingBaseItems.map((it) => scaleItem(it, factor));
      renderScanReviewDetails();
    });
  });

  document.getElementById('btn-save-scan').addEventListener('click', savePendingScan);
}

function openScanSheet() {
  pendingScan = null;
  pendingBaseItems = null;
  document.getElementById('scan-hint').value = '';
  document.getElementById('scan-step-capture').classList.remove('hidden');
  document.getElementById('scan-step-loading').classList.add('hidden');
  document.getElementById('scan-step-review').classList.add('hidden');

  const settings = getSettings();
  const statusEl = document.getElementById('scan-api-status');
  const demoBtn = document.getElementById('btn-demo-scan');
  if (settings.apiKey && settings.apiKey.trim()) {
    statusEl.innerHTML = `<div class="small"><strong>KI-Analyse aktiv</strong> (${escapeHtml(settings.model || 'gemini-helium')}) – Foto machen und sofort auswerten.</div>`;
    demoBtn.classList.add('hidden');
  } else {
    statusEl.innerHTML = `
      <div class="small" style="margin-bottom:8px;">
        <strong>Noch kein Gemini API-Key hinterlegt.</strong><br>
        Für die echte KI-Fotoanalyse brauchst du einen kostenlosen <strong>Google Gemini API-Key</strong> (von <em>aistudio.google.com/apikey</em>).
      </div>
      <button type="button" id="btn-goto-apikey" class="btn btn-primary btn-sm" style="width:100%;">API-Key jetzt eintragen</button>
    `;
    demoBtn.classList.remove('hidden');
    document.getElementById('btn-goto-apikey').addEventListener('click', async () => {
      closeScanSheet();
      await switchView('settings');
      document.getElementById('input-api-key').focus();
    });
  }

  const errBox = document.getElementById('scan-error-box');
  errBox.classList.add('hidden');
  errBox.textContent = '';

  document.getElementById('sheet-scan').classList.add('open');
}

function closeScanSheet() {
  document.getElementById('sheet-scan').classList.remove('open');
}

async function runPhotoScan(file) {
  const settings = getSettings();
  if (!settings.apiKey) {
    closeScanSheet();
    await switchView('settings');
    showToast('Bitte zuerst deinen Gemini API-Schlüssel unter Profil eintragen (oder Demo-Scan nutzen).');
    return;
  }

  document.getElementById('scan-step-capture').classList.add('hidden');
  document.getElementById('scan-step-loading').classList.remove('hidden');
  document.getElementById('scan-step-review').classList.add('hidden');
  const errBox = document.getElementById('scan-error-box');
  errBox.classList.add('hidden');

  try {
    const { base64, mimeType, dataUrl, thumbDataUrl } = await compressImageFile(file);
    const hint = document.getElementById('scan-hint').value.trim();
    const analysis = await analyzeFoodPhoto({
      base64,
      mimeType,
      apiKey: settings.apiKey,
      model: settings.model || 'gemini-helium',
      hint
    });

    pendingScan = {
      ...analysis,
      source: 'ai_scan',
      previewUrl: dataUrl,
      imageThumb: thumbDataUrl
    };
    pendingBaseItems = structuredClone(analysis.items);
    showScanReview();
  } catch (err) {
    document.getElementById('scan-step-loading').classList.add('hidden');
    document.getElementById('scan-step-capture').classList.remove('hidden');
    errBox.textContent = `❌ Analyse fehlgeschlagen: ${err.message}`;
    errBox.classList.remove('hidden');
    showToast(`Analyse fehlgeschlagen: ${err.message}`);
  }
}

function scaleItem(baseItem, factor) {
  const f = Math.max(0.05, factor);
  return {
    ...baseItem,
    weightGrams: Math.max(1, Math.round(baseItem.weightGrams * f)),
    calories: Math.round(baseItem.calories * f),
    protein: Math.round(baseItem.protein * f * 10) / 10,
    carbs: Math.round(baseItem.carbs * f * 10) / 10,
    sugar: Math.round(baseItem.sugar * f * 10) / 10,
    fat: Math.round(baseItem.fat * f * 10) / 10,
    saturatedFat: Math.round(baseItem.saturatedFat * f * 10) / 10,
    fiber: Math.round(baseItem.fiber * f * 10) / 10,
    salt: Math.round(baseItem.salt * f * 100) / 100
  };
}

function showScanReview() {
  document.getElementById('scan-step-capture').classList.add('hidden');
  document.getElementById('scan-step-loading').classList.add('hidden');
  document.getElementById('scan-step-review').classList.remove('hidden');

  const imgEl = document.getElementById('scan-review-img');
  if (pendingScan.previewUrl) {
    imgEl.src = pendingScan.previewUrl;
    imgEl.classList.remove('hidden');
  } else {
    imgEl.classList.add('hidden');
  }

  const warnEl = document.getElementById('scan-warning');
  if (!pendingScan.isFood) {
    warnEl.textContent = '⚠️ Die KI hat auf diesem Foto kein eindeutiges Essen erkannt. Du kannst den Scan unten verwerfen.';
    warnEl.classList.remove('hidden');
  } else {
    warnEl.classList.add('hidden');
  }

  document.getElementById('review-title').value = pendingScan.title;
  document.getElementById('review-meal-type').value = pendingScan.suggestedMealType || guessMealTypeByTime();
  document.getElementById('review-confidence').innerHTML = `
    Schätzsicherheit: <strong>${pendingScan.confidence}%</strong><br>
    ${escapeHtml(pendingScan.portionReason)}
  `;

  renderScanReviewDetails();
}

function renderScanReviewDetails() {
  const itemsEl = document.getElementById('review-items-list');
  itemsEl.innerHTML = pendingScan.items
    .map(
      (it, idx) => `
      <div class="component-card">
        <div class="component-top">
          <strong>${escapeHtml(it.name)}</strong>
          <button type="button" class="btn btn-danger btn-sm remove-comp-btn" data-idx="${idx}" title="Zutat entfernen">✕</button>
        </div>
        <div class="component-weight-row">
          <span>Menge:</span>
          <input type="number" class="weight-input comp-weight-input" data-idx="${idx}" value="${it.weightGrams}" inputmode="numeric" />
          <span>g</span>
          <span style="margin-left:auto;"><strong>${it.calories} kcal</strong></span>
        </div>
        <div class="small text-dim">
          P ${it.protein}g · K ${it.carbs}g · F ${it.fat}g · Ballaststoffe ${it.fiber}g
        </div>
      </div>
    `
    )
    .join('');

  itemsEl.querySelectorAll('.remove-comp-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.idx);
      pendingScan.items.splice(idx, 1);
      pendingBaseItems.splice(idx, 1);
      renderScanReviewDetails();
    });
  });

  itemsEl.querySelectorAll('.comp-weight-input').forEach((inp) => {
    inp.addEventListener('change', () => {
      const idx = Number(inp.dataset.idx);
      const newG = Math.max(1, Number(inp.value || 1));
      const base = pendingBaseItems[idx];
      if (base && base.weightGrams > 0) {
        pendingScan.items[idx] = scaleItem(base, newG / base.weightGrams);
        renderScanReviewDetails();
      }
    });
  });

  const totals = sumItemsNutrients(pendingScan.items);
  document.getElementById('review-nutrients-grid').innerHTML = `
    <div class="nutrient-box"><div class="lbl">Gesamtgewicht</div><div class="val">${totals.weightGrams} g</div></div>
    <div class="nutrient-box"><div class="lbl">Kalorien</div><div class="val">${totals.calories} kcal</div></div>
    <div class="nutrient-box"><div class="lbl">Eiweiß</div><div class="val">${totals.protein} g</div></div>
    <div class="nutrient-box"><div class="lbl">Kohlenhydrate (Zucker)</div><div class="val">${totals.carbs} g (${totals.sugar} g)</div></div>
    <div class="nutrient-box"><div class="lbl">Fett (gesättigt)</div><div class="val">${totals.fat} g (${totals.saturatedFat} g)</div></div>
    <div class="nutrient-box"><div class="lbl">Ballaststoffe · Salz</div><div class="val">${totals.fiber} g · ${totals.salt} g</div></div>
  `;

  document.getElementById('review-micro-chips').innerHTML = (pendingScan.micronutrients || [])
    .map((m) => `<span class="chip">${escapeHtml(m.name)}: <strong>${m.amount} ${escapeHtml(m.unit)}</strong> (${m.dailyValuePct}%)</span>`)
    .join('');
}

async function savePendingScan() {
  if (!pendingScan) return;
  const totals = sumItemsNutrients(pendingScan.items);
  const now = new Date();
  const meal = {
    id: `meal_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    dateKey: currentDateKey,
    time: now.toTimeString().slice(0, 5),
    createdAt: Date.now(),
    mealType: document.getElementById('review-meal-type').value,
    title: document.getElementById('review-title').value.trim() || pendingScan.title,
    description: pendingScan.description,
    source: pendingScan.source,
    confidence: pendingScan.confidence,
    portionReason: pendingScan.portionReason,
    imageThumb: pendingScan.imageThumb || '',
    totalWeightGrams: totals.weightGrams,
    nutrients: totals,
    micronutrients: pendingScan.micronutrients || [],
    items: pendingScan.items
  };
  await addMeal(meal);
  closeScanSheet();
  await renderDiary();
  showToast(`„${meal.title}“ gespeichert`);
}

/* ---------------- MANUAL ENTRY ---------------- */
function bindManualForm() {
  const titleInp = document.getElementById('manual-title');
  const weightInp = document.getElementById('manual-weight');
  const hintEl = document.getElementById('manual-autofill-hint');
  let basePer100g = null;

  const applyPer100g = (per100, sourceLabel) => {
    basePer100g = per100;
    const g = Math.max(1, Number(weightInp.value || 100));
    const f = g / 100;
    document.getElementById('manual-kcal').value = Math.round(per100.kcal * f);
    document.getElementById('manual-protein').value = Math.round(per100.p * f * 10) / 10;
    document.getElementById('manual-carbs').value = Math.round(per100.c * f * 10) / 10;
    document.getElementById('manual-fat').value = Math.round(per100.f * f * 10) / 10;
    document.getElementById('manual-fiber').value = Math.round(per100.fib * f * 10) / 10;
    document.getElementById('manual-sugar').value = Math.round(per100.sug * f * 10) / 10;
    hintEl.textContent = sourceLabel;
  };

  titleInp.addEventListener('input', () => {
    const match = lookupLocalFoodPer100g(titleInp.value);
    if (match) {
      applyPer100g(match, 'Automatisch ausgefüllt (Nährwertdatenbank)');
    } else {
      basePer100g = null;
      hintEl.textContent = 'Unbekannte Speise – „Mit KI schätzen“ nutzen oder selbst eintragen.';
    }
  });

  weightInp.addEventListener('input', () => {
    if (basePer100g) {
      applyPer100g(basePer100g, hintEl.textContent);
    }
  });

  document.getElementById('btn-manual-ai-calc').addEventListener('click', async () => {
    const title = titleInp.value.trim();
    const grams = Math.max(1, Number(weightInp.value || 100));
    if (!title) {
      showToast('Bitte zuerst einen Namen eingeben');
      return;
    }
    const settings = getSettings();
    if (!settings.apiKey) {
      showToast('Für KI-Schätzung bitte API-Key in den Einstellungen hinterlegen');
      return;
    }
    hintEl.textContent = 'KI berechnet Nährwerte...';
    try {
      const n = await estimateFoodNutrientsByText({
        title,
        weightGrams: grams,
        apiKey: settings.apiKey,
        model: settings.model || 'gemini-helium'
      });
      const factor = 100 / grams;
      applyPer100g(
        {
          kcal: n.calories * factor,
          p: n.protein * factor,
          c: n.carbs * factor,
          f: n.fat * factor,
          fib: n.fiber * factor,
          sug: n.sugar * factor
        },
        'Automatisch geschätzt (Gemini KI)'
      );
    } catch (err) {
      hintEl.textContent = `Fehler: ${err.message}`;
    }
  });

  document.getElementById('btn-open-manual').addEventListener('click', () => {
    basePer100g = null;
    hintEl.textContent = 'Nährwerte werden bei bekannten Speisen automatisch gefüllt.';
    document.getElementById('manual-meal-type').value = guessMealTypeByTime();
    document.getElementById('sheet-manual').classList.add('open');
  });
  document.getElementById('btn-close-manual').addEventListener('click', () => {
    document.getElementById('sheet-manual').classList.remove('open');
  });
  document.getElementById('form-manual').addEventListener('submit', async (e) => {
    e.preventDefault();
    const now = new Date();
    const meal = {
      id: `meal_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      dateKey: currentDateKey,
      time: now.toTimeString().slice(0, 5),
      createdAt: Date.now(),
      mealType: document.getElementById('manual-meal-type').value,
      title: document.getElementById('manual-title').value.trim(),
      description: 'Manueller Eintrag',
      source: 'manual',
      confidence: 100,
      portionReason: '',
      imageThumb: '',
      totalWeightGrams: Number(document.getElementById('manual-weight').value || 0),
      nutrients: {
        calories: Number(document.getElementById('manual-kcal').value || 0),
        protein: Number(document.getElementById('manual-protein').value || 0),
        carbs: Number(document.getElementById('manual-carbs').value || 0),
        fat: Number(document.getElementById('manual-fat').value || 0),
        fiber: Number(document.getElementById('manual-fiber').value || 0),
        sugar: Number(document.getElementById('manual-sugar').value || 0),
        saturatedFat: 0,
        salt: 0
      },
      micronutrients: [],
      items: []
    };
    await addMeal(meal);
    e.target.reset();
    document.getElementById('sheet-manual').classList.remove('open');
    await renderDiary();
    showToast(`„${meal.title}“ eingetragen`);
  });
}

/* ---------------- DETAIL SHEET ---------------- */
function bindDetailSheet() {
  document.getElementById('btn-close-detail').addEventListener('click', () => {
    document.getElementById('sheet-detail').classList.remove('open');
  });
}

function openDetailSheet(meal) {
  document.getElementById('detail-title').textContent = meal.title;
  const n = meal.nutrients || {};
  const body = document.getElementById('detail-body');
  body.innerHTML = `
    ${meal.imageThumb ? `<img src="${meal.imageThumb}" class="scan-preview-img" alt="" />` : ''}
    <div class="small text-dim" style="margin-bottom:10px;">
      ${formatDateLabel(meal.dateKey)} · ${meal.time || ''} · ${MEAL_LABELS[meal.mealType]?.label || ''}
      ${meal.source === 'ai_scan' ? `· KI-Scan (${meal.confidence}% Sicherheit)` : ''}
    </div>
    ${meal.portionReason ? `<p class="small text-dim" style="margin-top:0;">${escapeHtml(meal.portionReason)}</p>` : ''}
    <div class="nutrient-grid">
      <div class="nutrient-box"><div class="lbl">Kalorien</div><div class="val">${Math.round(n.calories || 0)} kcal</div></div>
      <div class="nutrient-box"><div class="lbl">Gewicht</div><div class="val">${meal.totalWeightGrams || 0} g</div></div>
      <div class="nutrient-box"><div class="lbl">Eiweiß</div><div class="val">${n.protein || 0} g</div></div>
      <div class="nutrient-box"><div class="lbl">Kohlenhydrate (Zucker)</div><div class="val">${n.carbs || 0} g (${n.sugar || 0} g)</div></div>
      <div class="nutrient-box"><div class="lbl">Fett (gesättigt)</div><div class="val">${n.fat || 0} g (${n.saturatedFat || 0} g)</div></div>
      <div class="nutrient-box"><div class="lbl">Ballaststoffe · Salz</div><div class="val">${n.fiber || 0} g · ${n.salt || 0} g</div></div>
    </div>
    ${
      meal.items?.length
        ? `<div class="card-title" style="font-size:14px; margin:12px 0 6px;">Bestandteile</div>
           ${meal.items
             .map(
               (it) => `<div class="component-card"><div class="component-top"><span>${escapeHtml(it.name)}</span><strong>${it.weightGrams} g · ${it.calories} kcal</strong></div></div>`
             )
             .join('')}`
        : ''
    }
    ${
      meal.micronutrients?.length
        ? `<div class="micro-chips">${meal.micronutrients
            .map((m) => `<span class="chip">${escapeHtml(m.name)}: <strong>${m.amount} ${escapeHtml(m.unit)}</strong> (${m.dailyValuePct}%)</span>`)
            .join('')}</div>`
        : ''
    }
    <button id="btn-detail-delete" class="btn btn-danger" style="width:100%; margin-top:16px;">
      Fehlerhaften Eintrag / Scan löschen
    </button>
  `;

  document.getElementById('btn-detail-delete').addEventListener('click', async () => {
    document.getElementById('sheet-detail').classList.remove('open');
    await removeMealWithUndo(meal);
  });

  document.getElementById('sheet-detail').classList.add('open');
}

/* ---------------- MEAL SUGGESTIONS & RECIPES ---------------- */
async function renderMealsView() {
  const settings = getSettings();
  const todayKey = toDateKey(new Date());
  const todayMeals = await getMealsByDate(todayKey);

  const consumed = todayMeals.reduce(
    (acc, m) => {
      const n = m.nutrients || {};
      acc.calories += Number(n.calories || 0);
      acc.protein += Number(n.protein || 0);
      acc.carbs += Number(n.carbs || 0);
      acc.fat += Number(n.fat || 0);
      acc.fiber += Number(n.fiber || 0);
      return acc;
    },
    { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 }
  );

  const g = settings.goals;
  const remaining = {
    calories: Math.max(0, Math.round(g.calories - consumed.calories)),
    protein: Math.max(0, Math.round(g.protein - consumed.protein)),
    carbs: Math.max(0, Math.round(g.carbs - consumed.carbs)),
    fat: Math.max(0, Math.round(g.fat - consumed.fat)),
    fiber: Math.max(0, Math.round(g.fiber - consumed.fiber))
  };

  const activeType = mealFilterType === 'auto' ? getSuggestedMealTypeNow() : mealFilterType;
  const activeMeta = MEAL_LABELS[activeType];

  document.getElementById('meals-gap-summary').innerHTML = `
    <div class="card-title-row" style="margin-bottom:8px;">
      <h2 class="card-title">Heute noch offen</h2>
      <span class="small text-accent" style="font-weight:700;">${activeMeta.label}</span>
    </div>
    <div class="micro-chips" style="margin-top:0; padding-top:0; border-top:none;">
      <span class="chip">Kalorien: <strong>${remaining.calories} kcal</strong></span>
      <span class="chip">Eiweiß: <strong>${remaining.protein} g</strong></span>
      <span class="chip">Kohlenhydrate: <strong>${remaining.carbs} g</strong></span>
      <span class="chip">Fett: <strong>${remaining.fat} g</strong></span>
      <span class="chip">Ballaststoffe: <strong>${remaining.fiber} g</strong></span>
    </div>
  `;

  document.querySelectorAll('.meal-filter-btn').forEach((btn) => {
    const isSelected = btn.dataset.type === mealFilterType;
    btn.classList.toggle('btn-primary', isSelected);
    btn.classList.toggle('btn-secondary', !isSelected);
    btn.onclick = async () => {
      mealFilterType = btn.dataset.type;
      await renderMealsView();
    };
  });

  document.querySelectorAll('.diet-filter-btn').forEach((btn) => {
    const isSelected = btn.dataset.diet === mealDietFilter;
    btn.classList.toggle('btn-primary', isSelected);
    btn.classList.toggle('btn-secondary', !isSelected);
    btn.onclick = async () => {
      mealDietFilter = btn.dataset.diet;
      await renderMealsView();
    };
  });

  const ranked = rankMealsForRemainingNutrients(activeType, remaining, mealDietFilter);
  const listEl = document.getElementById('meals-suggestions-list');

  listEl.innerHTML = ranked
    .map((m, idx) => {
      const links = buildRecipeLinks(m);
      return `
        <div class="card">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px;">
            <div>
              <div class="small text-accent" style="font-weight:700; margin-bottom:2px;">
                ${idx === 0 ? 'Beste Deckung · ' : ''}${m.prepMinutes} Min · ~${m.weightGrams} g
              </div>
              <h3 class="card-title" style="margin:0;">${escapeHtml(m.title)}</h3>
            </div>
            <div style="text-align:right; flex-shrink:0;">
              <div style="font-weight:800; font-size:17px;">${m.calories}</div>
              <div class="small text-dim">kcal</div>
            </div>
          </div>

          <div class="micro-chips" style="margin-top:10px; padding-top:10px;">
            <span class="chip">Eiweiß: <strong>${m.protein} g</strong></span>
            <span class="chip">KH: <strong>${m.carbs} g</strong></span>
            <span class="chip">Fett: <strong>${m.fat} g</strong></span>
            <span class="chip">Ballaststoffe: <strong>${m.fiber} g</strong></span>
          </div>

          <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:12px;">
            <a href="${links.tiktok}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm" style="text-decoration:none;">
              TikTok
            </a>
            <a href="${links.youtube}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm" style="text-decoration:none;">
              YouTube
            </a>
            <a href="${links.chefkoch}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm" style="text-decoration:none;">
              Rezept
            </a>
          </div>

          <button type="button" class="btn btn-primary btn-sm log-suggested-btn" data-rec-id="${m.id}" style="width:100%; margin-top:10px;">
            Für heute eintragen
          </button>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('.log-suggested-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = ranked.find((x) => x.id === btn.dataset.recId);
      if (m) openSuggestedSheet(m);
    });
  });
}

function bindSuggestedSheet() {
  const sheet = document.getElementById('sheet-log-suggested');
  const weightInp = document.getElementById('sug-weight-input');

  document.getElementById('btn-close-suggested').addEventListener('click', () => {
    sheet.classList.remove('open');
  });

  weightInp.addEventListener('input', renderSuggestedPreview);

  document.querySelectorAll('.sug-pct-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!pendingSuggestedMeal) return;
      const pct = Number(btn.dataset.pct || 1);
      weightInp.value = Math.max(1, Math.round(pendingSuggestedMeal.weightGrams * pct));
      renderSuggestedPreview();
    });
  });

  document.getElementById('btn-sug-photo-scan').addEventListener('click', () => {
    if (!pendingSuggestedMeal) return;
    const title = pendingSuggestedMeal.title;
    sheet.classList.remove('open');
    openScanSheet();
    document.getElementById('scan-hint').value = `Gericht: ${title}`;
  });

  document.getElementById('btn-sug-confirm').addEventListener('click', async () => {
    if (!pendingSuggestedMeal) return;
    const m = pendingSuggestedMeal;
    const grams = Math.max(1, Number(weightInp.value || m.weightGrams));
    const factor = grams / Math.max(1, m.weightGrams);
    const todayKey = toDateKey(new Date());
    const now = new Date();

    await addMeal({
      id: `meal_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      dateKey: todayKey,
      time: now.toTimeString().slice(0, 5),
      createdAt: Date.now(),
      mealType: m.mealType,
      title: m.title,
      description: `Zubereitete Mahlzeit (${grams} g)`,
      source: 'manual',
      confidence: 100,
      portionReason: '',
      imageThumb: '',
      totalWeightGrams: grams,
      nutrients: {
        calories: Math.round(m.calories * factor),
        protein: Math.round(m.protein * factor * 10) / 10,
        carbs: Math.round(m.carbs * factor * 10) / 10,
        sugar: Math.round(m.sugar * factor * 10) / 10,
        fat: Math.round(m.fat * factor * 10) / 10,
        saturatedFat: 0,
        fiber: Math.round(m.fiber * factor * 10) / 10,
        salt: Math.round(m.salt * factor * 100) / 100
      },
      micronutrients: [],
      items: []
    });

    sheet.classList.remove('open');
    await renderMealsView();
    showToast(`„${m.title}“ (${grams} g) eingetragen`);
  });
}

function openSuggestedSheet(meal) {
  pendingSuggestedMeal = meal;
  document.getElementById('sug-sheet-title').textContent = meal.title;
  document.getElementById('sug-weight-input').value = meal.weightGrams;
  renderSuggestedPreview();
  document.getElementById('sheet-log-suggested').classList.add('open');
}

function renderSuggestedPreview() {
  if (!pendingSuggestedMeal) return;
  const m = pendingSuggestedMeal;
  const grams = Math.max(1, Number(document.getElementById('sug-weight-input').value || m.weightGrams));
  const f = grams / Math.max(1, m.weightGrams);
  document.getElementById('sug-nutrients-preview').innerHTML = `
    <div class="nutrient-box"><div class="lbl">Kalorien</div><div class="val">${Math.round(m.calories * f)} kcal</div></div>
    <div class="nutrient-box"><div class="lbl">Eiweiß</div><div class="val">${(m.protein * f).toFixed(1)} g</div></div>
    <div class="nutrient-box"><div class="lbl">Kohlenhydrate</div><div class="val">${(m.carbs * f).toFixed(1)} g</div></div>
    <div class="nutrient-box"><div class="lbl">Fett · Ballastst.</div><div class="val">${(m.fat * f).toFixed(1)} g · ${(m.fiber * f).toFixed(1)} g</div></div>
  `;
}

/* ---------------- ANALYTICS & INSIGHTS ---------------- */
async function renderAnalytics() {
  document.querySelectorAll('.range-btn').forEach((btn) => {
    btn.classList.toggle('btn-primary', Number(btn.dataset.days) === analyticsDays);
    btn.classList.toggle('btn-secondary', Number(btn.dataset.days) !== analyticsDays);
    btn.onclick = async () => {
      analyticsDays = Number(btn.dataset.days);
      await renderAnalytics();
    };
  });

  const settings = getSettings();
  const allMeals = await getAllMeals();
  const today = toDateKey(new Date());

  const dayList = [];
  for (let i = analyticsDays - 1; i >= 0; i--) {
    const dk = shiftDateKey(today, -i);
    const [, m, d] = dk.split('-');
    dayList.push({ dateKey: dk, shortLabel: `${d}.${m}`, calories: 0, protein: 0, carbs: 0, fat: 0 });
  }
  const dayMap = Object.fromEntries(dayList.map((d) => [d.dateKey, d]));

  const mealTotals = { breakfast: 0, lunch: 0, dinner: 0, snack: 0 };
  const dishCounts = {};
  let totalP = 0;
  let totalC = 0;
  let totalF = 0;

  for (const meal of allMeals) {
    const bucket = dayMap[meal.dateKey];
    if (!bucket) continue;
    const n = meal.nutrients || {};
    bucket.calories += Number(n.calories || 0);
    bucket.protein += Number(n.protein || 0);
    bucket.carbs += Number(n.carbs || 0);
    bucket.fat += Number(n.fat || 0);
    totalP += Number(n.protein || 0);
    totalC += Number(n.carbs || 0);
    totalF += Number(n.fat || 0);
    if (mealTotals[meal.mealType] !== undefined) {
      mealTotals[meal.mealType] += Number(n.calories || 0);
    }
    const key = (meal.title || '').trim();
    if (key) dishCounts[key] = (dishCounts[key] || 0) + 1;
  }

  const activeDays = dayList.filter((d) => d.calories > 0);
  const avgKcal = activeDays.length ? Math.round(activeDays.reduce((s, d) => s + d.calories, 0) / activeDays.length) : 0;
  const avgProt = activeDays.length ? Math.round(activeDays.reduce((s, d) => s + d.protein, 0) / activeDays.length) : 0;
  const onTarget = activeDays.filter((d) => Math.abs(d.calories - settings.goals.calories) <= settings.goals.calories * 0.15).length;

  document.getElementById('analytics-kpis').innerHTML = `
    <div class="stat-tile"><div class="lbl">Ø Kalorien / Tag</div><div class="val">${avgKcal} kcal</div></div>
    <div class="stat-tile"><div class="lbl">Ø Eiweiß / Tag</div><div class="val">${avgProt} g</div></div>
    <div class="stat-tile"><div class="lbl">Erfasste Tage</div><div class="val">${activeDays.length} / ${analyticsDays}</div></div>
    <div class="stat-tile"><div class="lbl">Im Zielbereich (±15%)</div><div class="val">${onTarget} Tage</div></div>
  `;

  document.getElementById('analytics-trend-chart').innerHTML = renderCalorieTrendChart(dayList, settings.goals.calories);
  document.getElementById('analytics-macro-donut').innerHTML = renderMacroDonut(totalP, totalC, totalF);
  document.getElementById('analytics-meal-dist').innerHTML = renderMealDistributionBars(mealTotals);

  const topDishes = Object.entries(dishCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  document.getElementById('analytics-patterns').innerHTML =
    topDishes.length === 0
      ? `<div class="empty-chart">Erfasse ein paar Mahlzeiten, um Muster zu erkennen.</div>`
      : topDishes
          .map(
            ([name, count]) =>
              `<div class="dist-head" style="padding:6px 0; border-bottom:1px solid var(--border);">
                <span>${escapeHtml(name)}</span><strong>${count}×</strong>
              </div>`
          )
          .join('');

  document.querySelectorAll('.cal-mode-btn').forEach((btn) => {
    const isSel = btn.dataset.calMode === calendarMode;
    btn.classList.toggle('btn-primary', isSel);
    btn.classList.toggle('btn-secondary', !isSel);
    btn.onclick = async () => {
      calendarMode = btn.dataset.calMode;
      await renderAnalytics();
    };
  });

  const calEl = document.getElementById('analytics-calendar');
  calEl.innerHTML = renderGoalCalendar(allMeals, settings.goals, calendarMode);
  calEl.querySelectorAll('[data-cal-date]').forEach((cell) => {
    cell.addEventListener('click', async () => {
      currentDateKey = cell.dataset.calDate;
      await switchView('diary');
    });
  });
}

/* ---------------- SETTINGS & BACKUP ---------------- */
let draftCustomIconDataUrl = '';

function applySavedBranding() {
  const s = getSettings();
  const b = s.branding || {};
  const uiStyle = b.uiStyle || 'rich';
  const appName = b.appName || 'NutriLens';
  const accent = b.accentColor || '#10b981';
  const iconUrl = b.iconDataUrl || './icons/apple-touch-icon.png';

  document.body.classList.toggle('ui-rich', uiStyle === 'rich');
  document.body.classList.toggle('ui-glass', uiStyle === 'glass');
  document.body.classList.toggle('ui-clear-glass', uiStyle === 'clear_glass');
  document.body.classList.toggle('ui-yazio', uiStyle === 'yazio');
  document.body.classList.toggle('ui-sunset', uiStyle === 'sunset');
  document.body.classList.toggle('ui-neon', uiStyle === 'neon');
  document.body.classList.toggle('ui-minimal', uiStyle === 'minimal');
  document.documentElement.style.setProperty('--accent', accent);
  const brandSpan = document.querySelector('.brand span');
  if (brandSpan) brandSpan.textContent = appName;
  document.title = `${appName} — KI Ernährungstagebuch`;
  const titleMeta = document.getElementById('apple-title-meta');
  if (titleMeta) titleMeta.setAttribute('content', appName);
  const themeMeta = document.getElementById('theme-color-meta');
  if (themeMeta) {
    themeMeta.setAttribute(
      'content',
      uiStyle === 'yazio'
        ? '#00c48c'
        : uiStyle === 'glass'
          ? '#dff0ff'
          : uiStyle === 'clear_glass'
            ? '#d4dce7'
            : uiStyle === 'sunset'
              ? '#24101c'
              : uiStyle === 'neon'
                ? '#05070e'
                : uiStyle === 'minimal'
                  ? '#f5f1ea'
                  : accent
    );
  }
  const iconLink = document.getElementById('apple-touch-icon-link');
  if (iconLink) iconLink.setAttribute('href', iconUrl);

  const prof = s.profile || {};
  const tabIconEl = document.getElementById('tab-profile-icon');
  if (tabIconEl) {
    tabIconEl.innerHTML = prof.avatarDataUrl
      ? `<img src="${prof.avatarDataUrl}" class="tab-avatar" alt="Profil" />`
      : `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`;
  }

  const styleMap = {
    rich: document.getElementById('btn-ui-rich'),
    glass: document.getElementById('btn-ui-glass'),
    clear_glass: document.getElementById('btn-ui-clear-glass'),
    yazio: document.getElementById('btn-ui-yazio'),
    sunset: document.getElementById('btn-ui-sunset'),
    neon: document.getElementById('btn-ui-neon'),
    minimal: document.getElementById('btn-ui-minimal'),
    classic: document.getElementById('btn-ui-classic')
  };
  for (const [key, btn] of Object.entries(styleMap)) {
    if (!btn) continue;
    btn.classList.toggle('btn-primary', uiStyle === key);
    btn.classList.toggle('btn-secondary', uiStyle !== key);
  }
}

function generateEmojiIconDataUrl(emoji, bgHex) {
  const c = document.createElement('canvas');
  c.width = 180;
  c.height = 180;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bgHex || '#10b981';
  ctx.fillRect(0, 0, 180, 180);
  ctx.font = '104px "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(emoji, 90, 96);
  return c.toDataURL('image/png');
}

function cropImageToIconDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Bild konnte nicht gelesen werden.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Ungültiges Bild.'));
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = 180;
        c.height = 180;
        const ctx = c.getContext('2d');
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, 180, 180);
        resolve(c.toDataURL('image/png'));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function loadSettingsForm() {
  const s = getSettings();
  const b = s.branding || {};
  const prof = s.profile || {};

  document.getElementById('profile-main-pane').classList.remove('hidden');
  document.getElementById('profile-subsettings-pane').classList.add('hidden');

  document.getElementById('profile-avatar-preview').src = prof.avatarDataUrl || './icons/apple-touch-icon.png';
  document.getElementById('profile-name').value = prof.name || '';
  document.getElementById('profile-gender').value = prof.gender || 'male';
  document.getElementById('profile-age').value = prof.age || '';
  document.getElementById('profile-height').value = prof.height || '';
  document.getElementById('profile-weight').value = prof.weight || '';
  document.getElementById('profile-activity').value = prof.activity || '1.55';
  document.getElementById('profile-goal-type').value = prof.goalType || 'maintain';

  document.getElementById('input-api-key').value = s.apiKey || '';
  document.getElementById('select-model').value = s.model || 'gemini-helium';
  document.getElementById('goal-calories').value = s.goals.calories;
  document.getElementById('goal-protein').value = s.goals.protein;
  document.getElementById('goal-carbs').value = s.goals.carbs;
  document.getElementById('goal-fat').value = s.goals.fat;
  document.getElementById('goal-fiber').value = s.goals.fiber;
  document.getElementById('goal-water').value = s.goals.waterMl;

  draftCustomIconDataUrl = b.iconDataUrl || '';
  document.getElementById('input-app-name').value = b.appName || 'NutriLens';
  document.getElementById('input-accent-color').value = b.accentColor || '#10b981';
  document.getElementById('custom-icon-preview').src = draftCustomIconDataUrl || './icons/apple-touch-icon.png';
}

function calculateGoalsFromProfile({ gender, age, heightCm, weightKg, activity, goalType }) {
  const w = Number(weightKg);
  const h = Number(heightCm);
  const a = Number(age);
  if (!w || !h || !a || w <= 0 || h <= 0 || a <= 0) return null;

  // Mifflin-St Jeor BMR
  const bmr = gender === 'female' ? 10 * w + 6.25 * h - 5 * a - 161 : 10 * w + 6.25 * h - 5 * a + 5;
  const tdee = bmr * (Number(activity) || 1.55);

  const presets = {
    fat_loss: { delta: -450, pPerKg: 2.0, fPerKg: 0.8 },
    recomp: { delta: -200, pPerKg: 2.1, fPerKg: 0.85 },
    maintain: { delta: 0, pPerKg: 1.6, fPerKg: 0.9 },
    lean_bulk: { delta: 300, pPerKg: 2.0, fPerKg: 0.9 },
    bulk: { delta: 500, pPerKg: 2.0, fPerKg: 1.0 }
  };
  const cfg = presets[goalType] || presets.maintain;
  const calories = Math.max(1200, Math.round((tdee + cfg.delta) / 10) * 10);
  const protein = Math.round(w * cfg.pPerKg);
  const fat = Math.round(w * cfg.fPerKg);
  const remainingKcal = Math.max(200, calories - protein * 4 - fat * 9);
  const carbs = Math.round(remainingKcal / 4);
  const fiber = Math.max(20, Math.round((calories / 1000) * 14));
  const waterMl = Math.round((w * 35) / 50) * 50;

  return { calories, protein, carbs, fat, fiber, waterMl };
}

function bindSettings() {
  document.getElementById('btn-open-subsettings').addEventListener('click', () => {
    document.getElementById('profile-main-pane').classList.add('hidden');
    document.getElementById('profile-subsettings-pane').classList.remove('hidden');
  });
  document.getElementById('btn-back-to-profile').addEventListener('click', () => {
    document.getElementById('profile-subsettings-pane').classList.add('hidden');
    document.getElementById('profile-main-pane').classList.remove('hidden');
  });

  document.getElementById('input-profile-avatar').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const avatarDataUrl = await cropImageToIconDataUrl(file);
      const s = getSettings();
      s.profile = { ...(s.profile || {}), avatarDataUrl };
      saveSettings(s);
      document.getElementById('profile-avatar-preview').src = avatarDataUrl;
      applySavedBranding();
      showToast('Profilbild aktualisiert');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btn-save-profile').addEventListener('click', () => {
    const s = getSettings();
    const prof = {
      ...(s.profile || {}),
      name: document.getElementById('profile-name').value.trim(),
      gender: document.getElementById('profile-gender').value,
      age: document.getElementById('profile-age').value.trim(),
      height: document.getElementById('profile-height').value.trim(),
      weight: document.getElementById('profile-weight').value.trim(),
      activity: document.getElementById('profile-activity').value,
      goalType: document.getElementById('profile-goal-type').value
    };
    s.profile = prof;

    const computed = calculateGoalsFromProfile({
      gender: prof.gender,
      age: prof.age,
      heightCm: prof.height,
      weightKg: prof.weight,
      activity: prof.activity,
      goalType: prof.goalType
    });

    if (computed) {
      s.goals = { ...s.goals, ...computed };
      document.getElementById('goal-calories').value = computed.calories;
      document.getElementById('goal-protein').value = computed.protein;
      document.getElementById('goal-carbs').value = computed.carbs;
      document.getElementById('goal-fat').value = computed.fat;
      document.getElementById('goal-fiber').value = computed.fiber;
      document.getElementById('goal-water').value = computed.waterMl;
      saveSettings(s);
      showToast(`Profil gespeichert & Ziele berechnet (${computed.calories} kcal, ${computed.protein} g Eiweiß)`);
    } else {
      saveSettings(s);
      showToast('Profil gespeichert (für automatische Zielberechnung bitte Alter, Größe & Gewicht ausfüllen)');
    }
  });

  document.getElementById('btn-copy-app-url')?.addEventListener('click', async () => {
    const url = window.location.origin + window.location.pathname;
    try {
      await navigator.clipboard.writeText(url);
      showToast('App-URL kopiert! Jetzt bei PWABuilder einfügen.');
    } catch {
      showToast(url);
    }
  });

  document.getElementById('btn-save-api').addEventListener('click', () => {
    const s = getSettings();
    s.apiKey = document.getElementById('input-api-key').value.trim();
    s.model = document.getElementById('select-model').value;
    saveSettings(s);
    showToast('KI-Einstellungen gespeichert');
  });

  document.getElementById('input-custom-icon').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      draftCustomIconDataUrl = await cropImageToIconDataUrl(file);
      document.getElementById('custom-icon-preview').src = draftCustomIconDataUrl;
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btn-reset-icon').addEventListener('click', () => {
    draftCustomIconDataUrl = '';
    document.getElementById('custom-icon-preview').src = './icons/apple-touch-icon.png';
  });

  document.querySelectorAll('.emoji-icon-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const color = document.getElementById('input-accent-color').value || '#10b981';
      draftCustomIconDataUrl = generateEmojiIconDataUrl(btn.dataset.emoji, color);
      document.getElementById('custom-icon-preview').src = draftCustomIconDataUrl;
    });
  });

  const setUiStyle = (style) => {
    const s = getSettings();
    s.branding = { ...(s.branding || {}), uiStyle: style };
    saveSettings(s);
    applySavedBranding();
    const labels = {
      rich: 'Studio-Design aktiviert',
      glass: 'Liquid Glass Design aktiviert',
      clear_glass: 'Clear Glass Design aktiviert',
      yazio: 'Frisch & Bunt Design aktiviert',
      sunset: 'Sunset Glow Design aktiviert',
      neon: 'Cyber Neon Design aktiviert',
      minimal: 'Minimal Warm Design aktiviert',
      classic: 'Klassisches Design aktiviert'
    };
    showToast(labels[style] || 'Design aktiviert');
  };
  document.getElementById('btn-ui-rich').addEventListener('click', () => setUiStyle('rich'));
  document.getElementById('btn-ui-glass').addEventListener('click', () => setUiStyle('glass'));
  document.getElementById('btn-ui-clear-glass').addEventListener('click', () => setUiStyle('clear_glass'));
  document.getElementById('btn-ui-yazio').addEventListener('click', () => setUiStyle('yazio'));
  document.getElementById('btn-ui-sunset').addEventListener('click', () => setUiStyle('sunset'));
  document.getElementById('btn-ui-neon').addEventListener('click', () => setUiStyle('neon'));
  document.getElementById('btn-ui-minimal').addEventListener('click', () => setUiStyle('minimal'));
  document.getElementById('btn-ui-classic').addEventListener('click', () => setUiStyle('classic'));

  document.getElementById('btn-save-branding').addEventListener('click', () => {
    const s = getSettings();
    s.branding = {
      ...(s.branding || {}),
      appName: document.getElementById('input-app-name').value.trim() || 'NutriLens',
      accentColor: document.getElementById('input-accent-color').value || '#10b981',
      iconDataUrl: draftCustomIconDataUrl || ''
    };
    saveSettings(s);
    applySavedBranding();
    showToast('App-Icon & Design angewendet! Jetzt in Safari „Zum Home-Bildschirm“ wählen.');
  });

  document.getElementById('btn-save-goals').addEventListener('click', () => {
    const s = getSettings();
    s.goals = {
      ...s.goals,
      calories: Number(document.getElementById('goal-calories').value || 2200),
      protein: Number(document.getElementById('goal-protein').value || 130),
      carbs: Number(document.getElementById('goal-carbs').value || 240),
      fat: Number(document.getElementById('goal-fat').value || 70),
      fiber: Number(document.getElementById('goal-fiber').value || 30),
      waterMl: Number(document.getElementById('goal-water').value || 2500)
    };
    saveSettings(s);
    showToast('Tagesziele gespeichert');
  });

  document.getElementById('btn-export-json').addEventListener('click', async () => {
    const json = await exportBackupJSON();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nutrilens-backup-${toDateKey(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById('input-import-json').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const count = await importBackupJSON(text);
      showToast(`${count} Einträge importiert`);
      await renderDiary();
    } catch (err) {
      showToast(`Import fehlgeschlagen: ${err.message}`);
    }
  });

  document.getElementById('btn-clear-all').addEventListener('click', async () => {
    if (confirm('Wirklich alle gespeicherten Mahlzeiten unwiderruflich löschen?')) {
      await clearAllMeals();
      await renderDiary();
      showToast('Alle Einträge gelöscht');
    }
  });
}

/* ---------------- TOAST & UTILS ---------------- */
function showToast(msg, actionLabel = '', onAction = null) {
  const toast = document.getElementById('toast');
  const msgEl = document.getElementById('toast-msg');
  const actBtn = document.getElementById('toast-action');
  msgEl.textContent = msg;
  if (actionLabel && onAction) {
    actBtn.textContent = actionLabel;
    actBtn.classList.remove('hidden');
    actBtn.onclick = async () => {
      toast.classList.remove('show');
      await onAction();
    };
  } else {
    actBtn.classList.add('hidden');
  }
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 4500);
}

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
