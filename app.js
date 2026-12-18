/* Live Portrait Order Manager — Portraits by Jun-Yi
   Artist-led: the tablet is a sign for customers; Jun-Yi starts each order.
   All data lives in localStorage on this device. */
(function () {
  "use strict";

  const KEY = "pbj-live-portraits-v1";
  const APP_VERSION = "41";
  const MIN = 60000;

  const TYPES = {
    single: { label: "Single", extra: 0 },
    couple: { label: "Couple", extra: 1 },
    coupledog: { label: "Couple + dog", extra: 1, dog: true },
    dogmini: { label: "Dog mini", extra: 0, mini: true },
    voucher: { label: "Gift voucher", extra: 0 },
  };
  const SPOT_STATUSES = [["paid", "Paid"], ["progress", "In progress"], ["ready", "Ready"], ["collected", "Collected"]];
  const POST_STATUSES = [["paid", "Paid"], ["painted", "Painted"], ["posted", "Posted"]];
  const STATUS_LABEL = { issued: "Issued", sold: "Sold", paid: "Paid", progress: "In progress", ready: "Ready", collected: "Collected", painted: "Painted", posted: "Posted" };

  const RABO_OLD = "https://betaalverzoek.rabobank.nl/betaalverzoek/?id=_jren15jTpiRNxU-HCm5lQ";
  const RABO = "https://betaalverzoek.rabobank.nl/betaalverzoek/?id=ErH1SIyiRgW7BtkeKc2E-A";
  const RABO_COUPLE = "https://betaalverzoek.rabobank.nl/betaalverzoek/?id=0pPE5dHJSQ-2raL2wBqs3g";
  const RABO_DOG = "https://betaalverzoek.rabobank.nl/betaalverzoek/?id=-MiXep0dRvuWmziIYJQO8Q";
  const RABO_MINI = "https://betaalverzoek.rabobank.nl/betaalverzoek/?id=ifasIO2lTHG13im_E_SKaw";
  const DEFAULTS = {
    settings: {
      eventName: "Portraits by Jun-Yi — Live Watercolour Portraits",
      prices: { single: 20, couple: 40, coupledog: 50, dogmini: 20 },
      postExtra: 4.95,
      postDays: 7,
      capacity: 16,
      intervalMins: 20,
      openTime: "10:00",
      closeTime: "17:00",
      limitByClosing: true,
      idleMins: 3,
      nextVoucher: 1,
      breeds: [],
      payLinks: { "20": RABO, "40": RABO_COUPLE, "50": RABO_DOG, "15": RABO_MINI },
      extraMins: 5,
      dogMins: 5,
      qrImage: "",
      payNote: "…then show me the confirmation.",
    },
    event: { paused: false, nextNumber: 1, orders: [], undo: [], startedAt: Date.now() },
    flow: { step: "sign", draft: null, token: null, bookedId: null },
  };

  /* ---------------- State ---------------- */
  let S = load();
  let mode = "customer";
  let idleTimer = null, bookedTimer = null, tapTimes = [];

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return structuredClone(DEFAULTS);
      const d = JSON.parse(raw);
      const st = Object.assign({}, DEFAULTS.settings, d.settings);
      // migrate from the first version
      if (!d.settings || !d.settings.prices) st.prices = Object.assign({}, DEFAULTS.settings.prices, { single: Number(d.settings?.price) || 20 });
      if (!d.settings || !d.settings.payLinks) st.payLinks = Object.assign({}, DEFAULTS.settings.payLinks, d.settings?.qrUrl ? { [String(st.prices.single)]: d.settings.qrUrl } : {});
      st.payLinks = Object.assign({}, st.payLinks);
      if (!st.payLinks["20"] || st.payLinks["20"] === RABO_OLD) st.payLinks["20"] = RABO;
      if (!st.payLinks["40"]) st.payLinks["40"] = RABO_COUPLE;
      if (!st.payLinks["15"]) st.payLinks["15"] = RABO_MINI;
      if (st.prices.dogmini == null || Number(st.prices.dogmini) === 15) st.prices = Object.assign({}, st.prices, { dogmini: 20 });
      if (!st.payLinks["50"]) st.payLinks["50"] = RABO_DOG;
      if (Number(st.postExtra) === 5) st.postExtra = 4.95;
      if (st.prices.couple === 35 && st.prices.coupledog === 45) st.prices = Object.assign({}, st.prices, { couple: 40, coupledog: 50 });
      if (!st.payNote || /^Show me when|^Scan the code/.test(st.payNote)) st.payNote = DEFAULTS.settings.payNote;
      const ev = Object.assign({}, DEFAULTS.event, d.event);
      ev.orders = (ev.orders || []).map((o) => Object.assign({ type: "single", kind: "spot" }, o));
      const fl = Object.assign({}, DEFAULTS.flow, d.flow);
      if (!["sign", "pay", "details", "booked"].includes(fl.step)) fl.step = "sign";
      return { settings: st, event: ev, flow: fl };
    } catch (e) {
      console.error(e);
      alert("Saved data could not be read. Starting fresh — restore a backup in Artist mode if needed.");
      return structuredClone(DEFAULTS);
    }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); return true; }
    catch (e) { console.error(e); toast("⚠ Could not save! Export a backup.", 6000); return false; }
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  /* ---------------- Helpers ---------------- */
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const euro = (n) => "€" + (Number(n) % 1 === 0 ? Number(n).toFixed(0) : Number(n).toFixed(2).replace(".", ","));
  const fmtTime = (ms) => new Date(ms).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
  const fmtDate = (ms) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  const orders = () => S.event.orders;
  const spotOrders = () => orders().filter((o) => o.kind === "spot");
  const intervalMs = () => Math.max(5, Number(S.settings.intervalMins) || 20) * MIN;

  function todayAt(hhmm, ref = Date.now()) {
    const [h, m] = String(hhmm || "10:00").split(":").map(Number);
    const d = new Date(ref);
    d.setHours(h || 0, m || 0, 0, 0);
    return d.getTime();
  }
  function priceOf(type, kind) {
    const p = Number(S.settings.prices[type]) || 0;
    return kind === "post" ? p + (Number(S.settings.postExtra) || 0) : p;
  }

  /* Collection time for an on-the-spot order: tablet clock + interval (+ extra minutes
     for couples), rounded up to 5 min, and never before the unpainted orders ahead of it
     are done. Ready/collected orders free their slot. */
  const durOf = (type) => {
    const T = TYPES[type] || {};
    return intervalMs() + (T.extra ? (Number(S.settings.extraMins) || 0) * MIN : 0) + (T.dog ? (Number(S.settings.dogMins) || 0) * MIN : 0);
  };
  function nextSlot(type = "single", now = Date.now()) {
    const D = durOf(type), R5 = 5 * MIN;
    let t = Math.ceil((now + D) / R5) * R5;
    const last = spotOrders().filter((o) => o.status === "paid" || o.status === "progress").reduce((m, o) => Math.max(m, o.time || 0), 0);
    if (last && t < last + D) t = Math.ceil((last + D) / R5) * R5;
    const taken = new Set(spotOrders().map((o) => o.time));
    while (taken.has(t)) t += R5;
    return t;
  }
  const usedSlots = () => spotOrders().length;
  /* Places left = single portraits still possible today: limited by capacity and,
     if switched on, by how many collection slots still fit before closing. */
  function placesLeft(now = Date.now()) {
    let left = Math.max(0, Number(S.settings.capacity) - usedSlots());
    if (S.settings.limitByClosing) {
      const close = todayAt(S.settings.closeTime, now);
      const first = nextSlot("single", now);
      const byTime = first > close ? 0 : Math.floor((close - first) / intervalMs()) + 1;
      left = Math.min(left, byTime);
    }
    return left;
  }
  function spotFits(type) {
    if (S.event.paused) return false;
    if (Number(S.settings.capacity) - usedSlots() < 1) return false;
    if (S.settings.limitByClosing && nextSlot(type) > todayAt(S.settings.closeTime)) return false;
    return true;
  }
  const canPost = () => !S.event.paused;

  function pushUndo(label) {
    S.event.undo.push({ label, snap: JSON.stringify({ paused: S.event.paused, nextVoucher: S.settings.nextVoucher, nextNumber: S.event.nextNumber, orders: S.event.orders, flow: S.flow }) });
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
        ${input ? `<input id="mInput" type="${input.type || "text"}" ${input.inputmode ? `inputmode="${input.inputmode}"` : ""} value="${esc(input.value || "")}">` : ""}
        <div class="btn-row">${cancel ? `<button class="btn" data-a="0">${esc(cancel)}</button>` : ""}
        <button class="btn primary" data-a="1" style="${danger ? "background:#B3260A;border-color:#B3260A;color:#fff" : ""}">${esc(ok)}</button></div></div>`;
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

  /* ---------------- Customer-facing screens ---------------- */
  const wordmark = `<img class="logo" src="logo.png" alt="Jun-Yi">`;
  

  function setStep(step, extra = {}) {
    Object.assign(S.flow, { step }, extra);
    if (step === "sign") Object.assign(S.flow, { draft: null, token: null, bookedId: null });
    if (step === "pick") S.flow.step = "sign";
    save();
    renderCustomer();
  }

  function renderCustomer() {
    const st = S.settings, f = S.flow, el = $("#customer");
    clearTimeout(bookedTimer);
    let html = "";

    if (f.step === "sign" || f.step === "pick") {
      html = renderHome();
    } else if (f.step === "pay" && f.draft && f.draft.kind === "post" && !qrFromUrl((st.payLinks || {})[String(f.draft.price)])) {
      const d = f.draft;
      html = `<section class="screen"><p class="eyebrow">Posted order</p><h2>${TYPES[d.type].label} · ${euro(d.price)}</h2>
        <p class="lead">Take the payment on your phone or in cash,<br>then tap Payment received.</p>
        <div class="pay-foot"><button class="btn ghost" data-go="sign">← Back</button>
          <button class="paid-btn strong" id="paidBtn">Payment received</button><span></span></div></section>`;
    } else if (f.step === "pay") {
      const d = f.draft;
      html = `<section class="screen"><h2>Scan to pay ${euro(d.price)}</h2>
        <p class="pay-what">${d.type === "voucher" ? "Gift voucher" : d.type === "dogmini" ? `Mini dog portrait${d.breed && d.breed !== "Other" ? " · " + esc(d.breed) : ""}` : `${TYPES[d.type].label} portrait · ${d.kind === "post" ? "posted to you" : "collect today"}`}</p>
        <div id="qrSlot"></div>
        <p class="lead">${esc(st.payNote)}</p>
        <p class="wait-note">Paying cash? Just hand it to me.</p>
        <div class="pay-foot"><button class="btn ghost" data-go="sign">← Back</button>
          <button class="paid-btn" id="paidBtn">Payment received</button><span></span></div></section>`;
    } else if (f.step === "details") {
      const o = orders().find((x) => x.id === f.bookedId);
      if (!o) return setStep("sign");
      html = `<section class="screen details"><h2>Where shall I post it?</h2>
        <form id="addrForm" class="addr" autocomplete="on">
          <label>Name<input name="name" autocomplete="name" required></label>
          <label>Email<input name="email" type="email" autocomplete="email" inputmode="email" required></label>
          <label>Street and number<input name="street" autocomplete="address-line1" required></label>
          <div class="two"><label>Postcode<input name="postcode" autocomplete="postal-code" required></label>
          <label>Town<input name="town" autocomplete="address-level2" required></label></div>
          <label>Country<input name="country" autocomplete="country-name" value="Netherlands" required></label>
          <button class="btn primary big" type="submit">Done</button>
        </form>
        <p class="wait-note">Only used to post your portrait.</p>
        <button class="btn ghost" data-go="sign" style="position:absolute;top:16px;left:16px">← Back (add address later)</button></section>`;
    } else if (f.step === "booked") {
      const o = orders().find((x) => x.id === f.bookedId);
      if (!o) return setStep("sign");
      if (o.kind === "voucher") {
        html = `<section class="screen booked"><h2>Voucher sold</h2>
          <div class="pair"><div><p class="eyebrow">Voucher no.</p><div class="big-num" style="font-size:clamp(80px,12vw,140px)">${o.voucherNo}</div></div>
          <div><p class="eyebrow">Value</p><div class="big-time">${euro(o.price)}</div></div></div>
          <p class="lead">Valid until <strong>${new Date(o.validUntil).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</strong></p>
          <p class="wait-note">Write these on the voucher.</p>
          <button class="btn big primary" data-go="sign">Done</button></section>`;
        el.innerHTML = html;
        return;
      }
      const share = `<div class="share-mini"><span>OK to share on Instagram?</span>
          <button class="seg ${o.share === true ? "cur" : ""}" data-share="yes">Yes</button><button class="seg ${o.share === false ? "cur" : ""}" data-share="no">No</button></div>`;
      const main = o.kind === "spot"
        ? `<div class="pair"><div><p class="eyebrow">Order number</p><div class="big-num">${o.no}</div></div>
            <div><p class="eyebrow">Collect at</p><div class="big-time">${fmtTime(o.time)}</div></div></div>
            <p class="wait-note">Write these on the collection card.</p>`
        : `<div class="pair"><div><p class="eyebrow">Order number</p><div class="big-num">${o.no}</div></div></div>
            <p class="lead">Post by ${fmtDate(o.postBy)}.</p>`;
      html = `<section class="screen booked"><h2>Order confirmed</h2>${main}${share}
        <button class="btn big primary" data-go="sign">Done</button></section>`;
    }
    el.innerHTML = html;
    if (f.step === "pay") { if ($("#qrSlot")) renderQR($("#qrSlot"), f.draft.price); wireHold(); }
    if (f.step === "details") wireAddress();
  }

  /* The ordering screen: Jun-Yi's own view. Each tile shows its price and, for live
     portraits, the collection time a customer would get if they ordered right now. */
  function renderHome() {
    const kind = S.flow.kind || "spot";
    const left = placesLeft();
    const live = ["single", "couple", "coupledog"].map((t) => {
      const ok = kind === "spot" ? spotFits(t) : canPost();
      const sub = kind === "spot" ? (ok ? `Ready <strong>${fmtTime(nextSlot(t))}</strong>` : "Doesn’t fit today") : `Post by ${fmtDate(Date.now() + S.settings.postDays * 86400000)}`;
      return `<button class="pick" data-type="${t}" ${ok ? "" : "disabled"}><span class="p-name">${TYPES[t].label}</span><span class="p-price">${euro(priceOf(t, kind))}</span><span class="p-sub">${sub}</span></button>`;
    }).join("");
    const waiting = spotOrders().filter((o) => o.status === "paid" || o.status === "progress").length;
    const ready = spotOrders().filter((o) => o.status === "ready").map((o) => o.no);
    return `<section class="home">
      <div class="home-top">
        <div class="ht"><span class="n">${left}</span><span class="l">places left</span></div>
        <div class="ht"><span class="n">${waiting}</span><span class="l">waiting</span></div>
        <div class="ht"><span class="n">${ready.length ? ready.join(" · ") : "—"}</span><span class="l">ready to collect</span></div>
        ${S.event.paused ? `<div class="ht paused">Paused</div>` : ""}
      </div>
      <div class="home-head"><h2>Live portrait</h2>
        <div class="seg-toggle"><button data-kind="spot" class="${kind === "spot" ? "on" : ""}">On the spot</button><button data-kind="post" class="${kind === "post" ? "on" : ""}">Post it</button></div></div>
      <div class="picks">${live}</div>
      <div class="home-head"><h2>Ready-made</h2></div>
      <div class="picks one"><button class="pick" data-type="dogmini" ${S.event.paused ? "disabled" : ""}><span class="p-name">Dog mini</span><span class="p-price">${euro(priceOf("dogmini", "spot"))}</span><span class="p-sub">Take away now</span></button>
        <button class="pick" data-voucher="1"><span class="p-name">Gift voucher</span><span class="p-price">€ …</span><span class="p-sub">Enter the value</span></button></div>
      <div class="home-foot"><button class="btn" id="openOrders">Orders &amp; settings</button></div>
    </section>`;
  }

  function renderQR(slot, amount) {
    const st = S.settings;
    const link = (st.payLinks || {})[String(amount)];
    const svg = qrFromUrl(link);
    if (svg) { slot.innerHTML = `<div class="qr-box">${svg}</div>`; return; }
    if (st.qrImage && Number(amount) === Number(st.prices.single)) {
      slot.innerHTML = `<div class="qr-box"><img src="${st.qrImage}" alt="Payment QR code"></div>`;
      return;
    }
    slot.innerHTML = `<div class="qr-missing">Please ask me<br>and I’ll help you pay ${euro(amount)}.</div>`;
  }
  function validPayUrl(u) {
    try { const x = new URL(String(u).trim()); return x.protocol === "https:" || x.protocol === "http:"; } catch { return false; }
  }
  function qrFromUrl(u) {
    if (!u || !validPayUrl(u) || typeof qrcode !== "function") return "";
    try {
      const q = qrcode(0, "M");
      q.addData(String(u).trim());
      q.make();
      return q.createSvgTag({ cellSize: 8, margin: 2, scalable: true }).replace("<svg ", '<svg style="width:min(42vh,320px);height:min(42vh,320px);display:block" ');
    } catch (e) { console.error(e); return ""; }
  }

  function wireHold() {
    const b = $("#paidBtn");
    if (!b) return;
    b.addEventListener("click", () => { b.disabled = true; confirmOrder(); });
  }

  function wireAddress() {
    $("#addrForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(e.target).entries());
      const o = orders().find((x) => x.id === S.flow.bookedId);
      if (!o) return setStep("sign");
      o.name = fd.name.trim();
      o.email = fd.email.trim();
      o.address = [fd.street, `${fd.postcode} ${fd.town}`, fd.country].map((s) => String(s).trim()).filter(Boolean).join("\n");
      save();
      setStep("booked");
    });
  }

  $("#customer").addEventListener("click", (e) => {
    const go = e.target.closest("[data-go]");
    if (go) return setStep(go.dataset.go === "pick" ? "sign" : go.dataset.go);
    if (e.target.closest("#openOrders")) return showArtist();
    if (e.target.closest("[data-voucher]")) { pickVoucher(); return; }
    const dm = e.target.closest("[data-type=dogmini]");
    if (dm && !dm.disabled) { pickBreed(); return; }
    const k = e.target.closest("[data-kind]");
    if (k) { S.flow.kind = k.dataset.kind; save(); return renderCustomer(); }
    const p = e.target.closest("[data-type]");
    if (p && !p.disabled) {
      const type = p.dataset.type, kind = type === "dogmini" ? "sale" : (S.flow.kind || "spot");
      return setStep("pay", { draft: { kind, type, price: priceOf(type, kind) }, token: String(Date.now()) + Math.random().toString(36).slice(2) });
    }
    const sh = e.target.closest("[data-share]");
    if (sh) {
      const o = orders().find((x) => x.id === S.flow.bookedId);
      if (o) { o.share = sh.dataset.share === "yes"; save(); renderCustomer(); }
      return;
    }
  });

  function pickBreed() {
    const breeds = (S.settings.breeds || []).filter(Boolean);
    const bg = document.createElement("div");
    bg.className = "modal-bg";
    bg.innerHTML = `<div class="modal" style="max-width:760px"><h3>Which dog?</h3>
      <div class="breeds">${breeds.map((b) => `<button class="btn" data-b="${esc(b)}">${esc(b)}</button>`).join("")}<button class="btn" data-b="Other">Other</button></div>
      ${breeds.length ? "" : `<p class="hint">Add your designs under Orders &amp; settings → Event settings.</p>`}
      <div class="btn-row"><button class="btn ghost" data-b="">Cancel</button></div></div>`;
    document.body.appendChild(bg);
    bg.addEventListener("click", (e) => {
      const b = e.target.closest("[data-b]");
      if (!b) return;
      bg.remove();
      if (b.dataset.b) setStep("pay", { draft: { kind: "sale", type: "dogmini", price: priceOf("dogmini", "spot"), breed: b.dataset.b }, token: String(Date.now()) + Math.random().toString(36).slice(2) });
    });
  }

  async function pickVoucher() {
    const v = await modal({ title: "Gift voucher value (€)", body: "Type the amount, including postage if it will be posted.", ok: "Continue", input: { type: "text", inputmode: "decimal", value: "" } });
    if (v == null) return;
    const amount = Math.round(Number(String(v).replace("€", "").replace(",", ".").trim()) * 100) / 100;
    if (!(amount > 0)) return toast("Enter an amount, e.g. 24,95");
    setStep("pay", { draft: { kind: "voucher", type: "voucher", price: amount }, token: String(Date.now()) + Math.random().toString(36).slice(2) });
  }

  function confirmOrder() {
    const f = S.flow;
    if (f.step !== "pay" || !f.token || !f.draft) return toast("No order is waiting for payment.");
    if (orders().some((o) => o.token === f.token)) return toast("This order was already confirmed.");
    const { kind, type, price } = f.draft;
    if (kind === "voucher") {
      pushUndo(`voucher V${String(S.settings.nextVoucher || 1).padStart(3, "0")}`);
      const n0 = Date.now(), vno = "V" + String(S.settings.nextVoucher || 1).padStart(3, "0");
      const until = new Date(n0); until.setFullYear(until.getFullYear() + 1);
      const o = { id: "o" + n0, token: f.token, no: null, voucherNo: vno, validUntil: until.getTime(), type, kind, price, status: "issued", confirmedAt: n0, collectedAt: n0, time: null, share: null };
      S.event.orders.push(o);
      S.settings.nextVoucher = (S.settings.nextVoucher || 1) + 1;
      S.flow = { step: "booked", draft: null, token: null, bookedId: o.id, kind: S.flow.kind };
      save();
      return renderCustomer();
    }
    if (kind === "sale") {
      pushUndo(`dog mini sale`);
      const now0 = Date.now();
      S.event.orders.push({ id: "o" + now0, token: f.token, no: null, type, kind, price, breed: f.draft.breed || "", status: "sold", confirmedAt: now0, collectedAt: now0, time: null, share: null });
      S.flow = { step: "sign", draft: null, token: null, bookedId: null, kind: S.flow.kind };
      save();
      renderCustomer();
      return toast(`${f.draft.breed && f.draft.breed !== "Other" ? f.draft.breed : "Dog mini"} sold · ${euro(price)}`);
    }
    if (kind === "spot" && !spotFits(type)) return toast("That no longer fits today. Choose Post it instead.", 3500);
    if (kind === "post" && !canPost()) return toast("Bookings are paused.");
    pushUndo(`order #${S.event.nextNumber}`);
    const now = Date.now();
    const o = { id: "o" + now, token: f.token, no: S.event.nextNumber, type, kind, price, status: "paid", confirmedAt: now, collectedAt: null, share: null };
    if (kind === "spot") o.time = nextSlot(type, now);
    else { o.time = null; o.postBy = now + S.settings.postDays * 86400000; }
    S.event.orders.push(o);
    S.event.nextNumber += 1;
    S.flow = { step: kind === "post" ? "details" : "booked", draft: null, token: null, bookedId: o.id, kind: S.flow.kind };
    if (!save()) return;
    if (mode === "artist") showCustomer(); else renderCustomer();
  }

  /* ---------------- Mode switching ---------------- */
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
    const f = S.flow, box = $("#pendingBox");
    if (f.step === "pay" && f.draft) {
      const d = f.draft;
      const fits = d.kind === "spot" ? spotFits(d.type) : canPost();
      box.innerHTML = `<div class="pending">
        <div class="row" style="justify-content:space-between"><h3 style="margin:0;font-size:28px">Waiting for payment: ${euro(d.price)}</h3>
          <span style="font-size:18px">${TYPES[d.type].label} · ${d.kind === "post" ? "post" : `collect ${fmtTime(nextSlot(d.type))}`} · order <strong>#${S.event.nextNumber}</strong></span></div>
        ${fits ? "" : `<p style="color:#B3260A;font-weight:700">⚠ This doesn’t fit today any more. Cancel and choose Post it.</p>`}
        <div class="row"><label class="verify"><input type="checkbox" id="verified"> I have received ${euro(d.price)}</label>
          <button class="btn primary big" id="confirmBtn" disabled>Confirm payment</button></div>
        <div class="row"><button class="btn small" id="cancelFlow">Cancel this order</button></div></div>`;
      const cb = $("#verified"), btn = $("#confirmBtn");
      cb.addEventListener("change", () => { btn.disabled = !cb.checked || !fits; });
      btn.addEventListener("click", () => { btn.disabled = true; confirmOrder(); });
      $("#cancelFlow").addEventListener("click", cancelFlow);
    } else if (f.step === "details") {
      box.innerHTML = `<div class="pending" style="border-width:1.5px"><div class="row" style="justify-content:space-between">
        <span style="font-size:20px">${f.step === "pick" ? "An order is being started." : "The customer is entering their postal address."}</span>
        ${f.step === "pick" ? `<button class="btn small" id="cancelFlow">Cancel</button>` : `<button class="btn small" id="backToCustomer">Back to customer</button>`}</div></div>`;
      $("#cancelFlow")?.addEventListener("click", cancelFlow);
      $("#backToCustomer")?.addEventListener("click", showCustomer);
    } else box.innerHTML = "";
  }

  async function cancelFlow() {
    if (!(await modal({ title: "Cancel this order?", body: "No order will be created.", ok: "Yes, cancel" }))) return;
    S.flow = structuredClone(DEFAULTS.flow);
    save();
    renderArtist();
    renderCustomer();
  }

  function renderStats() {
    const os = orders(), sp = spotOrders(), po = os.filter((o) => o.kind === "post");
    const c = (s) => sp.filter((o) => o.status === s).length;
    const upcoming = sp.filter((o) => o.status !== "collected").sort((a, b) => a.time - b.time)[0];
    const stats = [
      ["Places left", placesLeft(), true],
      ["Waiting", c("paid")],
      ["In progress", c("progress")],
      ["Ready", c("ready")],
      ["Collected", c("collected")],
      ["To post", po.filter((o) => o.status !== "posted").length],
      ["Dog minis", os.filter((o) => o.kind === "sale").length],
      ["Vouchers", os.filter((o) => o.kind === "voucher").length],
      ["Next collection", upcoming ? fmtTime(upcoming.time) : "—"],
      ["Takings", euro(os.reduce((s, o) => s + o.price, 0))],
    ];
    const cut = S.settings.limitByClosing ? `<p class="stat-note">Places left counts down automatically to fit before closing (${esc(S.settings.closeTime)}).</p>` : "";
    const tally = {};
    os.filter((o) => o.kind === "sale").forEach((o) => { const k = o.breed || "Unknown"; tally[k] = (tally[k] || 0) + 1; });
    const tallyHtml = Object.keys(tally).length ? `<p class="stat-note"><strong>Dog minis sold:</strong> ${Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${esc(k)} ${n}`).join(" · ")}</p>` : "";
    $("#statsBox").innerHTML = `<div class="stats">${stats.map(([l, n, hl]) => `<div class="stat ${hl ? "hl" : ""}"><div class="n">${n}</div><div class="l">${l}</div></div>`).join("")}</div>${cut}${tallyHtml}`;
  }

  function orderRow(o) {
    if (o.kind === "voucher") return `<div class="order st-collected"><div class="no">${o.voucherNo}<small>GIFT VOUCHER · ${euro(o.price)}</small></div><div class="time post">Sold<small>valid until ${new Date(o.validUntil).toLocaleDateString("nl-NL")}</small></div><div class="ctrl"></div></div>`;
    if (o.kind === "sale") return `<div class="order st-collected"><div class="no">Mini<small>${esc((o.breed || "DOG MINI").toUpperCase())} · ${euro(o.price)}</small></div><div class="time post">Sold<small>${fmtTime(o.confirmedAt)}</small></div><div class="ctrl"></div></div>`;
    const sts = o.kind === "spot" ? SPOT_STATUSES : POST_STATUSES;
    const share = o.share === true ? " · OK TO SHARE" : o.share === false ? " · DON’T SHARE" : "";
    const when = o.kind === "spot"
      ? `<button class="time" data-edit="${o.id}" style="background:none;border:0;text-align:left;padding:0">${fmtTime(o.time)}<small>collect · tap to edit</small></button>`
      : `<div class="time post">Post<small>by ${fmtDate(o.postBy)}</small></div>`;
    const addr = o.kind === "post" ? `<div class="addr-line">${o.name ? `<strong>${esc(o.name)}</strong>${o.email ? " · " + esc(o.email) : ""}${o.address ? "<br>" + esc(o.address).replace(/\n/g, ", ") : ""}` : `<em>No address yet</em> <button class="btn small" data-addr="${o.id}">Add address</button>`}</div>` : "";
    return `<div class="order st-${o.status}" data-id="${o.id}">
      <div class="no">#${o.no}<small>${TYPES[o.type].label.toUpperCase()} · ${euro(o.price)}${share}</small></div>
      ${when}
      <div class="ctrl">${sts.map(([k, l]) => `<button class="seg ${o.status === k ? "cur" : ""}" data-st="${k}" data-id="${o.id}">${l}</button>`).join("")}</div>${addr}</div>`;
  }
  function renderOrders() {
    const sp = spotOrders().sort((a, b) => a.time - b.time || a.no - b.no);
    const po = orders().filter((o) => o.kind === "post").sort((a, b) => a.no - b.no);
    const q = sp.filter((o) => o.status !== "collected");
    const done = sp.filter((o) => o.status === "collected");
    const toPost = po.filter((o) => o.status !== "posted");
    const posted = po.filter((o) => o.status === "posted").concat(orders().filter((o) => o.kind === "sale" || o.kind === "voucher"));
    $("#queueBox").innerHTML = q.length ? q.map(orderRow).join("") : `<p class="empty">Nothing outstanding.</p>`;
    $("#postBox").innerHTML = toPost.length ? toPost.map(orderRow).join("") : `<p class="empty">Nothing to post.</p>`;
    $("#collectedBox").innerHTML = [...done, ...posted].length ? [...done, ...posted].map(orderRow).join("") : `<p class="empty">Nothing handed over yet.</p>`;
  }

  function setStatus(id, status) {
    const o = orders().find((x) => x.id === id);
    if (!o || o.status === status) return;
    pushUndo(`#${o.no} → ${STATUS_LABEL[status]}`);
    o.status = status;
    o.collectedAt = status === "collected" || status === "posted" ? Date.now() : null;
    save();
    renderArtist();
  }

  async function editTime(id) {
    const o = orders().find((x) => x.id === id);
    if (!o || o.kind !== "spot") return;
    const v = await modal({ title: `Collection time for #${o.no}`, body: "Order number and status stay the same.", ok: "Save time", input: { type: "time", value: new Date(o.time).toTimeString().slice(0, 5) } });
    if (!v) return;
    const t = todayAt(v, o.time);
    if (spotOrders().some((x) => x.id !== id && x.time === t)) return toast(`Another order already has ${v}.`, 3500);
    pushUndo(`#${o.no} time`);
    o.time = t;
    save();
    renderArtist();
  }

  async function addAddress(id) {
    const o = orders().find((x) => x.id === id);
    if (!o) return;
    const v = await modal({ title: `Address for #${o.no}`, body: "Name, email and full postal address on one line.", ok: "Save", input: { value: "" } });
    if (!v) return;
    o.name = v.trim();
    o.email = "";
    o.address = "";
    save();
    renderArtist();
  }

  function shiftTimes(mins) {
    const waiting = spotOrders().filter((o) => o.status === "paid" || o.status === "progress");
    if (!waiting.length) return toast("No waiting orders to shift.");
    const others = new Set(spotOrders().filter((o) => !waiting.includes(o)).map((o) => o.time));
    if (waiting.some((o) => others.has(o.time + mins * MIN))) return toast("That would clash with another order’s time.", 3500);
    pushUndo(`shift ${mins > 0 ? "+" : ""}${mins} min`);
    waiting.forEach((o) => (o.time += mins * MIN));
    save();
    renderArtist();
    toast(`${waiting.length} waiting order${waiting.length > 1 ? "s" : ""} moved ${mins > 0 ? "later" : "earlier"} by ${Math.abs(mins)} min.`, 4000);
  }

  $("#artist").addEventListener("click", (e) => {
    const s = e.target.closest("[data-st]");
    if (s) return setStatus(s.dataset.id, s.dataset.st);
    const ed = e.target.closest("[data-edit]");
    if (ed) return editTime(ed.dataset.edit);
    const ad = e.target.closest("[data-addr]");
    if (ad) return addAddress(ad.dataset.addr);
    const sh = e.target.closest("[data-shift]");
    if (sh) return shiftTimes(Number(sh.dataset.shift));
  });

  $("#pauseBtn").addEventListener("click", () => {
    pushUndo(S.event.paused ? "resume" : "pause");
    S.event.paused = !S.event.paused;
    save();
    renderArtist();
    renderCustomer();
  });

  $("#undoBtn").addEventListener("click", async () => {
    const u = S.event.undo[S.event.undo.length - 1];
    if (!u) return;
    if (!(await modal({ title: "Undo last action?", body: `This reverses: <strong>${esc(u.label)}</strong>.`, ok: "Undo" }))) return;
    S.event.undo.pop();
    const snap = JSON.parse(u.snap);
    S.event.paused = snap.paused;
    S.event.nextNumber = snap.nextNumber;
    if (snap.nextVoucher != null) S.settings.nextVoucher = snap.nextVoucher;
    S.event.orders = snap.orders;
    if (["booked", "details"].includes(S.flow.step) && !S.event.orders.some((o) => o.id === S.flow.bookedId)) S.flow = structuredClone(DEFAULTS.flow);
    save();
    renderArtist();
    renderCustomer();
    toast("Undone.");
  });

  /* ---------------- Settings, backup, reset ---------------- */
  function amountsInUse() {
    const set = new Set();
    Object.keys(TYPES).filter((t) => t !== "voucher").forEach((t) => set.add(priceOf(t, "spot")));
    ["single", "couple", "coupledog"].forEach((t) => set.add(priceOf(t, "post")));
    return [...set].sort((a, b) => a - b);
  }
  function renderSettings() {
    const st = S.settings;
    const linkFields = amountsInUse().map((a) => `<div class="field full"><label>Payment link for ${euro(a)}</label><input data-link="${a}" type="url" placeholder="https://…" value="${esc(st.payLinks[String(a)] || "")}"></div>`).join("");
    $("#settingsBox").innerHTML = `
    <details class="panel" id="setPanel"><summary>Event settings</summary>
      <div class="form">
        <div class="field"><label>Opening time</label><input id="s_openTime" type="time" value="${esc(st.openTime)}"></div>
        <div class="field"><label>Closing time</label><input id="s_closeTime" type="time" value="${esc(st.closeTime)}"></div>
        <div class="field full"><label class="check"><input id="s_limit" type="checkbox" ${st.limitByClosing ? "checked" : ""}> Count places down automatically so every portrait is ready by closing time</label></div>
        <div class="field"><label>Daily capacity (single portraits)</label><input id="s_capacity" type="number" min="1" inputmode="numeric" value="${st.capacity}"><span class="hint">Each order uses one place, couples included.</span></div>
        <div class="field"><label>Minutes per portrait (collection interval)</label><input id="s_intervalMins" type="number" min="5" inputmode="numeric" value="${st.intervalMins}"></div>
        <div class="field"><label>Extra minutes for couples</label><input id="s_extraMins" type="number" min="0" inputmode="numeric" value="${st.extraMins}"></div>
        <div class="field"><label>Extra minutes for a dog (on top)</label><input id="s_dogMins" type="number" min="0" inputmode="numeric" value="${st.dogMins ?? 5}"></div>
        <div class="field"><label>Single (€)</label><input id="p_single" type="number" min="0" step="0.5" inputmode="decimal" value="${st.prices.single}"></div>
        <div class="field"><label>Couple (€)</label><input id="p_couple" type="number" min="0" step="0.5" inputmode="decimal" value="${st.prices.couple}"></div>
        <div class="field"><label>Couple + dog (€)</label><input id="p_coupledog" type="number" min="0" step="0.5" inputmode="decimal" value="${st.prices.coupledog}"></div>
        <div class="field"><label>Dog mini (€)</label><input id="p_dogmini" type="number" min="0" step="0.5" inputmode="decimal" value="${st.prices.dogmini}"></div>
        <div class="field full"><label>Dog mini designs (one per line)</label><textarea id="s_breeds" rows="4" style="min-height:120px;font-size:19px;padding:10px 14px;border:1.5px solid var(--ink-4);font-family:inherit">${esc((st.breeds || []).join("\n"))}</textarea></div>
        <div class="field"><label>Extra for posting (€)</label><input id="s_postExtra" type="number" min="0" step="0.5" inputmode="decimal" value="${st.postExtra}"></div>
        <div class="field"><label>Post within (days)</label><input id="s_postDays" type="number" min="1" inputmode="numeric" value="${st.postDays}"></div>
        <div class="field"><label>Back to customer screen after (min idle, 0 = off)</label><input id="s_idleMins" type="number" min="0" inputmode="numeric" value="${st.idleMins}"></div>
      </div>
      <div class="btn-row" style="margin-top:16px"><button class="btn primary" id="saveSettings">Save settings</button></div>
    </details>
    <details class="panel" id="payPanel"><summary>Payment links</summary>
      <p class="hint" style="margin:12px 0 0">One payment request per amount (Tikkie, Rabobank, bunq…). The app turns each link into a QR code, offline. An amount with no link shows “Please ask me”.</p>
      <div class="form">${linkFields}</div>
      <div class="btn-row" style="margin-top:16px"><button class="btn primary" id="saveLinks">Save payment links</button></div>
    </details>
    <details class="panel"><summary>Backup &amp; reset</summary>
      <div class="btn-row" style="margin-top:16px">
        <button class="btn" id="csvBtn">Export orders (CSV)</button>
        <button class="btn" id="jsonBtn">Full backup (JSON)</button>
        <label class="btn" style="display:inline-flex;align-items:center">Restore backup<input id="restoreFile" type="file" accept=".json,application/json" hidden></label>
      </div>
      <div class="btn-row" style="margin-top:24px;border-top:1px solid var(--ink-5);padding-top:24px">
        <button class="btn" id="updateBtn">Update app</button>
        <span class="hint" style="font-size:15px;color:var(--ink-3)">Version ${APP_VERSION}. Your orders and payment links are kept.</span>
      </div>
      <div class="btn-row" style="margin-top:24px;border-top:1px solid var(--ink-5);padding-top:24px">
        <button class="btn danger" id="resetBtn">Start new event (reset orders)</button>
        <span class="hint" style="font-size:15px;color:var(--ink-3)">Clears orders and addresses. Keeps settings and payment links. Export posted orders first!</span>
      </div>
    </details>`;

    $("#saveSettings").onclick = () => {
      const n = (id) => Number($(id).value);
      const cap = Math.round(n("#s_capacity"));
      if (!(cap >= 1)) return toast("Capacity must be at least 1.");
      if (cap < usedSlots()) return toast(`Capacity can’t be below the ${usedSlots()} places already booked.`, 3500);
      if (!(n("#s_intervalMins") >= 5)) return toast("Minutes per portrait must be at least 5.");
      if (!$("#s_openTime").value || !$("#s_closeTime").value) return toast("Set opening and closing times.");
      Object.assign(st, {
        openTime: $("#s_openTime").value,
        closeTime: $("#s_closeTime").value,
        limitByClosing: $("#s_limit").checked,
        capacity: cap,
        intervalMins: Math.round(n("#s_intervalMins")),
        extraMins: Math.max(0, Math.round(n("#s_extraMins"))),
        dogMins: Math.max(0, Math.round(n("#s_dogMins"))),
        postExtra: Math.max(0, n("#s_postExtra")),
        postDays: Math.max(1, Math.round(n("#s_postDays"))),
        idleMins: Math.max(0, n("#s_idleMins")),
        breeds: $("#s_breeds").value.split("\n").map((x) => x.trim()).filter(Boolean),
        prices: { single: Math.max(0, n("#p_single")), couple: Math.max(0, n("#p_couple")), coupledog: Math.max(0, n("#p_coupledog")), dogmini: Math.max(0, n("#p_dogmini")) },
      });
      if (save()) { toast("Settings saved."); renderSettings(); $("#setPanel").open = true; renderArtist(); bumpIdle(); }
    };
    $("#saveLinks").onclick = () => {
      const links = {};
      for (const inp of document.querySelectorAll("[data-link]")) {
        const v = inp.value.trim();
        if (v && !validPayUrl(v)) return toast(`The link for €${inp.dataset.link} should start with https://`, 3500);
        if (v) links[inp.dataset.link] = v;
      }
      st.payLinks = links;
      if (save()) { toast("Payment links saved."); renderSettings(); $("#payPanel").open = true; }
    };
    $("#csvBtn").onclick = exportCSV;
    $("#jsonBtn").onclick = () => download(`live-portraits-backup-${stamp()}.json`, JSON.stringify(S, null, 2), "application/json");
    $("#restoreFile").onchange = restore;
    $("#resetBtn").onclick = resetEvent;
    $("#updateBtn").onclick = updateApp;
  }

  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  function download(name, text, type) {
    try {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([text], { type }));
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    } catch (e) { toast("Export failed: " + e.message); }
  }
  function exportCSV() {
    const rows = [["order_number", "type", "delivery", "price_eur", "collection_time_or_post_by", "status", "confirmed_at", "handed_over_at", "ok_to_share", "dog_breed", "name", "email", "address"]];
    [...orders()].sort((a, b) => a.confirmedAt - b.confirmedAt).forEach((o) => rows.push([
      o.no ?? "", TYPES[o.type].label, o.kind === "post" ? "post" : o.kind === "sale" ? "take away" : o.kind === "voucher" ? `voucher ${o.voucherNo}` : "on the spot", o.price,
      o.kind === "spot" ? new Date(o.time).toLocaleString("nl-NL") : o.kind === "post" ? fmtDate(o.postBy) : o.kind === "voucher" ? "valid until " + new Date(o.validUntil).toLocaleDateString("nl-NL") : "",
      STATUS_LABEL[o.status], new Date(o.confirmedAt).toLocaleString("nl-NL"),
      o.collectedAt ? new Date(o.collectedAt).toLocaleString("nl-NL") : "",
      o.share == null ? "" : o.share ? "yes" : "no", o.breed || "", o.name || "", o.email || "", (o.address || "").replace(/\n/g, ", "),
    ]));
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
        localStorage.setItem(KEY, JSON.stringify(d));
        S = load();
        S.flow = structuredClone(DEFAULTS.flow);
        save(); renderSettings(); renderArtist(); toast("Backup restored.");
      } catch (err) { toast("Couldn’t restore: " + err.message, 3500); }
    };
    r.readAsText(file);
  }
  async function resetEvent() {
    const toPost = orders().filter((o) => o.kind === "post" && o.status !== "posted").length;
    const warn = toPost ? `<br><br><strong>⚠ ${toPost} posted order(s) not sent yet — their addresses will be deleted. Export a CSV first.</strong>` : "";
    if (!(await modal({ title: "Start a new event?", body: `This deletes all ${orders().length} order(s). Settings and payment links are kept.${warn}`, ok: "Continue…", danger: true }))) return;
    const typed = await modal({ title: "Type RESET to confirm", ok: "Reset event", danger: true, input: { value: "" } });
    if (!typed || typed.trim().toUpperCase() !== "RESET") return toast("Reset cancelled.");
    S.event = Object.assign(structuredClone(DEFAULTS.event), { startedAt: Date.now() });
    S.flow = structuredClone(DEFAULTS.flow);
    save(); renderSettings(); renderArtist(); toast("New event started.");
  }

  /* ---------------- Safeguards ---------------- */
  window.addEventListener("beforeunload", (e) => {
    if (["pay", "details"].includes(S.flow.step)) { e.preventDefault(); e.returnValue = ""; }
  });
  setInterval(() => { if (mode === "customer" && S.flow.step === "sign") renderCustomer(); }, 20000);
  setInterval(() => { if (mode === "artist" && !document.querySelector(".modal-bg")) { renderStats(); if (S.flow.step === "pay" && !$("#verified")?.checked) renderPending(); } }, 30000);

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((reg) => {
      reg.update().catch(() => {});
      document.addEventListener("visibilitychange", () => { if (!document.hidden) reg.update().catch(() => {}); });
    }).catch((e) => console.warn("SW failed", e));
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloaded || ["pay", "details"].includes(S.flow.step)) return;
      reloaded = true; location.reload();
    });
  }
  async function updateApp() {
    if (!navigator.onLine) return toast("You’re offline. Connect to Wi-Fi to update.");
    toast("Checking for updates…");
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update();
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch (e) { console.warn(e); }
    setTimeout(() => location.reload(), 600);
  }

  renderCustomer();
  window.__app = { get state() { return S; }, nextSlot, placesLeft, spotFits, save };
})();
