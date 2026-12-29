/* QR TRUST page logic: navigation, QR reading, shared database, dashboards. */
(() => {
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const when = t => t ? new Date(t).toLocaleString('en-IN') : '-';
const CATEGORIES = ['Grocery / Kirana','Food & Beverages','Pharmacy','Clothing','Electronics','Services','Street Vendor','Education','Other'];
// Fictional sample shops, built in so the demo works for every visitor
const DEMO = [
  {uid:'demo1', merchantId:'QR-IND-10001', shop:'Sharma Kirana Store', owner:'Demo Owner', city:'Pune', category:'Grocery / Kirana', upi:'sharmakirana@demobank', qrName:'Sharma Kirana Store', status:'VERIFIED', demo:true},
  {uid:'demo2', merchantId:'QR-IND-10002', shop:'Anita Bakes', owner:'Demo Owner', city:'Pune', category:'Food & Beverages', upi:'anitabakes@demobank', qrName:'Anita Bakes', status:'PENDING VERIFICATION', demo:true}];

let db = null, uid = null, isOwner = false, ready = false, stream = null, scanTimer = null, scanRun = 0, regQr = null;
const data = {merchants:{}, verifications:{}, reports:{}, alerts:{}, private:{}, flags:{}, contact:{}};

/* ---------- derived records ---------- */
const signature = m => [m.upi, m.shop, m.owner].join('|');
function statusOf(id, m) {
  const v = data.verifications[id];
  return v && v.signature === signature(m) ? v.status : 'PENDING VERIFICATION';   // edits reset verification
}
function shops() {
  return DEMO.concat(Object.entries(data.merchants).map(([id, m]) => ({...m, uid:id, status:statusOf(id, m)})));
}
function reportList() {
  return Object.entries(data.reports).flatMap(([id, d]) => (d.items || []).map(r => {
    const flag = data.flags[id + '_' + r.at];
    return {...r, uid:id, flag: flag ? flag.status : 'OPEN'};
  }));
}
const badge = s => `<span class="badge ${s === 'VERIFIED' ? 'text-bg-success' : s === 'REJECTED' ? 'text-bg-danger' : 'text-bg-warning'}">${esc(s)}</span>`;

function card(r) {
  const table = rows => '<table class="table table-sm">' + rows.filter(x => x[1]).map(([k, v]) =>
    `<tr><th class="text-muted fw-normal">${esc(k)}</th><td class="text-break">${esc(v)}</td></tr>`).join('') + '</table>';
  const m = r.merchant;
  return `<div class="card qt-card result level-${r.level}"><div class="result-head"><div><div class="small text-uppercase">${esc(r.kind)}</div>
    <h2 class="h4 mb-0">${esc(r.verdict)}</h2></div><div class="score"><strong>${r.score}</strong><span>risk / 100</span></div></div>
    <div class="card-body"><p class="fw-semibold">${esc(r.advice)}</p>${r.upi ? table(Object.entries(r.upi)) : ''}
    ${m ? '<h3 class="h6 text-muted">REGISTRY RECORD' + (m.demo ? ' (DEMO SHOP)' : '') + '</h3>' + table([['Shop', m.shop], ['Merchant ID', m.merchantId], ['City', m.city], ['Status', m.status]]) : ''}
    ${r.content ? table([['QR content', r.content]]) : ''}<h3 class="h6 text-muted">WHY THIS RESULT</h3><ul class="findings">
    ${r.findings.map(f => `<li class="sev-${f.severity}"><strong>${esc(f.title)}</strong><br><span>${esc(f.detail)}</span></li>`).join('') || '<li class="sev-good">No rule was triggered</li>'}</ul></div></div>`;
}
function notice(id, text, type = 'danger') { $(id).innerHTML = `<div class="alert alert-${type}">${esc(text)}</div>`; }

/* ---------- QR reading ---------- */
function readImage(source, w, h) {
  for (const limit of [1200, 800, 500]) {
    const k = Math.min(1, limit / Math.max(w, h)), c = document.createElement('canvas');
    c.width = Math.round(w * k) + 60; c.height = Math.round(h * k) + 60;
    const x = c.getContext('2d', {willReadFrequently:true});
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.drawImage(source, 30, 30, c.width - 60, c.height - 60);
    const hit = jsQR(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    if (hit && hit.data) return hit.data;
  }
  return null;
}
function decodeSrc(src) {
  return new Promise((ok, fail) => { const img = new Image();
    img.onload = () => { const t = readImage(img, img.naturalWidth, img.naturalHeight);
      t ? ok(t) : fail(new Error('No QR code could be read. Use a sharp, well-lit, straight photo.')); };
    img.onerror = () => fail(new Error('That file could not be read as an image.'));
    img.src = src; });
}
function decodeFile(file) {
  if (!file) return Promise.reject(new Error('Choose a QR image.'));
  if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 5e6)
    return Promise.reject(new Error('Use a PNG, JPG or WEBP image under 5 MB.'));
  return new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(file); }).then(decodeSrc);
}

