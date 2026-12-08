const EVA_ZIP_DECODER = new TextDecoder();
const EVA_ZIP_TAIL_SIZE = 1024 * 1024;

async function evaReadZip(file) {
  const central = await evaReadZipCentralDirectoryFromFile(file);
  const entries = new Map();
  if (central.length) {
    for (const entry of central) {
      if (entry.name.endsWith("/")) continue;
      entries.set(entry.name, new EvaZipLazyEntry(file, entry));
    }
    return entries;
  }

  if (file.size > 512 * 1024 * 1024) {
    throw new Error("ZIP troppo grande senza directory centrale leggibile.");
  }
  return evaReadZipSmallFallback(file);
}

class EvaZipLazyEntry {
  constructor(file, entry) {
    this.file = file;
    this.name = entry.name;
    this.method = entry.method;
    this.flags = entry.flags;
    this.compressedSize = entry.compressedSize;
    this.uncompressedSize = entry.uncompressedSize;
    this.localOffset = entry.localOffset;
    this.size = entry.uncompressedSize || entry.compressedSize || 0;
    this.type = evaMimeFromName(entry.name);
  }

  async blob() {
    const header = new Uint8Array(await this.file.slice(this.localOffset, this.localOffset + 30).arrayBuffer());
    const view = new DataView(header.buffer);
    if (header.length < 30 || view.getUint32(0, true) !== 0x04034b50) {
      throw new Error(`Voce ZIP non valida: ${this.name}`);
    }
    const nameLength = view.getUint16(26, true);
    const extraLength = view.getUint16(28, true);
    const dataStart = this.localOffset + 30 + nameLength + extraLength;
    const packed = this.file.slice(dataStart, dataStart + this.compressedSize);
    if (this.method === 0) return packed;
    if (this.method === 8 && typeof DecompressionStream !== "undefined") {
      const stream = packed.stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return await new Response(stream).blob();
    }
    throw new Error(`Compressione ZIP non supportata (${this.method}) per ${this.name}.`);
  }

  async text() {
    return (await this.blob()).text();
  }

  async arrayBuffer() {
    return (await this.blob()).arrayBuffer();
  }

  stream() {
    return this.blob().then(blob => blob.stream());
  }
}

async function evaReadZipCentralDirectoryFromFile(file) {
  const tailStart = Math.max(0, file.size - EVA_ZIP_TAIL_SIZE);
  const tail = new Uint8Array(await file.slice(tailStart).arrayBuffer());
  const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const eocdInTail = evaFindSignatureBackwards(tail, tailView, 0x06054b50, Math.max(0, tail.length - 22), 0);
  if (eocdInTail < 0) return [];

  let totalEntries = tailView.getUint16(eocdInTail + 10, true);
  let centralSize = tailView.getUint32(eocdInTail + 12, true);
  let centralOffset = tailView.getUint32(eocdInTail + 16, true);

  if (totalEntries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    const locatorInTail = evaFindZip64Locator(tail, tailView, eocdInTail);
    if (locatorInTail < 0) throw new Error("ZIP64 rilevato ma locator non trovato.");
    const zip64Offset = evaReadUint64(tailView, locatorInTail + 8);
    const record = new Uint8Array(await file.slice(zip64Offset, zip64Offset + 76).arrayBuffer());
    const recordView = new DataView(record.buffer, record.byteOffset, record.byteLength);
    if (recordView.getUint32(0, true) !== 0x06064b50) throw new Error("Directory ZIP64 non valida.");
    totalEntries = evaReadUint64(recordView, 32);
    centralSize = evaReadUint64(recordView, 40);
    centralOffset = evaReadUint64(recordView, 48);
  }

  const centralBytes = new Uint8Array(await file.slice(centralOffset, centralOffset + centralSize).arrayBuffer());
  return evaParseCentralDirectory(centralBytes, totalEntries);
}

