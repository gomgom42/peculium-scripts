// ==UserScript==
// @name         Peculium – BoursoBank
// @namespace    https://invest.gomgom.top
// @version      1.4
// @description  Sur la page d'accueil BoursoBank (connecté vous-même), un bouton envoie les soldes de vos comptes et livrets, et les mouvements des livrets, à Peculium.
// @match        https://clients.boursobank.com/*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      invest.gomgom.top
// @connect      popoinvest.gomgom.top
// @updateURL    https://raw.githubusercontent.com/gomgom42/peculium-scripts/main/peculium-boursobank.user.js
// @downloadURL  https://raw.githubusercontent.com/gomgom42/peculium-scripts/main/peculium-boursobank.user.js
// ==/UserScript==

/*
 * Fonctionnement : vous vous connectez vous-même sur BoursoBank. Sur la page d'accueil, un bouton
 * « Envoyer à Peculium » lit les soldes affichés (comptes courants et épargne), ouvre en arrière-plan la page
 * « Mouvements » de chaque livret (comme vous le feriez en cliquant) et envoie le tout à votre Peculium.
 * Rien n'est envoyé sans clic. Jamais d'identifiant, de mot de passe ni de cookie du site : seulement noms, soldes,
 * et pour les livrets date, libellé et montant des opérations (intérêts compris, marqués comme tels).
 * Toutes les pages sont lues en suivant le lien « Mouvements précédents ». Avec, pour chaque livret, les intérêts
 * « en cours d'acquisition » affichés par BoursoBank.
 * Mise à jour automatique depuis le dépôt public github.com/gomgom42/peculium-scripts (aucune clé ni donnée dedans) :
 * Tampermonkey y vérifie chaque jour s'il existe une version plus récente.
 */
