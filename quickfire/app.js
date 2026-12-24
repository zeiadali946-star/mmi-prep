'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const CATS = {ethics:'Ethics & Law', prof:'Professionalism', comm:'Communication', nhs:'Resources & NHS', team:'Teamwork & MDT', science:'Basic science', leeds:'Leeds format', personal:'Personal'};
const INTERVIEWS = [['Leeds','2027-01-06'],['Imperial','2027-01-26'],['QMUL','2027-01-29']];
const GRADE = {correct:'Correct', partial:'Partly right', wrong:'Wrong'};
const BOX_DAYS = [0,0,1,2,4,8];   // days until a question in box 1-5 is due again
const KEY = 'quickfire.v1';

/* ---------- question bank: skip broken questions and say why ---------- */
const problems = [];
const BANK = (typeof QUESTIONS === 'undefined' ? [] : QUESTIONS).filter((q,i,all) => {
  const strings = a => Array.isArray(a) && a.length > 0 && a.every(x => typeof x === 'string' && x.trim());
  const bad = !q ? 'is empty (check for a double comma)'
    : !q.id ? 'has no id'
    : all.findIndex(o => o && o.id === q.id) !== i ? 'uses an id that is already taken'
    : !CATS[q.category] ? `has an unknown category "${q.category}"`
    : !q.prompt || !q.answer ? 'needs a prompt and an answer'
    : !q.card && !strings(q.keywords) ? 'needs at least one keyword'
    : (q.bonus && !Array.isArray(q.bonus)) || (q.reject && !Array.isArray(q.reject)) ? 'needs [ ] around bonus and reject'
    : q.any && q.any > q.keywords.length ? 'asks for more answers than it has keywords' : '';
  if(bad) problems.push(`${q && q.id || 'Question ' + (i+1)} ${bad}.`);
  return !bad;
});
if(typeof QUESTIONS === 'undefined') problems.push('questions.js could not be read: ' + (window.questionError || 'check for a missing comma, quote or bracket.'));
Marking.learn(BANK.filter(q => !q.card));
const byId = Object.fromEntries(BANK.map(q => [q.id,q]));
const typed = q => !q.card;

/* ---------- dates (local time, not UTC) ---------- */
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const addDays = (key,n) => { const [y,m,d] = key.split('-').map(Number); return dayKey(new Date(y,m-1,d+n)); };
const daysUntil = key => { const n = k => { const [y,m,d] = k.split('-').map(Number); return Date.UTC(y,m-1,d); }; return Math.round((n(key)-n(dayKey()))/864e5); };

/* ---------- saving ---------- */
// Every value is checked, so an old or damaged backup can't break the app.
function clean(raw){
  const out = {v:1, stats:{}, log:{}, sound: !(raw && raw.sound === false)};
  const num = v => Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0, isDay = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v);
  for(const [id,s] of Object.entries(raw && raw.stats || {})){
    if(!s || typeof s !== 'object' || id === '__proto__') continue;
    out.stats[id] = {box:Math.min(5,num(s.box)), due:isDay(s.due)?s.due:dayKey(), seen:num(s.seen), right:num(s.right), part:num(s.part), wrong:num(s.wrong),
      run:num(s.run), weak:!!s.weak, days:Array.isArray(s.days)?s.days.filter(isDay).slice(-2):[]};
  }
  for(const [d,n] of Object.entries(raw && raw.log || {})) if(isDay(d) && num(n)) out.log[d] = num(n);
  return out;
}
function load(){ try{ return clean(JSON.parse(localStorage.getItem(KEY))); }catch(e){ return clean(null); } }
let DB = load();
function save(){ try{ localStorage.setItem(KEY, JSON.stringify(DB)); }catch(e){ toast('Could not save. Storage is full or blocked.'); } }

/* ---------- Leitner boxes ---------- */
const blank = () => ({box:0, due:dayKey(), seen:0, right:0, part:0, wrong:0, run:0, weak:false, days:[]});
const stat = q => DB.stats[q.id];
const stable = q => !!stat(q) && stat(q).days.length >= 2;
const isWeak = q => !!stat(q) && stat(q).weak;

