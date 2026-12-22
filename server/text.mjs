// Правила без ИИ: текст из файла, номер и даты письма, сроки, рабочие дни, поиск похожего, сверка с источником.
import zlib from 'node:zlib';

export const norm = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[«»"“”]/g, '').replace(/\s+/g, ' ').trim();
export const plural = (n, a, b, c) => { const x = n % 10, y = n % 100; return x === 1 && y !== 11 ? a : x >= 2 && x <= 4 && (y < 10 || y >= 20) ? b : c; };
const pad = n => String(n).padStart(2, '0'), iso = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : ''; };
const shift = (s, n) => new Date(Date.parse(s) + n * 864e5).toISOString().slice(0, 10);

/* ---------- Рабочие дни ---------- */
/* Список: «12-16» — праздник каждый год, «2027-03-24» — выходной один раз, «+2027-03-27» — рабочая суббота. */
export function calendar(text) {
  const yearly = new Set(), off = new Set(), work = new Set(), stay = new Set(), moved = new Map();
  for (const raw of String(text || '').split(/[\n,;]+/).map(s => s.trim()).filter(Boolean)) { const l = raw.split(/\s/)[0]; if (/без переноса/i.test(raw)) stay.add(l); if (/^\+\d{4}-\d\d-\d\d$/.test(l)) work.add(l.slice(1)); else if (/^\d{4}-\d\d-\d\d$/.test(l)) off.add(l); else if (/^\d\d-\d\d$/.test(l)) yearly.add(l); }
  const plain = d => !off.has(d) && !yearly.has(d.slice(5)) && ![0, 6].includes(new Date(d).getUTCDay());
  // Праздник выпал на субботу или воскресенье: выходным становится следующий рабочий день.
  const shifted = y => { if (!moved.has(y)) { const s = new Set(); for (const h of [...yearly].sort()) { let d = `${y}-${h}`; if (stay.has(h) || isNaN(Date.parse(d)) || ![0, 6].includes(new Date(d).getUTCDay())) continue; do d = shift(d, 1); while (!plain(d) || s.has(d)); s.add(d); } moved.set(y, s); } return moved.get(y); };
  const isWork = d => work.has(d) || (plain(d) && !shifted(d.slice(0, 4)).has(d));
  return { isWork,
    add(d, n) { while (n > 0) { d = shift(d, 1); if (isWork(d)) n--; } return d; },                       // счёт со следующего дня
    left(from, to) { let n = 0, d = from; if (to >= from) { while (d < to) { d = shift(d, 1); if (isWork(d)) n++; } return n; } d = to; while (d < from) { d = shift(d, 1); if (isWork(d)) n--; } return n || -1; } };
}

/* Сведения исполнителя по пунктам и то, что из них не попало в ответ: ИИ иногда молча пропускает часть. */
export const points = s => String(s || '').split(/(?<![А-ЯA-Z])[.;!?]\s+|(?<=\s[А-ЯA-Z])\.\s+(?=[А-ЯA-Z][а-яa-z]{3})|\n+/).map(x => x.replace(/^[\s,–—-]+|[\s;]+$/g, '').replace(/(?<![А-ЯA-Z])\.$/, '')).filter(x => stems(x).length)
  // «Сдали 212, Юриспруденция 140, Менеджмент 95» — это три сведения, а не одно.
  .flatMap(x => { const a = x.split(/,\s+/); return a.length > 1 && a.every(y => /\d/.test(y) && stems(y).some(w => !/\d/.test(w))) ? a : [x]; });
export function missed(facts, sentences) {
  const all = sentences.join(' '), have = new Set(stems(all)), num = new Set(nums(all)); return points(facts).filter(s => { const w = [...new Set(stems(s))]; return w.filter(x => have.has(x)).length / w.length < 0.5 || nums(s).some(x => !num.has(x)); });
}

