// Lettore e scrittore ZIP minimi, senza dipendenze.
// Lettura: metodi "stored" (0) e "deflate" (8, via DecompressionStream nativo),
// ZIP64, "data descriptor" (flag 8, come negli archivi dati di Vinted).
// openZip() legge dal disco solo l'indice e i file richiesti (Blob.slice): un
// archivio da centinaia di MB non viene mai caricato tutto in memoria.
// Scrittura: solo "stored" (sufficiente per pacchetti di dati e foto JPEG).

const td = new TextDecoder();
const SIG_EOCD = 0x06054b50; const SIG_EOCD64 = 0x06064b50; const SIG_LOC64 = 0x07064b50;
const SIG_CEN = 0x02014b50; const SIG_LOCAL = 0x04034b50;
const MAX32 = 0xffffffff;

function u16(v, o) { return v.getUint16(o, true); }
function u32(v, o) { return v.getUint32(o, true); }
function u64(v, o) { return u32(v, o) + u32(v, o + 4) * 2 ** 32; }

async function inflateBlob(blob) {
  if (typeof DecompressionStream === 'undefined') throw new Error('Il browser non supporta la decompressione ZIP');
  const stream = blob.stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function findEocd(view, length) {
  for (let i = length - 22; i >= Math.max(0, length - 65557); i--) if (u32(view, i) === SIG_EOCD) return i;
  return -1;
}

// Indice centrale -> voci. sliceAt(inizio, lunghezza) restituisce un Blob dell'archivio.
function parseCentral(view, bytes, count, sliceAt) {
  const out = [];
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || u32(view, p) !== SIG_CEN) throw new Error('Indice ZIP danneggiato');
    const flags = u16(view, p + 8);
    const method = u16(view, p + 10);
    const crc = u32(view, p + 16);
    let csize = u32(view, p + 20);
    let usize = u32(view, p + 24);
    const nlen = u16(view, p + 28); const elen = u16(view, p + 30); const clen = u16(view, p + 32);
    let local = u32(view, p + 42);
    const nameBytes = bytes.subarray(p + 46, p + 46 + nlen);
    const name = flags & 0x800 ? td.decode(nameBytes) : Array.from(nameBytes, (b) => String.fromCharCode(b)).join('');
    if (csize === MAX32 || usize === MAX32 || local === MAX32) {
      // campo extra ZIP64 (0x0001): contiene solo i valori che valgono 0xFFFFFFFF
      for (let q = p + 46 + nlen; q + 4 <= p + 46 + nlen + elen;) {
        const id = u16(view, q); const sz = u16(view, q + 2);
        if (id === 0x0001) {
          let r = q + 4;
          if (usize === MAX32) { usize = u64(view, r); r += 8; }
          if (csize === MAX32) { csize = u64(view, r); r += 8; }
          if (local === MAX32) { local = u64(view, r); }
          break;
        }
        q += 4 + sz;
      }
    }
    p += 46 + nlen + elen + clen;
    const entry = {
      name, size: usize, compressedSize: csize, method, crc, dir: name.endsWith('/'),
      async raw() {
        if (flags & 1) throw new Error(`File protetto da password, non leggibile (${name})`);
        const head = new DataView(await sliceAt(local, 30).arrayBuffer());
        if (u32(head, 0) !== SIG_LOCAL) throw new Error(`Archivio ZIP danneggiato (${name})`);
        return sliceAt(local + 30 + u16(head, 26) + u16(head, 28), csize);
      },
      async read() {
        const data = await entry.raw();
        if (method === 0) return new Uint8Array(await data.arrayBuffer());
        if (method === 8) return inflateBlob(data);
        throw new Error(`Metodo di compressione ${method} non supportato (${name})`);
      },
      // Il contenuto come Blob: per i file non compressi è solo un riferimento al disco.
      async blob(type = '') {
        if (method === 0) { const d = await entry.raw(); return type ? d.slice(0, d.size, type) : d; }
        return new Blob([await entry.read()], { type });
      },
    };
    out.push(entry);
  }
  return out;
}

