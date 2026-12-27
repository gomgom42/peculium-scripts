// ==UserScript==
// @name         Peculium – Placement-direct (Euro+)
// @namespace    https://invest.gomgom.top
// @version      1.4
// @description  Quand vous êtes connecté sur Placement-direct, envoie le montant de l'Euro+ (et l'historique) à Peculium.
// @match        https://clients.placement-direct.fr/*
// @run-at       document-start
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      invest.gomgom.top
// @connect      popoinvest.gomgom.top
// @updateURL    https://raw.githubusercontent.com/gomgom42/peculium-scripts/main/peculium-placement-direct.user.js
// @downloadURL  https://raw.githubusercontent.com/gomgom42/peculium-scripts/main/peculium-placement-direct.user.js
// ==/UserScript==

/*
 * Fonctionnement : vous vous connectez vous-même sur clients.placement-direct.fr. Le script observe les réponses
 * de l'API que le site affiche déjà (liste des contrats, détail, historique) et les relaie à Peculium.
 * Il n'envoie jamais votre identifiant, votre mot de passe ni le jeton de session du site : seulement les données
 * des contrats. Envoi au plus une fois par heure (menu Tampermonkey › « Envoyer maintenant » pour forcer).
 * En cas d'erreur, Peculium est prévenu et envoie aussitôt une notification sur le téléphone.
 */