/* ---------- Номер, даты и сроки письма ---------- */
const MON = ['январ', 'феврал', 'март', 'апрел', 'ма', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
export function dates(text, base) {
  const out = []; let m;
  const a = /(?<![\d.])(\d{1,2})[.\/](\d{1,2})[.\/](20\d\d|\d\d)(?![\d])/g; while ((m = a.exec(text))) { const d = iso(+(m[3].length === 2 ? '20' + m[3] : m[3]), +m[2], +m[1]); if (d) out.push({ i: m.index, end: a.lastIndex, d }); }
  const b = /(?<!\d)[«"“]?(\d{1,2})[»"”]?\s+(январ|феврал|март|апрел|ма(?=[йя](?![а-я]))|июн|июл|август|сентябр|октябр|ноябр|декабр)[а-я]*(?:\s+(20\d\d))?/gi;
  while ((m = b.exec(text))) { const mo = MON.indexOf(m[2].toLowerCase()) + 1; let y = m[3] ? +m[3] : +base.slice(0, 4); if (!m[3] && iso(y, mo, +m[1]) && iso(y, mo, +m[1]) < shift(base, -60)) y++; const d = iso(y, mo, +m[1]); if (d) out.push({ i: m.index, end: b.lastIndex, d }); }
  return out.sort((x, y) => x.i - y.i);
}
const WORDS = { одного: 1, двух: 2, трех: 3, четырех: 4, пяти: 5, шести: 6, семи: 7, десяти: 10, пятнадцати: 15, двадцати: 20, тридцати: 30 };
const around = (t, i, e) => { const a = Math.max(t.lastIndexOf('\n', i), t.lastIndexOf('. ', i)) + 1, z = t.slice(e).search(/[.;](\s|$)|\n\n/); return t.slice(Math.max(a, i - 160), z < 0 ? Math.min(t.length, e + 80) : Math.min(e + z + 1, e + 160)).replace(/\s+/g, ' ').trim(); };
/* «Служебная записка» в начале листа: документ внутренний, это видно без ИИ. */
export const isMemo = t => /^\s*(служебная|докладная|объяснительная)\s+записка(?![а-яё])/im.test(String(t || '').slice(0, 600));
/* Модель повторяет одно поручение разными словами. Оставляем самое подробное. */
export function uniqTasks(list) {
  const out = []; for (const v of list) { const w = [...new Set(stems(v))], i = out.findIndex(o => { const a = o.w.filter(x => !/\d/.test(x)), b = w.filter(x => !/\d/.test(x)); return a.length > 1 && b.length > 1 && a[0] === b[0] && a[1] === b[1]; }); if (i < 0) out.push({ v, w }); else if (w.length > out[i].w.length) out[i] = { v, w }; }
  return out.map(o => o.v);
}
export function readLetter(text, { date, cal, org = '' }) {
  text = String(text || ''); const head = text.slice(0, 1800), all = dates(text, date), r = { outNum: '', outDate: '', subject: '', sender: '', deadlines: [], internal: isMemo(text) }; let m;
  // «№» при распознавании скана часто превращается в N, Ne, No или N2.
  const NO = '(?:№|N[eо°ºo]?|Ме|М)', num = '([A-Za-zА-Яа-яЁё\\d][A-Za-zА-Яа-яЁё\\d]*(?:[\\/.\\-–][A-Za-zА-Яа-яЁё\\d]+)*)';
  for (const re of [new RegExp(`исх[а-я.]*\\s*:?\\s*${NO}?\\s*${num}`, 'gi'), new RegExp(`${NO}\\s*${num}\\s*(?:от|\\n)`, 'g'), new RegExp(`№\\s*${num}`, 'g')]) { while (!r.outNum && (m = re.exec(head))) if (/\d/.test(m[1])) { r.outNum = m[1]; const at = re.lastIndex, near = all.filter(d => d.i < 1800).sort((a, b) => Math.abs(a.i - at) - Math.abs(b.i - at))[0]; if (near && Math.abs(near.i - at) < 80) r.outDate = near.d; } if (r.outNum) break; }
  if (!r.outDate) { const f = all.find(d => d.i < 600 && d.d <= date); if (f) r.outDate = f.d; }
  const lines = head.split('\n').map(s => s.trim()).filter(Boolean), own = norm(org), si = lines.findIndex(l => /^(о|об|обо|касательно|относительно|по вопросу)\s+[а-яё]{4,}/i.test(l) && l.length < 200 && !/^о\s?том/i.test(l));
  if (si >= 0) { r.subject = lines[si]; if (lines[si + 1] && r.subject.length > 25 && /^[а-яё]/.test(lines[si + 1]) && lines[si + 1].length < 90) r.subject += ' ' + lines[si + 1]; r.subject = r.subject.replace(/[.\s]+$/, ''); }
  const s = lines.slice(0, 14).find(l => /(министерств|департамент|управлени|комитет|акимат|университет|колледж|школ|гимнази|центр|агентств|инспекц|прокуратур|полици|суд|банк|фонд|палат|(^|[\s«"])(ТОО|АО|НАО|РГП|РГУ|КГУ|КГП|ГУ|ИП|ОО|ЖШС)([\s«"]|$))/i.test(l) && l.length < 160 && !(own && stems(l).filter(w => stems(own).includes(w)).length / Math.max(1, stems(l).length) > 0.6) && !/^(ректор|директор|руководител|председател|кому|о |об )/i.test(l)); if (s) { const nx = lines[lines.indexOf(s) + 1] || ''; r.sender = (s + (/^[а-яё]{3,}(\s|$)/.test(nx) && nx.length < 60 ? ' ' + nx : '')).replace(/\s+/g, ' '); }
  for (const d of all) { const b = text.slice(Math.max(0, d.i - 45), d.i); if (/(в срок\s+(?:до|по)|не позднее|не позже|срок\S*(?:\s+\S+){0,2}\s*[:–—-]?\s*(?:до)?|(?<![а-яё])до|(?<![а-яё])к)\s*$/i.test(b) && d.d >= (r.outDate || date) && !/(период|с)\s+[^.]{0,30}(по|до)\s*$/i.test(b)) r.deadlines.push({ due: d.d, quote: around(text, d.i, d.end) }); }
  const p = /(?:в течение|в теч\.?|в)\s+(\d{1,3}|одного|двух|тр[её]х|четыр[её]х|пяти|шести|семи|десяти|пятнадцати|двадцати|тридцати)(?:\s*\([^)]{1,30}\))?[\s-]*(?:ти|х|и)?[\s-]*(рабочих|календарных|банковских)?\s*(?:дн(?:ей|я)|дневный срок|суток)/gi;
  while ((m = p.exec(text))) { const n = +m[1] || WORDS[m[1].toLowerCase().replace(/ё/g, 'е')], w = /рабоч|банк/i.test(m[2] || ''); if (n) r.deadlines.push({ due: w ? cal.add(date, n) : shift(date, n), quote: around(text, m.index, p.lastIndex), calc: `${n} ${w ? plural(n, 'рабочий день', 'рабочих дня', 'рабочих дней') : plural(n, 'день', 'дня', 'дней')} со дня регистрации` }); }
  r.deadlines = r.deadlines.filter((x, i, a) => a.findIndex(y => y.due === x.due) === i).sort((a, b) => a.due < b.due ? -1 : 1).slice(0, 6);
  return r;
}

