const KEY='workout.ab.v1', $=id=>document.getElementById(id), esc=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])), fmt=x=>Number(x).toLocaleString('ru-RU',{maximumFractionDigits:9}), date=x=>new Date(x).toLocaleDateString('ru-RU',{day:'numeric',month:'short',year:'numeric'}), uid=()=>globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2), fresh=()=>({version:1,history:[],active:null,rest:null,config:{leg:'legpress',adapt:true}});let db=fresh(),tab='home',draft={},openTech=new Set(),editTarget=null,selectedStats=null,toastTimeout,storageOK=true,savedSnapshot=null,storedUnreadable=false;
let unsavedChanges=false,lastSetWrite=null,externalRevision=0;
let selectedWorkout=null,currentExercise=null,settingsOpen=false,workoutOpen=false;
const openedSessions=new Set();
const DRAFT_KEY = KEY + '.draft';
const BACKUP_KEY = KEY + '.backup';
let ratingOpen = false;
let returnToSession = false;
let signaledUntil = null;

function stepSize(id) {
  if (['curl','hammer','lateral_db'].includes(id)) return 0.5;
  if (['legpress','hack'].includes(id)) return 5;
  return 2.5;
}

// A draft is disposable. Each row is valid only for the same recorded sets.
function rememberDraft() {
  if (!db.active || unsavedChanges) return;
  const rows = {};
  for (const item of db.active.items) {
    const values = draft[item.id];
    if (values) rows[item.id] = {sets:item.sets, values};
  }
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({session:db.active.id, currentExercise, rows}));
  } catch {
    toast('Черновик доступен только в этой вкладке');
  }
}

function restoreDraft() {
  if (!db.active) return;
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY));
    if (saved?.session !== db.active.id) return;
    if (getItem(saved.currentExercise)) currentExercise = saved.currentExercise;
    for (const item of db.active.items) {
      const row = saved.rows?.[item.id];
      if (!row?.values || !sameValue(row.sets,item.sets)) continue;
      const {weight, reps, clean, changedWeight, changedReps} = row.values;
      if (!['number','string'].includes(typeof weight) || !(reps === '' || typeof reps === 'number')) continue;
      draft[item.id] = {weight, reps, clean:clean===true, changedWeight:changedWeight===true, changedReps:changedReps===true};
    }
  } catch { /* The saved workout is authoritative. */ }
}

function forgetDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch {}
}

function getDraft(item) {
  if (draft[item.id]) return draft[item.id];
  const previous = previousSets(item.id);
  const corresponding = previous[item.sets.length];
  const last = item.sets.at(-1);
  const suggestion = corresponding || last || previous.at(-1);
  const custom = last && last.weight !== previous[item.sets.length-1]?.weight;
  const weight = custom ? last.weight : (suggestion?.weight ?? '');
  const reps = suggestion?.reps ?? EX[item.id].reps[0];
  return draft[item.id] = {weight,reps,clean:false};
}

function updateHint() {
  const hint = $('weightHint');
  if (!hint) return;
  const item = getItem(hint.dataset.id);
  const weight = parseWeight(getDraft(item).weight);
  const limit = limitFor(item.sets, previousSets(item.id, true), item.sets.length);
  if (item.sets.length >= plannedSets(item)) {
    hint.textContent = '';
    return;
  }
  const [low, high] = EX[item.id].reps;
  hint.textContent = weight > limit
    ? 'Для балла за контроль — до ' + fmt(limit) + ' кг и ' + low + '–' + high + ' повторений.'
    : '';
}

function changed(item, field) {
  const values = getDraft(item);
  if (field==='weight') values.changedWeight = true;
  if (field==='reps') values.changedReps = true;
  lastSetWrite = null;
  clearSetError();
  if (field==='weight') updateHint();
  rememberDraft();
}

function step(button) {
  const {id, field, dir} = button.dataset;
  const editing = button.closest('#edit');
  const item = editing ? editTarget : getItem(id);
  if (!item) return;
  const input = button.closest('.stepper').querySelector('input');
  const weight = field==='weight';
  if (input.validity.badInput) {
    input.reportValidity();
    return;
  }
  const base = input.value === '' ? 0 : (weight ? parseWeight(input.value) : Number(input.value));
  if (!Number.isFinite(base) || base < 0 || (!weight && !Number.isInteger(base)) || base > (weight ? 999 : 100)) {
    const message = weight ? 'Проверь вес от 0 до 999 кг.' : 'Проверь число повторений от 1 до 100.';
    if (!editing) return showSetError(field,message);
    input.setCustomValidity(message);
    input.reportValidity();
    return;
  }
  const increment = weight ? stepSize(item.id) : 1;
  const next = Number((base + Number(dir) * increment).toFixed(9));
  const value = Math.max(weight ? 0 : 1, Math.min(weight ? 999 : 100, next));
  input.value = value;
  input.setCustomValidity('');
  if (!editing) {
    getDraft(item)[field] = value;
    changed(item,field);
  }
}

function backupReminder() {
  if (!db.history.length) return '';
  try {
    const latest = Number(localStorage.getItem(BACKUP_KEY)) || Math.min(...db.history.map(s=>Date.parse(s.end)));
    return Date.now() - latest >= 30 * 86400000
      ? '<p class="small backup-note">Пора сохранить копию журнала. Открой «Данные» и скачай JSON.</p>' : '';
  } catch { return ''; }
}

