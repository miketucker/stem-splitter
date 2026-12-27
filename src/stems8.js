/* 8-channel stem WAV: 24-bit PCM, channels 1-2 drums, 3-4 bass, 5-6 vocals,
 * 7-8 other (same stem order as the SP-1 tracks). */
"use strict";
(function(root){
  const STEMS = ["drums", "bass", "vocals", "other"];

  /* channels: array of equal-length Float32Array -> WAVE_FORMAT_EXTENSIBLE, 24-bit */
  function wav24(channels, rate){
    const nch = channels.length, n = channels[0].length, data = n * nch * 3;
    const out = new Uint8Array(68 + data), v = new DataView(out.buffer);
    const tag = (o, s) => { for (let i = 0; i < 4; i++) out[o + i] = s.charCodeAt(i); };
    tag(0, "RIFF"); v.setUint32(4, 60 + data, true); tag(8, "WAVE");
    tag(12, "fmt "); v.setUint32(16, 40, true);
    v.setUint16(20, 0xFFFE, true); v.setUint16(22, nch, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * nch * 3, true);
    v.setUint16(32, nch * 3, true); v.setUint16(34, 24, true);
    v.setUint16(36, 22, true); v.setUint16(38, 24, true);
    v.setUint32(40, 0, true);                       // no speaker layout: these are stems
    out.set([1,0,0,0, 0,0,16,0, 128,0,0,170,0,56,155,113], 44);   // PCM subformat GUID
    tag(60, "data"); v.setUint32(64, data, true);
    let o = 68;
    for (let i = 0; i < n; i++) for (let c = 0; c < nch; c++){
      const x = Math.max(-8388608, Math.min(8388607, Math.round(channels[c][i] * 8388608)));
      out[o++] = x & 255; out[o++] = (x >> 8) & 255; out[o++] = (x >> 16) & 255;
    }
    return out;
  }

  /* Walk the RIFF chunks; returns {channels, rate, bits, format, dataOff, dataLen}. */
  function wavInfo(buf){
    const v = new DataView(buf);
    const tag = o => String.fromCharCode(v.getUint8(o), v.getUint8(o+1), v.getUint8(o+2), v.getUint8(o+3));
    if (buf.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
    let fmt = null;
    for (let o = 12; o + 8 <= buf.byteLength; ){
      const id = tag(o), len = v.getUint32(o + 4, true);
      if (id === "fmt "){
        let format = v.getUint16(o + 8, true);
        if (format === 0xFFFE) format = v.getUint16(o + 32, true);
        fmt = {format, channels: v.getUint16(o + 10, true), rate: v.getUint32(o + 12, true), bits: v.getUint16(o + 22, true)};
      } else if (id === "data" && fmt) return {...fmt, dataOff: o + 8, dataLen: len};
      o += 8 + len + (len & 1);
    }
    return null;
  }

  /* 8-channel WAV -> {rate, stems: {drums: [L, R], ...}} */
  function splitStems8(buf){
    const w = wavInfo(buf);
    if (!w || w.channels !== 8) throw new Error("not an 8-channel WAV");
    const v = new DataView(buf), bytes = w.bits / 8;
    let read;
    if (w.format === 1 && w.bits === 16) read = o => v.getInt16(o, true) / 32768;
    else if (w.format === 1 && w.bits === 24) read = o => ((v.getUint16(o, true) | (v.getInt8(o + 2) << 16))) / 8388608;
    else if (w.format === 3 && w.bits === 32) read = o => v.getFloat32(o, true);
    else throw new Error(`unsupported WAV: format ${w.format}, ${w.bits}-bit`);
    const n = Math.floor(Math.min(w.dataLen, buf.byteLength - w.dataOff) / (8 * bytes));
    const ch = Array.from({length: 8}, () => new Float32Array(n));
    for (let i = 0, o = w.dataOff; i < n; i++) for (let c = 0; c < 8; c++, o += bytes) ch[c][i] = read(o);
    const stems = {};
    STEMS.forEach((name, k) => stems[name] = [ch[2*k], ch[2*k+1]]);
    return {rate: w.rate, stems};
  }

  const api = {STEMS, wav24, wavInfo, splitStems8};
  if (typeof module !== "undefined") module.exports = api; else root.Stems8 = api;
})(this);
