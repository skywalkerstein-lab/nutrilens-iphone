const FOOD_ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    is_food: { type: 'boolean', description: 'True wenn auf dem Foto Essen oder Getränke zu sehen sind.' },
    meal_title: { type: 'string', description: 'Kurzer, klarer deutscher Name der Mahlzeit' },
    description: { type: 'string', description: 'Kurze Beschreibung der Zubereitung und Bestandteile' },
    suggested_meal_type: {
      type: 'string',
      enum: ['breakfast', 'lunch', 'dinner', 'snack']
    },
    confidence_pct: { type: 'number', description: 'Schätzsicherheit von 0 bis 100' },
    portion_reasoning: {
      type: 'string',
      description: 'Begründung für die geschätzte Menge/Gewicht (z. B. Tellergröße, Besteck, Schichtdicke)'
    },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          weight_grams: { type: 'number' },
          portion_label: { type: 'string' },
          calories: { type: 'number' },
          protein_g: { type: 'number' },
          carbs_g: { type: 'number' },
          sugar_g: { type: 'number' },
          fat_g: { type: 'number' },
          saturated_fat_g: { type: 'number' },
          fiber_g: { type: 'number' },
          salt_g: { type: 'number' }
        },
        required: [
          'name',
          'weight_grams',
          'portion_label',
          'calories',
          'protein_g',
          'carbs_g',
          'sugar_g',
          'fat_g',
          'saturated_fat_g',
          'fiber_g',
          'salt_g'
        ]
      }
    },
    micronutrients: {
      type: 'array',
      description: 'Die 6-8 relevantesten Vitamine und Mineralstoffe dieser Mahlzeit',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          amount: { type: 'number' },
          unit: { type: 'string' },
          daily_value_pct: { type: 'number' }
        },
        required: ['name', 'amount', 'unit', 'daily_value_pct']
      }
    }
  },
  required: [
    'is_food',
    'meal_title',
    'description',
    'suggested_meal_type',
    'confidence_pct',
    'portion_reasoning',
    'items',
    'micronutrients'
  ]
};

export function compressImageFile(file, maxDim = 1280, quality = 0.84) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Bildformat wird nicht unterstützt.'));
      img.onload = () => {
        // Full analysis image
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        const base64 = dataUrl.split(',')[1];

        // Lightweight thumbnail for IndexedDB history
        const tScale = Math.min(1, 360 / Math.max(img.width, img.height));
        const tw = Math.round(img.width * tScale);
        const th = Math.round(img.height * tScale);
        const tCanvas = document.createElement('canvas');
        tCanvas.width = tw;
        tCanvas.height = th;
        tCanvas.getContext('2d').drawImage(img, 0, 0, tw, th);
        const thumbDataUrl = tCanvas.toDataURL('image/jpeg', 0.72);

        resolve({
          base64,
          mimeType: 'image/jpeg',
          dataUrl,
          thumbDataUrl
        });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export async function analyzeFoodPhoto({ base64, mimeType, apiKey, model = 'gemini-helium', hint = '' }) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('NO_API_KEY');
  }

  const nowHour = new Date().getHours();
  const timeContext =
    nowHour < 11 ? 'Morgens (Frühstückszeit)' : nowHour < 15 ? 'Mittagszeit' : nowHour < 18 ? 'Nachmittag' : 'Abendzeit';

  const promptText = `Du bist ein präziser Ernährungsberater und Lebensmittelfoto-Analyst.
Analysiere das Foto des Essens auf Deutsch:
1. Prüfe zuerst, ob überhaupt Essen oder ein Getränk zu sehen ist (is_food).
2. Erkenne jede einzelne sichtbare Zutat/Komponente (z. B. Fleisch, Beilage, Soße, Gemüse, Öl/Dressing).
3. Schätze das realistische Gewicht in Gramm (bzw. ml bei Getränken/Suppen) anhand visueller Hinweise (Tellerdurchmesser ca. 26 cm, Besteckgröße, Schüsselvolumen, Schichtdicke) und erkläre deine Schätzung kurz in portion_reasoning.
4. Berechne für jede Komponente die realistischen Nährwerte (Kalorien, Protein, Kohlenhydrate, Zucker, Fett, gesättigte Fettsäuren, Ballaststoffe, Salz).
5. Gib die 6-8 wichtigsten Vitamine & Mineralstoffe der gesamten Mahlzeit samt geschätztem % des Tagesbedarfs (NRV) an.
Aktuelle Tageszeit: ${timeContext}.
${hint ? `Zusätzlicher Hinweis vom Nutzer: "${hint}"` : ''}`;

  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey.trim()
    },
    body: JSON.stringify({
      model,
      input: [
        { type: 'text', text: promptText },
        { type: 'image', data: base64, mime_type: mimeType }
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: FOOD_ANALYSIS_SCHEMA
      }
    })
  });

  if (!response.ok) {
    let msg = `API Fehler (${response.status})`;
    try {
      const errBody = await response.json();
      msg = errBody?.error?.message || msg;
    } catch {}
    throw new Error(msg);
  }

  const data = await response.json();
  const rawText = (data.outputs || [])
    .filter((o) => o.type === 'text' && typeof o.text === 'string')
    .map((o) => o.text)
    .join('\n')
    .trim();

  if (!rawText) {
    throw new Error('Die KI hat keine auswertbare Antwort geliefert.');
  }

  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(cleaned);
  return normalizeAnalysisResult(parsed);
}