(function () {
  'use strict';
  const SITES = ['https://invest.gomgom.top', 'https://popoinvest.gomgom.top'];
  const site = () => GM_getValue('site', SITES[0]);

  function toast(msg, ok) {
    const d = document.createElement('div');
    d.textContent = 'Peculium · ' + msg;
    d.style.cssText = 'position:fixed;right:16px;bottom:72px;z-index:2147483647;max-width:360px;padding:10px 14px;' +
      'border-radius:10px;font:13px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.25);color:#fff;' +
      'background:' + (ok ? '#2e7d32' : '#b3261e');
    document.body.appendChild(d);
    setTimeout(() => d.remove(), ok ? 6000 : 12000);
  }

  // « 12 345,67 € », « − 1 234,56 € » → nombre
  function amount(text) {
    const t = String(text).replace(/[\s\u00a0\u202f€]/g, '').replace(/[−–]/g, '-').replace(',', '.');
    return /^-?\d+(\.\d+)?$/.test(t) ? parseFloat(t) : null;
  }

  function read() {
    const out = [];
    let waiting = false;
    document.querySelectorAll('a.c-info-box__link-wrapper[href^="/compte/"]').forEach((a) => {
      const href = a.getAttribute('href');
      const kind = href.startsWith('/compte/cav/') ? 'courant' : href.startsWith('/compte/epargne/') ? 'livret' : null;
      if (!kind) return;  // bourse, assurance vie… : suivis ailleurs
      const label = (a.querySelector('.c-info-box__account-label') || {}).textContent;
      const balEl = a.querySelector('.c-info-box__account-balance');
      if (!label || !balEl) return;
      if (!balEl.classList.contains('c-info-box__account-balance--loaded')) { waiting = true; return; }
      const balance = amount(balEl.textContent);
      if (balance !== null) out.push({ label: label.trim(), kind: kind, balance: balance, href: href });
    });
    return { accounts: out, waiting: waiting };
  }

  // ---------- mouvements d'un livret (page « Mouvements », lue avec votre session) ----------
  const MOIS = { janvier: 1, 'février': 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, 'août': 8,
                 septembre: 9, octobre: 10, novembre: 11, 'décembre': 12 };
  function iso(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function dayOf(text) {
    const t = String(text).toLowerCase().trim();
    if (t.startsWith("aujourd")) return iso(new Date());
    if (t.startsWith('hier')) { const d = new Date(); d.setDate(d.getDate() - 1); return iso(d); }
    const m = t.match(/(\d{1,2})\s+([a-zéû]+)\s+(\d{4})/);
    if (!m || !MOIS[m[2]]) return null;
    return m[3] + '-' + String(MOIS[m[2]]).padStart(2, '0') + '-' + m[1].padStart(2, '0');
  }
  // lien « Mouvements précédents » d'une page (bouton en bas de liste), ou null
  function previousLink(doc, base) {
    for (const el of doc.querySelectorAll('a, button')) {
      if (!/pr[ée]c[ée]dent/i.test(el.textContent || '')) continue;
      const h = el.getAttribute('href') || el.getAttribute('data-href') || el.getAttribute('data-url') || '';
      if (h && !h.startsWith('javascript') && h !== '#') return new URL(h, base).href;
    }
    return null;
  }
  async function moves(href, onPage) {
    let url = new URL(href.replace(/\/+$/, '') + '/mouvements', location.origin).href;
    const out = [], seen = new Set(), visited = new Set();
    let pages = 0, accrued = null;
    while (url && !visited.has(url) && pages < 60) {
      visited.add(url);
      const r = await fetch(url, { credentials: 'same-origin' });
      if (!r.ok) { if (pages) break; throw new Error('page des mouvements inaccessible (' + r.status + ')'); }
      const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
      const before = out.length;
      if (!pages) accrued = accruedOf(doc);
      parse(doc, out, seen);
      pages++;
      if (onPage) onPage(pages, out.length);
      if (out.length === before) break;  // plus rien de nouveau
      url = previousLink(doc, url);
    }
    if (!pages || (!out.length && !seen.size)) throw new Error('liste des mouvements introuvable');
    return { moves: out, accrued: accrued };
  }
  // encadré « Intérêts nets en cours d'acquisition sur l'année AAAA » de la page du livret
  function accruedOf(doc) {
    for (const n of doc.querySelectorAll('.c-databox__name')) {
      const m = (n.textContent || '').match(/en cours d.acquisition.*?(\d{4})/i);
      if (!m) continue;
      const v = n.parentElement && n.parentElement.querySelector('.c-databox__value');
      const a = v ? amount(v.textContent) : null;
      if (a !== null) return { year: +m[1], amount: a };
    }
    return null;
  }
  function parse(doc, out, seen) {
    const list = doc.querySelector('ul.list__movement');
    if (!list) return;
    let day = null;
    for (const li of list.children) {
      if (li.classList.contains('list-operation-date-line')) { day = dayOf(li.textContent); continue; }
      if (!li.classList.contains('list-operation-item') || !day) continue;
      const label = (li.querySelector('.list__movement--label-initial') || li.querySelector('.list__movement--label-user') || {}).textContent || '';
      const cat = (li.querySelector('.list-operation-item__category') || {}).textContent || '';
      const amt = amount((li.querySelector('.list-operation-item__amount') || {}).textContent || '');
      if (amt === null || !li.dataset.id || seen.has(li.dataset.id)) continue;
      seen.add(li.dataset.id);
      const interest = /INTER\.?\s*BRUT|int[ée]r[êe]ts/i.test(label) || /revenus .*[ée]pargne/i.test(cat);
      out.push({ id: li.dataset.id, date: day, label: label.trim(), amount: amt, interest: interest });
    }
  }

  function today() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  async function send(btn) {
    const key = GM_getValue('cle', '');
    if (!key) { toast('clé manquante : menu Tampermonkey › « Peculium : saisir la clé »', false); return; }
    const r = read();
    if (r.waiting) { toast('soldes encore en chargement, réessayez dans un instant', false); return; }
    if (!r.accounts.length) { toast('aucun compte trouvé sur cette page (ouvrez l\'accueil BoursoBank)', false); return; }
    btn.disabled = true;
    const label0 = btn.textContent;
    for (const a of r.accounts.filter((x) => x.kind === 'livret')) {
      btn.textContent = 'Lecture des mouvements : ' + a.label + '…';
      try {
        const r2 = await moves(a.href, (p, n) => { btn.textContent = a.label + ' : page ' + p + ' · ' + n + ' opérations…'; });
        a.moves = r2.moves;
        if (r2.accrued) a.accrued = r2.accrued;
      }
      catch (e) { toast(a.label + ' : ' + e.message + ' (solde envoyé quand même)', false); }
    }
    btn.textContent = label0;
    r.accounts.forEach((a) => { delete a.href; });
    GM_xmlhttpRequest({
      method: 'POST', url: site() + '/api/navigateur/boursobank', timeout: 30000,
      data: JSON.stringify({ date: today(), accounts: r.accounts }),
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
      onload: (x) => {
        btn.disabled = false;
        let j = {}; try { j = JSON.parse(x.responseText); } catch (e) {}
        if (x.status === 200 && j.ok) toast('envoyé ✓ ' + (j.message || []).join(' · '), true);
        else if (x.status === 403) toast('clé refusée : vérifiez la clé (menu Tampermonkey)', false);
        else toast('refusé par Peculium (' + x.status + ')' + (j.error ? ' : ' + j.error : ''), false);
      },
      onerror: () => { btn.disabled = false; toast('Peculium injoignable', false); },
      ontimeout: () => { btn.disabled = false; toast('Peculium ne répond pas', false); },
    });
  }

  function button() {
    if (document.getElementById('peculium-send') || !document.querySelector('a.c-info-box__link-wrapper[href^="/compte/"]')) return;
    const b = document.createElement('button');
    b.id = 'peculium-send';
    b.type = 'button';
    b.textContent = 'Envoyer à Peculium (' + site().replace('https://', '').split('.')[0] + ')';
    b.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;padding:10px 16px;border:0;border-radius:22px;' +
      'font:600 13px system-ui,sans-serif;color:#fff;background:#8a6d2b;box-shadow:0 4px 16px rgba(0,0,0,.25);cursor:pointer';
    b.addEventListener('click', () => send(b));
    document.body.appendChild(b);
  }

  button();
  new MutationObserver(button).observe(document.body, { childList: true, subtree: true });

  GM_registerMenuCommand('Peculium : adresse (' + site().replace('https://', '') + ')', () => {
    const k = prompt('Adresse du Peculium qui reçoit les données :\n' + SITES.map((s, i) => (i + 1) + ' = ' + s).join('\n'),
                     String(SITES.indexOf(site()) + 1));
    if (k !== null && SITES[+k - 1]) { GM_setValue('site', SITES[+k - 1]); toast('adresse : ' + SITES[+k - 1] + ' (rechargez la page)', true); }
  });
  GM_registerMenuCommand('Peculium : saisir la clé', () => {
    const k = prompt('Clé du script navigateur (commande « python app.py cle-navigateur » sur le VPS) :', '');
    if (k !== null) { GM_setValue('cle', k.trim()); toast('clé enregistrée', true); }
  });
})();