function record(q, grade, step = 1){
  const today = dayKey(), s = Object.assign(blank(), stat(q)), due = !s.seen || s.due <= today;
  s.seen++;
  if(grade === 'correct'){
    s.right++; s.run++;
    if(!s.days.includes(today)) s.days = [...s.days, today].slice(-2);
    // Only move up when due, so repeating a question ten times today doesn't hide it for a week.
    if(due || s.box < 2) s.box = Math.min(5, Math.max(1,s.box) + step);
    if(s.run >= 2) s.weak = false;
  } else {
    s.run = 0; s.weak = true;
    if(grade === 'partial'){ s.part++; s.box = Math.max(1, Math.min(2, s.box-1)); }
    else { s.wrong++; s.box = 1; s.days = []; }
  }
  s.due = addDays(today, BOX_DAYS[s.box]);
  DB.stats[q.id] = s;
}
// Records a result and returns what's needed to change it later ("I was right").
function answerQuestion(q, grade, step){
  const before = stat(q) ? JSON.parse(JSON.stringify(stat(q))) : null;
  record(q, grade, step);
  DB.log[dayKey()] = (DB.log[dayKey()] || 0) + 1;
  save();
  return before;
}
function override(r){
  if(r.before) DB.stats[r.q.id] = r.before; else delete DB.stats[r.q.id];
  record(r.q, 'correct'); save();
  r.grade = 'correct'; r.missed = []; r.overridden = true;
}
function weight(q){
  const s = stat(q); if(!s) return 4;
  return [4,9,4,2,1,.5][s.box] * (s.due <= dayKey() ? 1 : .15) * (s.weak ? 1.5 : 1);
}
// Weighted random pick without repeats: weaker and due questions are likelier to come up.
function pick(pool, n){
  return pool.map(q => [Math.pow(Math.random(), 1/weight(q)), q]).sort((a,b) => b[0]-a[0]).slice(0,n).map(x => x[1]);
}
const errorRate = q => { const s = stat(q); return s && s.seen ? (s.wrong + s.part*.5)/s.seen : 0; };
const weakest = () => BANK.filter(q => typed(q) && errorRate(q) > 0).sort((a,b) => isWeak(b)-isWeak(a) || errorRate(b)-errorRate(a) || stat(b).seen-stat(a).seen).slice(0,5);
const mastery = qs => qs.length ? Math.round(100*qs.reduce((t,q) => t + (stable(q) ? 1 : stat(q) && stat(q).days.length ? .5 : 0),0)/qs.length) : 0;
function streak(){
  let d = dayKey(), n = 0;
  if(!DB.log[d]) d = addDays(d,-1);
  while(DB.log[d]){ n++; d = addDays(d,-1); }
  return n;
}

/* ---------- sound ---------- */
let audio;
function sound(kind){
  if(!DB.sound) return;
  try{
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if(audio.state !== 'running') audio.resume();
    ({correct:[660,880], partial:[520,520], wrong:[260,200], end:[660,520,660]}[kind]).forEach((f,i) => {
      const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i*.1;
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001,t); g.gain.exponentialRampToValueAtTime(.09,t+.015); g.gain.exponentialRampToValueAtTime(.0001,t+.16);
      o.connect(g).connect(audio.destination); o.start(t); o.stop(t+.18);
    });
  }catch(e){}
}
let toastT;
function toast(msg, onTap){
  const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (onTap ? ' tap' : ''); t.onclick = onTap || null;
  clearTimeout(toastT); toastT = setTimeout(() => t.className = 'toast', onTap ? 12000 : 3000);
}