function evaParseCentralDirectory(bytes, totalEntries) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = [];
  let offset = 0;
  for (let index = 0; index < totalEntries && offset + 46 <= bytes.length; index++) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    let compressedSize = view.getUint32(offset + 20, true);
    let uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    let localOffset = view.getUint32(offset + 42, true);
    const nameStart = offset + 46;
    const nameBytes = bytes.slice(nameStart, nameStart + nameLength);
    const name = EVA_ZIP_DECODER.decode(nameBytes);
    const extra = bytes.slice(nameStart + nameLength, nameStart + nameLength + extraLength);
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      const zip64 = evaReadZip64Extra(extra, { compressedSize, uncompressedSize, localOffset });
      compressedSize = zip64.compressedSize;
      uncompressedSize = zip64.uncompressedSize;
      localOffset = zip64.localOffset;
    }
    entries.push({ name, flags, method, compressedSize, uncompressedSize, localOffset });
    offset = nameStart + nameLength + extraLength + commentLength;
  }
  return entries;
}

function evaReadZip64Extra(extra, values) {
  const view = new DataView(extra.buffer, extra.byteOffset, extra.byteLength);
  let offset = 0;
  const result = { ...values };
  while (offset + 4 <= extra.length) {
    const headerId = view.getUint16(offset, true);
    const size = view.getUint16(offset + 2, true);
    offset += 4;
    if (headerId === 0x0001) {
      let cursor = offset;
      if (result.uncompressedSize === 0xffffffff && cursor + 8 <= offset + size) {
        result.uncompressedSize = evaReadUint64(view, cursor); cursor += 8;
      }
      if (result.compressedSize === 0xffffffff && cursor + 8 <= offset + size) {
        result.compressedSize = evaReadUint64(view, cursor); cursor += 8;
      }
      if (result.localOffset === 0xffffffff && cursor + 8 <= offset + size) {
        result.localOffset = evaReadUint64(view, cursor); cursor += 8;
      }
      return result;
    }
    offset += size;
  }
  return result;
}

function evaFindZip64Locator(tail, view, eocdInTail) {
  const start = Math.max(0, eocdInTail - 1024);
  return evaFindSignatureBackwards(tail, view, 0x07064b50, eocdInTail - 20, start);
}

function evaFindSignatureBackwards(bytes, view, signature, start, minOffset) {
  for (let offset = Math.min(start, bytes.length - 4); offset >= minOffset; offset--) {
    if (view.getUint32(offset, true) === signature) return offset;
  }
  return -1;
}

function evaReadUint64(view, offset) {
  const value = view.getBigUint64(offset, true);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("ZIP troppo grande per questo browser.");
  return Number(value);
}

async function evaReadZipSmallFallback(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const entries = new Map();
  let offset = 0;
  while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    const flags = view.getUint16(offset + 6, true);
    const method = view.getUint16(offset + 8, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    if (flags & 0x08) throw new Error("ZIP non leggibile: manca la directory centrale.");
    const nameStart = offset + 30;
    const name = EVA_ZIP_DECODER.decode(bytes.slice(nameStart, nameStart + nameLength));
    const dataStart = nameStart + nameLength + extraLength;
    const blob = await evaInflatePackedZipData(bytes.slice(dataStart, dataStart + compressedSize), method);
    if (!name.endsWith("/")) entries.set(name, blob);
    offset = dataStart + compressedSize;
  }
  if (!entries.size) throw new Error("Lo ZIP e vuoto o non riconosciuto.");
  return entries;
}

async function evaInflatePackedZipData(packed, method) {
  if (method === 0) return new Blob([packed]);
  if (method === 8 && typeof DecompressionStream !== "undefined") {
    const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return await new Response(stream).blob();
  }
  throw new Error(`Compressione ZIP non supportata (${method}).`);
}

function evaMimeFromName(name = "") {
  if (/\.png$/i.test(name)) return "image/png";
  if (/\.webp$/i.test(name)) return "image/webp";
  if (/\.gif$/i.test(name)) return "image/gif";
  if (/\.jpe?g$/i.test(name)) return "image/jpeg";
  if (/\.(?:txt|md|text)$/i.test(name)) return "text/plain";
  if (/\.csv$/i.test(name)) return "text/csv";
  return "";
}