(function () {
  'use strict';
  // adresse du Peculium destinataire (menu « Peculium : adresse ») — chaque personne a son propre Peculium
  const SITES = ['https://invest.gomgom.top', 'https://popoinvest.gomgom.top'];
  const PECULIUM = GM_getValue('site', SITES[0]) + '/api/navigateur/placementdirect';
  const API = 'https://api.placement-direct.fr';
  const W = unsafeWindow;
  const exp = typeof exportFunction === 'function' ? (f) => exportFunction(f, W) : (f) => f;
  const data = {};      // chemin API → JSON reçu
  const headers = {};   // en-têtes utilisés par le site pour appeler son API (rejoués à l'identique)
  let busy = false, timer = null;

  // ---------- petite bulle d'information ----------
  function toast(msg, ok) {
    const show = () => {
      const d = document.createElement('div');
      d.textContent = 'Peculium · ' + msg;
      d.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:360px;padding:10px 14px;' +
        'border-radius:10px;font:13px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.25);color:#fff;' +
        'background:' + (ok ? '#2e7d32' : '#b3261e');
      document.body.appendChild(d);
      setTimeout(() => d.remove(), ok ? 6000 : 12000);
    };
    document.body ? show() : addEventListener('DOMContentLoaded', show);
  }

  // ---------- capture des appels du site à son API ----------
  function keep(url, status, text) {
    if (!url || !url.startsWith(API) || status !== 200) return;
    try { data[url.split('?')[0].slice(API.length)] = JSON.parse(text); } catch (e) { return; }
    clearTimeout(timer);
    timer = setTimeout(collect, 1500);
  }
  function keepHeader(k, v) {
    k = String(k).toLowerCase();
    if (!/^(host|cookie|content-length|origin|referer|user-agent)$/.test(k) && !k.startsWith('sec-')) headers[k] = String(v);
  }

  const proto = W.XMLHttpRequest.prototype, open = proto.open, send = proto.send, setH = proto.setRequestHeader;
  proto.open = exp(function (m, u) { this.__pcu = String(u); return open.apply(this, arguments); });
  proto.setRequestHeader = exp(function (k, v) { if ((this.__pcu || '').startsWith(API)) keepHeader(k, v); return setH.apply(this, arguments); });
  proto.send = exp(function () {
    const x = this;
    if ((x.__pcu || '').startsWith(API)) x.addEventListener('load', exp(function () {
      try { keep(x.__pcu, x.status, typeof x.response === 'string' ? x.response : x.responseText); } catch (e) {}
    }));
    return send.apply(this, arguments);
  });

  const pageFetch = W.fetch;
  W.fetch = exp(function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.startsWith(API) && init && init.headers) {
      try {
        const h = init.headers;
        if (typeof h.forEach === 'function' && !Array.isArray(h)) h.forEach((v, k) => keepHeader(k, v));
        else Object.keys(h).forEach((k) => keepHeader(k, h[k]));
      } catch (e) {}
    }
    const p = pageFetch.apply(this, arguments);
    if (url.startsWith(API)) p.then((r) => r.clone().text().then((t) => keep(url, r.status, t))).catch(() => {});
    return p;
  });

  // appel de l'API avec la session ouverte dans ce navigateur (mêmes en-têtes que le site)
  async function api(path) {
    if (data[path]) return data[path];
    try {
      const opts = { headers: Object.assign({}, headers), credentials: 'include' };
      const r = await pageFetch.call(W, API + path, typeof cloneInto === 'function' ? cloneInto(opts, W) : opts);
      if (r.ok) { data[path] = await r.json(); return data[path]; }
    } catch (e) {}
    return null;
  }

  // ---------- envoi à Peculium ----------
  function post(body, onload) {
    GM_xmlhttpRequest({
      method: 'POST', url: PECULIUM, data: JSON.stringify(body), timeout: 30000,
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + GM_getValue('cle', '') },
      onload: onload || (() => {}),
      onerror: () => toast('Peculium injoignable', false),
      ontimeout: () => toast('Peculium ne répond pas', false),
    });
  }

  // erreur : bulle rouge + signalement à Peculium (notification téléphone), au plus une fois par heure par message
  function fail(msg) {
    toast(msg, false);
    if (!GM_getValue('cle', '')) return;
    const seen = GM_getValue('erreurs', {}), now = Date.now();
    if (seen[msg] && now - seen[msg] < 3600 * 1000) return;
    seen[msg] = now; GM_setValue('erreurs', seen);
    post({ error: msg });
  }
  async function collect(force) {
    const list = data['/client/contracts'];
    if (!list || busy) return;
    const last = GM_getValue('dernier_envoi', 0);
    if (!force && Date.now() - last < 3600 * 1000) return;
    const key = GM_getValue('cle', '');
    if (!key) { toast('clé manquante : menu Tampermonkey › « Peculium : saisir la clé »', false); return; }
    busy = true;
    try {
      const items = [];
      for (const ct of (list.contracts || []).filter((c) => c.isActive)) {
        const main = await api('/client/contracts/' + ct.id + '/mainInfos');
        if (!main) { fail('détail du contrat non reçu (ouvrez le contrat « Gérer » puis réessayez)'); return; }
        const history = (await api('/client/historique/' + ct.id)) || [];
        items.push({ contract: ct, main: main, history: history });
      }
      if (!items.length) { fail('aucun contrat actif trouvé'); return; }
      post({ items: items }, (r) => {
        let j = {}; try { j = JSON.parse(r.responseText); } catch (e) {}
        if (r.status === 200 && j.ok) { GM_setValue('dernier_envoi', Date.now()); toast('envoyé ✓ ' + (j.message || []).join(' · '), true); }
        else if (r.status === 403) toast('clé refusée : vérifiez la clé (menu Tampermonkey)', false);
        // 422 : Peculium a déjà enregistré l'erreur et envoyé la notification
        else toast('erreur ' + r.status + (j.error ? ' : ' + j.error : ''), false);
      });
    } catch (e) {
      fail('erreur du script : ' + (e && e.message ? e.message : e));
    } finally { busy = false; }
  }

  setTimeout(() => {
    if (!data['/client/contracts'] && /\/(dashboard|contrats?|contracts?)/i.test(location.pathname)
        && !document.querySelector('input[type=password], input[name=otp-code]')) {
      fail('liste des contrats non captée sur le tableau de bord (site modifié ?)');
    }
  }, 45000);

  GM_registerMenuCommand('Peculium : adresse (' + GM_getValue('site', SITES[0]).replace('https://', '') + ')', () => {
    const cur = GM_getValue('site', SITES[0]);
    const k = prompt('Adresse du Peculium qui reçoit les données :\n' + SITES.map((s, i) => (i + 1) + ' = ' + s).join('\n'),
                     String(SITES.indexOf(cur) + 1));
    if (k !== null && SITES[+k - 1]) { GM_setValue('site', SITES[+k - 1]); toast('adresse : ' + SITES[+k - 1] + ' (rechargez la page)', true); }
  });
  GM_registerMenuCommand('Peculium : saisir la clé', () => {
    const k = prompt('Clé du script navigateur (commande « python app.py cle-navigateur » sur le VPS) :', '');
    if (k !== null) { GM_setValue('cle', k.trim()); toast('clé enregistrée', true); }
  });
  GM_registerMenuCommand('Peculium : envoyer maintenant', () => {
    if (!data['/client/contracts']) toast('ouvrez d\'abord votre tableau de bord Placement-direct', false);
    else collect(true);
  });
})();