/* ---------- screens ---------- */
let S = null;          // the current session
let offline = false;
function show(html, inSession){
  $('#app').innerHTML = html;
  $('#backLink').classList.toggle('hidden', !!inSession);
  $('#quitBtn').classList.toggle('hidden', !inSession);
  window.scrollTo(0,0);
}
const plural = (n,w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function home(){
  stopTimer(); S = null;
  const next = INTERVIEWS.find(i => daysUntil(i[1]) >= 0), weakN = BANK.filter(q => typed(q) && isWeak(q)).length, w5 = weakest();
  const mode = (id,name,text,cls='',off=false) => `<button class="mode ${cls}" data-mode="${id}" ${off?'disabled':''}><b>${name}</b><span>${text}</span></button>`;
  show(`
  ${problems.length ? `<section class="card" style="border-color:var(--red)"><h2>Check questions.js</h2><ul class="list small">${problems.map(p => `<li>${esc(p)}</li>`).join('')}</ul></section>` : ''}
  <section class="three" aria-label="Days until interviews">${INTERVIEWS.map(i => { const d = daysUntil(i[1]);
    return `<div class="stat ${i===next?'next':''}"><span>${i[0]}</span><b>${d > 0 ? d : d === 0 ? 'Today' : 'Done'}</b><span>${d > 0 ? (d === 1 ? 'day' : 'days') : '&nbsp;'}</span></div>`; }).join('')}</section>
  <section class="modes home">
    ${mode('quick','Quick 10','10 questions, weak ones first','main')}
    ${mode('blitz','Blitz','As many as you can in 60 seconds')}
    ${mode('weak','Weak Spots',weakN ? plural(weakN,'question')+' to fix' : 'Nothing here yet','',!weakN)}
    ${mode('sprint','Station Sprint','A scenario, 3 key actions')}
    ${mode('cats','By Category','Pick one topic')}
    ${mode('cards','Flashcards','Tap to reveal, rate yourself')}
  </section>
  <section class="three">
    <div class="stat"><b>${DB.log[dayKey()]||0}</b><span>today</span></div>
    <div class="stat"><b>${streak()}</b><span>day streak</span></div>
    <div class="stat"><b>${BANK.filter(stable).length}</b><span>Stable</span></div>
  </section>
  <section class="card"><h2>Mastery</h2>
    <p class="muted small">Right once counts half. Right on 2 different days is Stable and counts in full.</p>
    ${Object.entries(CATS).map(([k,n]) => { const qs = BANK.filter(q => q.category === k); if(!qs.length) return ''; const m = mastery(qs);
      return `<div class="mrow"><div class="row"><span>${esc(n)}</span><b>${m}%</b></div><div class="bar"><i style="width:${m}%"></i></div></div>`; }).join('')}
  </section>
  <section class="card"><h2>Weakest 5</h2>
    ${w5.length ? `<ul class="list">${w5.map(q => `<li>${esc(q.scenario || q.prompt)}<br><span class="muted small">Fully right ${stat(q).right} of ${stat(q).seen}</span></li>`).join('')}</ul>
    <button class="btn full" id="do5">Practise these</button>` : '<p class="muted" style="margin-top:8px">Questions you get wrong will appear here.</p>'}
  </section>
  <section class="card"><h2>Settings and backup</h2>
    <div class="row" style="margin-top:12px">
      <button class="btn" id="snd" aria-pressed="${DB.sound}">Sound: ${DB.sound?'on':'off'}</button>
      <button class="btn" id="exp">Export progress</button>
      <button class="btn" id="imp">Import progress</button>
      <input type="file" id="file" accept=".json,application/json" class="hidden">
    </div>
    <p class="muted small" style="margin-top:12px"><span id="off">${offline ? 'Saved on this device. Works offline.' : 'Getting ready for offline use…'}</span> ${plural(BANK.length,'question')} in the bank.</p>
  </section>`);
  $$('[data-mode]').forEach(b => b.onclick = () => MODES[b.dataset.mode]());
  if($('#do5')) $('#do5').onclick = () => startQuiz('Weakest 5', w5);
  $('#snd').onclick = () => { DB.sound = !DB.sound; save(); $('#snd').textContent = `Sound: ${DB.sound?'on':'off'}`; $('#snd').setAttribute('aria-pressed',DB.sound); sound('correct'); };
  $('#exp').onclick = exportData;
  $('#imp').onclick = () => $('#file').click();
  $('#file').onchange = importData;
}

const MODES = {
  quick: () => startQuiz('Quick 10', pick(BANK.filter(q => typed(q) && !q.scenario),10)),
  blitz: startBlitz,
  weak: () => startQuiz('Weak Spots', pick(BANK.filter(q => typed(q) && isWeak(q)),20)),
  sprint: () => startQuiz('Station Sprint', pick(BANK.filter(q => typed(q) && q.scenario),3)),
  cats: () => chooser('Pick a category', k => k === 'personal' ? startCards(k) : startQuiz(CATS[k], pick(BANK.filter(q => typed(q) && q.category === k),10))),
  cards: () => chooser('Flashcards: pick a topic', startCards, true)
};
function chooser(title, go, all){
  show(`<h2>${title}</h2><section class="modes">${all ? '<button class="mode main" data-c="all"><b>Everything</b><span>15 cards, weak ones first</span></button>' : ''}
    ${Object.entries(CATS).filter(([k]) => BANK.some(q => q.category === k)).map(([k,n]) => `<button class="mode" data-c="${k}"><b>${esc(n)}</b><span>${k === 'personal' && !all ? 'Flashcards you rate yourself' : plural(BANK.filter(q => q.category === k).length,'question')}</span></button>`).join('')}</section>
    <button class="btn ghost" id="back">Back</button>`);
  $$('[data-c]').forEach(b => b.onclick = () => go(b.dataset.c));
  $('#back').onclick = home;
}

/* ---------- typed quiz ---------- */
function startQuiz(name, items){
  if(!items.length) return home();
  stopTimer();
  S = {name, items, i:0, results:[]};
  question();
}
const badge = q => stable(q) ? ' <span class="badge stable">Stable</span>' : '';
const onEnter = fn => e => { if(e.key === 'Enter' && !e.shiftKey && !e.isComposing){ e.preventDefault(); if(!e.repeat) fn(); } };
const inputHTML = q => `<textarea class="answer ${q && (q.list || q.scenario) ? 'tall' : ''}" id="ans" rows="${q && (q.list || q.scenario) ? 3 : 1}" aria-label="Your answer" placeholder="Type your answer" enterkeyhint="go" autocapitalize="sentences" autocomplete="off"></textarea>`;

function question(){
  const q = S.items[S.i];
  show(`<section class="card">
    <div class="row small muted"><span>${esc(S.name)} · ${S.i+1} of ${S.items.length}</span><div class="spacer"></div><span>${esc(CATS[q.category])}</span>${badge(q)}</div>
    ${q.scenario ? `<p class="scenario">${esc(q.scenario)}</p>` : ''}
    <h1 class="prompt">${esc(q.prompt)}</h1>
    ${inputHTML(q)}
    <div class="actions two" id="acts"><button class="btn" id="skip">Don’t know</button><button class="btn primary" id="go">Check</button></div>
    <div id="fb" aria-live="polite"></div>
  </section>`, true);
  const a = $('#ans');
  a.focus({preventScroll:true});
  a.onkeydown = onEnter(submit);
  $('#go').onclick = submit;
  $('#skip').onclick = () => { a.value = ''; submit(true); };
}
function submit(skipped){
  const q = S.items[S.i], text = $('#ans').value.trim();
  if(!text && skipped !== true){ $('#ans').focus(); return toast('Type an answer, or tap Don’t know'); }
  const m = Marking.mark(q, text), r = {q, text, grade:m.grade, missed:m.missed, before:answerQuestion(q, m.grade)};
  S.results.push(r); sound(m.grade);
  $('#ans').readOnly = true; $('#ans').onkeydown = null; $('#acts').remove();
  feedback(r, m);
}
const chips = (title,arr,cls) => arr.length ? `<p><span class="lbl">${title}</span></p><div class="chips">${arr.map(x => `<span class="${cls}">${esc(x)}</span>`).join('')}</div>` : '';
function feedback(r, m){
  const q = r.q, last = S.i === S.items.length-1, count = q.list ? ` · ${m.score}/${m.need}` : '';
  $('#fb').innerHTML = `<div class="fb ${r.grade}"><div class="verdict">${GRADE[r.grade]}${r.overridden ? '' : count}</div>
    ${r.overridden ? '<p class="muted">Changed to correct.</p>' : (r.grade !== 'correct' && r.text ? chips('You got', m.got, 'got') : '') + chips(q.any ? `You could have said (any ${q.any})` : 'You missed', r.missed, 'miss') + chips('Bonus points', m.bonus, 'got') + chips('Also worth saying', m.others, '')}
    <p><span class="lbl">Model answer</span>${esc(q.answer)}</p>${q.explain ? `<p class="muted">${esc(q.explain)}</p>` : ''}</div>
    <div class="actions ${r.grade === 'correct' || !r.text ? '' : 'two'}">${r.grade === 'correct' || !r.text ? '' : '<button class="btn" id="right">I was right</button>'}<button class="btn primary" id="next">${last ? 'See results' : 'Next'}</button></div>`;
  $('#next').onclick = () => { if(last) results(); else { S.i++; question(); } };
  if($('#right')) $('#right').onclick = () => { override(r); sound('correct'); feedback(r, m); };
  // Moving focus to Next closes the iPhone keyboard and lets Enter continue on a Mac.
  $('#next').focus({preventScroll:true});
  $('#fb').scrollIntoView({block:'nearest'});
}

/* ---------- blitz ---------- */
let timer;
function stopTimer(){ clearInterval(timer); timer = null; }
function startBlitz(){
  const pool = BANK.filter(q => typed(q) && !q.scenario && !q.list);
  if(!pool.length) return home();
  S = {name:'Blitz', blitz:true, items:pick(pool,pool.length), i:0, results:[], end:Date.now()+60000};
  show(`<section class="card"><div class="row"><span class="timer" id="time" role="timer">60</span><div class="spacer"></div><span class="muted" id="tally">0 right</span></div>
    <h1 class="prompt" id="bq"></h1>${inputHTML()}
    <div class="actions two"><button class="btn" id="skip">Skip</button><button class="btn primary" id="go">Enter</button></div>
    <div class="last" id="last" aria-live="polite"></div></section>`, true);
  const a = $('#ans'), ask = () => { $('#bq').textContent = S.items[S.i].prompt; a.value = ''; a.focus({preventScroll:true}); };
  const go = skipped => {
    if(!S || Date.now() >= S.end) return finish();
    const text = a.value.trim(); if(!text && skipped !== true) return a.focus();
    const q = S.items[S.i], m = Marking.mark(q, skipped === true ? '' : text);
    S.results.push({q, text: skipped === true ? '' : text, grade:m.grade, missed:m.missed, before:answerQuestion(q, m.grade)}); sound(m.grade);
    $('#tally').textContent = `${S.results.filter(r => r.grade === 'correct').length} right`;
    $('#last').innerHTML = `<b class="t-${m.grade}">${GRADE[m.grade]}</b>${m.grade === 'correct' ? '' : ' · ' + esc(q.answer)}`;
    if(++S.i >= S.items.length) return finish();
    ask();
  };
  const finish = () => { if(!timer) return; stopTimer(); sound('end'); results(); };
  a.onkeydown = onEnter(go); $('#go').onclick = go; $('#skip').onclick = () => go(true);
  timer = setInterval(() => {
    const left = Math.max(0, Math.ceil((S.end-Date.now())/1000));
    $('#time').textContent = left; $('#time').classList.toggle('low', left <= 10);
    if(!left) finish();
  },200);
  ask();
}

/* ---------- flashcards ---------- */
function startCards(cat){
  S = {name:'Flashcards', cards:true, items:pick(BANK.filter(q => cat === 'all' || q.category === cat),15), i:0, results:[]};
  card(false);
}
function card(open){
  const q = S.items[S.i];
  S.open = open;
  show(`<div class="row small muted"><span>Flashcards · ${S.i+1} of ${S.items.length}</span><div class="spacer"></div><span>${esc(CATS[q.category])}</span>${badge(q)}</div>
    <button class="card flash" id="flip" ${open?'disabled':''}>${q.scenario ? `<span class="scenario" style="display:block">${esc(q.scenario)}</span>` : ''}
      <span class="prompt" style="display:block">${esc(q.prompt)}</span>
      ${open ? `<span style="display:block;margin-top:18px"><span class="lbl">Model answer</span>${esc(q.answer)}</span>${q.explain ? `<span class="muted" style="display:block;margin-top:10px">${esc(q.explain)}</span>` : ''}` : '<span class="muted" style="display:block;margin-top:18px">Tap to reveal</span>'}</button>
    ${open ? '<div class="rates">' + ['Again','Hard','Good','Easy'].map((r,i) => `<button class="btn ${i === 2 ? 'primary' : ''}" data-r="${i}">${r}</button>`).join('') + '</div>' : ''}`, true);
  $('#flip').onclick = () => card(true);
  $$('[data-r]').forEach(b => b.onclick = () => rate(+b.dataset.r));
}
function rate(n){
  const q = S.items[S.i], grade = ['wrong','partial','correct','correct'][n];
  S.results.push({q, text:'', grade, missed:[], before:answerQuestion(q, grade, n === 3 ? 2 : 1)});
  if(++S.i < S.items.length) card(false); else results();
}
document.addEventListener('keydown', e => {
  if(!S || !S.cards || S.done || e.repeat || e.metaKey || e.ctrlKey) return;
  if(!S.open && (e.key === ' ' || e.key === 'Enter')){ e.preventDefault(); card(true); }
  else if(S.open && '1234'.includes(e.key)) rate(+e.key-1);
});

/* ---------- results ---------- */
function results(){
  stopTimer();
  S.done = true;
  const R = S.results, n = g => R.filter(r => r.grade === g).length, bad = R.filter(r => r.grade !== 'correct');
  if(!R.length) return home();
  const missed = [...new Set(bad.filter(r => !r.q.any).flatMap(r => r.missed))];
  show(`<section class="card" style="text-align:center"><p class="muted">${esc(S.name)}</p><div class="big">${n('correct')}/${R.length}</div>
      <p class="muted">${n('partial') ? `${n('partial')} partly right · ` : ''}${n('wrong')} wrong</p>
      <div class="actions">${bad.length ? `<button class="btn primary" id="redo">Redo the wrong ones (${bad.length})</button>` : ''}
      <button class="btn ${bad.length ? '' : 'primary'}" id="done">Home</button></div></section>
    ${missed.length ? `<section class="card"><h2>Keywords you missed</h2><div class="chips" style="margin-top:12px">${missed.map(x => `<span class="miss">${esc(x)}</span>`).join('')}</div></section>` : ''}
    ${bad.length ? `<section class="card"><h2>To review</h2><ul class="list">${bad.map(r => `<li>${r.q.scenario ? `<span class="muted small">${esc(r.q.scenario)}</span><br>` : ''}<b>${esc(r.q.prompt)}</b><br>
      ${r.text ? `<span class="t-${r.grade}">You: ${esc(r.text)}</span><br>` : ''}${esc(r.q.answer)}
      ${r.text ? `<br><button class="btn sm" style="margin-top:8px" data-ok="${R.indexOf(r)}">I was right</button>` : ''}</li>`).join('')}</ul></section>` : ''}`);
  $('#done').onclick = home;
  if($('#redo')) $('#redo').onclick = () => {
    const items = bad.map(r => r.q);
    if(S.cards){ S = {name:'Flashcards', cards:true, items, i:0, results:[]}; card(false); }
    else startQuiz('Redo', items);
  };
  $$('[data-ok]').forEach(b => b.onclick = () => { const y = scrollY; override(R[+b.dataset.ok]); results(); scrollTo(0,y); });
}

/* ---------- backup ---------- */
async function exportData(){
  const name = `quickfire-progress-${dayKey()}.json`, text = JSON.stringify(Object.assign({app:'mmi-quickfire', exported:new Date().toISOString()}, DB), null, 1);
  const file = new File([text], name, {type:'application/json'});
  // On iPhone the share sheet ("Save to Files") is the reliable way to get a file out of a Home Screen app.
  if(navigator.maxTouchPoints > 1 && navigator.canShare && navigator.canShare({files:[file]})){
    try{ await navigator.share({files:[file]}); return; }catch(e){ if(e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  toast('Progress exported');
}
async function importData(e){
  const f = e.target.files[0]; e.target.value = '';
  if(!f) return;
  try{
    const raw = JSON.parse(await f.text());
    if(raw.app !== 'mmi-quickfire' || !raw.stats) throw 0;
    const next = clean(raw);
    if(!confirm(`Replace the progress on this device with this backup (${plural(Object.keys(next.stats).length,'question')} answered)?`)) return;
    DB = next; save(); home(); toast('Progress imported');
  }catch(err){ toast('That isn’t a Quick-Fire progress file'); }
}

/* ---------- start ---------- */
$('#homeBtn').onclick = $('#quitBtn').onclick = () => { if(S && !S.done && S.results.length) results(); else home(); };
document.addEventListener('visibilitychange', () => { if(!document.hidden && !S && $('.stat')) home(); });
home();
if(navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if('serviceWorker' in navigator && location.protocol.startsWith('http')){
  navigator.serviceWorker.addEventListener('message', e => { if(e.data === 'updated') toast('New version ready. Tap to load it.', () => location.reload()); });
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => { offline = true; if($('#off')) $('#off').textContent = 'Saved on this device. Works offline.'; })
    .catch(() => { if($('#off')) $('#off').textContent = 'Offline mode is not available in this browser.'; });
}