function warn(t){$('warning').innerHTML=`<div class="notice">${esc(t)}</div>`;$('storageStatus').textContent='● Хранилище недоступно';storageOK=false}
function parseWeight(value){
  if(typeof value==='number')return value;
  const text=String(value).trim();
  return /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(text)?Number(text.replace(',','.')):NaN;
}
function validSet(s){return s&&typeof s.weight==='number'&&Number.isFinite(s.weight)&&s.weight>=0&&s.weight<=999&&Number.isInteger(s.reps)&&s.reps>=1&&s.reps<=100}
function validSession(s){return s&&typeof s.id==='string'&&['A','B'].includes(s.type)&&Number.isFinite(Date.parse(s.start))&&(s.end==null||Number.isFinite(Date.parse(s.end)))&&Array.isArray(s.items)&&s.items.length>0&&s.items.length<=20&&s.items.some(item=>!item.extra)&&s.items.every(i=>Object.hasOwn(EX,i.id)&&(i.extra===undefined||typeof i.extra==="boolean")&&Number.isInteger(i.target)&&i.target>=1&&i.target<=10&&Array.isArray(i.sets)&&i.sets.length<=(i.extra?10:30)&&i.sets.every(validSet)&&(i.skipped==null||i.skipped===false||(i.skipped===true&&canSkip(i))))&&new Set(s.items.map(i=>i.id)).size===s.items.length}
function validate(x){if(!x||x.version!==1||!Array.isArray(x.history)||!x.history.every(s=>validSession(s)&&s.end)||(x.active!==null&&!validSession(x.active)))throw Error('Неверный формат журнала');if(new Set(x.history.map(s=>s.id)).size!==x.history.length||x.history.some(s=>s.id===x.active?.id))throw Error('Повторяющиеся тренировки');return {version:1,history:x.history,active:x.active,rest:null,config:{leg:x.config?.leg==='hack'?'hack':'legpress',adapt:x.config?.adapt!==false,...(x.config?.vibrate===false?{vibrate:false}:{})}}}
function readSnapshot(raw){
  if(raw===null)return fresh();
  const parsed=JSON.parse(raw);
  const restored=validate(parsed);
  if(restored.active&&Number.isFinite(parsed.rest?.until)){
    restored.rest={until:parsed.rest.until};
  }
  return restored;
}
function sameValue(a,b){return JSON.stringify(a)===JSON.stringify(b)}
function useSnapshot(raw){
  const previous=db;
  const updated=readSnapshot(raw);
  const oldEdit=editTarget?editItem(editTarget)?.sets[editTarget.index]:null;
  const {rest:oldRest,...oldJournal}=previous;
  const {rest:newRest,...newJournal}=updated;
  db=updated;
  externalRevision++;
  savedSnapshot=raw;
  storedUnreadable=false;
  clearStorageWarning();
  if(sameValue(oldJournal,newJournal)){tick();return;}
  if(previous.active?.id!==db.active?.id){
    currentExercise=null;
    selectedWorkout=null;
    workoutOpen=false;
    draft={};
    returnToSession=false;
    restoreDraft();
    openTech.clear();
  }else if(db.active){
    draft=Object.fromEntries(Object.entries(draft).filter(([id])=>
      sameValue(previous.active.items.find(item=>item.id===id),getItem(id))));
  }
  if($('exercisePicker').open)$('exercisePicker').close();
  if($('edit').open&&(editTarget.append||!sameValue(oldEdit,editItem(editTarget)?.sets[editTarget.index]))){
    $('edit').close();
    toast('Подход изменился в другой вкладке. Открой его снова.');
  }
  render();
}
function clearStorageWarning(){
  if(storageOK)return;
  storageOK=true;
  $('warning').innerHTML='';
  $('storageStatus').textContent='● На устройстве';
}
function showWriteError(){
  const message='Не удалось записать журнал в хранилище. Экспортируй резервную копию.';
  warn(message);
  toast(message);
}
function checkSnapshot(){
  const latest=localStorage.getItem(KEY);
  if(latest===savedSnapshot)return true;
  if(unsavedChanges){
    warn('В другой вкладке есть изменения. Сохрани резервную копию этой вкладки перед перезагрузкой.');
  }else{
    useSnapshot(latest);
    toast('Журнал изменился в другой вкладке. Повтори действие.');
  }
  return false;
}
function persist(replaceUnreadable=false){
  try{
    if(!checkSnapshot())return false;
    if(storedUnreadable&&!replaceUnreadable)throw Error('Unreadable journal');
    const snapshot=JSON.stringify(db);
    localStorage.setItem(KEY,snapshot);
    savedSnapshot=snapshot;
    storedUnreadable=false;
    unsavedChanges=false;
    clearStorageWarning();
    return true;
  }catch(error){
    unsavedChanges=true;
    showWriteError();
    return false;
  }
}
function writeJournal(action){
  const revision=externalRevision;
  function write(){
    if(revision!==externalRevision){
      toast('Журнал изменился в другой вкладке. Повтори действие.');
      return;
    }
    try{if(!checkSnapshot())return;}
    catch(error){/* Saving will report storage errors and keep the journal in memory. */}
    action();
  }
  if(!navigator.locks){write();return;}
  navigator.locks.request('training-diary:'+KEY,write).catch(error=>{
    console.error(error);
    showWriteError();
  });
}
window.addEventListener('storage',event=>{
  if(event.key!==KEY&&event.key!==null)return;
  try{
    const latest=localStorage.getItem(KEY);
    if(latest===savedSnapshot)return;
    if(unsavedChanges){
      warn('В другой вкладке есть изменения. Сохрани резервную копию этой вкладки перед перезагрузкой.');
      return;
    }
    useSnapshot(latest);
  }catch(error){
    warn('Не удалось прочитать изменения журнала. Экспортируй резервную копию.');
  }
});
try{
  savedSnapshot=localStorage.getItem(KEY);
  try{
    db=readSnapshot(savedSnapshot);
  }catch(error){
    storedUnreadable=true;
    throw error;
  }
  if(savedSnapshot===null)writeJournal(()=>persist());
}catch(error){
  warn('Не удалось открыть локальный журнал. Его можно восстановить в разделе «История».');
}
function toast(t){$('toast').textContent=t;$('toast').hidden=false;clearTimeout(toastTimeout);toastTimeout=setTimeout(()=>$('toast').hidden=true,2200)}
function count(session) {
  return session.items.reduce((sum,item) => sum + item.sets.length, 0);
}
function total(session) {
  return session.items.reduce((sum,item) => sum + effectiveTarget(item), 0);
}
function completed(session) {
  return session.items.reduce((sum,item) => sum + Math.min(item.sets.length, effectiveTarget(item)), 0);
}