/* ---------- customer verification ---------- */
function verify(text) {
  const reports = reportList().filter(r => r.flag !== 'DISMISSED' && r.upi).map(r => ({upi:r.upi, confirmed:r.flag === 'CONFIRMED'}));
  const {result, alerts} = QT.verifyQr(text, $('expected').value, shops(), reports);
  $('result').innerHTML = card(result);
  $('result').scrollIntoView({behavior:'smooth', block:'nearest'});
  const upi = (QT.parseUpi(text) || {}).upiId;
  const targets = alerts.filter(a => !a.demo).map(a => a.uid);
  if (db && uid && targets.length) {      // tell the affected merchant; never blocks the customer
    const items = ((data.alerts[uid] || {}).items || []).slice(-19);
    targets.forEach(t => { if (!items.some(i => i.to === t && i.upi === upi)) items.push({to:t, upi, at:Date.now()}); });
    db.doc('alerts/' + uid).set({items}).catch(() => {});
  }
}
function stopCamera() {
  scanRun++; clearTimeout(scanTimer);
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = null; $('video').classList.add('d-none'); $('stop').classList.add('d-none'); $('start').classList.remove('d-none');
}
async function startCamera() {
  stopCamera(); const mine = scanRun, video = $('video');
  try {
    const s = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}});
    if (mine !== scanRun) return s.getTracks().forEach(t => t.stop());
    stream = s; video.srcObject = s; video.classList.remove('d-none'); $('stop').classList.remove('d-none'); $('start').classList.add('d-none');
    await video.play(); $('cam-status').textContent = 'Scanning... hold one QR code steady.';
    (function tick() {
      if (mine !== scanRun) return;
      const t = video.videoWidth && readImage(video, video.videoWidth, video.videoHeight);
      if (t) { stopCamera(); $('cam-status').textContent = 'QR code captured.'; verify(t); }
      else scanTimer = setTimeout(tick, 400);
    })();
  } catch (e) { stopCamera(); $('cam-status').textContent = 'The camera is not available here. Allow access, or use "Upload image" (on a phone it can take a photo).'; }
}

