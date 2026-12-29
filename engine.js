/* Detection rules for QR TRUST. Pure functions: no page or database access. */
const QT = (() => {
  const UPI_RE = /^[a-z0-9][a-z0-9._-]{1,63}@[a-z][a-z0-9.-]{1,30}$/;
  const validUpi = v => UPI_RE.test(String(v || '').trim().toLowerCase());
  const clean = (v, n = 120) => String(v || '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, n);

  function findings() {
    const f = {items: [], score: 0};
    f.add = (p, title, detail) => { f.score = Math.min(100, f.score + p);
      f.items.push({severity: p >= 35 ? 'high' : p >= 15 ? 'medium' : 'low', title, detail}); };
    f.info = (title, detail) => f.items.push({severity: 'info', title, detail});
    f.good = (title, detail) => f.items.push({severity: 'good', title, detail});
    f.level = () => f.score >= 60 ? 'high' : f.score >= 25 ? 'medium' : 'low';
    f.result = (verdict, advice, extra = {}) => ({verdict, advice, score: f.score, level: f.level(), findings: f.items, ...extra});
    return f;
  }

  function parseUpi(text) {
    const m = String(text || '').trim().match(/^(upi|tez|phonepe|paytmmp|gpay|bhim):\/\/([^?#]*)(?:\?([^#]*))?/i);
    if (!m) return null;
    const params = {}, dup = [];
    for (const [k, v] of new URLSearchParams(m[3] || '')) {
      const key = k.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(params, key)) dup.push(key); else params[key] = v;
    }
    return {action: (m[2].split('/').filter(Boolean).pop() || '').toLowerCase(), upiId: clean(params.pa, 100).toLowerCase(),
      name: clean(params.pn), amount: clean(params.am, 20), currency: clean(params.cu, 5).toUpperCase(),
      note: clean(params.tn, 200), url: params.url, dup};
  }

  function upiRules(u, f) {
    if (!validUpi(u.upiId)) f.add(60, 'Missing or malformed UPI ID', 'A genuine payment link names a valid receiver ID.');
    if (u.action === 'mandate') f.add(50, 'This sets up AutoPay (a mandate)', 'Approving it can allow repeated debits.');
    else if (u.action !== 'pay') f.add(35, 'Unusual UPI action: ' + (u.action || 'none'), "Shop payments use the 'pay' action.");
    if (u.dup.length) f.add(40, 'Repeated parameters', 'Apps may show one value and use another: ' + u.dup.join(', '));
    if (u.amount) {
      const a = Number(u.amount);
      if (!(a > 0 && a < 1e7)) f.add(30, 'Invalid amount value', 'The amount is not a normal number.');
      else if (a >= 10000) f.add(20, 'Large pre-filled amount', 'This asks you to pay Rs ' + a.toLocaleString('en-IN') + '.');
      else f.info('Amount is pre-filled', 'Check that Rs ' + a + ' is what you expect.');
    }
    if (u.currency && u.currency !== 'INR') f.add(25, 'Unexpected currency', 'UPI payments are in INR.');
    const text = (u.name + ' ' + u.note + ' ' + u.upiId).toLowerCase();
    const lures = ['kyc','refund','reward','cashback','lottery','prize','winner','receive','customercare','customer care','helpdesk'].filter(w => text.includes(w));
    if (lures.length) f.add(45, 'Bait wording in a payment request', 'Found: ' + lures.join(', ') + '. Paying never gets you a refund or prize.');
    if (u.url) f.add(15, 'Carries an extra web link', 'Do not open links attached to a payment request.');
  }

  const BRANDS = {paytm:['paytm.com','paytm.in'], phonepe:['phonepe.com'], gpay:['google.com'], googlepay:['google.com'],
    bhim:['bhimupi.org.in','npci.org.in'], npci:['npci.org.in'], sbi:['sbi.co.in','onlinesbi.sbi','sbi.bank.in'],
    hdfc:['hdfcbank.com','hdfc.bank.in'], icici:['icicibank.com','icici.bank.in'], amazon:['amazon.in','amazon.com'], flipkart:['flipkart.com']};
  const SHORT = ['bit.ly','tinyurl.com','t.co','goo.gl','is.gd','ow.ly','cutt.ly','rb.gy','shorturl.at','rebrand.ly','t.ly'];
  const TLDS = ['xyz','top','tk','ml','ga','cf','gq','buzz','click','loan','work','rest','icu','cyou','zip','mov'];
  const LURES = ['kyc','reward','cashback','refund','lottery','prize','winner','gift','bonus','claim','free','verify','update','unblock','suspend'];
  const regDomain = h => { const l = h.split('.');
    return (l.length >= 3 && ['co','org','net','gov','ac','bank','edu'].includes(l[l.length-2]) && l[l.length-1].length === 2 ? l.slice(-3) : l.slice(-2)).join('.'); };

  function analyzeLink(raw) {
    raw = String(raw || '').trim();
    if (!raw || raw.length > 2048 || /\s/.test(raw)) throw new Error('Enter one link (no spaces, up to 2048 characters).');
    const f = findings(); let kind = 'Web link';
    const u = parseUpi(raw);
    if (u) { upiRules(u, f); kind = 'UPI payment link'; }
    else if (/^(javascript|data|file|intent|sms|tel):/i.test(raw)) { f.add(60, 'Unexpected link type', 'This is not a web or UPI payment link.'); kind = 'Other link'; }
    else {
      const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : 'https://' + raw;
      let p; try { p = new URL(full); } catch (e) { throw new Error('That link is not formed correctly.'); }
      const host = p.hostname.replace(/\.$/, '').toLowerCase(), domain = regDomain(host);
      if (!['http:','https:'].includes(p.protocol)) { f.add(60, 'Unexpected link type', 'This is not a web or UPI payment link.'); kind = 'Other link'; }
      else {
        if (!host.includes('.') && !host.startsWith('[')) throw new Error('That does not look like a web address or UPI link.');
        if (p.protocol !== 'https:') f.add(20, 'Connection is not encrypted (no HTTPS)', 'Never type payment details on such a page.');
        if (p.username) f.add(45, "'@' trick in the address", "Text before '@' hides the real site.");
        if (/^\[|^\d+\.\d+\.\d+\.\d+$/.test(host)) f.add(40, 'Uses a raw IP address', 'Real payment companies use domain names.');
        if (host.split('.').some(l => l.startsWith('xn--'))) f.add(40, 'Look-alike characters in the domain', 'The name may imitate another brand.');
        if (SHORT.includes(domain)) f.add(30, 'Shortened link', 'The real destination is hidden.');
        const tld = host.split('.').pop();
        if (TLDS.includes(tld)) f.add(20, 'Domain ending often abused', "'." + tld + "' is cheap and common in scams.");
        const words = host.split(/[.\-_]/);
        for (const [brand, official] of Object.entries(BRANDS)) {
          if ((brand.length <= 4 ? words.includes(brand) : host.includes(brand)) && !official.some(d => host === d || host.endsWith('.' + d))) {
            f.add(45, "Possible impersonation of '" + brand + "'", "The site is actually '" + domain + "', not on our official list."); break;
          }
        }
        const lures = LURES.filter(w => full.toLowerCase().includes(w));
        if (lures.length) f.add(Math.min(30, 12 * lures.length), 'Bait words in the address', 'Found: ' + lures.join(', ') + '.');
        if (host.split('.').length >= 5) f.add(15, 'Very deep sub-domain', 'Used to push the real domain out of view.');
        if (host.split('-').length >= 4) f.add(10, 'Many hyphens in the domain', 'Common in throw-away phishing domains.');
        if (full.length > 120) f.add(10, 'Very long address', 'Long links can hide where they lead.');
        if (/\.(apk|exe|scr|bat|msi)$/i.test(p.pathname)) f.add(60, 'Downloads an app or program', 'Never install apps from a payment link.');
      }
    }
    const L = f.level();
    return f.result({high:'Likely fraudulent', medium:'Suspicious', low:'No strong warning signs'}[L],
      {high:'Do not open this link or pay through it.', medium:'Confirm with the sender through a channel you already trust.',
       low:'This is not a guarantee. Check the receiver name in your UPI app.'}[L], {kind});
  }

  const RULES = [[60, "'Enter PIN / scan to receive money' trick", "You never need to scan a QR code or enter your UPI PIN to RECEIVE money.", "(scan|enter|put|type|approve|accept).{0,50}(to (receive|get)|for receiving|and (receive|get))|(to (receive|get)|receiving).{0,50}(scan|pin\\b|approve|qr)|paise? (lene|paane|receive).{0,40}(scan|pin)"], [50, "Asks for OTP, PIN or CVV", "No bank, company or buyer needs your OTP, UPI PIN or CVV.", "(share|send|tell|give|enter|confirm|forward|bata|bhej)\\w*.{0,30}\\b(otp|upi pin|mpin|pin|cvv)\\b|\\b(otp|pin|cvv)\\b.{0,20}(share|send|bata|bhej)"], [50, "Remote-access or unknown app", "Screen-sharing apps let a stranger see your OTPs and control your phone.", "any ?desk|team ?viewer|quick ?support|rust ?desk|screen.?shar|\\.apk\\b|install (this|the|our) app"], [35, "Threat that your account or service will stop", "Scammers create fear about KYC, SIM, electricity or account blocking.", "(kyc|pan|account|sim|wallet|electricity|power|connection).{0,60}(expir|block|suspend|disconnect|deactivat|closed|freez)"], [35, "Prize, cashback or lottery bait", "A 'reward' that needs you to pay or approve something is a trap.", "lottery|lucky draw|you('ve| have)? won|cash ?back.{0,30}(claim|click|scan)|claim.{0,30}(reward|prize|gift)|kbc"], [40, "'Money sent by mistake, please return it'", "Check your real bank statement. Fake credit SMS messages are common.", "(by mistake|wrongly|galti se).{0,80}(return|send back|refund|wapas|transfer)|(return|send back).{0,60}(by mistake|wrongly)"], [35, "Advance fee before you get something", "Genuine jobs, loans and prizes do not ask you to pay first.", "(processing|registration|security|verification|delivery|customs).{0,15}(fee|charge|deposit|amount)"], [25, "Buyer or seller posing as armed forces", "A well-known marketplace scam: confirm identity independently.", "\\b(army|crpf|cisf|bsf)\\b.{0,100}(pay|advance|qr|transfer|delivery)"], [30, "Refund through a link or QR", "Real refunds go back automatically to the original payment method.", "refund.{0,60}(scan|click|link|qr|pin)|(scan|click).{0,60}refund"], [20, "Pressure to act immediately", "Urgency is meant to stop you from checking.", "urgent|immediately|right now|within \\d+ ?(min|hour|hr)|expires? today|last chance|jaldi|turant"], [20, "Contains a link", "Check it in the Fraud Link Detector before opening.", "https?://|www\\.|\\bbit\\.ly|upi://"]];
  const SITUATIONS = {"expect_receive": [60, "You expect to RECEIVE money but are asked to scan, approve or enter a PIN", "Entering your UPI PIN always sends money OUT of your account."], "unknown_person": [20, "The person is a stranger", "Verify who they are before paying."], "on_call": [30, "Someone is guiding you on a phone or video call", "Hang up. Call the organisation on its official number."], "screen_share": [50, "You were asked to share your screen or install an app", "Uninstall it, disconnect and change your PINs."], "urgent": [20, "You are being rushed", "Take your time. Genuine payments can wait."]};
  const NEGATION = new RegExp("(never|do ?n[o']t|don\u2019t|will not|won't|no one should|kabhi)\\W+(\\w+\\W+){0,3}$", 'i');

  function analyzeTrap(message, answers) {
    const text = String(message || '').slice(0, 3000).toLowerCase().split(/\s+/).join(' ').trim();
    if (!text && !answers.length) throw new Error('Paste a message or tick at least one statement.');
    const f = findings();
    for (const [points, title, detail, pattern] of RULES)
      for (const m of text.matchAll(new RegExp(pattern, 'gi')))
        if (!NEGATION.test(text.slice(Math.max(0, m.index - 40), m.index))) { f.add(points, title, detail); break; }
    answers.forEach(k => SITUATIONS[k] && f.add(...SITUATIONS[k]));
    const L = f.level();
    return f.result({high:'Payment trap detected', medium:'Possible payment trap', low:'No known trap pattern found'}[L],
      {high:'Do not pay, scan or share anything. If money has gone, call 1930 and report at cybercrime.gov.in.',
       medium:'Pause and verify independently.', low:'Rules cannot catch every scam. If in doubt, do not pay.'}[L], {kind: 'Message check'});
  }

  const GENERIC = ['shop','store','stores','the','and','mart','enterprises','traders','general','pvt','ltd','sri','shri'];
  const norm = n => { const w = String(n || '').toLowerCase().split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean);
    return w.filter(x => !GENERIC.includes(x)).join(' ') || w.join(' '); };
  function similar(a, b) {
    a = norm(a); b = norm(b); if (!a || !b) return false;
    let prev = Array.from({length: b.length + 1}, (_, i) => i);
    for (let i = 1; i <= a.length; i++) { const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j-1] + 1, prev[j-1] + (a[i-1] === b[j-1] ? 0 : 1));
      prev = cur; }
    return 1 - prev[b.length] / Math.max(a.length, b.length) >= 0.85;
  }

  /* shops: [{uid, merchantId, shop, owner, city, category, upi, qrName, status}] ; reports: [{upi, confirmed}] */
  function verifyQr(text, expected, shops, reports) {
    expected = String(expected || '').trim().slice(0, 120);
    const u = parseUpi(text);
    if (!u) {
      const f = findings();
      if (/^\s*(https?:\/\/|www\.)\S+\s*$/i.test(text)) {
        const r = analyzeLink(text.trim());
        r.findings.unshift({severity:'medium', title:'Not a UPI payment QR', detail:'This code opens a website.'});
        r.score = Math.max(r.score, 30);
        if (r.level === 'low') Object.assign(r, {level:'medium', verdict:'Not a payment QR', advice:'Do not enter payment details on that page.'});
        return {result: {...r, kind:'Website QR code', content: text.slice(0, 300)}, alerts: []};
      }
      f.add(30, 'Not a UPI payment QR', 'The code does not contain a UPI payment link.');
      return {result: f.result('NOT A PAYMENT QR', 'Do not send money based on this code.', {kind:'Other QR code', content: text.slice(0, 300)}), alerts: []};
    }
    const f = findings(), alerts = [], live = shops.filter(s => s.status !== 'REJECTED');
    upiRules(u, f);
    const same = live.filter(s => s.upi === u.upiId);
    let m = same.find(s => s.status === 'VERIFIED') || same[0], mismatch = false;
    if (expected) {
      let c = live.filter(s => s.merchantId === expected.toUpperCase());
      if (!c.length) c = live.filter(s => similar(expected, s.shop));
      const hit = c.find(s => s.upi === u.upiId);
      if (!c.length) f.info('Shop not found', "'" + expected + "' is not registered, so identity could not be compared.");
      else if (hit) { m = hit; f.good('Matches the shop you named', 'This UPI ID is on record for ' + hit.shop + '.'); }
      else { mismatch = true; const t = c.find(s => s.status === 'VERIFIED') || c[0];
        f.add(70, 'QR identity mismatch', "This QR pays '" + u.upiId + "', which is NOT the UPI ID on record for '" + t.shop + "' (" + t.merchantId + '). The sticker may have been replaced.');
        alerts.push(...c.slice(0, 3)); }
    }
    if (!mismatch && !(m && m.status === 'VERIFIED')) {
      const names = [expected, u.name, m && m.shop].filter(Boolean);
      const o = live.find(s => s.upi !== u.upiId && (!m || s.status === 'VERIFIED') && names.some(n => similar(n, s.shop)));
      if (o) { mismatch = true; alerts.push(o);
        f.add(45, 'Name resembles a registered shop, UPI ID differs', "Registered shop '" + o.shop + "' (" + o.merchantId + ', ' + o.city + ') is paid at a different UPI ID. It could also be another business with a similar name.'); }
    }
    const rep = reports.filter(r => r.upi === u.upiId), confirmed = rep.some(r => r.confirmed);
    if (confirmed) f.add(90, 'Reported fraudulent UPI ID', 'A reviewer confirmed a QR replacement using this ID.');
    else if (rep.length) f.add(30, 'Unconfirmed replacement report', 'A merchant reported this UPI ID. It is under review.');
    if (m) {
      if (u.name && ![m.shop, m.owner, m.qrName].some(n => similar(u.name, n)))
        f.add(30, 'Receiver name differs from our record', "The QR says '" + u.name + "' for an ID registered to '" + m.shop + "'.");
      if (m.status === 'VERIFIED') f.good('Verified merchant', 'A reviewer has confirmed ownership of this UPI ID.');
      else f.add(25, 'Merchant is pending verification', 'The shop registered this UPI ID, but ownership has NOT been verified.');
    } else if (shops.some(s => s.upi === u.upiId)) f.add(50, 'Registration was rejected', 'This UPI ID failed review.');
    else f.add(25, 'UPI ID not registered with QR TRUST', 'Unregistered does not mean fraudulent, but we cannot confirm who receives the money.');
    const L = f.level();
    const verdict = confirmed || (L === 'high' && !mismatch) ? 'HIGH RISK' : mismatch ? 'IDENTITY MISMATCH'
      : m && m.status === 'VERIFIED' && L === 'low' ? 'VERIFIED MERCHANT' : m && m.status === 'PENDING VERIFICATION' ? 'PENDING VERIFICATION'
      : !m ? 'UNVERIFIED RECEIVER' : 'CHECK CAREFULLY';
    const advice = {'HIGH RISK':'Do not pay.', 'IDENTITY MISMATCH':'Do not pay yet. Ask the shopkeeper to confirm the receiver name and UPI ID.',
      'VERIFIED MERCHANT':'Confirm the same name appears in your UPI app before entering your PIN.', 'PENDING VERIFICATION':'Confirm the receiver with the shopkeeper before paying.',
      'UNVERIFIED RECEIVER':'Pay only if you know and trust the receiver.', 'CHECK CAREFULLY':'Read the warnings before paying.'}[verdict];
    return {result: f.result(verdict, advice, {kind:'UPI QR code', merchant: m,
      upi: {'UPI ID': u.upiId || '-', 'Receiver name in QR': u.name || 'Not provided', 'Amount': u.amount || 'Not specified', 'Note': u.note}}), alerts};
  }
  return {validUpi, parseUpi, analyzeLink, analyzeTrap, verifyQr, SITUATIONS};
})();
if (typeof module !== 'undefined') module.exports = QT;