function openWorkout(){
  workoutOpen=true;
  tab='home';
  render();
  rememberDraft();
  document.querySelector('main').scrollTo(0,0);
  $('workout-title').focus({preventScroll:true});
}
function start(type){
  if(!Object.hasOwn(PROGRAM,type))return;
  const active=db.active;
  if(active?.type===type){openWorkout();return;}
  if(active){
    const warning=count(active)?' Записанные подходы тренировки '+active.type+' будут удалены.':'';
    if(!confirm('Отменить тренировку '+active.type+' и начать '+type+'?'+warning))return;
  }
  const ids=PROGRAM[type].map(id=>id==='legpress'?db.config.leg:id);
  const session={
    id:uid(),type,start:new Date().toISOString(),end:null,
    items:ids.map(id=>({id,target:db.config.adapt?2:EX[id].sets,sets:[]}))
  };
  db.active=session;
  db.rest=null;
  currentExercise=null;
  selectedWorkout=null;
  draft={};
  openTech.clear();
  persist();
  if(db.active?.id===session.id)openWorkout();
  else render();
}
function finish(){
  const session=db.active;
  if(!session)return;
  const before=personalRating();
  const recorded=count(session)>0;
  if(!recorded){
    if(!confirm('Нет записанных подходов. Отменить тренировку?'))return;
  }else{
    if(completed(session)<total(session)&&!confirm('Не все подходы выполнены. Сохранить тренировку как есть?'))return;
    session.items=session.items.filter(item=>!item.extra||item.sets.length);
    for(const item of session.items){
      if(item.extra)item.target=item.sets.length;
    }
    session.end=new Date().toISOString();
    db.history.push(session);
  }
  db.active=null;
  db.rest=null;
  workoutOpen=false;
  returnToSession=false;
  currentExercise=null;
  selectedWorkout=null;
  const saved=persist();
  if(saved)forgetDraft();
  draft={};
  openTech.clear();
  render();
  document.querySelector('main').scrollTo(0,0);
  document.querySelector('[data-act=start]')?.focus({preventScroll:true});
  if(saved)toast(recorded?finishMessage(before):'Тренировка отменена');
}

function controls(id,field,d,unit){
  const isWeight=field==='weight';
  const label=isWeight?'Вес':'Повторения';
  const object=label.toLowerCase();
  return `<div class="control">
    <label class="small" for="${id}-${field}">${label}${isWeight?`<span class="unit">${esc(unit)}</span>`:''}</label>
    <div class="stepper">
      <button aria-label="Уменьшить ${object}" data-act="step" data-id="${id}" data-field="${field}" data-dir="-1">−</button>
      <input id="${id}-${field}" name="${field}" aria-describedby="set-error" autocomplete="off" data-id="${id}" data-field="${field}" type="${isWeight?'text':'number'}" inputmode="${isWeight?'decimal':'numeric'}" placeholder="—" value="${esc(d[field])}">
      <button aria-label="Увеличить ${object}" data-act="step" data-id="${id}" data-field="${field}" data-dir="1">+</button>
    </div>
  </div>`;
}
function techniquePhases(id){
  const entry=EX[id], guide=TECH_GUIDES[id];
  const steps=[[guide.startLabel||'Начало',guide.start],[guide.endLabel||'Конец',guide.end]];
  const label=guide.size?(guide.from||'Иллюстрации фаз движения.'):'Подсказки для двух фаз. Фото этой модели пока нет.';
  const html=guide.size?`<div class="tech-frames">${steps.map(([phase,advice],index)=>`
    <figure class="tech-frame">
      <button data-act="view-tech" data-id="${id}" data-frame="${index}" aria-label="Увеличить: ${esc(phase)}">
        <img width="${guide.size[0]}" height="${guide.size[1]}" loading="lazy" src="${entry.photos[index]}" alt="${esc(advice)}">
      </button>
      <figcaption><strong>${esc(phase)}</strong>${esc(advice)}</figcaption>
    </figure>`).join('')}</div>`:`<div class="tech-phases">${steps.map(([phase,advice])=>`<div class="tech-phase"><strong>${esc(phase)}</strong>${esc(advice)}</div>`).join('')}</div>`;
  const legacy=!guide.size&&id!=='lateral_machine'&&entry.photos.length?`<details class="tech-references">
    <summary>Кадры из обучающего видео</summary>
    <p class="small">На видео может быть другой тренажёр или рукоятка.</p>
    <div class="photos">${entry.photos.map(source=>`<img loading="lazy" src="${source}" alt="Пример из видео: ${esc(entry.name)}">`).join('')}</div>
  </details>`:'';
  return `${html}<p class="small">${esc(label)}</p>${legacy}`;
}
function tech(id){
  const e=EX[id];
  return `<details class="tech" data-tech="${id}" ${openTech.has(id)?'open':''}>
    <summary>Техника и фото</summary>
    <p class="small">${esc(e.muscle)}</p>
    ${techniquePhases(id)}
    <ol>${e.steps.map(step=>`<li>${esc(step)}</li>`).join('')}</ol>
    <div class="cue"><b>Что ощущать</b>${esc(e.feel)}</div>
    <div class="cue warn"><b>Ошибки / сигналы остановиться</b>${esc(e.errors)}</div>
    <details class="tech-references">
      <summary>Источники техники</summary>
      <ul>${TECH_GUIDES[id].links.map(([label,url])=>`<li><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a></li>`).join('')}</ul>
    </details>
  </details>`;
}
function viewTechnique(id,index){
  const entry=EX[id], guide=TECH_GUIDES[id];
  if(!guide?.size||!entry.photos[index])return;
  const phase=index===0?(guide.startLabel||'Начало'):(guide.endLabel||'Конец');
  const advice=index===0?guide.start:guide.end;
  $('techViewTitle').textContent=phase+' · '+entry.name;
  const image=$('techViewImage');
  image.src=entry.photos[index];
  image.alt=advice;
  $('techViewCaption').textContent=advice;
  $('techViewer').showModal();
}

function extraExerciseButton(session) {
  const available = Object.keys(EX).some(id => !session.items.some(item => item.id === id));
  if (!available) return '';
  const source = session === db.active ? '' : ` data-session="${esc(session.id)}"`;
  return `<button class="add-exercise" data-act="add-exercise" aria-haspopup="dialog"${source}>
    <span aria-hidden="true">＋</span> Добавить упражнение
  </button>`;
}

function openExercisePicker(button) {
  const historical = button.dataset.session !== undefined;
  const session = historical ? db.history.find(entry => entry.id === button.dataset.session) : db.active;
  if (!session) return;
  const list = $('exerciseOptions');
  list.replaceChildren();
  for (const [id, exercise] of Object.entries(EX)) {
    if (session.items.some(item => item.id === id)) continue;
    const choice = document.createElement('button');
    choice.type = 'button';
    choice.textContent = exercise.name;
    choice.dataset.id = id;
    choice.onclick = () => {
      $('exercisePicker').close();
      if (historical) {
        appendHistorySet(session.id, id);
      } else {
        writeJournal(() => {
          if (db.active !== session || getItem(id)) return;
          session.items.push({id, extra:true, target:1, sets:[]});
          lastSetWrite = null;
          currentExercise = id;
          persist();
          render();
          rememberDraft();
          focusExercise();
        });
      }
    };
    list.append(choice);
  }
  $('pickerContext').textContent = 'Тренировка ' + session.type + ' · ' + date(session.start);
  $('exercisePicker').showModal();
}