/* ---------- merchant portal ---------- */
function renderPortal() {
  const me = uid && data.merchants[uid];
  $('portal-note').innerHTML = !ready ? '<div class="alert alert-info">Connecting to the database...</div>'
    : (!db || !uid) ? '<div class="alert alert-warning">Registration needs you to be signed in to Claude with permission to use this site. Verification and both detectors work without it.</div>' : '';
  $('register-box').hidden = !!me || !db || !uid;
  $('dashboard').hidden = !me;
  if (!me) return;
  const status = statusOf(uid, me), mine = reportList().filter(r => r.uid === uid);
  const scans = Object.values(data.alerts).flatMap(d => d.items || []).filter(a => a.to === uid).sort((a, b) => b.at - a.at).slice(0, 20);
  const p = data.private[uid] || {};
  $('details').innerHTML = `<h2 class="h4">${esc(me.shop)} ${badge(status)}</h2><div class="merchant-id">${esc(me.merchantId)}</div>
    <table class="table">${[['Owner', me.owner], ['UPI ID', me.upi], ['City', me.city], ['Category', me.category], ['Mobile', p.mobile], ['Email', p.email], ['Address', p.address], ['Registered', when(me.at)]]
      .map(([k, v]) => `<tr><th class="text-muted fw-normal">${k}</th><td class="text-break">${esc(v)}</td></tr>`).join('')}</table>`;
  $('my-qr').src = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(p.qr) ? p.qr : '';
  $('alerts').innerHTML = (status !== 'PENDING VERIFICATION' ? `<li class="sev-info">Reviewer set your status to ${esc(status)}.</li>` : '<li class="sev-medium">Ownership is not verified yet.</li>')
    + scans.map(a => `<li class="sev-high">A scan expecting your shop showed a different UPI ID: <strong>${esc(a.upi)}</strong><br><span>${when(a.at)}</span></li>`).join('')
    + mine.map(r => `<li class="sev-low">Your report (${esc(r.flag)}): ${esc(r.text)}<br><span>${when(r.at)}</span></li>`).join('');
  const form = $('update-form');
  if (!form.contains(document.activeElement) && !form.dataset.dirty)
    ['shop','owner','city','category'].forEach(k => form.elements[k].value = me[k]);
}
async function makeQrThumb(file) {
  const src = await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(file); });
  const img = new Image(); img.src = src; await img.decode();
  const c = document.createElement('canvas'), k = Math.min(1, 420 / Math.max(img.width, img.height));
  c.width = img.width * k; c.height = img.height * k;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}
