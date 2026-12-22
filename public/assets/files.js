'use strict';
/* Zip, сохранение файлов и чтение Excel. Без сторонних библиотек. */
/* ---------- ZIP без сжатия ---------- */
const CRC_T = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; }
  return t;
})();
function crc32(u8){ let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

function zipStore(files){            // [{name, text}] → Uint8Array
  const enc = new TextEncoder(), now = new Date();
  const dosT = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosD = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const local = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = enc.encode(f.text), crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, dosT, true); lh.setUint16(12, dosD, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    local.push(new Uint8Array(lh.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, dosT, true); ch.setUint16(14, dosD, true); ch.setUint32(16, crc, true);
    ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const csize = central.reduce((s, a) => s + a.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, csize, true); end.setUint32(16, offset, true);
  const all = [...local, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, a) => s + a.length, 0));
  let p = 0;
  for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}

function saveBytes(u8, name, mime){
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([u8], { type: mime || 'application/octet-stream' }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
/* Содержимое zip: Map имя → функция, возвращающая текст. */
function unzip(buf){
  const dv = new DataView(buf), out = new Map();
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 70000); i--) { if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) throw new Error('файл повреждён или сохранён в старом формате');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  for (let n = 0; n < count; n++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), loff = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nlen));
    out.set(name, async () => {
      const data = new Uint8Array(buf, loff + 30 + dv.getUint16(loff + 26, true) + dv.getUint16(loff + 28, true), csize);
      return method === 0 ? new TextDecoder().decode(data) : new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    });
    p += 46 + nlen + elen + clen;
  }
  return out;
}
/* Первый лист .xlsx → массив строк, в каждой массив ячеек-строк. */
async function readXlsx(buf){
  const z = unzip(buf), xml = async n => new DOMParser().parseFromString(await z.get(n)(), 'application/xml');
  const tag = (el, n) => [...el.getElementsByTagNameNS('*', n)];
  let sheet = 'xl/worksheets/sheet1.xml';
  if (z.has('xl/workbook.xml') && z.has('xl/_rels/workbook.xml.rels')) {
    const first = tag(await xml('xl/workbook.xml'), 'sheet')[0];
    const id = first && [...first.attributes].find(a => a.localName === 'id' && a.name !== 'sheetId');
    const rel = id && tag(await xml('xl/_rels/workbook.xml.rels'), 'Relationship').find(r => r.getAttribute('Id') === id.value);
    if (rel) sheet = rel.getAttribute('Target').startsWith('/') ? rel.getAttribute('Target').slice(1) : 'xl/' + rel.getAttribute('Target');
  }
  if (!z.has(sheet)) throw new Error('это не таблица Excel (.xlsx)');
  const text = el => tag(el, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('');
  const shared = z.has('xl/sharedStrings.xml') ? tag(await xml('xl/sharedStrings.xml'), 'si').map(text) : [];
  const rows = [];
  for (const r of tag(await xml(sheet), 'row')) {
    const cells = [];
    for (const c of tag(r, 'c')) {
      const ref = /^[A-Z]+/.exec(c.getAttribute('r') || ''), v = tag(c, 'v')[0], ty = c.getAttribute('t');
      const i = ref ? [...ref[0]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : cells.length;
      cells[i] = (ty === 's' ? shared[+(v && v.textContent)] || '' : ty === 'inlineStr' ? text(c) : v ? v.textContent : '').trim();
    }
    rows[(+r.getAttribute('r') || rows.length + 1) - 1] = Array.from(cells, x => x || '');
  }
  return Array.from(rows, r => r || []);
}