function removeEmptyExtra(item) {
  if (!item?.extra || item.sets.length) return;
  db.active.items = db.active.items.filter(row => row !== item);
  delete draft[item.id];
  lastSetWrite = null;
  currentExercise = null;
  persist();
  render();
  rememberDraft();
  focusExercise();
}

function appendHistorySet(sessionId, id) {
  const session = db.history.find(entry => entry.id === sessionId);
  if (!session || !Object.hasOwn(EX,id)) return;
  const item = session.items.find(row => row.id === id);
  if (item && (!item.extra || item.sets.length >= 10)) return;
  const index = item?.sets.length || 0;
  const last = item?.sets.at(-1);
  const target = {sessionId, history:true, id, index, append:true};
  showEditor(target, {weight:last?.weight ?? '', reps:last?.reps ?? EX[id].reps[0]});
}
function canSkip(item) {
  return !item.extra && item.sets.length < item.target;
}

function skipButton(item, sessionId) {
  if (!canSkip(item)) return '';
  const history = sessionId !== undefined;
  const source = history ? ` data-session="${esc(sessionId)}"` : '';
  let label = history ? 'Отметить пропуск' : 'Пропустить';
  if (item.sets.length) label = 'Пропустить остаток';
  if (item.skipped) label = 'Отменить пропуск';
  return `<button class="skip-action" data-act="skip" data-id="${item.id}"${source}
    aria-label="${label} · ${esc(EX[item.id].name)}">${label}</button>`;
}

function tally(item) {
  if (item.skipped) {
    const status = item.sets.length ? item.sets.length + '/' + item.target + ' · пропуск' : 'Пропущено';
    return `<span class="exercise-tally skipped">${status}</span>`;
  }
  return `<span class="exercise-tally" aria-label="${item.sets.length} из ${item.target} подходов">${item.sets.length}/${item.target}${needsSet(item)?'':' ✓'}</span>`;
}