async function register(e) {
  e.preventDefault();
  const form = e.target, v = Object.fromEntries(['shop','owner','mobile','email','address','city','category','upi'].map(k => [k, form.elements[k].value.trim()]));
  v.upi = v.upi.toLowerCase(); v.email = v.email.toLowerCase();
  const button = form.querySelector('button'); button.disabled = true;
  try {
    if (['shop','owner','city','address'].some(k => v[k].length < 2)) throw new Error('Fill in every field.');
    if (!/^[6-9]\d{9}$/.test(v.mobile)) throw new Error('Mobile number must be 10 digits starting with 6-9.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(v.email)) throw new Error('Enter a valid email address.');
    if (!QT.validUpi(v.upi)) throw new Error('Enter a valid UPI ID, for example shopname@bank.');
    const file = $('reg-file').files[0], text = await decodeFile(file), q = QT.parseUpi(text);
    if (!q || q.action !== 'pay') throw new Error('The QR code is not a UPI payment QR.');
    if (q.upiId !== v.upi) throw new Error(`UPI ID mismatch: the QR contains '${q.upiId}' but you entered '${v.upi}'.`);
    if (shops().some(s => s.upi === v.upi && s.status !== 'REJECTED')) throw new Error('This UPI ID is already registered. Contact us if it is yours.');
    const next = Math.max(10024, ...Object.values(data.merchants).map(m => +String(m.merchantId).split('-')[2] || 0)) + 1;
    const qr = await makeQrThumb(file);
    await db.doc('private/' + uid).set({mobile:v.mobile, email:v.email, address:v.address, qr});
    await db.doc('merchants/' + uid).set({merchantId:'QR-IND-' + next, shop:v.shop, owner:v.owner, city:v.city, category:v.category, upi:v.upi, qrName:q.name, at:Date.now()});
    form.reset(); notice('reg-msg', `Registered as QR-IND-${next}. Status: PENDING VERIFICATION. A matching QR does not prove ownership.`, 'success');
    $('portal-msg').innerHTML = $('reg-msg').innerHTML;
  } catch (err) { notice('reg-msg', err.code ? 'The database refused the save. You may not have permission to add data on this site.' : err.message); }
  button.disabled = false;
}

/* ---------- reviewer panel (site owner only) ---------- */
function renderReview() {
  $('review-nav').hidden = !isOwner;
  if (!isOwner) return;
  const box = $('review-list'); if (box.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
  box.innerHTML = shops().filter(s => !s.demo).map(s => { const p = data.private[s.uid] || {};
    return `<div class="card qt-card p-3 mb-3"><div><strong>${esc(s.merchantId)} · ${esc(s.shop)}</strong> ${badge(s.status)}</div>
    <div class="small text-muted">${esc(s.owner)} · ${esc(p.mobile)} · ${esc(s.city)} · ${esc(s.upi)}</div>
    <input class="form-control form-control-sm my-2" placeholder="How was ownership checked? (required)" maxlength="300">
    <div>${['VERIFIED','PENDING VERIFICATION','REJECTED'].map(a => `<button class="btn btn-sm btn-outline-primary me-1" data-uid="${esc(s.uid)}" data-status="${a}">${a}</button>`).join('')}</div></div>`; }).join('') || '<p>No registrations yet.</p>';
  $('review-reports').innerHTML = reportList().map(r => `<div class="card qt-card p-3 mb-2"><div>${esc(r.text)}</div><div class="small text-muted">${esc(r.upi || 'no UPI ID')} · ${esc(r.flag)}</div>
    ${r.flag === 'OPEN' ? ['CONFIRMED','DISMISSED'].map(a => `<button class="btn btn-sm btn-outline-danger me-1 mt-1" data-flag="${esc(r.uid + '_' + r.at)}" data-status="${a}">${a}</button>`).join('') : ''}</div>`).join('') || '<p class="text-muted">No reports.</p>';
  $('review-contact').innerHTML = Object.values(data.contact).flatMap(d => d.items || []).map(c => `<div class="card qt-card p-3 mb-2"><strong>${esc(c.name)} &lt;${esc(c.email)}&gt;</strong><div>${esc(c.message)}</div></div>`).join('') || '<p class="text-muted">No messages.</p>';
}
function renderStats() {
  const all = shops().filter(s => !s.demo);
  $('s-reg').textContent = all.length; $('s-ver').textContent = all.filter(s => s.status === 'VERIFIED').length;
}
const renderAll = () => { renderPortal(); renderReview(); renderStats(); };

/* ---------- database ---------- */
function watch(name, ref, single) {
  ref.onSnapshot(snap => {
    if (single) { data[name] = snap.exists ? {[uid]: snap.data()} : {}; }
    else data[name] = Object.fromEntries(snap.docs.map(d => [d.id, d.data()]));
    renderAll();
  }, () => {});
}
async function connect() {
  try {
    if (window.claude) {
      const [d, user] = await Promise.all([claude.use('db'), claude.use('user')]);
      db = d; if (user) { uid = await user.id(); isOwner = await user.isOwner(); }
    }
  } catch (e) { db = null; }
  ready = true;
  if (db) {
    ['merchants','verifications','reports','alerts','flags'].forEach(n => watch(n, db.collection(n)));
    if (isOwner) { watch('private', db.collection('private')); watch('contact', db.collection('contact')); }
    else if (uid) watch('private', db.doc('private/' + uid), true);
  }
  renderAll();
}

/* ---------- events ---------- */
function route() {
  const name = location.hash.slice(1) || 'home';
  const view = document.querySelector(`.view[data-view="${CSS.escape(name)}"]`) ? name : 'home';
  document.querySelectorAll('.view').forEach(v => v.hidden = v.dataset.view !== view);
  document.querySelectorAll('.navbar .nav-link').forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + view));
  $('menu').classList.remove('show'); if (view !== 'verify') stopCamera(); window.scrollTo(0, 0);
}
addEventListener('hashchange', route);
document.querySelectorAll('select[name=category]').forEach(s => s.innerHTML = '<option value="">Choose...</option>' + CATEGORIES.map(c => `<option>${c}</option>`).join(''));
$('situations').innerHTML = Object.entries(QT.SITUATIONS).map(([k, v]) => `<div class="form-check mb-2"><input class="form-check-input" type="checkbox" value="${k}" id="s-${k}"><label class="form-check-label" for="s-${k}">${esc(v[1])}</label></div>`).join('');
$('file').addEventListener('change', async e => { try { verify(await decodeFile(e.target.files[0])); } catch (err) { notice('result', err.message); } e.target.value = ''; });
document.querySelectorAll('[data-sample]').forEach(b => b.addEventListener('click', async () => {
  $('expected').value = b.dataset.expect || '';
  try { verify(await decodeSrc(b.dataset.sample)); } catch (err) { notice('result', err.message); }
}));
$('start').addEventListener('click', startCamera); $('stop').addEventListener('click', stopCamera);
addEventListener('pagehide', stopCamera);
$('link-form').addEventListener('submit', e => { e.preventDefault();
  try { $('link-result').innerHTML = card(QT.analyzeLink($('link').value)); } catch (err) { notice('link-result', err.message); } });
