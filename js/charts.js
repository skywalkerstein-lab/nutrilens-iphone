export function renderCalorieRing(consumed, goal) {
  const safeGoal = Math.max(1, goal || 2200);
  const pct = Math.min(1, Math.max(0, consumed / safeGoal));
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - pct);
  const over = consumed > safeGoal;
  const strokeColor = over ? 'var(--danger)' : 'var(--accent)';
  const diff = Math.abs(Math.round(safeGoal - consumed));

  return `
    <div class="ring-wrap">
      <svg viewBox="0 0 140 140" class="calorie-ring-svg" aria-label="Kalorienfortschritt">
        <circle cx="70" cy="70" r="${radius}" class="ring-track" />
        <circle
          cx="70" cy="70" r="${radius}"
          class="ring-fill"
          style="stroke: ${strokeColor}; stroke-dasharray: ${circumference}; stroke-dashoffset: ${offset};"
        />
      </svg>
      <div class="ring-center">
        <span class="ring-value">${Math.round(consumed)}</span>
        <span class="ring-unit">von ${safeGoal} kcal</span>
        <span class="ring-sub ${over ? 'text-danger' : 'text-accent'}">
          ${over ? `+${diff} drüber` : `${diff} übrig`}
        </span>
      </div>
    </div>
  `;
}

export function renderMacroDonut(proteinG, carbsG, fatG) {
  const pKcal = (proteinG || 0) * 4;
  const cKcal = (carbsG || 0) * 4;
  const fKcal = (fatG || 0) * 9;
  const total = pKcal + cKcal + fKcal;

  if (total <= 0) {
    return `<div class="empty-chart">Noch keine Makrodaten vorhanden.</div>`;
  }

  const pPct = Math.round((pKcal / total) * 100);
  const cPct = Math.round((cKcal / total) * 100);
  const fPct = Math.max(0, 100 - pPct - cPct);

  const r = 44;
  const C = 2 * Math.PI * r;
  const pLen = (pKcal / total) * C;
  const cLen = (cKcal / total) * C;
  const fLen = (fKcal / total) * C;

  return `
    <div class="macro-donut-row">
      <svg viewBox="0 0 120 120" class="macro-donut-svg">
        <circle cx="60" cy="60" r="${r}" fill="none" stroke="var(--surface-3)" stroke-width="14" />
        <circle cx="60" cy="60" r="${r}" fill="none" stroke="var(--protein)" stroke-width="14"
          stroke-dasharray="${pLen} ${C}" stroke-dashoffset="0" transform="rotate(-90 60 60)" />
        <circle cx="60" cy="60" r="${r}" fill="none" stroke="var(--carbs)" stroke-width="14"
          stroke-dasharray="${cLen} ${C}" stroke-dashoffset="${-pLen}" transform="rotate(-90 60 60)" />
        <circle cx="60" cy="60" r="${r}" fill="none" stroke="var(--fat)" stroke-width="14"
          stroke-dasharray="${fLen} ${C}" stroke-dashoffset="${-(pLen + cLen)}" transform="rotate(-90 60 60)" />
        <text x="60" y="57" text-anchor="middle" class="donut-center-num">${Math.round(total)}</text>
        <text x="60" y="71" text-anchor="middle" class="donut-center-lbl">kcal</text>
      </svg>
      <div class="macro-legend">
        <div class="legend-item">
          <span class="dot" style="background:var(--protein)"></span>
          <span>Eiweiß</span>
          <strong>${pPct}% (${Math.round(proteinG)} g)</strong>
        </div>
        <div class="legend-item">
          <span class="dot" style="background:var(--carbs)"></span>
          <span>Kohlenhydrate</span>
          <strong>${cPct}% (${Math.round(carbsG)} g)</strong>
        </div>
        <div class="legend-item">
          <span class="dot" style="background:var(--fat)"></span>
          <span>Fett</span>
          <strong>${fPct}% (${Math.round(fatG)} g)</strong>
        </div>
      </div>
    </div>
  `;
}

export function renderCalorieTrendChart(daysData, goalCalories) {
  if (!daysData || daysData.length === 0) {
    return `<div class="empty-chart">Keine Verlaufsdaten im gewählten Zeitraum.</div>`;
  }

  const maxVal = Math.max(goalCalories * 1.15, ...daysData.map((d) => d.calories), 500);
  const w = 340;
  const h = 160;
  const padL = 8;
  const padR = 8;
  const padT = 16;
  const padB = 26;
  const chartW = w - padL - padR;
  const chartH = h - padT - padB;
  const barSlot = chartW / daysData.length;
  const barW = Math.min(24, Math.max(6, barSlot * 0.58));

  const goalY = padT + chartH - (goalCalories / maxVal) * chartH;

  const bars = daysData
    .map((d, i) => {
      const barH = d.calories > 0 ? Math.max(3, (d.calories / maxVal) * chartH) : 0;
      const x = padL + i * barSlot + (barSlot - barW) / 2;
      const y = padT + chartH - barH;
      const over = d.calories > goalCalories * 1.05;
      const fill = d.calories === 0 ? 'var(--surface-3)' : over ? 'var(--warn)' : 'var(--accent)';
      const showLabel = daysData.length <= 10 || i % Math.ceil(daysData.length / 7) === 0 || i === daysData.length - 1;

      return `
        <g>
          <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}"
            rx="4" fill="${fill}" opacity="${d.calories === 0 ? 0.4 : 0.92}" />
          ${
            daysData.length <= 7 && d.calories > 0
              ? `<text x="${(x + barW / 2).toFixed(1)}" y="${Math.max(11, y - 4).toFixed(1)}"
                  text-anchor="middle" class="bar-val">${Math.round(d.calories)}</text>`
              : ''
          }
          ${
            showLabel
              ? `<text x="${(x + barW / 2).toFixed(1)}" y="${h - 6}" text-anchor="middle" class="bar-lbl">${d.shortLabel}</text>`
              : ''
          }
        </g>
      `;
    })
    .join('');

  return `
    <svg viewBox="0 0 ${w} ${h}" class="trend-svg" role="img" aria-label="Kalorienverlauf">
      <line x1="${padL}" y1="${goalY.toFixed(1)}" x2="${w - padR}" y2="${goalY.toFixed(1)}"
        stroke="var(--text-muted)" stroke-width="1" stroke-dasharray="4 4" opacity="0.6" />
      <text x="${w - padR}" y="${Math.max(10, goalY - 4).toFixed(1)}" text-anchor="end" class="goal-line-lbl">
        Ziel ${goalCalories}
      </text>
      ${bars}
    </svg>
  `;
}

export function renderMealDistributionBars(mealTotals) {
  const labels = {
    breakfast: { name: 'Frühstück', color: '#f59e0b' },
    lunch: { name: 'Mittagessen', color: '#10b981' },
    dinner: { name: 'Abendessen', color: '#6366f1' },
    snack: { name: 'Snacks', color: '#ec4899' }
  };
  const total = Object.values(mealTotals).reduce((a, b) => a + b, 0);
  if (total <= 0) {
    return `<div class="empty-chart">Noch keine Mahlzeiten erfasst.</div>`;
  }

  return Object.entries(labels)
    .map(([key, meta]) => {
      const val = Math.round(mealTotals[key] || 0);
      const pct = Math.round((val / total) * 100);
      return `
        <div class="dist-row">
          <div class="dist-head">
            <span>${meta.name}</span>
            <span><strong>${val} kcal</strong> (${pct}%)</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${pct}%; background:${meta.color};"></div>
          </div>
        </div>
      `;
    })
    .join('');
}
