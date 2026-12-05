/* Live Portrait Order Manager — Portraits by Jun-Yi
   All data lives in localStorage on this device. No customer data is collected. */
(function () {
  "use strict";

  const KEY = "pbj-live-portraits-v1";
  const STATUSES = [
    ["paid", "Paid"],
    ["progress", "In progress"],
    ["ready", "Ready"],
    ["collected", "Collected"],
  ];
  const STATUS_LABEL = Object.fromEntries(STATUSES);
  const MIN = 60000;

  const DEFAULTS = {
    settings: {
      eventName: "Portraits by Jun-Yi — Live Watercolour Portraits",
      price: 20,
      capacity: 16,
      paintMins: 15,
      intervalMins: 20,
      openTime: "10:00",
      closeTime: "17:00",
      pin: "",
      idleMins: 3,
      qrUrl: "https://betaalverzoek.rabobank.nl/betaalverzoek/?id=_jren15jTpiRNxU-HCm5lQ",
      qrImage: "",
      payNote: "…then show me the confirmation.",
    },
    event: { paused: false, nextNumber: 1, orders: [], undo: [], startedAt: Date.now() },
    flow: { step: "welcome", token: null, bookedId: null },
  };

  /* ---------------- State & persistence ---------------- */
  let S = load();
  let mode = "customer";
  let idleTimer = null, bookedTimer = null, tapTimes = [];

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return structuredClone(DEFAULTS);
      const d = JSON.parse(raw);
      return {
        settings: Object.assign({}, DEFAULTS.settings, d.settings),
        event: Object.assign({}, DEFAULTS.event, d.event),
        flow: Object.assign({}, DEFAULTS.flow, d.flow),
      };
    } catch (e) {
      console.error("Could not read saved data", e);
      alert("Saved data could not be read. Starting fresh — if this keeps happening, restore a backup in Artist mode.");
      return structuredClone(DEFAULTS);
    }
  }
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(S));
      return true;
    } catch (e) {
      console.error(e);
      toast("⚠ Could not save! Storage may be full — remove the QR image or export a backup.", 6000);
      return false;
    }
  }
  // Ask the browser to keep our storage (helps on iPad).
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  if (S.settings.payNote === "Show me when it’s paid." || /^Scan the code with your phone/.test(S.settings.payNote)) S.settings.payNote = DEFAULTS.settings.payNote;

  if (!S.settings.qrUrl && !S.settings.qrImage) { S.settings.qrUrl = DEFAULTS.settings.qrUrl; }

  /* ---------------- Helpers ---------------- */
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const euro = (n) => "€" + (Number(n) % 1 === 0 ? Number(n).toFixed(0) : Number(n).toFixed(2).replace(".", ","));
  const fmtTime = (ms) => new Date(ms).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
  const orders = () => S.event.orders;
  const remaining = () => Math.max(0, S.settings.capacity - orders().length);
  const canBook = () => !S.event.paused && remaining() > 0;

  function todayAt(hhmm, ref = Date.now()) {
    const [h, m] = String(hhmm || "10:00").split(":").map(Number);
    const d = new Date(ref);
    d.setHours(h || 0, m || 0, 0, 0);
    return d.getTime();
  }

  /* Collection time: aligned to the interval grid starting at opening time,
     no earlier than now + painting time, and always after the last assigned slot. */
  function nextSlot(now = Date.now()) {
    const st = S.settings;
    const I = Math.max(5, Number(st.intervalMins) || 20) * MIN;
    const start = now;
    const R5 = 5 * MIN;
    let t = Math.ceil((start + I) / R5) * R5;          // tablet clock + 20 min, rounded up to 5 min
    // Only portraits not yet painted hold up the queue; Ready/Collected ones free their slot.
    const last = orders().filter((o) => o.status === "paid" || o.status === "progress").reduce((m, o) => Math.max(m, o.time), 0);
    if (last && t < last + I) t = last + I;
    const taken = new Set(orders().map((o) => o.time));
    while (taken.has(t)) t += R5;                       // never two orders at the same time
    return t;
  }

  function pushUndo(label) {
    const snap = JSON.stringify({ paused: S.event.paused, nextNumber: S.event.nextNumber, orders: S.event.orders, flow: S.flow });
    S.event.undo.push({ label, snap });
    if (S.event.undo.length > 30) S.event.undo.shift();
  }

  /* ---------------- UI primitives ---------------- */
  function toast(msg, ms = 2600) {
    const t = document.createElement("div");
    t.className = "toast";
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), ms);
  }
  function modal({ title, body = "", ok = "OK", cancel = "Cancel", danger = false, input = null }) {
    return new Promise((resolve) => {
      const bg = document.createElement("div");
      bg.className = "modal-bg";
      bg.innerHTML = `<div class="modal" role="dialog"><h3>${esc(title)}</h3>${body ? `<p>${body}</p>` : ""}
        ${input ? `<input id="mInput" type="${input.type || "text"}" value="${esc(input.value || "")}">` : ""}
        <div class="btn-row">${cancel ? `<button class="btn" data-a="0">${esc(cancel)}</button>` : ""}
        <button class="btn primary ${danger ? "danger" : ""}" data-a="1" style="${danger ? "background:#B3260A;border-color:#B3260A;color:#fff" : ""}">${esc(ok)}</button></div></div>`;
      document.body.appendChild(bg);
      bg.addEventListener("click", (e) => {
        const a = e.target.closest("[data-a]");
        if (!a) return;
        const val = input ? $("#mInput", bg).value : true;
        bg.remove();
        resolve(a.dataset.a === "1" ? val : null);
      });
    });
  }

  /* ---------------- Customer mode ---------------- */
  const wordmark = `<img class="logo" src="logo.png" alt="Jun-Yi">`;

  function setStep(step) {
    if (step === "info" && !canBook()) step = "welcome";
    S.flow.step = step;
    if (step === "info") S.flow.token = String(Date.now()) + Math.random().toString(36).slice(2);
    if (step === "welcome") { S.flow.token = null; S.flow.bookedId = null; }
    save();
    renderCustomer();
  }

  function renderCustomer() {
    const st = S.settings, f = S.flow, el = $("#customer");
    clearTimeout(bookedTimer);
    let html = "";
    const artistBtn = `<div class="artist-zone" id="artistEntry" aria-hidden="true"></div>`;

    if (f.step === "welcome" || (["info", "photo"].includes(f.step) && !canBook())) {
      if (f.step !== "welcome") { S.flow.step = "welcome"; save(); }
      const cta = canBook()
        ? `<button class="btn primary big" id="startBtn">I’d like a portrait</button>`
        : `<div class="closed-msg"><strong>${S.event.paused ? "Back in a moment" : "Fully booked today"}</strong>${S.event.paused ? "Please check back soon." : "Thank you for stopping by!"}</div>`;
      const readyNos = orders().filter((o) => o.status === "ready").sort((a, b) => a.no - b.no).map((o) => o.no);
      const nextLine = canBook() ? `<p class="next-time">Ordering now? Your portrait will be ready at <strong>${fmtTime(nextSlot())}</strong></p>` : "";
      const readyLine = readyNos.length ? `<div class="ready-bar">Ready to collect: <strong>${readyNos.join(" · ")}</strong></div>` : "";
      html = `<section class="screen welcome">${readyLine}<img class="sample" src="portrait.png" alt="A little painted portrait by Jun-Yi"><div class="welcome-col">${wordmark}
        <h1 class="hero-title">Live Portraits</h1>
        <p class="hero-sub">Painted just for you.</p>
        <div class="facts"><div class="fact"><div class="num">${euro(st.price)}</div><div class="lbl">PER PORTRAIT</div></div>
          <div class="fact"><div class="num">${remaining()}</div><div class="lbl">PLACES LEFT</div></div></div>
        <ol class="steps"><li>Quick photo</li><li>I paint your portrait</li><li>Come back to collect</li></ol>
        ${cta}${nextLine}</div></section>${artistBtn}`;
    } else if (f.step === "info") {
      html = `<section class="screen"><h2>How it works</h2>
        <p class="lead what"><span class="line">I paint a little portrait of you,</span> <span class="line">and you take it home today.</span></p>
        <ol class="info-list">
          <li>I take a quick photo of you</li>
          <li>Pay ${euro(st.price)}, by cash or QR code</li>
          <li>You get a numbered card</li>
          <li>Come back at the time on your card</li>
        </ol>
        <button class="btn primary big" data-go="photo">Continue</button>
        <div class="back-row"><button class="btn ghost" data-go="welcome">← Back</button></div></section>${artistBtn}`;
    } else if (f.step === "photo") {
      html = `<section class="screen photo-screen"><svg class="cam" viewBox="0 0 64 52" aria-hidden="true"><path d="M6 14h12l5-8h18l5 8h12v32H6z" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/><circle cx="32" cy="29" r="10" fill="none" stroke="currentColor" stroke-width="2.5"/><circle cx="51" cy="21" r="2" fill="#C97A6A"/></svg><h2>Photo time!</h2>
        <p class="lead"><span class="line">I’ll take a <strong>head-to-toe photo</strong> of you.</span> <span class="line">Step back a little and smile!</span></p>
        <button class="btn primary big" data-go="pay">Photo taken, next</button>
        <div class="back-row"><button class="btn ghost" data-go="info">← Back</button></div></section>${artistBtn}`;
    } else if (f.step === "pay") {
      html = `<section class="screen"><h2>Scan the code</h2>
        <div id="qrSlot"></div>
        <p class="lead">${esc(st.payNote)}</p>
        <p class="wait-note">Paying cash? Just hand it to me.</p>
        <div class="back-row"><button class="btn ghost" data-go="photo">← Back</button></div></section>${artistBtn}`;
    } else if (f.step === "booked") {
      const o = orders().find((x) => x.id === f.bookedId);
      if (!o) { setStep("welcome"); return; }
      html = `<section class="screen booked"><h2>You’re booked!</h2>
        <div class="pair"><div><p class="eyebrow">Order number</p><div class="big-num">${o.no}</div></div>
          <div><p class="eyebrow">Collection time</p><div class="big-time">${fmtTime(o.time)}</div></div></div>
        <p class="lead">Keep your card. See you at ${fmtTime(o.time)}!</p>
        ${o.share == null ? `<div class="share-q"><p class="share-title">One quick question</p><p>May I share a photo of your portrait on Instagram?</p>
          <div class="btn-row" style="justify-content:center"><button class="btn primary" data-share="yes">Yes, happy to</button><button class="btn" data-share="no">No, thanks</button></div></div>`
          : `<p class="wait-note">${o.share ? "Thank you! I’ll tag @portraitsbyjunyi." : "No problem, I won’t share it."}</p>`}
        <button class="btn big" data-go="welcome">Done</button></section>${artistBtn}`;
      bookedTimer = setTimeout(() => { if (S.flow.step === "booked" && mode === "customer") setStep("welcome"); }, 90000);
    }
    el.innerHTML = html;
    if (f.step === "pay") renderQR($("#qrSlot"));
  }

  function renderQR(slot) {
    const st = S.settings;
    if (st.qrImage) {
      const img = new Image();
      img.alt = "Payment QR code";
      img.onerror = () => { slot.innerHTML = qrMissing(); };
      img.src = st.qrImage;
      const box = document.createElement("div");
      box.className = "qr-box";
      box.appendChild(img);
      slot.replaceChildren(box);
      return;
    }
    const svg = qrFromUrl(st.qrUrl);
    if (svg) { slot.innerHTML = `<div class="qr-box">${svg}</div>`; return; }
    const img = new Image();
    img.alt = "Payment QR code";
    img.onerror = () => { slot.innerHTML = qrMissing(); };
    img.src = "qr.jpg";
    const box = document.createElement("div");
    box.className = "qr-box";
    box.appendChild(img);
    slot.replaceChildren(box);
  }
  function qrMissing() {
    return `<div class="qr-missing">The payment code isn’t showing right now.<br><strong>Please ask me</strong> and I’ll help you pay.</div>`;
  }
  function validPayUrl(u) {
    try { const x = new URL(String(u).trim()); return x.protocol === "https:" || x.protocol === "http:"; } catch { return false; }
  }
  function qrFromUrl(u) {
    if (!validPayUrl(u) || typeof qrcode !== "function") return "";
    try {
      const q = qrcode(0, "M");
      q.addData(String(u).trim());
      q.make();
      return q.createSvgTag({ cellSize: 8, margin: 2, scalable: true }).replace("<svg ", '<svg style="width:min(46vh,340px);height:min(46vh,340px);display:block" ');
    } catch (e) { console.error(e); return ""; }
  }

  $("#customer").addEventListener("click", (e) => {
    const go = e.target.closest("[data-go]");
    if (go) return setStep(go.dataset.go);
    if (e.target.closest("#startBtn")) return setStep("info");
    const sh = e.target.closest("[data-share]");
    if (sh) {
      const o = orders().find((x) => x.id === S.flow.bookedId);
      if (o) { o.share = sh.dataset.share === "yes"; save(); renderCustomer(); }
      return;
    }
    if (e.target.closest("#artistEntry")) {
      const now = Date.now();
      tapTimes = tapTimes.filter((t) => now - t < 1500);
      tapTimes.push(now);
      if (tapTimes.length >= 3) { tapTimes = []; showArtist(); }
      return;
    }
  });

  /* ---------------- PIN & mode switching ---------------- */
  function enterArtist() {
    if (!S.settings.pin) return showArtist();
    let entered = "";
    const w = document.createElement("div");
    w.className = "pin-wrap";
    const draw = () => {
      w.innerHTML = `<p class="eyebrow">Artist mode</p><h2 style="font-size:36px">Enter PIN</h2>
        <div class="pin-dots">${S.settings.pin.split("").map((_, i) => `<i class="${i < entered.length ? "on" : ""}"></i>`).join("")}</div>
        <div class="pin-err" id="pinErr"></div>
        <div class="pin-pad">${[1,2,3,4,5,6,7,8,9].map((n) => `<button data-k="${n}">${n}</button>`).join("")}
        <button data-k="x" style="font-size:18px">Cancel</button><button data-k="0">0</button><button data-k="b" style="font-size:22px">⌫</button></div>`;
    };
    draw();
    document.body.appendChild(w);
    w.addEventListener("click", (e) => {
      const k = e.target.closest("[data-k]")?.dataset.k;
      if (!k) return;
      if (k === "x") return w.remove();
      if (k === "b") entered = entered.slice(0, -1);
      else entered += k;
      if (entered.length >= S.settings.pin.length) {
        if (entered === S.settings.pin) { w.remove(); return showArtist(); }
        entered = "";
        draw();
        $("#pinErr", w).textContent = "Wrong PIN";
        $(".pin-pad", w).classList.add("shake");
        return;
      }
      draw();
    });
  }

  function showArtist() {
    mode = "artist";
    $("#customer").classList.add("hidden");
    $("#artist").classList.remove("hidden");
    renderSettings();
    renderArtist();
    window.scrollTo(0, 0);
    bumpIdle();
  }
  function showCustomer() {
    mode = "customer";
    clearTimeout(idleTimer);
    $("#artist").classList.add("hidden");
    $("#customer").classList.remove("hidden");
    renderCustomer();
    window.scrollTo(0, 0);
  }
  function bumpIdle() {
    clearTimeout(idleTimer);
    const m = Number(S.settings.idleMins);
    if (mode === "artist" && m > 0) idleTimer = setTimeout(() => { if (!document.querySelector(".modal-bg")) showCustomer(); else bumpIdle(); }, m * MIN);
  }
  ["pointerdown", "keydown"].forEach((ev) => document.addEventListener(ev, () => mode === "artist" && bumpIdle(), true));
  $("#toCustomer").addEventListener("click", showCustomer);

  /* ---------------- Artist mode ---------------- */
  function renderArtist() {
    renderPending();
    renderStats();
    renderOrders();
    const pb = $("#pauseBtn");
    pb.textContent = S.event.paused ? "▶ Resume bookings" : "❚❚ Pause bookings";
    pb.classList.toggle("on", S.event.paused);
    const u = S.event.undo[S.event.undo.length - 1];
    $("#undoBtn").disabled = !u;
    $("#undoBtn").textContent = u ? `↶ Undo: ${u.label}` : "↶ Undo";
  }

  function renderPending() {
    const f = S.flow, box = $("#pendingBox"), st = S.settings;
    if (f.step === "pay") {
      const slot = nextSlot();
      const late = slot > todayAt(st.closeTime);
      const blocked = !canBook();
      box.innerHTML = `<div class="pending">
        <div class="row" style="justify-content:space-between"><h3 style="margin:0;font-size:28px">Customer is on the payment screen</h3>
          <span style="font-size:18px">Will be order <strong>#${S.event.nextNumber}</strong> · collect at <strong>${fmtTime(slot)}</strong> (if confirmed now)</span></div>
        ${late ? `<p style="color:#B3260A;font-weight:700">⚠ This collection time is after your closing time (${esc(st.closeTime)}).</p>` : ""}
        ${blocked ? `<p style="color:#B3260A;font-weight:700">⚠ ${S.event.paused ? "Bookings are paused." : "Capacity is full."} Resume or raise capacity before confirming.</p>` : ""}
        <div class="row">
          <label class="verify"><input type="checkbox" id="verified"> I have received ${euro(st.price)} (QR or cash)</label>
          <button class="btn primary big" id="confirmBtn" disabled>Confirm payment &amp; create order</button>
        </div>
        <div class="row"><button class="btn small" id="cancelFlow">Cancel this booking (no payment)</button>
          <span class="note">Order number and collection time are only assigned when you confirm.</span></div></div>`;
      const cb = $("#verified"), btn = $("#confirmBtn");
      cb.addEventListener("change", () => { btn.disabled = !cb.checked || blocked; });
      btn.addEventListener("click", confirmOrder);
      $("#cancelFlow").addEventListener("click", cancelFlow);
    } else if (f.step === "info" || f.step === "photo") {
      box.innerHTML = `<div class="pending" style="border-width:1.5px"><div class="row" style="justify-content:space-between">
        <span style="font-size:20px">A customer is on the <strong>${f.step === "info" ? "instructions" : "photo"}</strong> screen. Tap <em>Next</em> there once the photo is taken.</span>
        <button class="btn small" id="cancelFlow">Cancel booking</button></div></div>`;
      $("#cancelFlow").addEventListener("click", cancelFlow);
    } else box.innerHTML = "";
  }

  async function cancelFlow() {
    if (!(await modal({ title: "Cancel this booking?", body: "No order will be created. The tablet returns to the welcome screen.", ok: "Yes, cancel" }))) return;
    S.flow = { step: "welcome", token: null, bookedId: null };
    save();
    renderArtist();
    renderCustomer();
  }

  function confirmOrder() {
    const btn = $("#confirmBtn");
    if (btn) btn.disabled = true; // duplicate-tap guard
    const f = S.flow;
    if (f.step !== "pay" || !f.token) return toast("No booking is waiting for payment.");
    if (!$("#verified")?.checked) return toast("Tick the box once you’ve checked the payment.");
    if (S.event.paused) return toast("Bookings are paused.");
    if (remaining() <= 0) return toast("Capacity reached — no more orders.");
    if (orders().some((o) => o.token === f.token)) return toast("This booking was already confirmed.");
    pushUndo(`booking #${S.event.nextNumber}`);
    const now = Date.now();
    const o = { id: "o" + now, token: f.token, no: S.event.nextNumber, price: Number(S.settings.price), time: nextSlot(now), status: "paid", confirmedAt: now, collectedAt: null };
    S.event.orders.push(o);
    S.event.nextNumber += 1;
    S.flow = { step: "booked", token: null, bookedId: o.id };
    if (!save()) return;
    showCustomer();
  }

  function renderStats() {
    const os = orders(), c = (s) => os.filter((o) => o.status === s).length;
    const upcoming = os.filter((o) => o.status !== "collected").sort((a, b) => a.time - b.time)[0];
    const stats = [
      ["Capacity", S.settings.capacity],
      ["Confirmed", os.length],
      ["Remaining", remaining(), true],
      ["Waiting", c("paid")],
      ["In progress", c("progress")],
      ["Ready", c("ready")],
      ["Collected", c("collected")],
      ["Next collection", upcoming ? `${fmtTime(upcoming.time)}` : "—"],
      ["Takings", euro(os.reduce((s, o) => s + o.price, 0))],
    ];
    $("#statsBox").innerHTML = `<div class="stats">${stats.map(([l, n, hl]) => `<div class="stat ${hl ? "hl" : ""}"><div class="n">${n}</div><div class="l">${l}</div></div>`).join("")}</div>`;
  }

  function orderRow(o) {
    return `<div class="order st-${o.status}" data-id="${o.id}">
      <div class="no">#${o.no}<small>${euro(o.price)} PAID${o.share === true ? " · OK TO SHARE" : o.share === false ? " · DON’T SHARE" : ""}</small></div>
      <button class="time" data-edit="${o.id}" style="background:none;border:0;text-align:left;padding:0">${fmtTime(o.time)}<small>collect · tap to edit</small></button>
      <div class="ctrl">${STATUSES.map(([k, l]) => `<button class="seg ${o.status === k ? "cur" : ""}" data-st="${k}" data-id="${o.id}">${l}</button>`).join("")}</div></div>`;
  }
  function renderOrders() {
    const os = [...orders()].sort((a, b) => a.time - b.time || a.no - b.no);
    const q = os.filter((o) => o.status !== "collected");
    const done = os.filter((o) => o.status === "collected");
    $("#queueBox").innerHTML = q.length ? q.map(orderRow).join("") : `<p class="empty">Nothing outstanding.</p>`;
    $("#collectedBox").innerHTML = done.length ? done.map(orderRow).join("") : `<p class="empty">No portraits collected yet.</p>`;
  }

  function setStatus(id, status) {
    const o = orders().find((x) => x.id === id);
    if (!o || o.status === status) return;
    pushUndo(`#${o.no} → ${STATUS_LABEL[status]}`);
    o.status = status;
    o.collectedAt = status === "collected" ? Date.now() : null;
    save();
    renderArtist();
  }

  async function editTime(id) {
    const o = orders().find((x) => x.id === id);
    if (!o) return;
    const hhmm = new Date(o.time).toTimeString().slice(0, 5);
    const v = await modal({ title: `Collection time for #${o.no}`, body: "Order number and status stay the same.", ok: "Save time", input: { type: "time", value: hhmm } });
    if (!v) return;
    const t = todayAt(v, o.time);
    if (orders().some((x) => x.id !== id && x.time === t)) return toast(`Another order already has ${v}.`, 3500);
    pushUndo(`#${o.no} time`);
    o.time = t;
    save();
    renderArtist();
  }

  function shiftTimes(mins) {
    const waiting = orders().filter((o) => o.status === "paid" || o.status === "progress");
    if (!waiting.length) return toast("No waiting orders to shift.");
    const others = new Set(orders().filter((o) => !waiting.includes(o)).map((o) => o.time));
    if (waiting.some((o) => others.has(o.time + mins * MIN))) return toast("That would clash with another order’s time.", 3500);
    pushUndo(`shift ${mins > 0 ? "+" : ""}${mins} min`);
    waiting.forEach((o) => (o.time += mins * MIN));
    save();
    renderArtist();
    toast(`${waiting.length} waiting order${waiting.length > 1 ? "s" : ""} moved ${mins > 0 ? "later" : "earlier"} by ${Math.abs(mins)} min. Update their cards if needed.`, 4000);
  }

  $("#artist").addEventListener("click", (e) => {
    const s = e.target.closest("[data-st]");
    if (s) return setStatus(s.dataset.id, s.dataset.st);
    const ed = e.target.closest("[data-edit]");
    if (ed) return editTime(ed.dataset.edit);
    const sh = e.target.closest("[data-shift]");
    if (sh) return shiftTimes(Number(sh.dataset.shift));
  });

  $("#pauseBtn").addEventListener("click", () => {
    pushUndo(S.event.paused ? "resume" : "pause");
    S.event.paused = !S.event.paused;
    save();
    renderArtist();
    renderCustomer();
    toast(S.event.paused ? "Bookings paused — customers see ‘temporarily unavailable’." : "Bookings open again.");
  });

  $("#undoBtn").addEventListener("click", async () => {
    const u = S.event.undo[S.event.undo.length - 1];
    if (!u) return;
    if (!(await modal({ title: "Undo last action?", body: `This reverses: <strong>${esc(u.label)}</strong>.`, ok: "Undo" }))) return;
    S.event.undo.pop();
    const snap = JSON.parse(u.snap);
    S.event.paused = snap.paused;
    S.event.nextNumber = snap.nextNumber;
    S.event.orders = snap.orders;
    // If the undone action was a booking, the customer flow returns to the payment step.
    if (S.flow.step === "booked" && !S.event.orders.some((o) => o.id === S.flow.bookedId)) S.flow = snap.flow;
    save();
    renderArtist();
    renderCustomer();
    toast("Undone.");
  });

  /* ---------------- Settings, backup, reset ---------------- */
  function renderSettings() {
    const st = S.settings;
    const qrPreview = st.qrImage ? `<img class="qr-thumb" src="${st.qrImage}" alt="">` : qrFromUrl(st.qrUrl) ? `<div class="qr-thumb">${qrFromUrl(st.qrUrl)}</div>` : `<img class="qr-thumb" src="qr.jpg" alt="">`;
    $("#settingsBox").innerHTML = `
    <details class="panel" id="setPanel"><summary>Event settings</summary>
      <div class="form">
        <div class="field full"><label>Event name</label><input id="s_eventName" value="${esc(st.eventName)}"></div>
        <div class="field"><label>Portrait price (€)</label><input id="s_price" type="number" min="0" step="0.5" inputmode="decimal" value="${st.price}"></div>
        <div class="field"><label>Daily capacity</label><input id="s_capacity" type="number" min="1" inputmode="numeric" value="${st.capacity}"><span class="hint">Can be changed any time. Can’t go below the ${orders().length} order(s) already booked.</span></div>
        <div class="field"><label>Opening time</label><input id="s_openTime" type="time" value="${esc(st.openTime)}"></div>
        <div class="field"><label>Closing time</label><input id="s_closeTime" type="time" value="${esc(st.closeTime)}"></div>
        <div class="field"><label>Collection interval (min)</label><input id="s_intervalMins" type="number" min="5" inputmode="numeric" value="${st.intervalMins}"><span class="hint">Collection time = tablet clock + this, rounded up to 5 min. Existing times are kept.</span></div>
        <div class="field"><label>Auto-return to customer mode after (min idle, 0 = off)</label><input id="s_idleMins" type="number" min="0" inputmode="numeric" value="${st.idleMins}"></div>
      </div>
      <div class="btn-row" style="margin-top:16px"><button class="btn primary" id="saveSettings">Save settings</button></div>
    </details>
    <details class="panel"><summary>Payment QR code</summary>
      <div class="form">
        <div class="field full"><label>Payment link (e.g. your Tikkie, bunq.me or Mollie link)</label><input id="s_qrUrl" type="url" placeholder="https://…" value="${esc(st.qrUrl)}">
          <span class="hint">Leave empty to use your built-in Taal Café QR. An uploaded image takes priority over both.</span></div>
        <div class="field full"><label>…or upload an image of your QR code</label><input id="s_qrFile" type="file" accept="image/*"></div>
        <div class="field full"><label>Payment instructions shown to customers</label><textarea id="s_payNote" rows="2">${esc(st.payNote)}</textarea></div>
      </div>
      <div class="btn-row" style="margin-top:16px">${qrPreview}
        <button class="btn primary" id="saveQr">Save payment settings</button>
        ${st.qrImage ? `<button class="btn" id="clearQrImg">Remove uploaded image</button>` : ""}</div>
    </details>
    <details class="panel"><summary>Backup &amp; reset</summary>
      <div class="btn-row" style="margin-top:16px">
        <button class="btn" id="csvBtn">Export orders (CSV)</button>
        <button class="btn" id="jsonBtn">Full backup (JSON)</button>
        <label class="btn" style="display:inline-flex;align-items:center">Restore backup<input id="restoreFile" type="file" accept=".json,application/json" hidden></label>
      </div>
      <div class="btn-row" style="margin-top:24px;border-top:1px solid var(--ink-5);padding-top:24px">
        <button class="btn danger" id="resetBtn">Start new event (reset orders)</button>
        <span class="hint" style="font-size:15px;color:var(--ink-3)">Clears orders. Keeps settings, PIN and payment QR.</span>
      </div>
    </details>`;

    $("#saveSettings").onclick = () => {
      const n = (id) => Number($(id).value);
      const cap = Math.round(n("#s_capacity"));
      if (!(cap >= 1)) return toast("Capacity must be at least 1.");
      if (cap < orders().length) return toast(`Capacity can’t be below the ${orders().length} orders already booked.`, 3500);
      if (!(n("#s_intervalMins") >= 5)) return toast("Interval must be at least 5 minutes.");
      if (!$("#s_openTime").value || !$("#s_closeTime").value) return toast("Set opening and closing times.");
      Object.assign(st, {
        eventName: $("#s_eventName").value.trim() || DEFAULTS.settings.eventName,
        price: Math.max(0, n("#s_price")),
        capacity: cap,
        openTime: $("#s_openTime").value,
        closeTime: $("#s_closeTime").value,
        intervalMins: Math.round(n("#s_intervalMins")),
        idleMins: Math.max(0, n("#s_idleMins")),
      });
      if (save()) { toast("Settings saved."); renderArtist(); renderCustomer(); bumpIdle(); }
    };
    $("#saveQr").onclick = () => {
      const u = $("#s_qrUrl").value.trim();
      if (u && !validPayUrl(u)) return toast("That link doesn’t look valid — it should start with https://", 3500);
      st.qrUrl = u;
      st.payNote = $("#s_payNote").value.trim() || DEFAULTS.settings.payNote;
      if (save()) { toast(st.qrImage || u ? "Payment settings saved." : "Saved — but no QR is set yet. Customers will be asked to see you."); renderSettings(); $("#settingsBox details:nth-child(2)").open = true; }
    };
    $("#s_qrFile").onchange = (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onerror = () => toast("Couldn’t read that image.");
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => toast("That file isn’t an image the tablet can show.");
        img.onload = () => {
          const max = 800, k = Math.min(1, max / Math.max(img.width, img.height));
          const c = document.createElement("canvas");
          c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
          const ctx = c.getContext("2d");
          ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(img, 0, 0, c.width, c.height);
          const prev = st.qrImage;
          st.qrImage = c.toDataURL("image/png");
          if (!save()) { st.qrImage = prev; return; }
          toast("QR image saved.");
          renderSettings();
          $("#settingsBox details:nth-child(2)").open = true;
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    };
    const clr = $("#clearQrImg");
    if (clr) clr.onclick = () => { st.qrImage = ""; save(); renderSettings(); $("#settingsBox details:nth-child(2)").open = true; };
    $("#csvBtn").onclick = exportCSV;
    $("#jsonBtn").onclick = () => download(`live-portraits-backup-${stamp()}.json`, JSON.stringify(S, null, 2), "application/json");
    $("#restoreFile").onchange = restore;
    $("#resetBtn").onclick = resetEvent;
  }

  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  function download(name, text, type) {
    try {
      const blob = new Blob([text], { type });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    } catch (e) { toast("Export failed: " + e.message); }
  }
  function exportCSV() {
    const rows = [["order_number", "price_eur", "collection_time", "status", "confirmed_at", "collected_at", "ok_to_share"]];
    [...orders()].sort((a, b) => a.no - b.no).forEach((o) =>
      rows.push([o.no, o.price, new Date(o.time).toLocaleString("nl-NL"), STATUS_LABEL[o.status], new Date(o.confirmedAt).toLocaleString("nl-NL"), o.collectedAt ? new Date(o.collectedAt).toLocaleString("nl-NL") : "", o.share == null ? "" : o.share ? "yes" : "no"]));
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    download(`live-portraits-orders-${stamp()}.csv`, "﻿" + csv, "text/csv");
  }
  function restore(e) {
    const file = e.target.files[0];
    if (!file) return;
    const r = new FileReader();
    r.onload = async () => {
      try {
        const d = JSON.parse(r.result);
        if (!d.settings || !d.event || !Array.isArray(d.event.orders)) throw new Error("not a backup file");
        if (!(await modal({ title: "Restore this backup?", body: `It contains ${d.event.orders.length} order(s). Current data on this tablet will be replaced.`, ok: "Restore", danger: true }))) return;
        S = { settings: Object.assign({}, DEFAULTS.settings, d.settings), event: Object.assign({}, DEFAULTS.event, d.event), flow: structuredClone(DEFAULTS.flow) };
        save(); renderSettings(); renderArtist(); toast("Backup restored.");
      } catch (err) { toast("Couldn’t restore: " + err.message, 3500); }
    };
    r.readAsText(file);
  }
  async function resetEvent() {
    const pendingWarn = ["info", "photo", "pay"].includes(S.flow.step) ? "<br><br><strong>⚠ A customer booking is in progress and will be cancelled.</strong>" : "";
    if (!(await modal({ title: "Start a new event?", body: `This deletes all ${orders().length} order(s) and resets capacity to ${S.settings.capacity}. Settings and payment QR are kept.${pendingWarn}<br><br>Tip: export a CSV first.`, ok: "Continue…", danger: true }))) return;
    const typed = await modal({ title: "Type RESET to confirm", ok: "Reset event", danger: true, input: { value: "" } });
    if (!typed || typed.trim().toUpperCase() !== "RESET") return toast("Reset cancelled.");
    S.event = Object.assign(structuredClone(DEFAULTS.event), { startedAt: Date.now() });
    S.flow = structuredClone(DEFAULTS.flow);
    save(); renderSettings(); renderArtist(); toast("New event started.");
  }

  /* ---------------- Safeguards ---------------- */
  window.addEventListener("beforeunload", (e) => {
    if (["info", "photo", "pay"].includes(S.flow.step)) { e.preventDefault(); e.returnValue = ""; }
  });
  window.addEventListener("storage", (e) => { if (e.key === KEY) { S = load(); mode === "artist" ? renderArtist() : renderCustomer(); } });
  function net() { $("#net").classList.toggle("hidden", navigator.onLine); }
  window.addEventListener("online", net);
  window.addEventListener("offline", net);
  net();
  // Refresh "places left" / next slot every minute.
  setInterval(() => { if (mode === "customer" && S.flow.step === "welcome") renderCustomer(); }, 30000);
  setInterval(() => { if (mode === "artist" && !document.querySelector(".modal-bg")) { renderStats(); if (S.flow.step === "pay" && !$("#verified")?.checked) renderPending(); } }, 30000);

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW failed", e));
  }

  renderCustomer();
  window.__app = { get state() { return S; }, nextSlot };
})();