$('trap-form').addEventListener('submit', e => { e.preventDefault();
  try { $('trap-result').innerHTML = card(QT.analyzeTrap($('message').value, [...document.querySelectorAll('#situations input:checked')].map(i => i.value))); }
  catch (err) { notice('trap-result', err.message); } });
$('register-form').addEventListener('submit', register);
$('update-form').addEventListener('input', e => e.currentTarget.dataset.dirty = '1');
$('update-form').addEventListener('submit', async e => { e.preventDefault(); const f = e.target;
  const v = Object.fromEntries(['shop','owner','city','category'].map(k => [k, f.elements[k].value.trim()]));
  if (Object.values(v).some(x => x.length < 2)) return notice('portal-msg', 'Fill in every field.');
  try { await db.doc('merchants/' + uid).update(v); delete f.dataset.dirty; notice('portal-msg', 'Details saved. A changed name restarts verification.', 'success'); }
  catch (err) { notice('portal-msg', 'Could not save.'); } });
$('report-form').addEventListener('submit', async e => { e.preventDefault();
  const text = $('rep-text').value.trim(), upi = $('rep-upi').value.trim().toLowerCase();
  if (text.length < 10) return notice('portal-msg', 'Describe what happened in at least 10 characters.');
  if (upi && (!QT.validUpi(upi) || upi === data.merchants[uid].upi)) return notice('portal-msg', 'The suspicious UPI ID must be valid and not your own.');
  const items = ((data.reports[uid] || {}).items || []).slice(-9).concat({text, upi, at:Date.now()});
  try { await db.doc('reports/' + uid).set({items}); e.target.reset(); notice('portal-msg', 'Report submitted. If money was lost, call 1930.', 'success'); }
  catch (err) { notice('portal-msg', 'Could not save the report.'); } });
$('contact-form').addEventListener('submit', async e => { e.preventDefault();
  if (!db || !uid) return notice('contact-msg', 'Sending needs a signed-in Claude account. Nothing was sent.', 'warning');
  try {
    const old = await db.doc('contact/' + uid).get();
    const items = (old.exists ? old.data().items : []).slice(-4).concat({name:$('c-name').value.trim(), email:$('c-email').value.trim(), message:$('c-msg').value.trim(), at:Date.now()});
    await db.doc('contact/' + uid).set({items}); e.target.reset(); notice('contact-msg', 'Your message has been saved for the team.', 'success');
  } catch (err) { notice('contact-msg', 'The message could not be saved.'); } });
$('review').addEventListener('click', async e => { const b = e.target.closest('button[data-status]'); if (!b || !isOwner) return;
  try {
    if (b.dataset.flag) return await db.doc('flags/' + b.dataset.flag).set({status:b.dataset.status});
    const note = b.closest('.card').querySelector('input').value.trim();
    if (note.length < 10) return notice('review-msg', 'Record how you checked ownership (10+ characters).');
    const m = data.merchants[b.dataset.uid];
    b.blur(); $('review-msg').innerHTML = '';
    await db.doc('verifications/' + b.dataset.uid).set({status:b.dataset.status, note, signature:signature(m), at:Date.now()});
  } catch (err) { notice('review-msg', 'Could not save the decision.'); } });

route(); renderAll(); connect();
})();
