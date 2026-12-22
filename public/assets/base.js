'use strict';
/* Общие помощники интерфейса: запросы, окна, вход, загрузка таблиц, Word. */
const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';
const dRu = s => s ? s.slice(0, 10).split('-').reverse().join('.') : '';
const when = ts => { const d = new Date(ts); return d.toLocaleDateString('ru-RU') + ' ' + d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); };
let ME = null, CFG = {}, ROLES = {};
function toast(t, ms) { const e = document.createElement('div'); e.className = 'toast'; e.textContent = t; $('#toasts').append(e); while ($('#toasts').children.length > 3) $('#toasts').firstChild.remove(); setTimeout(() => e.remove(), ms || 3200); }
async function api(m, p, body, o) {
  o = o || {}; const raw = body instanceof Blob; let r;
  try { r = await fetch('/api/' + p, { method: m, signal: o.signal, headers: body ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}, body: raw ? body : body ? JSON.stringify(body) : undefined }); }
  catch (e) { if (e.name === 'AbortError') throw e; throw new Error('нет связи с сервером'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 401 && ME) { ME = null; gate('login', 'Сеанс закончился, войдите ещё раз.'); } if (j.mustChange) passDlg(true); throw Object.assign(new Error(j.error || 'ошибка ' + r.status), { status: r.status }); }
  return j;
}
const safe = fn => async (...a) => { try { return await fn(...a); } catch (e) { if (e.name !== 'AbortError') toast(cap(e.message), 6000); } };
/* Окно: закрывается, только если onOk выполнился без ошибки. */
function dlg({ title, html, ok = 'Сохранить', wide, onOk, forced, danger }) {
  const d = $('#dlg'); d.className = wide ? 'wide' : ''; $('#dlgT').textContent = title; $('#dlgB').innerHTML = html; $('.derr', d).textContent = '';
  const o = $('#dlgO'); o.textContent = ok; o.hidden = !onOk; o.disabled = false; o.className = 'btn ' + (danger ? 'danger' : 'pri'); $('#dlgC').hidden = !!forced; $('#dlgC').textContent = onOk ? 'Отмена' : 'Закрыть';
  d.oncancel = e => { if (forced) e.preventDefault(); };
  return new Promise(res => {
    let done = false; d.onclose = () => { if (!d.open && !done) { done = true; res(false); } };
    $('form', d).onsubmit = async e => {
      if (e.submitter && e.submitter.value === 'cancel') return;
      e.preventDefault(); if (!onOk || o.disabled) return; o.disabled = true;
      try { const v = await onOk(); done = true; d.close(); res(v === undefined ? true : v); } catch (x) { $('.derr', d).textContent = cap(x.message); } finally { o.disabled = false; }
    };
    if (!d.open) d.showModal(); d.scrollTop = 0;
  });
}
const ask = (title, text, ok, danger) => dlg({ title, html: `<p>${esc(text)}</p>`, ok, danger, onOk: () => true });
const V = id => $('#' + id).value.trim();
const fld = (id, label, value, o) => { o = o || {}; const a = `id="${id}" ${o.attr || ''}`; return `<label class="fld ${o.g || 'g6'}"><span>${esc(label)}</span>${o.opts ? `<select ${a}>${o.opts.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(value ?? '') ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>` : o.rows ? `<textarea ${a} rows="${o.rows}" placeholder="${esc(o.ph || '')}">${esc(value)}</textarea>` : `<input ${a} type="${o.type || 'text'}" value="${esc(value)}" placeholder="${esc(o.ph || '')}">`}</label>`; };

/* ---------- Простой экран: одно главное действие, остальное в «Ещё» ---------- */
const more = (items, label) => { items = items.filter(Boolean); return items.length ? `<details class="mn noprint"><summary>${label || 'Ещё'}</summary><div>${items.join('')}</div></details>` : ''; };
const back = (href, text) => `<a class="back noprint" href="${href}">← ${text}</a>`;
/* Раскрывающийся раздел помнит, открыл ли его человек, пока открыта страница. */
const OPEN = {}, det = (key, title, html, open) => `<details class="det" data-k="${esc(key)}"${(OPEN[key] ?? open) ? ' open' : ''}><summary>${title}</summary><div>${html}</div></details>`;
document.addEventListener('toggle', e => { if (e.target.dataset && e.target.dataset.k) OPEN[e.target.dataset.k] = e.target.open; }, true);
document.addEventListener('click', e => { for (const d of $$('details.mn[open]')) if (!d.contains(e.target) || e.target.closest('.mn>div a,.mn>div button')) d.open = false; });
document.addEventListener('keydown', e => { if (e.key === 'Escape') for (const d of $$('details.mn[open]')) { d.open = false; $('summary', d).focus(); } });
/* Дождаться списка моделей ИИ, но не дольше секунды: экран важнее. */
const soon = p => Promise.race([p, new Promise(r => setTimeout(r, 1000))]);

/* ---------- Вход ---------- */
function gate(kind, note) {
  const f = $('#gateForm'), pw = (id, l, a) => fld(id, l, '', { type: 'password', attr: `required autocomplete="${a}"` });
  $('#gate').hidden = !kind; $('#gateErr').textContent = ''; if (!kind) return;
  $('#gateText').textContent = note || { login: 'КУАМ. Войдите под своей учётной записью.', setup: 'Первый запуск. Создайте администратора.', remote: 'Программа ещё не настроена. Первую настройку выполняют на компьютере, где она установлена.' }[kind];
  f.innerHTML = kind === 'login' ? fld('l1', 'Логин', '', { attr: 'required autocomplete="username"' }) + pw('l2', 'Пароль', 'current-password') + '<button class="btn pri">Войти</button>'
    : kind === 'setup' ? fld('l0', 'Фамилия и имя', '', { attr: 'required' }) + fld('l1', 'Логин', '', { attr: 'required autocomplete="username"' }) + pw('l2', 'Пароль, от 8 символов', 'new-password') + pw('l3', 'Пароль ещё раз', 'new-password') + '<button class="btn pri">Начать работу</button>' : '';
  f.onsubmit = async e => { e.preventDefault(); const b = $('button', f); b.disabled = true; $('#gateErr').textContent = '';
    try { const p = $('#l2').value; if (kind === 'setup') { if (p !== $('#l3').value) throw new Error('пароли не совпадают'); await api('POST', 'setup', { name: V('l0'), login: V('l1'), password: p }); } else await api('POST', 'login', { login: V('l1'), password: p }); await start(); }
    catch (x) { $('#gateErr').textContent = cap(x.message); } finally { b.disabled = false; } };
}
function passDlg(forced) {
  const pw = (id, l, a) => fld(id, l, '', { type: 'password', attr: `required autocomplete="${a}"` });
  dlg({ title: 'Смена пароля', forced, ok: 'Сменить', html: `${forced ? '<p class="note" style="margin-bottom:12px">Вам выдали временный пароль. Придумайте свой: его не узнает даже администратор.</p>' : ''}<div class="grid">${pw('w1', 'Текущий пароль', 'current-password') + pw('w2', 'Новый пароль, от 8 символов', 'new-password') + pw('w3', 'Новый пароль ещё раз', 'new-password')}</div>`,
    onOk: async () => { if ($('#w2').value !== $('#w3').value) throw new Error('новые пароли не совпадают'); await api('POST', 'password', { old: $('#w1').value, password: $('#w2').value }); } }).then(v => { if (v) { toast('Пароль изменён'); if (forced) start(); } });
}

/* ---------- Файлы ---------- */
function pick(accept, multiple) { return new Promise(r => { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.multiple = !!multiple; i.className = 'picker'; i.hidden = true; document.body.append(i); i.onchange = () => { r([...i.files]); i.remove(); }; i.oncancel = () => { r([]); i.remove(); }; i.click(); }); }
function parseCsv(t) {
  t = t.replace(/^\ufeff/, ''); const l = t.split('\n')[0], d = [';', '\t', ','].sort((a, b) => l.split(b).length - l.split(a).length)[0], rows = [[]]; let c = '', q = false;
  for (let i = 0; i < t.length; i++) { const x = t[i]; if (q) { if (x === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += x; } else if (x === '"') q = true; else if (x === d) { rows.at(-1).push(c); c = ''; } else if (x === '\n') { rows.at(-1).push(c.replace(/\r$/, '')); c = ''; rows.push([]); } else c += x; }
  rows.at(-1).push(c); return rows;
}
async function readTable(f) {
  if (/\.xlsx$/i.test(f.name)) return readXlsx(await f.arrayBuffer());
  if (!/\.(csv|txt)$/i.test(f.name)) throw new Error('нужен файл .xlsx или .csv. Старый .xls сохраните в Excel как .xlsx');
  const b = await f.arrayBuffer(); try { return parseCsv(new TextDecoder('utf-8', { fatal: true }).decode(b)); } catch (e) { return parseCsv(new TextDecoder('windows-1251').decode(b)); }
}
/* Загрузка таблицы: распознаёт заголовки, показывает сопоставление и результат до записи.
   cols: [ключ, название, выражение]; check(rows) → html; save(rows). Первая колонка обязательна. */
async function importTable({ title, cols, check, save }) {
  const [f] = await pick('.xlsx,.csv'); if (!f) return false;
  const rows = await readTable(f); let head = -1, best = 1;
  rows.slice(0, 25).forEach((r, i) => { const n = cols.filter(c => r.some(x => c[2].test(String(x).trim()))).length; if (n > best) { best = n; head = i; } });
  if (head < 0) throw new Error('не нашёл строку заголовков. Нужны колонки: ' + cols.slice(0, 4).map(c => c[1]).join(', '));
  const names = rows[head].map(x => String(x || '').replace(/\s+/g, ' ').trim()), map = {};
  for (const c of cols) { const i = names.findIndex((x, i) => x && c[2].test(x) && !Object.values(map).includes(i)); if (i >= 0) map[c[0]] = i; }
  const build = () => rows.slice(head + 1).map(r => Object.fromEntries(cols.map(c => [c[0], map[c[0]] === undefined ? '' : String(r[map[c[0]]] || '').trim()]))).filter(r => r[cols[0][0]]);
  const show = async () => { const el = $('#imR'), o = $('#dlgO'); o.disabled = true; const list = build(); if (!list.length) { el.innerHTML = `<div class="msg err">Нет строк с колонкой «${esc(cols[0][1])}»</div>`; return; }
    try { el.innerHTML = await check(list) + `<div class="tw" style="margin-top:10px"><table><thead><tr>${cols.map(c => `<th>${esc(c[1])}</th>`).join('')}</tr></thead><tbody>${list.slice(0, 5).map(r => `<tr>${cols.map(c => `<td>${esc(r[c[0]])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`; o.disabled = false; } catch (e) { el.innerHTML = `<div class="msg err">${esc(cap(e.message))}</div>`; } };
  const p = dlg({ title: `${title}: ${f.name}`, wide: true, ok: 'Загрузить', html: `<p class="note" style="margin-bottom:12px">Проверьте, что колонки распознаны верно.</p><div class="grid">${cols.map(c => fld('im_' + c[0], c[1], map[c[0]] ?? '', { g: 'g2', opts: [['', '— нет —'], ...names.map((n, i) => [i, n]).filter(x => x[1])] })).join('')}</div><div id="imR" style="margin-top:12px"></div>`, onOk: () => save(build()) });
  for (const c of cols) $('#im_' + c[0]).onchange = e => { if (e.target.value === '') delete map[c[0]]; else map[c[0]] = +e.target.value; show(); };
  show(); return p;
}

/* ---------- Word ---------- */
/* blocks: ['h1'|'h2'|'h3'|'p'|'note'|'li', текст или [{t,b,i,hl}]] | ['table', [[…]], [ширины]] | ['break'] */
function wordFile(blocks) {
  const x = s => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const run = (r, sz, b) => String(r.t).split('\n').map((t, i) => `<w:r><w:rPr>${b || r.b ? '<w:b/>' : ''}${r.i ? '<w:i/>' : ''}${sz ? `<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>` : ''}${r.hl ? '<w:highlight w:val="yellow"/>' : ''}</w:rPr>${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${x(t)}</w:t></w:r>`).join('');
  const runs = (v, sz, b) => (Array.isArray(v) ? v : [{ t: v }]).map(r => run(typeof r === 'string' ? { t: r } : r, sz, b)).join('');
  const st = { h1: 'Heading1', h2: 'Heading2', h3: 'Heading3' };
  const para = (k, v) => st[k] ? `<w:p><w:pPr><w:pStyle w:val="${st[k]}"/></w:pPr>${runs(v)}</w:p>` : k === 'note' ? `<w:p><w:pPr><w:spacing w:after="60"/></w:pPr>${runs((Array.isArray(v) ? v : [{ t: v }]).map(r => ({ ...r, i: true })), 20)}</w:p>` : k === 'li' ? `<w:p><w:pPr><w:spacing w:after="40"/><w:ind w:left="425" w:hanging="283"/></w:pPr>${runs('–  ')}${runs(v)}</w:p>` : `<w:p><w:pPr><w:spacing w:after="100"/><w:ind w:firstLine="567"/><w:jc w:val="both"/></w:pPr>${runs(v)}</w:p>`;
  const W = 9637, table = (rows, ws) => { const s = ws.reduce((a, b) => a + b, 0), w = ws.map(v => Math.round(W * v / s)), bd = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(k => `<w:${k} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`).join('');
    return `<w:tbl><w:tblPr><w:tblW w:w="${W}" w:type="dxa"/><w:tblBorders>${bd}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="70" w:type="dxa"/><w:right w:w="70" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${w.map(v => `<w:gridCol w:w="${v}"/>`).join('')}</w:tblGrid>${rows.map((r, i) => `<w:tr><w:trPr><w:cantSplit/>${i ? '' : '<w:tblHeader/>'}</w:trPr>${r.map((c, j) => `<w:tc><w:tcPr><w:tcW w:w="${w[j]}" w:type="dxa"/>${i ? '' : '<w:shd w:val="clear" w:color="auto" w:fill="E8EEEC"/>'}</w:tcPr><w:p>${runs(c, 20, !i)}</w:p></w:tc>`).join('')}</w:tr>`).join('')}</w:tbl><w:p/>`; };
  const body = blocks.map(b => b[0] === 'table' ? table(b[1], b[2]) : b[0] === 'break' ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' : para(b[0], b[1])).join('');
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', N = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', P = 'http://schemas.openxmlformats.org/package/2006/', O = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', C = 'application/vnd.openxmlformats-officedocument.wordprocessingml.';
  const h = (n, sz, bf) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="a"/><w:next w:val="a"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${bf}" w:after="120"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr></w:style>`;
  return zipStore([
    { name: '[Content_Types].xml', text: `${X}<Types xmlns="${P}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${C}document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${C}styles+xml"/><Override PartName="/word/footer1.xml" ContentType="${C}footer+xml"/></Types>` },
    { name: '_rels/.rels', text: `${X}<Relationships xmlns="${P}relationships"><Relationship Id="rId1" Type="${O}/officeDocument" Target="word/document.xml"/></Relationships>` },
    { name: 'word/document.xml', text: `${X}<w:document ${N} xmlns:r="${O}"><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="851" w:bottom="1134" w:left="1418" w:header="709" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>` },
    { name: 'word/styles.xml', text: `${X}<w:styles ${N}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="ru-RU"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="a"><w:name w:val="Normal"/><w:qFormat/></w:style>${h(1, 32, 360)}${h(2, 28, 300)}${h(3, 24, 220)}</w:styles>` },
    { name: 'word/footer1.xml', text: `${X}<w:ftr ${N}><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>` },
    { name: 'word/_rels/document.xml.rels', text: `${X}<Relationships xmlns="${P}relationships"><Relationship Id="rId1" Type="${O}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${O}/footer" Target="footer1.xml"/></Relationships>` }
  ]);
}
