/* Load songs onto an SP-1 running Teenage Engineering's factory firmware.
 * Nothing is flashed: this only writes the song storage (eMMC), in the
 * bootloader's transfer mode.
 *
 * Storage is one "album": an index sector, then each song's audio, then an end
 * marker. Format: https://github.com/timknapen/SP-1-dev/wiki (Audio format,
 * Album metadata format). Serial commands follow the Solderless stem loader.
 *
 * Packets are COBS-framed [0x51, seq, cmd, len, payload, crc8], 0x00-terminated. */
"use strict";
(function(root){
  const SECTOR = 8192, FRAMES = 340, BLOCK = 2048, CHUNK = 128, RATE = 48000;
  const MAX_SECTORS = 0x76000;
  const MAX_SONGS = Math.floor((SECTOR - 82) / 136);    // as many entries as the index sector holds
  const MAX_TEXT = 57;                                  // bytes; longer titles break the serial replies
  const MAGIC = "ALBUM_PRESENT";

  /* The album the SP-1 shipped with. It occupies sectors 1..0x38EE4; keeping it
   * means listing it in the index and writing new songs after it. */
  const FACTORY = [
    ["Every Hour", 0x1, 0x3E38, 77], ["Selah", 0x3E39, 0x5C15, 130.3], ["Follow God", 0x9A4E, 0x3A8E, 90.1],
    ["Closed On Sunday", 0xD4DC, 0x55DE, 97.9], ["On God", 0x12ABA, 0x4C3D, 73], ["Everything We Need", 0x176F7, 0x4118, 116.8],
    ["Water", 0x1B80F, 0x5E95, 81.6], ["God Is", 0x216A4, 0x7174, 104.9], ["Hands On", 0x28818, 0x7193, 77.9],
    ["Use This Gospel", 0x2F9AB, 0x787D, 148], ["Jesus Is Lord", 0x37228, 0x1CBC, 78.8],
  ].map(([title, offset, length, bpm]) => ({artist: "Kanye West", title, offset, length, bpm}));
  const FACTORY_END = 0x38EE5;

  /* ---- audio ---- */
  const sectorsFor = frames => Math.ceil(frames / FRAMES);
  const to24 = x => Math.max(-8388608, Math.min(8388607, Math.round(x * 8388608)));

  /* 8 Float32Arrays at 48 kHz (drums L/R, bass, vocals, other) -> song sectors. */
  function encodeSong(channels, bpm){
    const frames = channels[0].length, sectors = sectorsFor(frames);
    const out = new Uint8Array(sectors * SECTOR);
    bpm = Math.max(20, Math.min(300, bpm || 80));
    const samplesPerTick = Math.floor(60000000 / bpm + 0.5) / 500;   // 24 ticks a beat
    const tempo = Math.floor(samplesPerTick);
    let tickPos = 0, tick = 0, tickSector = 0, clock = 1;            // MIDI / PO sync
    const put16 = (o, v) => { out[o] = v & 255; out[o + 1] = (v >>> 8) & 255; };

    for (let s = 0; s < sectors; s++){
      const base = s * SECTOR, peak = [0, 0, 0, 0];
      const n = Math.min(FRAMES, frames - s * FRAMES);
      for (let f = 0; f < n; f++){
        // frames are dealt round-robin over the four blocks, stored in order 0, 2, 1, 3
        let o = base + BLOCK * [0, 2, 1, 3][f % 4] + 24 * (f >> 2);
        for (let stem = 0; stem < 4; stem++, o += 6){
          const L = to24(channels[2 * stem][s * FRAMES + f]), R = to24(channels[2 * stem + 1][s * FRAMES + f]);
          peak[stem] = Math.max(peak[stem], Math.abs(L), Math.abs(R));
          out[o] = L >> 8;  out[o + 1] = L >> 16; out[o + 2] = R >> 16;
          out[o + 3] = L;   out[o + 4] = R;       out[o + 5] = R >> 8;
        }
      }
      for (let i = 0; i < 4; i++) out[base + 2044 + i] = 255 * peak[i] / 0x800000;   // track LEDs
      if (s === tickSector){
        put16(base + 2040, clock); put16(base + 2042, tempo);
        tickPos += samplesPerTick; tick++;
        tickSector = Math.floor(tickPos / FRAMES);
        clock = (tick % 96) * 512 + (Math.floor(tickPos) % FRAMES || 1);
      } else put16(base + 2040, 0xFFFF);
    }
    return out;
  }

  /* ---- index ---- */
  /* Cut text to MAX_TEXT bytes of UTF-8 without splitting a character. */
  function text(s){
    const enc = new TextEncoder();
    let out = [];
    for (const ch of String(s)){
      const b = enc.encode(ch);
      if (out.length + b.length > MAX_TEXT) break;
      out.push(...b);
    }
    return out;
  }

  /* Songs already on the device keep their offsets; new ones follow them. */
  function layout(keepFactory, saved, fresh){
    let next = keepFactory ? FACTORY_END : 1;
    for (const s of saved){
      if (s.offset !== next) throw new Error("the saved song list doesn't match — forget it and send the songs again");
      next += s.length;
    }
    const added = fresh.map(s => { const e = {...s, offset: next, length: s.length}; next += s.length; return e; });
    const songs = [...(keepFactory ? FACTORY : []), ...saved, ...added];
    if (!songs.length) throw new Error("the album is empty");
    if (songs.length > MAX_SONGS) throw new Error(`too many songs (${songs.length}, the most is ${MAX_SONGS})`);
    if (next + 1 >= MAX_SECTORS) throw new Error("not enough room on the SP-1");
    return {songs, added, end: next};
  }

  function buildIndex(title, songs, end){
    const b = new Uint8Array(SECTOR).fill(0x58), v = new DataView(b.buffer);   // padded with 'X'
    const str = (o, s) => b.set([...text(s), 0], o);
    b.set(new TextEncoder().encode(MAGIC), 0);
    v.setUint32(13, end + 1, true);                     // album length, end sector included
    v.setUint8(17, songs.length);
    str(18, title || "untitled");
    songs.forEach((s, i) => {
      const o = 82 + 136 * i;
      v.setUint32(o, s.offset, true); v.setUint32(o + 4, s.length, true);
      str(o + 8, s.artist || "unknown"); str(o + 72, s.title || "untitled");
    });
    return b;
  }

  function endSector(){
    const b = new Uint8Array(SECTOR);
    b.set(new TextEncoder().encode(MAGIC), SECTOR - MAGIC.length);
    return b;
  }

  /* ---- packets ---- */
  const CRC8 = [
    0xea,0xd4,0x96,0xa8,0x12,0x2c,0x6e,0x50,0x7f,0x41,0x03,0x3d,0x87,0xb9,0xfb,0xc5,
    0xa5,0x9b,0xd9,0xe7,0x5d,0x63,0x21,0x1f,0x30,0x0e,0x4c,0x72,0xc8,0xf6,0xb4,0x8a,
    0x74,0x4a,0x08,0x36,0x8c,0xb2,0xf0,0xce,0xe1,0xdf,0x9d,0xa3,0x19,0x27,0x65,0x5b,
    0x3b,0x05,0x47,0x79,0xc3,0xfd,0xbf,0x81,0xae,0x90,0xd2,0xec,0x56,0x68,0x2a,0x14,
    0xb3,0x8d,0xcf,0xf1,0x4b,0x75,0x37,0x09,0x26,0x18,0x5a,0x64,0xde,0xe0,0xa2,0x9c,
    0xfc,0xc2,0x80,0xbe,0x04,0x3a,0x78,0x46,0x69,0x57,0x15,0x2b,0x91,0xaf,0xed,0xd3,
    0x2d,0x13,0x51,0x6f,0xd5,0xeb,0xa9,0x97,0xb8,0x86,0xc4,0xfa,0x40,0x7e,0x3c,0x02,
    0x62,0x5c,0x1e,0x20,0x9a,0xa4,0xe6,0xd8,0xf7,0xc9,0x8b,0xb5,0x0f,0x31,0x73,0x4d,
    0x58,0x66,0x24,0x1a,0xa0,0x9e,0xdc,0xe2,0xcd,0xf3,0xb1,0x8f,0x35,0x0b,0x49,0x77,
    0x17,0x29,0x6b,0x55,0xef,0xd1,0x93,0xad,0x82,0xbc,0xfe,0xc0,0x7a,0x44,0x06,0x38,
    0xc6,0xf8,0xba,0x84,0x3e,0x00,0x42,0x7c,0x53,0x6d,0x2f,0x11,0xab,0x95,0xd7,0xe9,
    0x89,0xb7,0xf5,0xcb,0x71,0x4f,0x0d,0x33,0x1c,0x22,0x60,0x5e,0xe4,0xda,0x98,0xa6,
    0x01,0x3f,0x7d,0x43,0xf9,0xc7,0x85,0xbb,0x94,0xaa,0xe8,0xd6,0x6c,0x52,0x10,0x2e,
    0x4e,0x70,0x32,0x0c,0xb6,0x88,0xca,0xf4,0xdb,0xe5,0xa7,0x99,0x23,0x1d,0x5f,0x61,
    0x9f,0xa1,0xe3,0xdd,0x67,0x59,0x1b,0x25,0x0a,0x34,0x76,0x48,0xf2,0xcc,0x8e,0xb0,
    0xd0,0xee,0xac,0x92,0x28,0x16,0x54,0x6a,0x45,0x7b,0x39,0x07,0xbd,0x83,0xc1,0xff,
  ];
  const crc8 = d => d.reduce((c, x) => CRC8[c ^ x], 0);

  function cobsEncode(data){
    const out = [0];
    let code = 0;                                   // index of the open run's length byte
    for (const b of data){
      if (b !== 0) out.push(b);
      if (b === 0 || out.length - code === 0xFF){ out[code] = out.length - code; code = out.length; out.push(0); }
    }
    out[code] = out.length - code;
    out.push(0);
    return Uint8Array.from(out);
  }
  function cobsDecode(raw){
    const out = [];
    for (let i = 0; i < raw.length && raw[i] !== 0; ){
      const code = raw[i++];
      for (let k = 1; k < code && i < raw.length && raw[i] !== 0; k++) out.push(raw[i++]);
      if (code < 0xFF && i < raw.length && raw[i] !== 0) out.push(0);
    }
    return Uint8Array.from(out);
  }
  function packet(cmd, payload, seq){
    const body = [0x51, seq & 255, cmd, payload.length, ...payload];
    return cobsEncode([...body, crc8(body)]);
  }
  function parse(raw){
    const d = cobsDecode(raw);
    if (d.length < 5 || d.length < 5 + d[3]) return null;
    const end = 4 + d[3];
    return {cmd: d[2], payload: d.slice(4, end), crcOk: d[end] === crc8(d.slice(0, end))};
  }

  /* ---- device ---- */
  const le32 = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  const read32 = b => (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;
  /* Busy-wait: timers are throttled to 1 s in background tabs. */
  const spin = ms => { const end = performance.now() + ms; while (performance.now() < end); };

  /* Byte transport on an already-open SerialPort. */
  function transport(port){
    const reader = port.readable.getReader(), writer = port.writable.getWriter();
    let buf = [], pending = null;
    return {
      write: bytes => writer.write(bytes),
      drain(){ buf = []; },
      /* One 0x00-terminated frame, or null on timeout. An unfinished read() is
       * kept for the next call so that no bytes are dropped. */
      async frame(timeoutMs){
        const deadline = Date.now() + timeoutMs;
        for (;;){
          const z = buf.indexOf(0);
          if (z >= 0) return buf.splice(0, z + 1);
          const left = deadline - Date.now();
          if (left <= 0) return null;
          pending = pending || reader.read();
          let timer;
          const r = await Promise.race([pending, new Promise(res => timer = setTimeout(res, left, null))]);
          clearTimeout(timer);
          if (!r) return null;
          pending = null;
          if (r.done) return null;
          buf.push(...r.value);
        }
      },
      async close(){
        try{ await reader.cancel(); reader.releaseLock(); }catch(e){}
        try{ writer.releaseLock(); }catch(e){}
        try{ await port.close(); }catch(e){}
      }
    };
  }

  class Device {
    /* reopen() -> a new transport once the SP-1 has restarted */
    constructor(io, reopen){ this.io = io; this.reopen = reopen; this.seq = 0; this.queue = Promise.resolve(); }
    send(cmd, payload = []){ return this.io.write(packet(cmd, payload, this.seq++)); }
    /* one command and its reply at a time (the keepalive shares the port) */
    ask(cmd, payload, want, timeoutMs = 3000){
      const run = this.queue.then(async () => {
        this.io.drain();
        await this.send(cmd, payload);
        const raw = await this.io.frame(timeoutMs);
        const r = raw && parse(raw);
        if (!r) throw new Error("the SP-1 did not reply");
        if (!r.crcOk || r.cmd !== want) throw new Error(`unexpected reply 0x${r.cmd.toString(16)} to command 0x${cmd.toString(16)}`);
        return r.payload;
      });
      this.queue = run.catch(() => {});
      return run;
    }
    async mode(){ return (await this.ask(0x52, [], 0x53)).join(""); }
    async enterTransferMode(){
      let mode = await this.mode();
      if (mode === "00100"){                       // bootloader menu: choose transfer, then restart
        await this.ask(0x70, [1], 0x71);
        await this.send(0x50);
        await new Promise(r => setTimeout(r, 200));   // let it leave before closing
        await this.io.close();
        this.io = await this.reopen();
        mode = await this.mode();
      }
      if (mode !== "10510") throw new Error(`the SP-1 is in an unknown mode (${mode})`);
    }
    async id(){ return [...await this.ask(0x54, [], 0x55)].map(b => b.toString(16).padStart(2, "0")).join(""); }
    /* title of the album on the device, or null if it holds no valid album */
    async albumTitle(){
      const [ok] = await this.ask(0x66, [], 0x67, 10000);
      if (!ok) return null;
      return new TextDecoder().decode(await this.ask(0x58, [], 0x59)).replace(/\0.*$/, "");
    }
    keepalive(){ return this.ask(0x01, new TextEncoder().encode("heartbeat"), 0x02); }

    /* Write whole sectors at `sector`, checking the device's count of received
     * chunks after each one and resending the sector if any were lost. */
    async write(data, sector, onProgress = () => {}){
      for (let at = 0; at < data.length; at += SECTOR){
        for (let attempt = 1; ; attempt++){
          await this.ask(0x37, [], 0x38);          // reset the chunk counter
          for (let n = 0; n < SECTOR / CHUNK; n++){
            const o = at + n * CHUNK;
            await this.send(0x39, [...le32(n + 1), ...le32(sector * SECTOR + o), ...data.subarray(o, o + CHUNK)]);
            if (n % 4 === 3) spin(3);              // or the device drops packets
          }
          if (read32(await this.ask(0x43, [], 0x44)) === SECTOR / CHUNK) break;
          if (attempt === 4) throw new Error("a sector failed to transfer 4 times");
        }
        onProgress((at + SECTOR) / data.length);
      }
    }
    async restart(){ await this.send(0x51); }
    close(){ return this.io.close(); }
  }

  /* Write the new songs, then the end marker, and the index last, so the old
   * index stays in place until the audio is there. Each fresh song is
   * {title, artist, bpm, length (sectors), load() -> 8 channels}. */
  async function sendAlbum(dev, {title, keepFactory, saved, fresh}, onProgress = () => {}){
    const plan = layout(keepFactory, saved, fresh);
    for (let i = 0; i < plan.added.length; i++){
      const song = plan.added[i], label = `Song ${i + 1} of ${plan.added.length}: ${song.title}`;
      onProgress(`${label} (converting)`, 0);
      const data = encodeSong(await song.load(), song.bpm);
      if (data.length !== song.length * SECTOR) throw new Error(`"${song.title}" changed length — add it again`);
      await dev.write(data, song.offset, f => onProgress(label, f));
    }
    onProgress("Writing the song list", 1);
    await dev.write(endSector(), plan.end);
    await dev.write(buildIndex(title, plan.songs, plan.end), 0);
    return plan;
  }

  const api = {SECTOR, FRAMES, RATE, MAX_SONGS, FACTORY, FACTORY_END, sectorsFor, encodeSong, layout,
    buildIndex, endSector, crc8, cobsEncode, cobsDecode, packet, parse, transport, Device, sendAlbum};
  if (typeof module !== "undefined") module.exports = api; else root.Album = api;
})(this);