/* ---------- Текст из .docx ---------- */
export function docxText(buf) {
  let e = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('это не файл .docx или он повреждён');
  let p = buf.readUInt32LE(e + 16);
  for (let n = buf.readUInt16LE(e + 10); n > 0; n--) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), off = buf.readUInt32LE(p + 42);
    if (buf.toString('utf8', p + 46, p + 46 + nl) === 'word/document.xml') {
      const s = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), d = buf.subarray(s, s + size);
      const xml = (method ? zlib.inflateRawSync(d, { maxOutputLength: 60e6 }) : d).toString('utf8');
      const dec = t => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, c) => String.fromCodePoint(+c)).replace(/&amp;/g, '&');
      return xml.split('</w:p>').map(par => [...par.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(tab|br)\b[^>]*\/>/g)].map(m => m[1] !== undefined ? dec(m[1]) : m[2] === 'tab' ? '\t' : '\n').join('')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    }
    p += 46 + nl + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  throw new Error('в файле не найден текст');
}

/* ---------- Поиск фрагментов по словам ---------- */
const STOP = new Set('который которая которые также этого этой быть была были есть если либо может должен должна должны свою своих свои через между после перед более менее чтобы только всех всего данный данная данные следующ образом рамках уровне уровень'.split(' '));
const ENDINGS = /(иями|ями|ами|иях|ях|ах|ией|иям|ием|ого|его|ому|ему|ыми|ими|ые|ие|ый|ий|ой|ая|яя|ую|юю|ое|ее|ых|их|ым|им|ов|ев|ей|ам|ям|ом|ем|ью|ия|ию|ии|ают|яют|ют|ет|ит|ат|ят|ала|али|или|ал|ил|ть|а|я|о|е|у|ю|ы|и|ь)$/;
export const stems = s => (norm(s).match(/[\p{L}\d]{3,}/gu) || []).filter(w => !STOP.has(w)).map(w => /\d/.test(w) ? w : w.replace(ENDINGS, (m, _e, i) => i >= 3 ? '' : m).slice(0, 6));
export function fragments(text, size = 700) {
  const out = []; let b = '';
  for (const p of String(text).split(/\n+/).map(s => s.trim()).filter(Boolean)) for (const s of p.length > size ? p.match(/[^.!?;]+[.!?;]*\s*/g) || [p] : [p]) {
    if (b && b.length + s.length > size) { out.push(b.trim()); b = ''; }
    b += s + (s === p ? '\n' : '');
  }
  if (b.trim()) out.push(b.trim());
  return out.flatMap(x => x.length > size * 2 ? x.match(new RegExp(`[\\s\\S]{1,${size}}`, 'g')) : [x]);
}
export function search(query, docs, limit = 8) {           // docs: [{id, title, text}]
  const q = [...new Set(stems(query))]; if (!q.length || !docs.length) return [];
  const sets = docs.map(d => { const w = stems(d.title + ' ' + d.text), m = new Map(); for (const x of w) m.set(x, (m.get(x) || 0) + 1); return { m, n: w.length }; });
  const avg = sets.reduce((s, x) => s + x.n, 0) / sets.length || 1, idf = new Map(q.map(w => { const n = sets.filter(s => s.m.has(w)).length; return [w, Math.log(1 + (docs.length - n + 0.5) / (n + 0.5))]; }));
  return docs.map((d, i) => { const s = sets[i]; let score = 0, hits = 0; for (const w of q) { const f = s.m.get(w); if (f) { hits++; score += idf.get(w) * f * 2.2 / (f + 1.2 * (0.25 + 0.75 * s.n / avg)); } } return { ...d, score, hits }; })
    .filter(x => x.hits >= Math.min(2, q.length)).sort((a, b) => b.score - a.score).slice(0, limit);
}