/**
 * Apre un archivio ZIP leggendo solo l'indice; i file si leggono su richiesta.
 * @param {Blob|File|ArrayBuffer|Uint8Array} source
 * @returns {Promise<{name: string, size: number, dir: boolean, read: () => Promise<Uint8Array>, blob: (type?: string) => Promise<Blob>}[]>}
 */
export async function openZip(source) {
  const blob = source instanceof Blob ? source : new Blob([source]);
  if (blob.size < 22) throw new Error('Non è un archivio ZIP valido');
  const tailLen = Math.min(blob.size, 65557 + 20);
  const tailStart = blob.size - tailLen;
  const tail = new DataView(await blob.slice(tailStart).arrayBuffer());
  const eocd = findEocd(tail, tailLen);
  if (eocd < 0) throw new Error('Non è un archivio ZIP valido');
  let count = u16(tail, eocd + 10);
  let cdSize = u32(tail, eocd + 12);
  let cdOffset = u32(tail, eocd + 16);
  if (count === 0xffff || cdSize === MAX32 || cdOffset === MAX32) {
    const loc = eocd - 20;
    if (loc < 0 || u32(tail, loc) !== SIG_LOC64) throw new Error('Archivio ZIP64 danneggiato');
    const off = u64(tail, loc + 8);
    const z = new DataView(await blob.slice(off, off + 56).arrayBuffer());
    if (u32(z, 0) !== SIG_EOCD64) throw new Error('Archivio ZIP64 danneggiato');
    count = u64(z, 32); cdSize = u64(z, 40); cdOffset = u64(z, 48);
  }
  const cd = await blob.slice(cdOffset, cdOffset + cdSize).arrayBuffer();
  return parseCentral(new DataView(cd), new Uint8Array(cd), count, (start, len) => blob.slice(start, start + len));
}

/**
 * Legge l'indice di un archivio ZIP già in memoria.
 * @param {ArrayBuffer} buffer
 */
export function readZip(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const eocd = findEocd(view, bytes.length);
  if (eocd < 0) throw new Error('Non è un archivio ZIP valido');
  const count = u16(view, eocd + 10);
  const cdSize = u32(view, eocd + 12);
  const cdOffset = u32(view, eocd + 16);
  if (count === 0xffff || cdOffset === MAX32) throw new Error('Archivio ZIP64: usa openZip');
  const whole = new Blob([bytes]);
  const cd = bytes.slice(cdOffset, cdOffset + cdSize);
  return parseCentral(new DataView(cd.buffer), cd, count, (start, len) => whole.slice(start, start + len));
}

// ---------------------------------------------------------------- Scrittura

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Come writeZip, ma accetta anche Blob (per esempio le foto) senza tenerli
 * tutti in memoria come array: ogni Blob si legge una volta per il CRC.
 * @param {{name: string, data: Blob|Uint8Array|string}[]} files
 * @returns {Promise<Blob>}
 */
export async function writeZipAsync(files) {
  const te = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = te.encode(f.name);
    let data = f.data;
    let crc; let size;
    if (data instanceof Blob) {
      crc = crc32(new Uint8Array(await data.arrayBuffer()));
      size = data.size;
    } else {
      if (typeof data === 'string') data = te.encode(data);
      crc = crc32(data);
      size = data.length;
    }
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(8, 0, true);
    h.setUint32(14, crc, true); h.setUint32(18, size, true); h.setUint32(22, size, true);
    h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x800, true);
    c.setUint32(16, crc, true); c.setUint32(20, size, true); c.setUint32(24, size, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + size;
  }
  const csize = central.reduce((s, x) => s + x.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, csize, true); e.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/zip' });
}

/**
 * Crea un archivio ZIP (senza compressione).
 * @param {{name: string, data: Uint8Array|string}[]} files
 * @returns {Blob}
 */
export function writeZip(files) {
  const te = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = te.encode(f.name);
    const data = typeof f.data === 'string' ? te.encode(f.data) : f.data;
    const crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(8, 0, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true);
    h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x800, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const csize = central.reduce((s, x) => s + x.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, csize, true); e.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/zip' });
}
