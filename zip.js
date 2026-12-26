// Writes a .zip in the browser. Photos are already compressed, so files are stored as they are.
window.makeZip = (function () {
  const TABLE = Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function record(size, fields) {
    const v = new DataView(new ArrayBuffer(size));
    let at = 0;
    for (const [bytes, value] of fields) { if (bytes === 2) v.setUint16(at, value, true); else v.setUint32(at, value, true); at += bytes; }
    return v.buffer;
  }
  // files: [{ name, blob }] -> Blob
  return async function makeZip(files, date = new Date()) {
    const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
    const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    const body = [], directory = [];
    let offset = 0, dirSize = 0;
    for (const f of files) {
      const name = new TextEncoder().encode(f.name);
      const bytes = new Uint8Array(await f.blob.arrayBuffer());
      const common = [[2, 20], [2, 0x0800], [2, 0], [2, time], [2, day], [4, crc32(bytes)], [4, bytes.length], [4, bytes.length], [2, name.length], [2, 0]];
      body.push(record(30, [[4, 0x04034b50], ...common]), name, f.blob);
      directory.push(record(46, [[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), name);
      offset += 30 + name.length + bytes.length;
      dirSize += 46 + name.length;
    }
    const end = record(22, [[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, dirSize], [4, offset], [2, 0]]);
    return new Blob([...body, ...directory, end], { type: 'application/zip' });
  };
})();