export function normalizeAnalysisResult(raw) {
  const items = (raw.items || []).map((it, idx) => ({
    id: `item_${Date.now()}_${idx}`,
    name: it.name || 'Zutat',
    weightGrams: Math.max(1, Math.round(Number(it.weight_grams || 0))),
    portionLabel: it.portion_label || `${Math.round(Number(it.weight_grams || 0))} g`,
    calories: Math.round(Number(it.calories || 0)),
    protein: round1(it.protein_g),
    carbs: round1(it.carbs_g),
    sugar: round1(it.sugar_g),
    fat: round1(it.fat_g),
    saturatedFat: round1(it.saturated_fat_g),
    fiber: round1(it.fiber_g),
    salt: round2(it.salt_g)
  }));

  const micronutrients = (raw.micronutrients || []).map((m) => ({
    name: m.name,
    amount: round1(m.amount),
    unit: m.unit || 'mg',
    dailyValuePct: Math.round(Number(m.daily_value_pct || 0))
  }));

  return {
    isFood: raw.is_food !== false,
    title: raw.meal_title || 'Erkannte Mahlzeit',
    description: raw.description || '',
    suggestedMealType: raw.suggested_meal_type || 'lunch',
    confidence: Math.min(100, Math.max(0, Math.round(Number(raw.confidence_pct || 75)))),
    portionReason: raw.portion_reasoning || '',
    items,
    micronutrients
  };
}

export function sumItemsNutrients(items) {
  const totals = {
    weightGrams: 0,
    calories: 0,
    protein: 0,
    carbs: 0,
    sugar: 0,
    fat: 0,
    saturatedFat: 0,
    fiber: 0,
    salt: 0
  };
  for (const it of items) {
    totals.weightGrams += Number(it.weightGrams || 0);
    totals.calories += Number(it.calories || 0);
    totals.protein += Number(it.protein || 0);
    totals.carbs += Number(it.carbs || 0);
    totals.sugar += Number(it.sugar || 0);
    totals.fat += Number(it.fat || 0);
    totals.saturatedFat += Number(it.saturatedFat || 0);
    totals.fiber += Number(it.fiber || 0);
    totals.salt += Number(it.salt || 0);
  }
  return {
    weightGrams: Math.round(totals.weightGrams),
    calories: Math.round(totals.calories),
    protein: round1(totals.protein),
    carbs: round1(totals.carbs),
    sugar: round1(totals.sugar),
    fat: round1(totals.fat),
    saturatedFat: round1(totals.saturatedFat),
    fiber: round1(totals.fiber),
    salt: round2(totals.salt),
    sodiumMg: Math.round(totals.salt * 400)
  };
}

export function getDemoAnalysis() {
  return normalizeAnalysisResult({
    is_food: true,
    meal_title: 'Lachsfilet mit Quinoa & Brokkoli',
    description: 'Gegrilltes Lachsfilet auf gekochtem Quinoa mit gedämpftem Brokkoli und Zitronen-Kräuter-Öl.',
    suggested_meal_type: 'lunch',
    confidence_pct: 89,
    portion_reasoning:
      'Geschätzt anhand eines Standard-Esstellers (ca. 26 cm): ca. handtellergroßes Lachsfilet (~160 g), eine gehäufte Kelle Quinoa (~180 g gegart) und 4–5 mittelgroße Brokkoliröschen (~130 g).',
    items: [
      {
        name: 'Lachsfilet (gegrillt)',
        weight_grams: 160,
        portion_label: '1 Filet (~160 g)',
        calories: 328,
        protein_g: 32.5,
        carbs_g: 0,
        sugar_g: 0,
        fat_g: 21.6,
        saturated_fat_g: 4.1,
        fiber_g: 0,
        salt_g: 0.25
      },
      {
        name: 'Quinoa (gekocht)',
        weight_grams: 180,
        portion_label: '1 Portion (~180 g)',
        calories: 216,
        protein_g: 7.9,
        carbs_g: 38.3,
        sugar_g: 1.6,
        fat_g: 3.4,
        saturated_fat_g: 0.4,
        fiber_g: 5.0,
        salt_g: 0.02
      },
      {
        name: 'Brokkoli (gedämpft)',
        weight_grams: 130,
        portion_label: '4–5 Röschen (~130 g)',
        calories: 44,
        protein_g: 3.6,
        carbs_g: 5.2,
        sugar_g: 1.8,
        fat_g: 0.5,
        saturated_fat_g: 0.1,
        fiber_g: 3.9,
        salt_g: 0.04
      },
      {
        name: 'Olivenöl & Zitronen-Dressing',
        weight_grams: 10,
        portion_label: 'ca. 1 EL',
        calories: 82,
        protein_g: 0,
        carbs_g: 0.4,
        sugar_g: 0.2,
        fat_g: 9.1,
        saturated_fat_g: 1.3,
        fiber_g: 0,
        salt_g: 0.4
      }
    ],
    micronutrients: [
      { name: 'Vitamin D', amount: 14.5, unit: 'µg', daily_value_pct: 73 },
      { name: 'Vitamin B12', amount: 4.8, unit: 'µg', daily_value_pct: 120 },
      { name: 'Vitamin C', amount: 88, unit: 'mg', daily_value_pct: 88 },
      { name: 'Omega-3 (EPA/DHA)', amount: 2.9, unit: 'g', daily_value_pct: 100 },
      { name: 'Magnesium', amount: 142, unit: 'mg', daily_value_pct: 38 },
      { name: 'Eisen', amount: 3.6, unit: 'mg', daily_value_pct: 26 },
      { name: 'Kalium', amount: 980, unit: 'mg', daily_value_pct: 25 }
    ]
  });
}

function round1(v) {
  return Math.round(Number(v || 0) * 10) / 10;
}
function round2(v) {
  return Math.round(Number(v || 0) * 100) / 100;
}
