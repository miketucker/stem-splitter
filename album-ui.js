/* "TE firmware" tab: build an album and send it to a factory SP-1 (album.js).
 * Uses log() and the looper loader's `io` from index.html. */
"use strict";
(function(){
  const q = s => document.querySelector(s);
  const fresh = [];          // songs waiting to be sent: {title, artist, bpm, length, load}
  let dev = null, devId = null, beat = null, busy = false;
  /* The SP-1 can't be asked what songs it holds, so remember what was sent. */
  let record = {keepFactory: true, saved: [], title: ""};

  const storeKey = () => `sp1-album-${devId}`;
  const minutes = sectors => {
    const s = Math.round(sectors * Album.FRAMES / Album.RATE);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  function status(text, frac, cls){
    q("#albox").style.display = "";
    q("#allab").textContent = text;
    q("#allab").className = "dssub " + (cls || "");
    if (frac != null) q("#alfill").style.width = Math.round(frac * 100) + "%";
  }

  function row(song, detail, onRemove){
    const li = document.createElement("li");
    const field = (key, label, type) => {
      const i = Object.assign(document.createElement("input"), {type, value: song[key], title: label, placeholder: label});
      i.setAttribute("aria-label", label);
      i.disabled = !onRemove || !song.load || busy;
      i.oninput = () => { song[key] = type === "number" ? parseFloat(i.value) : i.value; };
      return i;
    };
    li.append(field("title", "Title", "text"), field("artist", "Artist", "text"), field("bpm", "BPM", "number"),
      Object.assign(document.createElement("span"), {textContent: detail}));
    const x = Object.assign(document.createElement("button"), {className: "iconbtn del", textContent: "×", title: "Remove"});
    x.setAttribute("aria-label", `Remove ${song.title}`);
    x.disabled = !onRemove || busy;
    x.onclick = onRemove;
    li.append(x);
    return li;
  }

  function render(){
    const list = q("#allist");
    list.replaceChildren(
      // only the last song on the device can be dropped: songs sit back to back
      ...record.saved.map((s, i) => row(s, `${minutes(s.length)} · on SP-1`,
        i === record.saved.length - 1 ? () => { record.saved.pop(); render(); } : null)),
      ...fresh.map((s, i) => row(s, `${minutes(s.length)} · to send`, () => { fresh.splice(i, 1); render(); })));
    q("#alfactory").checked = record.keepFactory;
    q("#alfactory").disabled = busy || record.saved.length > 0;
    q("#alsend").disabled = busy || !dev || (!fresh.length && !record.saved.length && !record.keepFactory);
    q("#alconnect").disabled = busy;
    q("#alconnect").textContent = dev ? "Disconnect" : "Connect";
  }

  function add(name, frames, load){
    const bpm = name.match(/(\d+(?:\.\d+)?)\s*bpm/i);
    fresh.push({title: name, artist: "", bpm: bpm ? parseFloat(bpm[1]) : 80, length: Album.sectorsFor(frames), load});
    render();
  }

  async function addFile(file){
    // check the header now; the audio is only read while sending
    const info = Stems8.wavInfo(await file.slice(0, 65536).arrayBuffer());
    if (!info || info.channels !== 8) throw new Error("not an 8-channel WAV");
    if (info.rate !== Album.RATE) throw new Error(`it is ${info.rate} Hz, and the SP-1 needs 48000 Hz`);
    const frames = Math.floor(Math.min(info.dataLen, file.size - info.dataOff) / (info.channels * info.bits / 8));
    add(file.name.replace(/(_stems8)?\.wav$/i, ""), frames, async () => {
      const {stems} = Stems8.splitStems8(await file.arrayBuffer());
      return Stems8.STEMS.flatMap(n => stems[n]);
    });
  }

  async function reopen(port){
    const id = JSON.stringify(port.getInfo());
    let last;
    await new Promise(r => setTimeout(r, 1000));   // or we reopen the port it is about to drop
    for (let i = 0; i < 25; i++){
      await new Promise(r => setTimeout(r, 200));
      for (const p of await navigator.serial.getPorts()){
        if (JSON.stringify(p.getInfo()) !== id) continue;
        try{ await p.open({baudRate: 115200}); return Album.transport(p); }catch(e){ last = e; }
      }
    }
    throw new Error("the SP-1 did not come back after restarting" + (last ? `: ${last.message}` : ""));
  }

  async function disconnect(){
    clearInterval(beat);
    const d = dev;
    dev = null;
    if (d) await d.close();
  }

  async function connect(){
    if (!navigator.serial) return status("This browser has no WebSerial — use Chrome or Edge on a computer.", 0, "err");
    if (io) return status("Disconnect the looper connection first (top right).", 0, "err");
    let port;
    try{ port = await navigator.serial.requestPort(); }catch(e){ return; }   // picker closed
    busy = true; render();
    try{
      status("Connecting…", 0);
      await port.open({baudRate: 115200});
      const d = new Album.Device(Album.transport(port), () => reopen(port));
      dev = d;
      await d.enterTransferMode();
      devId = await d.id();
      const title = await d.albumTitle();
      const stored = JSON.parse(localStorage.getItem(storeKey()) || "null");
      record = {keepFactory: true, saved: [], title: title || ""};
      if (stored){
        record.keepFactory = stored.keepFactory;
        // another tool may have rewritten the album since; then the list is stale
        if (title === stored.title) record.saved = stored.saved;
        else log("The album on the SP-1 has changed since this page last wrote it.", "err");
      }
      q("#altitle").value = record.title || "stems";
      beat = setInterval(() => { if (dev && !busy) dev.keepalive().catch(() => {}); }, 5000);
      status(title === null ? "Connected. No valid album on the SP-1." : `Connected. Album on the SP-1: “${title}”.`, 0, "ok");
    }catch(e){
      await disconnect();
      try{ await port.close(); }catch(_){}
      status(`Couldn't connect: ${e.message}. Unplug, hold Track 1 + Track 4, plug back in and try again.`, 0, "err");
    } finally { busy = false; render(); }
  }

  const warnUnload = e => { e.preventDefault(); e.returnValue = ""; };
  async function send(){
    const title = q("#altitle").value.trim() || "stems";
    const names = [...(record.keepFactory ? ["Jesus Is King"] : []), ...record.saved.map(s => s.title), ...fresh.map(s => s.title)];
    if (!confirm(`This replaces the album on the SP-1. It will hold only:\n\n${names.join("\n")}\n\nAny other song on the device is removed. Continue?`)) return;
    busy = true; render();
    window.addEventListener("beforeunload", warnUnload);
    try{
      const plan = await Album.sendAlbum(dev, {title, keepFactory: record.keepFactory, saved: record.saved, fresh},
        (step, f) => status(`${step} — ${Math.round(f * 100)}% — keep USB connected and this tab open`, f));
      record.saved.push(...plan.added.map(({title, artist, bpm, offset, length}) => ({title, artist, bpm, offset, length})));
      fresh.length = 0;
      // the device reports at most 57 bytes of the title, so compare what it reports
      record.title = await dev.albumTitle();
      if (record.title === null) throw new Error("the SP-1 rejected the album");
      localStorage.setItem(storeKey(), JSON.stringify(record));
      await dev.restart();
      await disconnect();
      status("Sent. Press the function button on the SP-1 to restart it.", 1, "ok");
      log(`Album “${title}” sent to the SP-1.`, "ok");
    }catch(e){
      await disconnect();
      const msg = `Sending failed: ${e.message}. The album may be incomplete — reconnect and send again.`;
      status(msg, null, "err");
      log(msg, "err");
    } finally {
      busy = false; render();
      window.removeEventListener("beforeunload", warnUnload);
    }
  }

  q("#alconnect").onclick = () => dev ? disconnect().then(render) : connect();
  q("#alsend").onclick = send;
  q("#alfactory").onchange = e => { record.keepFactory = e.target.checked; render(); };
  q("#alfiles").onchange = async e => {
    const files = [...e.target.files]; e.target.value = "";
    for (const f of files){
      try{ await addFile(f); }catch(err){ status(`${f.name}: ${err.message}`, null, "err"); }
    }
  };
  render();

  window.AlbumUI = { add(name, channels){ add(name, channels[0].length, async () => channels); } };
})();
