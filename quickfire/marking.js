/* Offline answer marking. No AI: it looks for keywords, allowing for typos. */
const Marking = (() => {
  const NUM = {zero:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,sixteen:16,twenty:20,thirty:30,sixty:60};
  const FILLER = new Set('a an the of to and in for is are be on with their they your his her it its by or that this'.split(' '));
  const NEG = new Set(['not','no','never','without']);

  function words(text){
    return String(text).toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g,'')
      .replace(/[\u2018\u2019\u02bc`]/g,"'")
      .replace(/\bcan'?t\b|\bcannot\b/g,'can not').replace(/\bwon'?t\b/g,'will not')
      .replace(/\b(do|does|did|is|are|was|were|should|would|could|must|have|has)n'?t\b/g,'$1 not')
      .replace(/'/g,'')
      .replace(/(\d),(?=\d{3})/g,'$1')
      .replace(/(\d+)k\b/g,'$1000')
      .replace(/(\d)([a-z])/g,'$1 $2')
      .replace(/[^a-z0-9.*]+/g,' ')
      .replace(/\.(?!\d)|(^|[^\d])\./g,'$1 ')
      .split(/\s+/).filter(Boolean)
      .map(w => w in NUM ? String(NUM[w]) : w);
  }
  function tokens(text){
    const all = words(text), kept = all.filter(w => !FILLER.has(w));
    return kept.length ? kept : all;
  }
  const stem = w => w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0,-1) : w;

  // Edit distance where swapping two neighbouring letters counts as one typo.
  function distance(a,b,max){
    if(Math.abs(a.length-b.length) > max) return max+1;
    let p2, p = Array.from({length:b.length+1},(_,i)=>i);
    for(let i=1;i<=a.length;i++){
      const c=[i];
      for(let j=1;j<=b.length;j++){
        const same = a[i-1]===b[j-1] ? 0 : 1;
        c[j]=Math.min(p[j]+1,c[j-1]+1,p[j-1]+same);
        if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1]) c[j]=Math.min(c[j],p2[j-2]+1);
      }
      p2=p; p=c;
    }
    return p[b.length];
  }
  // Words that look alike but mean the opposite must never count as typos.
  const OPPOSITE = /^(un|in|il|im|ir|dis|non|mis)/;
  function opposites(a,b){
    const strip = w => w.replace(OPPOSITE,'');
    if(a!==b && (strip(a)===b || strip(b)===a)) return true;
    return (/^hypo/.test(a)&&/^hyper/.test(b)) || (/^hyper/.test(a)&&/^hypo/.test(b));
  }

  let known = new Set();
  function learn(questions){
    known = new Set();
    questions.forEach(q => (q.keywords||[]).concat(q.bonus||[]).forEach(k => words(k.replace(/\|/g,' ')).forEach(w => { if(!w.includes('*')) known.add(stem(w)); })));
  }
  function wordMatch(typed, key){
    if(/\d/.test(key)) return typed === key;
    if(key.endsWith('*')){
      const pre = key.slice(0,-1);
      if(typed.startsWith(pre)) return true;
      if(pre.length < 6 || typed[0] !== pre[0] || known.has(stem(typed)) || opposites(typed,pre)) return false;
      const max = pre.length >= 8 ? 2 : 1;
      return [-1,0,1].some(d => distance(typed.slice(0,pre.length+d),pre,max) <= max);
    }
    const a = stem(typed), b = stem(key);
    if(a === b) return true;
    if(known.has(a) || opposites(typed,key)) return false;
    if(key.length > 5){
      const d = distance(typed,key,2);
      return typed[0] === key[0] ? d <= 2 : d <= 1 && key.length >= 8;
    }
    // 4-5 letter words: only allow two swapped letters (biref -> brief)
    return key.length >= 4 && typed.length === key.length && [...typed].sort().join('') === [...key].sort().join('') && distance(typed,key,1) === 1;
  }
  // The words of a phrase must appear in order, with up to `gap` extra words between them.
  function findPhrase(ans, phrase, gap, match){
    const go = (from, k) => {
      if(k === phrase.length) return true;
      const last = k === 0 ? ans.length-1 : Math.min(ans.length-1, from+gap);
      for(let i=from;i<=last;i++) if(match(ans[i],phrase[k]) && go(i+1,k+1)) return true;
      return false;
    };
    return go(0,0);
  }
  const alternatives = k => k.split('|').map(s => s.trim()).filter(Boolean);
  const hit = (ans, keyword) => alternatives(keyword).some(alt => findPhrase(ans, tokens(alt), 2, wordMatch));

  function rejected(ans, list){
    return (list||[]).some(r => {
      const ph = tokens(r), hasNeg = ph.some(w => NEG.has(w));
      for(let i=0;i+ph.length<=ans.length;i++)
        if(ph.every((w,j) => ans[i+j] === w) && (hasNeg || !NEG.has(ans[i-1]))) return true;
      return false;
    });
  }
  // What to show for a keyword: the first alternative, with word stubs completed from the model answer.
  function label(q, keyword){
    return alternatives(keyword)[0].replace(/([\w-]+)\*/g, (_,stub) => {
      const m = new RegExp('\\b'+stub+'[\\w-]*','i').exec(q.answer+' '+(q.explain||''));
      return m ? m[0].toLowerCase() : stub;
    });
  }
  function mark(q, text){
    const ans = tokens(text), need = q.any || q.keywords.length;
    const got = [], missed = [];
    q.keywords.forEach(k => (ans.length && hit(ans,k) ? got : missed).push(label(q,k)));
    const bonus = (q.bonus||[]).filter(k => ans.length && hit(ans,k)).map(k => label(q,k));
    let grade = got.length >= need ? 'correct' : got.length ? 'partial' : 'wrong';
    if(rejected(ans,q.reject)) grade = 'wrong';
    return {grade, got, missed: grade === 'correct' ? [] : missed, others: grade === 'correct' ? missed : [], bonus, score: Math.min(got.length,need), need};
  }
  return {mark, learn, label, tokens};
})();
