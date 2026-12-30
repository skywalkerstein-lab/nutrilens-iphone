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

export function computeDayGoalScore(dayTotals, goals) {
  if (!dayTotals || dayTotals.count === 0) return null;
  const calGoal = Math.max(1, goals.calories || 2200);
  const pGoal = Math.max(1, goals.protein || 130);
  const fGoal = Math.max(1, goals.fiber || 30);

  // Calorie proximity: 1.0 at 100%, drops off smoothly if far below or far above
  const calRatio = dayTotals.calories / calGoal;
  const calScore = Math.max(0, 1 - Math.abs(1 - calRatio) * 1.35);
  const protScore = Math.min(1, dayTotals.protein / pGoal);
  const fibScore = Math.min(1, dayTotals.fiber / fGoal);

  return Math.round((calScore * 0.5 + protScore * 0.35 + fibScore * 0.15) * 100);
}

export function goalScoreToColor(score) {
  if (score === null || score === undefined) return null;
  if (score >= 85) return { bg: '#15803d', fg: '#ffffff' }; // Deep green
  if (score >= 70) return { bg: '#22c55e', fg: '#052e16' }; // Green
  if (score >= 52) return { bg: '#84cc16', fg: '#1a2e05' }; // Lime
  if (score >= 35) return { bg: '#eab308', fg: '#422006' }; // Amber
  if (score >= 18) return { bg: '#f97316', fg: '#ffffff' }; // Orange
  return { bg: '#dc2626', fg: '#ffffff' }; // Red
}

function toDateKeyLocal(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function renderGoalCalendar(allMeals, goals, mode = 'month') {
  const byDate = {};
  for (const m of allMeals) {
    if (!m.dateKey) continue;
    if (!byDate[m.dateKey]) {
      byDate[m.dateKey] = { count: 0, calories: 0, protein: 0, fiber: 0 };
    }
    const n = m.nutrients || {};
    byDate[m.dateKey].count += 1;
    byDate[m.dateKey].calories += Number(n.calories || 0);
    byDate[m.dateKey].protein += Number(n.protein || 0);
    byDate[m.dateKey].fiber += Number(n.fiber || 0);
  }

  const now = new Date();
  let gridHtml = '';

  if (mode === 'week') {
    const dayOfWeek = (now.getDay() + 6) % 7; // 0 = Mo
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek);
    const names = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
    const heads = names.map((n) => `<div class="cal-weekday-head">${n}</div>`).join('');
    const cells = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      const dk = toDateKeyLocal(d);
      const score = computeDayGoalScore(byDate[dk], goals);
      const col = goalScoreToColor(score);
      if (!col) {
        return `<div class="cal-cell no-data" data-cal-date="${dk}">
          <span class="cal-day">${d.getDate()}.${d.getMonth() + 1}</span>
          <span class="cal-sub">k.E.</span>
        </div>`;
      }
      return `<div class="cal-cell" data-cal-date="${dk}" style="background:${col.bg}; color:${col.fg}; border-color:transparent;">
        <span class="cal-day">${d.getDate()}.${d.getMonth() + 1}</span>
        <span class="cal-sub">${score}%</span>
      </div>`;
    }).join('');
    gridHtml = `<div class="cal-grid-week">${heads}${cells}</div>`;
  } else if (mode === 'month') {
    const year = now.getFullYear();
    const month = now.getMonth();
    const firstDay = new Date(year, month, 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const startOffset = (firstDay.getDay() + 6) % 7;
    const names = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
    const heads = names.map((n) => `<div class="cal-weekday-head">${n}</div>`).join('');
    const pads = Array.from({ length: startOffset }, () => `<div class="cal-cell empty-pad"></div>`).join('');
    const days = Array.from({ length: daysInMonth }, (_, idx) => {
      const dayNum = idx + 1;
      const dk = toDateKeyLocal(new Date(year, month, dayNum));
      const score = computeDayGoalScore(byDate[dk], goals);
      const col = goalScoreToColor(score);
      if (!col) {
        return `<div class="cal-cell no-data" data-cal-date="${dk}">
          <span class="cal-day">${dayNum}</span>
          <span class="cal-sub">k.E.</span>
        </div>`;
      }
      return `<div class="cal-cell" data-cal-date="${dk}" style="background:${col.bg}; color:${col.fg}; border-color:transparent;">
        <span class="cal-day">${dayNum}</span>
        <span class="cal-sub">${score}%</span>
      </div>`;
    }).join('');
    const monthTitle = now.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
    gridHtml = `<div class="small text-dim" style="margin-bottom:8px; font-weight:600;">${monthTitle}</div>
      <div class="cal-grid-month">${heads}${pads}${days}</div>`;
  } else {
    const year = now.getFullYear();
    const monthNames = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
    const monthsHtml = monthNames
      .map((mName, mIdx) => {
        const daysInM = new Date(year, mIdx + 1, 0).getDate();
        const dots = Array.from({ length: daysInM }, (_, i) => {
          const dk = toDateKeyLocal(new Date(year, mIdx, i + 1));
          const score = computeDayGoalScore(byDate[dk], goals);
          const col = goalScoreToColor(score);
          if (!col) {
            return `<div class="cal-year-dot" title="${dk}: Keine Einträge">–</div>`;
          }
          return `<div class="cal-year-dot" style="background:${col.bg};" title="${dk}: ${score}% Zielerfüllung"></div>`;
        }).join('');
        return `<div class="cal-year-month-box">
          <div class="cal-year-month-title">${mName} ${year}</div>
          <div class="cal-year-dots">${dots}</div>
        </div>`;
      })
      .join('');
    gridHtml = `<div class="cal-year-months">${monthsHtml}</div>`;
  }

  return `
    ${gridHtml}
    <div class="cal-legend">
      <span>k.E. / – = Keine Einträge</span>
      <div class="cal-legend-swatches">
        <span>Wenig</span>
        <span class="cal-swatch" style="background:#dc2626"></span>
        <span class="cal-swatch" style="background:#f97316"></span>
        <span class="cal-swatch" style="background:#eab308"></span>
        <span class="cal-swatch" style="background:#84cc16"></span>
        <span class="cal-swatch" style="background:#22c55e"></span>
        <span class="cal-swatch" style="background:#15803d"></span>
        <span>Ziel erreicht</span>
      </div>
    </div>
  `;
}
