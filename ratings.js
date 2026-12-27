// Results are derived from the journal, including after an edit or a restore.
function ratingSets(item) {
  return item.sets.slice(0, plannedSets(item));
}

function previousSets(id, forRating = false) {
  for (const session of recentSessions()) {
    const item = session.items.find(row => row.id === id && row.sets.length);
    if (!item) continue;
    const sets = forRating ? ratingSets(item) : item.sets;
    if (sets.length) return sets;
  }
  return [];
}

function limitFor(sets, previous, index) {
  const prior = previous[index] || previous.at(-1);
  const first = index > 0 ? sets[0] : null;
  return Math.min(prior?.weight ?? Infinity, first?.weight ?? Infinity);
}

// Skipping removes only the unfinished part of the exercise from the goal.
function effectiveTarget(item) {
  return item.skipped || item.extra ? item.sets.length : item.target;
}

function plannedSets(item) {
  if (item.extra) return 0;
  const planned = Number.isInteger(item.planned) && item.planned > 0 ? item.planned : item.target;
  return Math.min(planned, effectiveTarget(item), EX[item.id].sets);
}

function credit(item, previous, index) {
  const set = item.sets[index];
  const [low, high] = EX[item.id].reps;
  const planned = index < plannedSets(item);
  const steady = set.weight <= limitFor(item.sets, previous, index);
  const onPlan = planned && steady && set.reps >= low && set.reps <= high;
  return {onPlan, clean: onPlan && set.clean === true, steady, planned};
}

function encouragement(item) {
  const index = item.sets.length - 1;
  const last = item.sets[index];
  const previous = previousSets(item.id, true);
  const result = credit(item, previous, index);
  if (!result.planned) return '';
  if (!result.steady) return 'Записано. Для балла за контроль вернись к прежнему весу.';
  if (!result.onPlan) return 'Подход записан. Ориентир — ' + EX[item.id].reps.join('–') + ' повторений.';
  if (result.clean) {
    if (last.reps === EX[item.id].reps[1]) return '★ Точно в цель! Все повторы под контролем. +2';
    if (index && item.sets.slice(0,index).every((_,i) => credit(item, previous, i).clean)) {
      return '★ Отличная серия! Техника под контролем. +2';
    }
    return '★ Отлично! Чистый подход в плане. +2';
  }
  if (previous[index] && last.weight === previous[index].weight && last.reps > previous[index].reps) {
    return 'Больше повторов с тем же весом. Отлично! +1';
  }
  return 'В плане! Так держать. +1';
}

function personalRating() {
  const previous = new Map();
  const results = [];
  let points = 0, clean = 0, planned = 0, full = 0, precise = 0;
  for (const session of recentSessions().reverse()) {
    let score = 0, goal = 0, inRange = 0, completedPlannedSets = 0;
    for (const item of session.items) {
      const prior = previous.get(item.id) || [];
      goal += plannedSets(item);
      item.sets.forEach((set, index) => {
        const result = credit(item, prior, index);
        if (result.onPlan) { score++; inRange++; }
        if (result.clean) {
          score++;
          clean++;
          if (set.reps === EX[item.id].reps[1]) precise++;
        }
      });
      // Only rated sets establish the reference weight for a later workout.
      const reference = ratingSets(item);
      completedPlannedSets += reference.length;
      if (reference.length) previous.set(item.id, reference);
    }
    if (goal && inRange === goal) full++;
    planned += inRange;
    points += score;
    results.push({session, score, completedPlannedSets, percent: goal ? Math.round(score * 100 / (2 * goal)) : 0});
  }
  const medals = [
    ['В ритме', 'Подходы по плану', planned, 10],
    ['Чистая работа', 'Чистые подходы по плану', clean, 5],
    ['Точно по плану', 'Вся тренировка по плану', full, 1],
    ['Точно в цель', 'Чистые подходы по верхней границе плана', precise, 8],
    ['Мастер контроля', 'Чистые подходы по плану', clean, 50]
  ];
  const ranks = [[0,'Старт'],[20,'Практик'],[75,'Знаток техники'],[200,'Мастер ритма'],[500,'Виртуоз']];
  const rank = ranks.findLastIndex(([min]) => points >= min);
  const [base, title] = ranks[rank];
  const next = ranks[rank + 1];
  return {medals, points, title, next, base, results};
}

function ratingPanel() {
  const {medals, points, title, next, base, results} = personalRating();
  const wins = medals.filter(([, , n, goal]) => n >= goal).length;
  const top = results.reverse().filter(row => row.score > 0 && row.completedPlannedSets >= 2).sort((a,b) => b.percent - a.percent).slice(0,3);
  return `<details class="rating" id="rating" ${ratingOpen ? 'open' : ''}>
    <summary><span class="rank-star" aria-hidden="true">★</span>
      <span><b>${title} · ${points} б.</b><small>Мои награды · ${wins} из ${medals.length}</small></span>
    </summary>
    <div class="rating-body">
      ${next ? `<div class="progress"><div style="width:${100 * (points-base)/(next[0]-base)}%"></div></div>
        <p class="small">До звания «${next[1]}» ещё ${next[0]-points} б.</p>` : ''}
      <p class="small">+1 за подход в диапазоне повторений с тем же или меньшим весом. Сравнение с тем же подходом в прошлый раз и первым сегодня.</p>
      <p class="small">Ещё +1 за отметку техники. Зачёт по плановым подходам после завершения тренировки.</p>
      ${medals.map(([name, text, amount, goal]) => `<div class="medal ${amount>=goal?'earned':''}">
        <span aria-hidden="true">${amount>=goal?'★':'☆'}</span>
        <span><b>${name}</b><small>${text}</small></span>
        <strong>${Math.min(amount,goal)}/${goal}</strong>
      </div>`).join('')}
      <h2>Личный рейтинг</h2>
      <p class="small">В топ попадают тренировки с баллами и хотя бы двумя выполненными плановыми подходами. Пропуски и дополнительные подходы исключены из расчёта процента.</p>
      ${top.map(({session,percent},i) => `<div class="row place"><span>${i+1}. ${session.type} · ${date(session.start)}</span><b>${percent}%</b></div>`).join('') || '<p class="small">Здесь появится первая тренировка с баллами и двумя или более плановыми подходами.</p>'}
    </div>
  </details>`;
}

function finishMessage(before) {
  const after = personalRating();
  const award = after.medals.find(([, , n, goal], i) => n >= goal && before.medals[i][2] < goal);
  const score = after.results.at(-1)?.score || 0;
  if (award) return '★ Новая награда «' + award[0] + '»! +' + score + ' б.';
  if (before.title !== after.title) return '★ Новое звание «' + after.title + '»!';
  return score ? 'Отличная работа! +' + score + ' б. за тренировку' : 'Тренировка сохранена';
}