/* ---------- Сверка предложения с источниками ---------- */
const nums = s => (String(s).replace(/(\d)[\s\u00a0](?=\d{3}(?!\d))/g, '$1').match(/\d+(?:[.,]\d+)?/g) || []).map(x => x.replace(',', '.'));
const MONTHS = /(?<![а-я])(январ|феврал|март|апрел|ма[йяе](?![а-я])|июн|июл|август|сентябр|октябр|ноябр|декабр)/g;
const months = s => new Set((norm(s).match(MONTHS) || []).map(m => m.slice(0, 3) === 'мая' || m === 'май' || m === 'мае' ? 'май' : m));
export function verify(sentence, sources) {
  if (!sources.length) return 'нет источника';
  if (/_{3,}|\[[^\]]*\]|\((?:указ|укаж|номер|дата|фио|впис|уточн)[^)]*\)/i.test(sentence)) return 'осталось пустое место';
  const all = sources.map(s => s.text).join('\n'), have = new Set(nums(all)), miss = nums(sentence).filter(n => !have.has(n));
  if (miss.length) return `в источнике нет числа ${[...new Set(miss)].join(', ')}`;
  const ms = months(all), mm = [...months(sentence)].filter(m => !ms.has(m));
  if (mm.length) return 'в источнике другой месяц';
  const a = [...new Set(stems(sentence))], b = new Set(stems(all));
  if (a.length && a.filter(w => b.has(w)).length / a.length < 0.45) return 'слабо связано с источником';
  return '';
}