function toggleSkip(button) {
  if (!button.isConnected) return;
  const {id, session:sessionId} = button.dataset;
  const history = sessionId !== undefined;
  const session = history ? db.history.find(entry => entry.id === sessionId) : db.active;
  const item = session?.items.find(row => row.id === id);
  if (!item || !canSkip(item)) return;
  if (item.skipped) delete item.skipped;
  else item.skipped = true;

  if (history) {
    openedSessions.add(sessionId);
  } else {
    lastSetWrite = null;
    const next = item.skipped && nextExercise(session,item);
    currentExercise = next?.id || item.id;
  }
  const saved = persist();
  render();
  if (history) {
    const trigger = [...$('app').querySelectorAll('[data-act=skip]')].find(el =>
      el.dataset.session === sessionId && el.dataset.id === id);
    trigger?.focus({preventScroll:true});
  } else {
    rememberDraft();
    focusExercise();
  }
  if (saved) {
    const message = item.skipped ? (item.sets.length ? 'Остаток пропущен' : 'Пропущено') : 'Пропуск отменён';
    toast(message + ' · ' + EX[id].name);
  }
}
function needsSet(item){return !item.skipped && item.sets.length < item.target}
function nextExercise(session,item){
  const index=session.items.indexOf(item)+1;
  return session.items.slice(index).find(needsSet)||session.items.slice(0,index).find(needsSet);
}
function exercise(item,session){
  const {id,sets,target}=item;
  const ex=EX[id];
  const index=session.items.indexOf(item)+1;
  const previous=previousSets(id);
  const pending=needsSet(item);
  const values=pending?getDraft(item):null;
  return `<section class="exercise" id="ex-${id}" aria-labelledby="exercise-title">
    <div class="exercise-top">
      <p class="exercise-position">${item.extra?'Дополнительно':`Упражнение ${index} из ${session.items.filter(row=>!row.extra).length}`} · ${sets.length}/${target}</p>
      ${skipButton(item)}
    </div>
    <h2 id="exercise-title" tabindex="-1">${esc(ex.name)}</h2>
    <p class="exercise-meta">${item.extra?'':target+' × '}${ex.reps.join('–')} · отдых ${ex.rest} с</p>
    ${previous.length?`<p class="exercise-meta previous">В прошлый раз ${previous.map((set,i)=>
      `<span class="${i===sets.length?'corresponding':''}">${fmt(set.weight)} × ${set.reps}</span>`).join('')}</p>`:''}
    ${sets.length?`<div class="sets"><span class="small">Записано</span>${sets.map((set,index)=>setButton(id,set,index)).join('')}</div>`:''}
    ${item.skipped?`<p class="skip-note">${sets.length?'Оставшиеся подходы пропущены':'Упражнение пропущено'}</p>`:pending?`${controls(id,'weight',values,ex.unit)}${controls(id,'reps',values,ex.unit)}
      <p class="small weight-hint" id="weightHint" data-id="${id}" role="status"></p>
      <label class="checkboxline technique-check"><input id="clean" type="checkbox" data-id="${id}" ${values.clean?'checked':''}>Техника под контролем</label>
      <p id="set-error" class="field-error" role="alert"></p>
      <button class="primary" data-act="save" data-id="${id}">Записать подход ${sets.length+1}</button>`:
      (target<10?`<button class="ghost" data-act="more" data-id="${id}">Добавить подход</button>`:'')}
    ${item.extra&&!sets.length?`<button class="extra-action" data-act="remove-extra" data-id="${id}">Убрать упражнение</button>`:''}
    ${tech(id)}
  </section>`;
}
function workout(session){
  const item=session.items.find(i=>i.id===currentExercise)||session.items.find(needsSet)||session.items.at(-1);
  const progress=completed(session);
  const goal=total(session);
  const allDone=goal>0&&progress===goal&&!session.items.some(needsSet);
  return `<div class="session-head">
    <div class="row"><h1 id="workout-title" tabindex="-1">Тренировка ${session.type}</h1><div class="session-count">${progress} / ${goal} <span>подходов</span></div></div>
    <div class="progress" role="progressbar" aria-label="Запланированные подходы" aria-valuenow="${progress}" aria-valuemax="${goal || 1}"><div style="width:${goal?progress/goal*100:0}%"></div></div>
  </div>
  <div id="exercise-panel">${exercise(item,session)}</div>
  ${allDone?'<button class="primary finish" data-act="finish">Завершить тренировку</button>':''}
  <section class="exercise-list" aria-labelledby="exercise-list-title">
    <h2 id="exercise-list-title">Все упражнения</h2>
    <ol>${session.items.map((exercise,i)=>`<li><button class="exercise-choice" data-act="choose-exercise" data-id="${exercise.id}" data-exercise-choice aria-controls="exercise-panel" aria-pressed="${item===exercise}">
      <span class="exercise-index" aria-hidden="true">${exercise.extra?'＋':String(i+1).padStart(2,'0')}</span>
      <span>${esc(EX[exercise.id].name)}</span>${tally(exercise)}
    </button></li>`).join('')}</ol>
    ${extraExerciseButton(session)}
  </section>
  ${allDone?'':'<button class="ghost finish" data-act="finish">Завершить тренировку</button>'}`;
}
function home(){
  if(db.active&&workoutOpen)return workout(db.active);
  const latest=db.history.reduce((recent,entry)=>!recent||Date.parse(entry.end)>Date.parse(recent.end)?entry:recent,null);
  const next=latest?.type==='A'?'B':'A';
  const type=selectedWorkout||db.active?.type||next;
  const resume=db.active?.type===type;
  const exerciseIds=PROGRAM[type];
  const planned=db.config.adapt?exerciseIds.length*2:exerciseIds.reduce((sum,id)=>sum+EX[id==='legpress'?db.config.leg:id].sets,0);
  return `<section class="launch">
    <div class="row">
      <span class="launch-label">Программа A/B</span>
      <div class="workout-pick" role="group" aria-label="Выбор тренировки">${['A','B'].map(code=>`<button data-act="pick-workout" data-type="${code}" aria-label="Тренировка ${code}" aria-pressed="${code===type}">${code}</button>`).join('')}</div>
    </div>
    <h1>Тренировка ${type}</h1>
    <p class="small">${resume?`${completed(db.active)} из ${total(db.active)} подходов · в процессе`:`${exerciseIds.length} упражнений · ${planned} подходов${db.config.adapt?' · адаптация':''}`}</p>
    <button class="primary" data-act="start" data-type="${type}">${resume?'Продолжить':'Начать'} тренировку ${type}</button>
    ${db.active&&!resume?`<p class="small tight">Тренировка ${db.active.type} ещё не завершена.</p>`:''}
  </section>
  ${latest?`<section class="home-last"><h2>Последняя тренировка</h2><p class="small">${latest.type} · ${date(latest.start)} · ${count(latest)} подходов</p></section>`:''}
  <details class="home-details" id="program-settings" ${settingsOpen?'open':''}>
    <summary>Настройки программы</summary>
    <div>
      <label class="small" for="leg">Ноги в тренировке A</label>
      <select id="leg"><option value="legpress" ${db.config.leg==='legpress'?'selected':''}>Жим ногами</option><option value="hack" ${db.config.leg==='hack'?'selected':''}>Гакк-приседания</option></select>
      <label class="checkboxline"><input type="checkbox" id="adapt" ${db.config.adapt?'checked':''}> Адаптация: 2 рабочих подхода на упражнение</label>
      ${navigator.vibrate?`<label class="checkboxline"><input type="checkbox" id="vibrate" ${db.config.vibrate!==false?'checked':''}>Вибрация в конце отдыха</label>`:''}
      <p class="small tight">Записывай рабочие подходы. Разминку можно пропустить в журнале.</p>
    </div>
  </details>
  <details class="home-details"><summary>Справочник техники</summary><div>${Object.keys(EX).map(id=>`<div class="histline"><b>${esc(EX[id].name)}</b>${tech(id)}</div>`).join('')}</div></details>`;
}
function setButton(id,set,index,sessionId=null){
  const source=sessionId===null?'':` data-session="${esc(sessionId)}"`;
  const value=`${fmt(set.weight)} × ${set.reps}`;
  return `<button class="set${set.clean===true?' clean':''}" aria-label="Изменить подход ${index+1}, ${esc(EX[id].name)}: ${value}${set.clean===true?', техника под контролем':''}" data-act="edit" data-id="${id}" data-index="${index}"${source}>${value}</button>`;
}
function recentSessions(){
  return db.history.slice().reverse().sort((a,b)=>Date.parse(b.end)-Date.parse(a.end));
}
function historyEntry(session){
  return `<details class="history-entry" data-session="${esc(session.id)}" ${openedSessions.has(session.id)?'open':''}>
    <summary>
      <span class="history-type" aria-label="Тренировка ${session.type}">${session.type}</span>
      <time datetime="${esc(session.start)}">${date(session.start)}</time>
      <span class="history-count" aria-label="${completed(session)} из ${total(session)} подходов">${completed(session)}/${total(session)}</span>
    </summary>
    <div class="history-workout">
      <time class="small" datetime="${esc(session.start)}">${new Date(session.start).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})}</time>
      ${session.items.map(item=>`<section class="history-exercise">
        <div class="row"><h2>${item.extra?'＋ ':''}${esc(EX[item.id].name)}</h2><span class="small">${esc(EX[item.id].unit)}</span></div>
        ${item.sets.length?`<div class="sets">${item.sets.map((set,index)=>setButton(item.id,set,index,session.id)).join('')}
          ${item.extra&&item.sets.length<10?`<button class="set add-set" data-act="append-history" data-id="${item.id}" data-session="${esc(session.id)}" aria-label="Добавить подход · ${esc(EX[item.id].name)}">＋</button>`:''}
        </div>`:
          (item.extra?'<p class="small tight">Нет записанных подходов</p>':'')}
        ${canSkip(item)?`<div class="history-skip">
          <span class="small">${item.skipped?(item.sets.length?'Остаток пропущен':'Пропущено'):`${item.sets.length} из ${item.target}`}</span>
          ${skipButton(item,session.id)}
        </div>`:''}
      </section>`).join('')}
      ${extraExerciseButton(session)}
      <button class="ghost danger history-delete" data-act="deleteSession" data-id="${esc(session.id)}">Удалить тренировку</button>
    </div>
  </details>`;
}
function history(){
  const sessions=recentSessions();
  return `<div class="screen-heading row">
    <h1>История</h1>
    <button class="ghost" data-act="open-data" aria-haspopup="dialog">Данные</button>
  </div>
  ${backupReminder()}
  ${sessions.length?`<div class="history-list">${sessions.map(historyEntry).join('')}</div>`:
    '<p class="empty">Здесь появятся завершённые тренировки.</p>'}`;
}
function bestSet(sets){
  return sets.reduce((best,set)=>
    set.weight>best.weight||(set.weight===best.weight&&set.reps>best.reps)?set:best);
}
function progressChart(points){
  if(points.length<2)return '';
  const low=Math.min(...points.map(point=>point.weight));
  const high=Math.max(...points.map(point=>point.weight));
  const span=Math.max(1,high-low);
  const xy=points.map((point,index)=>[48+index*268/(points.length-1),138-(point.weight-low)/span*103]);
  const start=date(points[0].start),end=date(points.at(-1).start);
  return `<section class="progress-chart">
    <h2>Динамика</h2>
    <svg class="chart" viewBox="0 0 350 172" role="img" aria-label="Максимальный записанный вес по тренировкам">
      ${[0,1,2,3].map(index=>`<line x1="48" y1="${35+index*103/3}" x2="316" y2="${35+index*103/3}" stroke="var(--line)"/>
      <text x="40" y="${39+index*103/3}" fill="var(--muted)" font-size="10" text-anchor="end">${fmt(low+span*(1-index/3))}</text>`).join('')}
      <polyline points="${xy.map(point=>point.join(',')).join(' ')}" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linejoin="round"/>
      ${xy.map(([x,y],index)=>`<circle cx="${x}" cy="${y}" r="4" fill="var(--accent)"><title>${date(points[index].start)}: ${fmt(points[index].weight)} × ${points[index].reps}</title></circle>`).join('')}
      <text x="48" y="160" font-size="10" fill="var(--muted)">${start}</text>
      ${start===end?'':`<text x="316" y="160" text-anchor="end" font-size="10" fill="var(--muted)">${end}</text>`}
    </svg>
    ${points.length>2?`<details class="progress-records">
      <summary>Записи на графике</summary>
      ${points.slice().reverse().map(point=>`<div class="histline row"><span>${date(point.start)} · ${point.type}</span><b>${fmt(point.weight)} × ${point.reps}</b></div>`).join('')}
    </details>`:''}
  </section>`;
}
function stats(){
  const sessions=recentSessions();
  const firstWithSets=sessions.find(session=>session.items.some(item=>item.sets.length));
  const id=selectedStats||firstWithSets?.items.find(item=>item.sets.length).id||'chest';
  const points=sessions.flatMap(session=>{
    const sets=session.items.find(item=>item.id===id)?.sets;
    return sets?.length?[{start:session.start,type:session.type,...bestSet(sets)}]:[];
  });
  return `<div class="screen-heading"><h1>Прогресс</h1></div>
    ${ratingPanel()}
    <label class="small stats-label" for="statsEx">Упражнение</label>
    <select id="statsEx">${Object.entries(EX).map(([idOption,exercise])=>`<option value="${idOption}" ${idOption===id?'selected':''}>${esc(exercise.name)}</option>`).join('')}</select>
    ${points.length?`<section class="latest-results" aria-label="Последние результаты">
      <p class="small">Максимальный вес за тренировку · ${esc(EX[id].unit)}</p>
      ${points.slice(0,2).map((point,index)=>`<div class="latest-result">
        <div><h2>${index===0?'Последний':'Предыдущий'}</h2><p class="small">${date(point.start)} · ${point.type}</p></div>
        <strong class="result-figure" aria-label="${fmt(point.weight)} ${esc(EX[id].unit)}, ${point.reps} повторений">${fmt(point.weight)} × ${point.reps}</strong>
      </div>`).join('')}
    </section>
    ${progressChart(points.slice(0,12).reverse())}`:'<p class="empty">Нет записей по этому упражнению.</p>'}
    ${sessions.length?`<div class="progress-total small">Тренировок <b>${sessions.length}</b><span aria-hidden="true">·</span>Подходов <b>${sessions.reduce((sum,session)=>sum+count(session),0)}</b></div>`:''}`;
}
function render(){
  document.querySelectorAll('[data-tab]').forEach(button=>{
    const selected=button.dataset.tab===tab;
    button.classList.toggle('active',selected);
    if(selected)button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  });
  $('app').innerHTML=tab==='home'?home():tab==='history'?history():stats();
  updateHint();
  $('rating')?.addEventListener('toggle',event=>{ratingOpen=event.currentTarget.open;});
  document.querySelectorAll('[data-tech]').forEach(details=>details.addEventListener('toggle',()=>{
    if(details.open)openTech.add(details.dataset.tech);
    else openTech.delete(details.dataset.tech);
  }));
  document.querySelectorAll('.history-entry').forEach(entry=>entry.addEventListener('toggle',()=>{
    if(entry.open)openedSessions.add(entry.dataset.session);
    else openedSessions.delete(entry.dataset.session);
  }));
  $('program-settings')?.addEventListener('toggle',event=>{settingsOpen=event.currentTarget.open;});
  tick();
}
function focusExercise(){
  const title=$('exercise-title');
  title.focus({preventScroll:true});
  document.querySelector('.exercise-top').scrollIntoView({block:'nearest'});
}
function tick(){
  const timer=$('timer');
  timer.hidden=!db.rest;
  if(timer.hidden)return;
  const seconds=Math.max(0,Math.ceil((db.rest.until-Date.now())/1000));
  if(seconds>0)signaledUntil=null;
  if(!seconds && signaledUntil!==db.rest.until){
    signaledUntil=db.rest.until;
    if(db.config.vibrate!==false && Date.now()-db.rest.until<3000 && !document.hidden){
      navigator.vibrate?.([140,90,140]);
    }
  }
  const minutes=String(Math.floor(seconds/60)).padStart(2,'0');
  $('restTime').textContent=minutes+':'+String(seconds%60).padStart(2,'0');
  const label=seconds?'Отдых':'Отдых окончен';
  if($('timerLabel').textContent!==label){
    $('timerLabel').textContent=label;
    const stop=timer.querySelector('[data-act=stoprest]');
    stop.textContent=seconds?'Стоп':'Закрыть';
    stop.setAttribute('aria-label',seconds?'Стоп: пропустить отдых':'Закрыть таймер отдыха');
  }
}
function download(name,text,type){let u=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000)}
function csv(){let a=[['Дата','Тренировка','ID упражнения','Упражнение','Подход','Вес','Единица','Повторения','Статус','Техника под контролем']];for(let s of [...db.history,...(db.active?[db.active]:[])])for(let i of s.items)i.sets.forEach((v,j)=>a.push([s.start,s.type,i.id,EX[i.id].name,j+1,v.weight,EX[i.id].unit,v.reps,s.end?'завершена':'в процессе',v.clean===true?'да':'']));download('training-log.csv','\ufeff'+a.map(r=>r.map(x=>'"'+String(x).replace(/"/g,'""')+'"').join(';')).join('\r\n'),'text/csv;charset=utf-8')}
function getItem(id){return db.active?.items.find(i=>i.id===id)}
function clearSetError(){
  const error=$('set-error');
  if(error)error.textContent='';
  $('exercise-panel')?.querySelector('[aria-invalid=true]')?.removeAttribute('aria-invalid');
}
function showSetError(field,message){
  clearSetError();
  $('set-error').textContent=message;
  const input=$('exercise-panel').querySelector('input[data-field="'+field+'"]');
  input.setAttribute('aria-invalid','true');
  input.focus();
}
document.addEventListener('input',event=>{
  const input=event.target;
  const item=input.matches('input[data-field]')&&getItem(input.dataset.id);
  if(!item)return;
  const field=input.dataset.field;
  getDraft(item)[field]=field==='weight'?input.value:(input.value===''?'':Number(input.value));
  changed(item,field);

});
document.addEventListener('change',event=>{
  const input=event.target;
  if(input.id==='clean'){
    const item=getItem(input.dataset.id);
    if(item){getDraft(item).clean=input.checked;changed(item,'clean');}
    return;
  }
  if(input.id==='vibrate'){
    const enabled=input.checked;
    writeJournal(()=>{db.config.vibrate=enabled;persist();});
    return;
  }
  if(input.id==='statsEx'){
    selectedStats=input.value;
    render();
    $('statsEx').focus({preventScroll:true});
  }
  if(input.id==='leg'){
    const value=input.value;
    writeJournal(()=>{db.config.leg=value;persist();});
  }
  if(input.id==='adapt'){
    const checked=input.checked;
    writeJournal(()=>{
      db.config.adapt=checked;
      persist();
      render();
      $('adapt')?.focus({preventScroll:true});
    });
  }
});
const writeActions=new Set(['start','finish','save','more','addrest','stoprest','deleteSession','remove-extra','skip']);
document.addEventListener('keydown',event=>{
  if(event.repeat&&event.key==='Enter'&&event.target.closest('[data-act=save]'))event.preventDefault();
});
document.addEventListener('click',event=>{
  const button=event.target.closest('button');
  if(!button)return;
  if(button.dataset.tab){
    const nextTab=button.dataset.tab;
    if(tab==='home')returnToSession=workoutOpen&&nextTab!=='home';
    workoutOpen=nextTab==='home'&&returnToSession&&Boolean(db.active);
    tab=nextTab;

    render();
    document.querySelector('main').scrollTo(0,0);
    return;
  }
  const action=button.dataset.act;
  if(!action||(action==='save'&&event.detail>1))return;
  if(writeActions.has(action))writeJournal(()=>handleAction(button));
  else handleAction(button);
});
function handleAction(button){
  const {act,id,type,field,dir}=button.dataset;
  const item=getItem(id);
  switch(act){
    case 'skip':toggleSkip(button);break;
    case 'add-exercise':openExercisePicker(button);break;
    case 'append-history':appendHistorySet(button.dataset.session,id);break;
    case 'remove-extra':removeEmptyExtra(item);break;
    case 'start':start(type);break;
    case 'finish':finish();break;
    case 'pick-workout':
      selectedWorkout=type;
      render();
      document.querySelector('[data-act=pick-workout][aria-pressed=true]').focus();
      break;
    case 'choose-exercise':
      if(item){lastSetWrite=null;currentExercise=id;render();rememberDraft();focusExercise();}
      break;
    case 'edit-step':
    case 'step':step(button);break;

    case 'save':{
      if(!button.isConnected||!item||!needsSet(item))return;
      const time=performance.now();
      if(lastSetWrite?.session===db.active.id&&time-lastSetWrite.time<420)return;
      const values=getDraft(item);
      const set={weight:parseWeight(values.weight),reps:values.reps};
      if(!Number.isFinite(set.weight)||set.weight<0||set.weight>999){
        showSetError('weight','Введи вес от 0 до 999 кг.');
        return;
      }
      if(!Number.isInteger(set.reps)||set.reps<1||set.reps>100){
        showSetError('reps','Введи целое число повторений от 1 до 100.');
        return;
      }
      lastSetWrite={session:db.active.id,time};
      if(values.clean)set.clean=true;
      delete draft[id];
      item.sets.push(set);
      db.rest={until:Date.now()+EX[id].rest*1000};
      const saved=persist();
      const next=saved&&!item.extra&&!needsSet(item)?nextExercise(db.active,item):null;
      if(next)currentExercise=next.id;
      if(!currentExercise)currentExercise=id;
      render();
      if(saved){
        rememberDraft();
        const praise=encouragement(item);
        if(praise)toast(praise);
      }
      if(next)focusExercise();
      else if(saved){
        let action='finish';
        if(needsSet(item))action='save';
        else if(item.extra&&item.target<10)action='more';
        document.querySelector('[data-act='+action+']')?.focus();
      }
      if(saved)$('announcement').textContent='Записано подходов: '+count(db.active)+'.';
      break;
    }
    case 'more':
      if(item&&!item.skipped&&item.target<10){
        lastSetWrite=null;
        if(!item.extra)item.planned??=item.target;
        item.target++;
        persist();
        render();
        rememberDraft();
        focusExercise();
      }
      break;
    case 'edit':openEditor(button);break;
    case 'view-tech':viewTechnique(id,Number(button.dataset.frame));break;
    case 'open-data':$('historyData').showModal();break;
    case 'addrest':
      if(db.rest){db.rest.until=Math.max(Date.now(),db.rest.until)+30000;persist();tick();}
      break;
    case 'stoprest':
      db.rest=null;
      persist();
      tick();
      if(workoutOpen)focusExercise();
      else document.querySelector('[aria-current=page]')?.focus({preventScroll:true});
      break;
    case 'backup':
      download('training-backup-'+new Date().toISOString().slice(0,10)+'.json',JSON.stringify({...db,rest:null},null,2),'application/json');
      try{localStorage.setItem(BACKUP_KEY,String(Date.now()));}catch{}
      document.querySelector('.backup-note')?.remove();
      break;
    case 'csv':csv();break;
    case 'import':$('historyData').close();$('import').click();break;
    case 'deleteSession':
      if(confirm('Удалить эту тренировку из истории?')){
        db.history=db.history.filter(session=>session.id!==id);
        openedSessions.delete(id);
        persist();
        render();
        document.querySelector('[data-act=open-data]')?.focus({preventScroll:true});
      }
      break;
  }
}
function editItem(target){
  if(!target)return null;
  const session=target.history?db.history.find(entry=>entry.id===target.sessionId):db.active;
  return session&&session.id===target.sessionId?session.items.find(item=>item.id===target.id):null;
}
function openEditor(button){
  const {id,index,session}=button.dataset;
  const historical=session!==undefined;
  const target={id,index:Number(index),history:historical,sessionId:historical?session:db.active?.id};
  const set=editItem(target)?.sets[target.index];
  if(!set)return;
  showEditor(target,set);
}
function showEditor(target,set){
  const {id,history:historical,sessionId}=target;
  if(historical)openedSessions.add(sessionId);
  $('editTitle').textContent=target.append?'Добавить подход':'Изменить подход';
  editTarget=target;
  $('editContext').textContent=EX[id].name+' · подход '+(target.index+1);
  $('editWeightLabel').textContent='Вес · '+EX[id].unit;
  const fields=$('editForm').elements;
  fields.weight.setCustomValidity('');
  fields.weight.value=set.weight;
  fields.reps.value=set.reps;
  fields.clean.checked=set.clean===true;
  fields.reps.setCustomValidity('');
  $('editDelete').hidden=target.append||Boolean(historical&&!editItem(target)?.extra);
  $('edit').showModal();
}
$('editCancel').onclick=()=>$('edit').close();
$('editForm').elements.weight.oninput=event=>event.currentTarget.setCustomValidity('');
$('editForm').elements.reps.oninput=event=>event.currentTarget.setCustomValidity('');
$('editForm').onsubmit=event=>{
  event.preventDefault();
  const target=editTarget;
  const fields=event.currentTarget.elements;
  writeJournal(()=>saveEditor(target,fields));
};
function saveEditor(target,fields){
  if(!$('edit').open||editTarget!==target)return;
  let item=editItem(target);
  if(!target.append&&!item?.sets[target.index])return;
  const set={weight:parseWeight(fields.weight.value),reps:Number(fields.reps.value)};
  if(fields.clean.checked)set.clean=true;
  if(!validSet(set)){
    fields.weight.setCustomValidity('Введи вес от 0 до 999 кг');
    fields.weight.reportValidity();
    return;
  }
  if(target.append){
    const session=db.history.find(entry=>entry.id===target.sessionId);
    if(!session || target.index>=10 || (item && !item.extra) || (item?.sets.length??0)!==target.index)return;
    if(!item){
      item={id:target.id,extra:true,target:1,sets:[]};
      session.items.push(item);
    }
    item.sets.push(set);
    item.target=item.sets.length;
  }else{
    item.sets[target.index]=set;
  }
  if(!target.history){
    refreshSuggestion(item);
    lastSetWrite=null;
  }
  const saved=persist();
  $('edit').close();
  render();
  if(!target.history)rememberDraft();
  const trigger=[...$('app').querySelectorAll('[data-act=edit]')].find(button=>
    button.dataset.id===target.id && Number(button.dataset.index)===target.index &&
    button.dataset.session===(target.history?target.sessionId:undefined));
  trigger?.focus({preventScroll:true});
  if(saved&&target.history)toast(target.append?'Подход добавлен':'Подход обновлён');
}
$('editDelete').onclick=()=>writeJournal(()=>{
  const target=editTarget;
  const item=editItem(target);
  if(!$('edit').open||!item?.sets[target.index]||target.append||(target.history&&!item.extra)||!confirm('Удалить этот подход?'))return;
  item.sets.splice(target.index,1);
  if(target.history){
    const session=db.history.find(entry=>entry.id===target.sessionId);
    if(item.sets.length)item.target=item.sets.length;
    else session.items=session.items.filter(row=>row!==item);
    const saved=persist();
    $('edit').close();
    render();
    if(saved)toast('Подход удалён');
    return;
  }
  if(item.extra)item.target=Math.max(1,item.sets.length);
  refreshSuggestion(item);
  lastSetWrite=null;
  persist();
  $('edit').close();
  render();
  rememberDraft();
  focusExercise();
});
$('import').onchange=async event=>{
  const input=event.currentTarget;
  const file=input.files[0];
  if(!file)return;
  try{
    const imported=validate(JSON.parse(await file.text()));
    writeJournal(()=>{
      if(!confirm('Заменить текущий журнал резервной копией? Сначала сохрани текущие данные при необходимости.'))return;
      db=imported;
      workoutOpen=false;
      returnToSession=false;
      currentExercise=null;
      selectedWorkout=null;
      selectedStats=null;
      draft={};
      openTech.clear();
      openedSessions.clear();
      const saved=persist(true);
      if(saved)forgetDraft();
      render();
      if(saved)toast('Журнал восстановлен');
    });
  }catch(error){
    alert('Не удалось импортировать: '+error.message);
  }finally{
    input.value='';
  }
};
setInterval(()=>{if(db.rest)tick();},1000);
function refreshSuggestion(item){
  const pending=draft[item.id];
  delete draft[item.id];
  if(!pending || !needsSet(item))return;
  const next=getDraft(item);
  if(pending.changedWeight){
    next.weight=pending.weight;
    next.changedWeight=true;
  }
  if(pending.changedReps){
    next.reps=pending.reps;
    next.changedReps=true;
  }
  next.clean=pending.clean;
}

restoreDraft();
render();
