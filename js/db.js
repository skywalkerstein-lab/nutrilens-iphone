const DB_NAME = 'nutrilens_db';
const DB_VERSION = 1;
const STORE_MEALS = 'meals';
const SETTINGS_KEY = 'nutrilens_settings_v1';
const WATER_KEY = 'nutrilens_water_v1';

const DEFAULT_SETTINGS = {
  apiKey: '',
  model: 'gemini-helium',
  goals: {
    calories: 2200,
    protein: 130,
    carbs: 240,
    fat: 70,
    fiber: 30,
    sugar: 50,
    salt: 6,
    waterMl: 2500
  }
};

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_MEALS)) {
        const store = db.createObjectStore(STORE_MEALS, { keyPath: 'id' });
        store.createIndex('dateKey', 'dateKey', { unique: false });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function addMeal(meal) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_MEALS, 'readwrite');
    tx.objectStore(STORE_MEALS).put(meal);
    tx.oncomplete = () => resolve(meal);
    tx.onerror = () => reject(tx.error);
  });
}

export async function updateMeal(meal) {
  return addMeal(meal);
}

export async function deleteMeal(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_MEALS, 'readwrite');
    tx.objectStore(STORE_MEALS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getMealsByDate(dateKey) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_MEALS, 'readonly');
    const idx = tx.objectStore(STORE_MEALS).index('dateKey');
    const req = idx.getAll(dateKey);
    req.onsuccess = () => {
      const rows = req.result || [];
      rows.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getAllMeals() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_MEALS, 'readonly');
    const req = tx.objectStore(STORE_MEALS).getAll();
    req.onsuccess = () => {
      const rows = req.result || [];
      rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function clearAllMeals() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_MEALS, 'readwrite');
    tx.objectStore(STORE_MEALS).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function getSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      goals: { ...DEFAULT_SETTINGS.goals, ...(parsed.goals || {}) }
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function getWaterForDate(dateKey) {
  try {
    const map = JSON.parse(localStorage.getItem(WATER_KEY) || '{}');
    return Number(map[dateKey] || 0);
  } catch {
    return 0;
  }
}

export function setWaterForDate(dateKey, ml) {
  try {
    const map = JSON.parse(localStorage.getItem(WATER_KEY) || '{}');
    map[dateKey] = Math.max(0, Math.round(ml));
    localStorage.setItem(WATER_KEY, JSON.stringify(map));
    return map[dateKey];
  } catch {
    return ml;
  }
}

export async function exportBackupJSON() {
  const meals = await getAllMeals();
  const settings = getSettings();
  const water = JSON.parse(localStorage.getItem(WATER_KEY) || '{}');
  return JSON.stringify(
    {
      app: 'NutriLens',
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: { ...settings, apiKey: '' }, // Never export API key
      water,
      meals
    },
    null,
    2
  );
}

export async function importBackupJSON(jsonText) {
  const data = JSON.parse(jsonText);
  if (!data || !Array.isArray(data.meals)) {
    throw new Error('Ungültiges Backup-Format.');
  }
  for (const meal of data.meals) {
    if (meal && meal.id && meal.dateKey) {
      await addMeal(meal);
    }
  }
  if (data.water && typeof data.water === 'object') {
    const current = JSON.parse(localStorage.getItem(WATER_KEY) || '{}');
    localStorage.setItem(WATER_KEY, JSON.stringify({ ...current, ...data.water }));
  }
  if (data.settings && data.settings.goals) {
    const cur = getSettings();
    saveSettings({
      ...cur,
      goals: { ...cur.goals, ...data.settings.goals }
    });
  }
  return data.meals.length;
}
