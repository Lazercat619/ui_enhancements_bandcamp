// MD5 of a text (as UTF-8), in hex: Subsonic's login token is md5(password + salt)
// (background/playlists.js), and the browser's crypto.subtle has no MD5. RFC 1321; the unit tests
// check it against the RFC's own examples. Not for anything that needs a secure hash.
// Defines globalThis.Md5.
(() => {
  if (globalThis.Md5) return;

  // Per-round shift amounts, and the sines table: K[i] = floor(abs(sin(i + 1)) * 2^32).
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);

  function hex(text) {
    const bytes = new TextEncoder().encode(String(text));
    // Padding: a 1 bit, zeros to 56 bytes mod 64, then the length in bits (64 bits, little-endian).
    const length = ((bytes.length + 8) >> 6 << 6) + 64;
    const data = new Uint8Array(length);
    data.set(bytes);
    data[bytes.length] = 0x80;
    const view = new DataView(data.buffer);
    view.setUint32(length - 8, (bytes.length * 8) >>> 0, true);
    view.setUint32(length - 4, Math.floor(bytes.length / 0x20000000), true);

    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    const M = new Uint32Array(16);
    for (let offset = 0; offset < length; offset += 64) {
      for (let i = 0; i < 16; i++) M[i] = view.getUint32(offset + i * 4, true);
      let a = a0, b = b0, c = c0, d = d0;
      for (let i = 0; i < 64; i++) {
        let f, g;
        if (i < 16) { f = (b & c) | (~b & d); g = i; }
        else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
        else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
        else { f = c ^ (b | ~d); g = (7 * i) % 16; }
        const sum = (a + f + K[i] + M[g]) >>> 0;
        const shift = S[(i >> 4) * 4 + (i % 4)];
        a = d;
        d = c;
        c = b;
        b = (b + ((sum << shift) | (sum >>> (32 - shift)))) >>> 0;
      }
      a0 = (a0 + a) >>> 0;
      b0 = (b0 + b) >>> 0;
      c0 = (c0 + c) >>> 0;
      d0 = (d0 + d) >>> 0;
    }
    const out = new DataView(new ArrayBuffer(16));
    [a0, b0, c0, d0].forEach((word, i) => out.setUint32(i * 4, word, true));
    return [...new Uint8Array(out.buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  globalThis.Md5 = { hex };
})();
