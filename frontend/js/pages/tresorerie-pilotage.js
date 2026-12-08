/*
 * Position de trésorerie — vue d'ouverture de Finance > Mouvements caisse/banque.
 * PRD-tresorerie-pilotage-20261202 ; maquette validée le 02/12/2026.
 *
 * Données : /api/operations/positions (soldes, flux du jour par compte),
 * /api/operations/pilotage (flux par période, pont, natures, soldes
 * mensuels, contrôles), /api/operations/decaissements/pending-count et
 * /api/operations/sync-errors (points de contrôle).
 *
 * Graphiques SVG sans dépendance, un seul axe chacun. Les animations partent
 * à l'apparition et sont coupées si l'utilisateur réduit les animations.
 * Tout libellé venu de la base passe par esc().
 */
(function (root) {
  'use strict';

  const C = { enc: '#257de0', dec: '#f47230', prev: '#191919', solde: '#5b6b8c', grille: '#ececec', ink2: '#666666' };
  // Ordre fixe des comptes et des natures : la couleur suit l'entité, jamais son rang.
  const PALETTE = ['#6a4ce2', '#00b894', '#f2a600', '#ee7fac', '#257de0', '#5b6b8c'];
  const AUTRE = '#c9ccd3';
  const PERIODES = [['jour', 'Jour'], ['semaine', 'Semaine'], ['mois', 'Mois'], ['trimestre', 'Trimestre'], ['exercice', 'Exercice']];
  const LEGENDE_PERIODE = {
    jour: 'par jour · 8 derniers jours', semaine: 'par semaine · 8 dernières semaines', mois: 'par mois · 12 derniers mois',
    trimestre: 'par trimestre · * trimestre en cours', exercice: 'par exercice · * exercice en cours',
  };
  const COURANTE = { jour: "aujourd'hui", semaine: 'cette semaine', mois: 'ce mois', trimestre: 'ce trimestre', exercice: 'cet exercice' };

  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const entier = v => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Math.round(num(v))).replace(/ | /g, ' ');
  const xaf = v => entier(v) + ' XAF';
  const signe = v => (v > 0 ? '+' : v < 0 ? '−' : '') + entier(Math.abs(v));
  const dec = (v, d) => num(v).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/ | /g, ' ');
  const dateFr = s => { const t = new Date(String(s).slice(0, 10) + 'T00:00:00'); if (Number.isNaN(t.getTime())) return ''; const j = t.getDate(); return (j === 1 ? '1er' : String(j)) + ' ' + t.toLocaleDateString('fr-FR', { month: 'long' }); };

  /** Échelle : millions, milliers ou unités selon la plus grande valeur. */
  function unite(maxAbs) {
    const m = Math.abs(num(maxAbs));
    if (m >= 1e6) return { diviseur: 1e6, libelle: 'M XAF', court: 'M' };
    if (m >= 1e4) return { diviseur: 1e3, libelle: 'k XAF', court: 'k' };
    return { diviseur: 1, libelle: 'XAF', court: '' };
  }
  /** Graduation ronde : pas de 1, 2, 2,5 ou 5 × 10^n. */
  function echelle(v, n = 5) {
    if (!(v > 0)) return { max: 1, pas: 0.2 };
    const brut = v / n, p = Math.pow(10, Math.floor(Math.log10(brut)));
    const pas = [1, 2, 2.5, 5, 10].map(k => k * p).find(s => s >= brut - 1e-12);
    return { max: Math.round(Math.ceil(v / pas - 1e-9) * pas * 1e6) / 1e6, pas };
  }
  const decimales = pas => (pas >= 1 ? 0 : pas >= 0.1 ? 1 : 2);

  const REDUIT = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting) { jouer(e.target); io.unobserve(e.target); }
  }), { threshold: 0.2 }) : null;
  function jouer(el) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      el.classList.add('tp-in');
      el.querySelectorAll('.tp-arc').forEach(a => a.setAttribute('stroke-dasharray', `${a.dataset.len} ${a.dataset.circ}`));
      el.querySelectorAll('[data-compte]').forEach(c => compter(c, num(c.dataset.compte), c.dataset.format === 'dec' ? v => dec(v, Number(c.dataset.dec ?? 2)) : entier));
    }));
  }
  function armer(el) {
    if (!el) return;
    el.classList.remove('tp-in');
    if (REDUIT || !io) return jouer(el);
    io.observe(el);
  }
  function compter(el, cible, f, duree = 900) {
    if (REDUIT) { el.textContent = f(cible); return; }
    const t0 = performance.now();
    const pas = t => { const p = Math.min((t - t0) / duree, 1), e = 1 - Math.pow(1 - p, 3); el.textContent = f(cible * e); if (p < 1) requestAnimationFrame(pas); };
    requestAnimationFrame(pas);
  }

  function infobulle(hote) {
    let t = hote.querySelector('.tp-tip');
    if (!t) { t = document.createElement('div'); t.className = 'tp-tip'; t.setAttribute('role', 'tooltip'); hote.appendChild(t); }
    return {
      montrer(html, x, y) {
        t.innerHTML = html; t.style.opacity = 1;
        const w = t.offsetWidth, W = hote.clientWidth;
        t.style.left = Math.min(Math.max(x - w / 2, 0), Math.max(W - w, 0)) + 'px';
        t.style.top = Math.max(y - t.offsetHeight - 10, 0) + 'px';
      },
      cacher() { t.style.opacity = 0; },
    };
  }
  function grilleY(s, m, W, y, max, pas, u) {
    const d = decimales(pas);
    for (let v = 0; v <= max + 1e-9; v += pas) {
      s.push(`<line class="${v ? 'tp-gl' : 'tp-gl0'}" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="${v ? C.grille : '#c9c9c9'}"/>`);
      s.push(`<text x="${m.l - 8}" y="${y(v) + 4}" class="tp-axe" text-anchor="end">${dec(v, d)}</text>`);
    }
    s.push(`<text x="${Math.max(m.l - 34, 2)}" y="${m.t - 14}" class="tp-axe">${u.libelle}</text>`);
  }
  const hautArrondi = (x, y0, w, top, r = 4) => {
    const h = y0 - top; r = Math.max(0, Math.min(r, h, w / 2));
    return `M${x},${y0} V${top + r} Q${x},${top} ${x + r},${top} H${x + w - r} Q${x + w},${top} ${x + w},${top + r} V${y0} Z`;
  };
  const vide = texte => `<p class="tp-vide">${esc(texte)}</p>`;

  /* ── 1. Combiné : encaissements et décaissements, prévisionnel en pointillé ── */
  function dessinerCombine(hote, serie, avecPrev) {
    if (!serie.some(s => s.encaissements || s.decaissements)) { hote.innerHTML = vide('Aucun flux validé sur la période.'); return null; }
    const maxBrut = Math.max(...serie.flatMap(s => [s.encaissements, s.decaissements, avecPrev ? num(s.previsionnel) : 0]));
    const u = unite(maxBrut), v = x => num(x) / u.diviseur;
    const W = hote.clientWidth || 640, H = 280, m = { t: 36, r: avecPrev ? (W < 480 ? 74 : 118) : 16, b: 28, l: 44 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b, n = serie.length;
    const { max, pas } = echelle(v(maxBrut) * 1.05);
    const y = x => m.t + ih - x / max * ih, y0 = m.t + ih;
    const bande = iw / n, bw = Math.min(22, bande * 0.3), jeu = 2;
    const s = [`<svg width="${W}" height="${H}" role="img" aria-label="Encaissements et décaissements par période">`];
    grilleY(s, m, W, y, max, pas, u);
    serie.forEach((d, i) => {
      const cx = m.l + bande * i + bande / 2, dl = REDUIT ? 0 : i * 45;
      s.push(`<path class="tp-grow" style="transition-delay:${dl}ms" d="${hautArrondi(cx - bw - jeu / 2, y0, bw, y(v(d.encaissements)))}" fill="${C.enc}"/>`);
      s.push(`<path class="tp-grow" style="transition-delay:${dl + 60}ms" d="${hautArrondi(cx + jeu / 2, y0, bw, y(v(d.decaissements)))}" fill="${C.dec}"/>`);
      if (bande >= 48 || (n - 1 - i) % 2 === 0) s.push(`<text x="${cx}" y="${H - 8}" class="tp-axe" text-anchor="middle">${esc(d.libelle)}</text>`);
    });
    const li = n - 1, lx = m.l + bande * li + bande / 2, dd = decimales(pas) || 1;
    if (avecPrev) {
      const pts = serie.map((d, i) => [m.l + bande * i + bande / 2, y(v(d.previsionnel))]);
      s.push(`<g class="tp-reveal"><path d="M${pts.map(p => p.join(',')).join(' L')}" fill="none" stroke="${C.prev}" class="tp-prev" stroke-width="2" stroke-dasharray="6 4"/>`);
      pts.forEach(p => s.push(`<circle cx="${p[0]}" cy="${p[1]}" r="4" class="tp-prev-pt" stroke="${C.prev}" stroke-width="2"/>`));
      s.push(`<text x="${pts[li][0] + 10}" y="${pts[li][1] + 4}" class="tp-lbl tp-fort">Prév. ${dec(v(serie[li].previsionnel), dd)}</text></g>`);
    }
    const yEnc = y(v(serie[li].encaissements)), yDec = y(v(serie[li].decaissements));
    // Deux barres voisines de hauteur proche : les étiquettes s'empilent au
    // lieu de se chevaucher.
    const proches = Math.abs(yEnc - yDec) < 14, haut0 = Math.min(yEnc, yDec);
    const yLe = proches ? haut0 - 20 : yEnc - 6, yLd = proches ? haut0 - 6 : yDec - 6;
    const xLe = proches ? lx : lx - bw / 2 - 1, xLd = proches ? lx : lx + bw / 2 + 1;
    if (!avecPrev || Math.abs(yLe - y(v(serie[li].previsionnel))) > 16) s.push(`<text class="tp-fade tp-lbl tp-fort" x="${xLe}" y="${yLe}" text-anchor="middle" fill="${C.enc}">${dec(v(serie[li].encaissements), dd)}</text>`);
    s.push(`<text class="tp-fade tp-lbl" x="${xLd}" y="${yLd}" text-anchor="middle">${dec(v(serie[li].decaissements), dd)}</text>`);
    serie.forEach((_, i) => s.push(`<rect class="tp-hit" data-i="${i}" x="${m.l + bande * i}" y="${m.t}" width="${bande}" height="${ih}" fill="transparent"/>`));
    s.push('</svg>');
    hote.innerHTML = s.join('');
    const tip = infobulle(hote);
    hote.querySelectorAll('.tp-hit').forEach(el => {
      el.addEventListener('mouseenter', () => {
        const d = serie[+el.dataset.i], net = d.encaissements - d.decaissements;
        el.setAttribute('fill', 'rgba(37,125,224,.06)');
        const prev = avecPrev ? `<div class="tp-tt-r"><i class="tp-dash"></i>Prévisionnel<b>${xaf(d.previsionnel)}</b></div>` : '';
        const taux = avecPrev && num(d.previsionnel) > 0 ? ` · réalisation ${Math.round(d.encaissements / d.previsionnel * 100)} %` : '';
        tip.montrer(`<div class="tp-tt-h">${esc(d.libelle)} · du ${esc(dateFr(d.debut))} au ${esc(dateFr(d.fin))}</div>
          <div class="tp-tt-r"><i style="background:${C.enc}"></i>Encaissements<b>${xaf(d.encaissements)}</b></div>
          <div class="tp-tt-r"><i style="background:${C.dec}"></i>Décaissements<b>${xaf(d.decaissements)}</b></div>${prev}
          <div class="tp-tt-f">Flux net ${signe(net)} XAF${taux}</div>`, +el.getAttribute('x') + bande / 2, m.t + 10);
      });
      el.addEventListener('mouseleave', () => { el.setAttribute('fill', 'transparent'); tip.cacher(); });
    });
    return u;
  }

  /* ── 2. Pont de trésorerie : ouverture → postes → clôture ── */
  function postesDuPont(pont) {
    const p = [{ k: 'Trésorerie d’ouverture', s: 'Ouverture', v: pont.ouverture, t: 'total' }];
    (pont.encaissements || []).forEach(e => p.push({ k: e.libelle, v: e.montant, t: 'enc' }));
    if (pont.ecart) p.push({ k: 'Virements internes et non affectés', s: 'Écart', v: pont.ecart, t: pont.ecart > 0 ? 'enc' : 'dec' });
    (pont.decaissements || []).forEach(e => p.push({ k: e.libelle, v: -e.montant, t: 'dec' }));
    p.push({ k: 'Trésorerie de clôture', s: 'Clôture', v: pont.cloture, t: 'total' });
    return p;
  }
  const court = (k, n = 12) => (k.length > n ? k.slice(0, n - 1).trim() + '.' : k);
  function dessinerPont(hote, pont) {
    const postes = postesDuPont(pont);
    let cumul = 0;
    const barres = postes.map(d => {
      if (d.t === 'total') { cumul = d.v; return { ...d, a: Math.min(0, d.v), b: Math.max(0, d.v), fin: d.v }; }
      const a = cumul; cumul += d.v; return { ...d, a: Math.min(a, cumul), b: Math.max(a, cumul), fin: cumul };
    });
    const bas = Math.min(0, ...barres.map(b => b.a)), haut = Math.max(...barres.map(b => b.b));
    const u = unite(Math.max(Math.abs(bas), haut)), v = x => x / u.diviseur;
    const W = hote.clientWidth || 640, n = barres.length, etroit = W / n < 70, H = etroit ? 310 : 340;
    const m = { t: 36, r: 8, b: etroit ? 72 : 42, l: 44 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const niveaux = barres.flatMap(b => (b.t === 'total' ? [b.v] : [b.a, b.b]));
    const minN = Math.min(...niveaux), maxN = Math.max(...niveaux);
    // Flux petits devant le solde (cas courant) : l'axe part près du plus bas
    // niveau atteint, sinon les postes ne seraient que des traits. Le
    // tronquage est écrit sous le graphique.
    const tronque = minN > 0 && (maxN - minN) < 0.35 * maxN;
    let lo, hi, pas;
    if (tronque) {
      const ecartN = Math.max(v(maxN - minN), v(maxN) * 0.004);
      pas = echelle(ecartN * 1.6).pas;
      lo = Math.max(0, Math.floor((v(minN) - ecartN * 0.35) / pas) * pas);
      hi = Math.ceil((v(maxN) + ecartN * 0.2) / pas - 1e-9) * pas;
      barres.forEach(b => { if (b.t === 'total') b.a = lo * u.diviseur; });
    } else {
      pas = echelle(v(haut - bas) * 1.08).pas;
      lo = Math.floor(v(bas) / pas + 1e-9) * pas;
      hi = Math.ceil(v(haut) * 1.06 / pas - 1e-9) * pas;
    }
    const y = x => m.t + ih - (x - lo) / ((hi - lo) || 1) * ih;
    const bande = iw / n, bw = Math.min(46, bande * 0.62), dd = decimales(pas) || 1;
    const s = [`<svg width="${W}" height="${H}" role="img" aria-label="Pont de trésorerie de la période">`];
    const d0 = decimales(pas);
    for (let val = lo; val <= hi + 1e-9; val += pas) {
      s.push(`<line class="${Math.abs(val) < 1e-9 ? 'tp-gl0' : 'tp-gl'}" x1="${m.l}" x2="${W - m.r}" y1="${y(val)}" y2="${y(val)}" stroke="${Math.abs(val) < 1e-9 ? '#c9c9c9' : C.grille}"/>`);
      s.push(`<text x="${m.l - 8}" y="${y(val) + 4}" class="tp-axe" text-anchor="end">${dec(Math.abs(val) < 1e-9 ? 0 : val, d0)}</text>`);
    }
    s.push(`<text x="${Math.max(m.l - 34, 2)}" y="${m.t - 14}" class="tp-axe">${u.libelle}</text>`);
    barres.forEach((b, i) => {
      const x = m.l + bande * i + (bande - bw) / 2, col = b.t === 'total' ? C.solde : b.t === 'enc' ? C.enc : C.dec;
      const dl = REDUIT ? 0 : i * 110, top = y(v(b.b)), h = Math.max(y(v(b.a)) - top, 1.5);
      s.push(`<rect class="${b.t === 'dec' ? 'tp-drop' : 'tp-grow'}" style="transition-delay:${dl}ms" x="${x}" y="${top}" width="${bw}" height="${h}" rx="3" fill="${col}"/>`);
      if (i < n - 1) {
        const nx = m.l + bande * (i + 1) + (bande - bw) / 2;
        s.push(`<line class="tp-fade" style="transition-delay:${dl + 200}ms" x1="${x + bw}" x2="${nx}" y1="${y(v(b.fin))}" y2="${y(v(b.fin))}" stroke="#9a9a9a" stroke-dasharray="3 3"/>`);
      }
      const dv = Math.abs(v(b.v)) < 1 ? 2 : dd;
      const lab = b.t === 'total' ? dec(v(b.v), Math.min(dd, 1) || 1) : (b.v > 0 ? '+' : '−') + dec(v(Math.abs(b.v)), dv);
      s.push(`<text class="tp-fade tp-lbl${b.t === 'total' ? ' tp-fort' : ''}" style="transition-delay:${dl + 150}ms" x="${x + bw / 2}" y="${top - 6}" text-anchor="middle">${lab}</text>`);
      if (etroit) {
        const lx = x + bw / 2, ly = H - m.b + 14;
        s.push(`<text x="${lx}" y="${ly}" class="tp-axe" text-anchor="end" transform="rotate(-40 ${lx} ${ly})">${esc(b.s || court(b.k))}</text>`);
      } else {
        const lignes = b.k.length > 13 ? [court(b.k.split(' ')[0], 14), court(b.k.split(' ').slice(1).join(' '), 14)] : [b.s && b.t === 'total' ? b.s : b.k];
        lignes.filter(Boolean).forEach((ln, j) => s.push(`<text x="${x + bw / 2}" y="${H - m.b + 16 + j * 13}" class="tp-axe" text-anchor="middle">${esc(ln)}</text>`));
      }
      s.push(`<rect class="tp-hit" data-i="${i}" x="${m.l + bande * i}" y="${m.t}" width="${bande}" height="${ih}" fill="transparent"/>`);
    });
    s.push('</svg>');
    hote.innerHTML = s.join('') + (tronque ? `<p class="tp-note">Axe tronqué : il commence à ${dec(lo, decimales(pas))} ${u.libelle} pour rendre les flux lisibles.</p>` : '');
    const tip = infobulle(hote);
    hote.querySelectorAll('.tp-hit').forEach(el => {
      el.addEventListener('mouseenter', () => {
        const b = barres[+el.dataset.i];
        el.setAttribute('fill', 'rgba(0,0,0,.04)');
        const corps = b.t === 'total' ? `Solde <b>${xaf(b.v)}</b>`
          : `${b.v > 0 ? 'Encaissement' : 'Décaissement'} <b>${signe(b.v)} XAF</b><div class="tp-tt-f">Trésorerie après : ${xaf(b.fin)}</div>`;
        tip.montrer(`<div class="tp-tt-h">${esc(b.k)}</div>${corps}`, +el.getAttribute('x') + bande / 2, y(v(b.b)));
      });
      el.addEventListener('mouseleave', () => { el.setAttribute('fill', 'transparent'); tip.cacher(); });
    });
  }

  /* ── 3. Décaissements par nature (anneau) ── */
  function couleurNature(d, i) { return d.autre ? AUTRE : PALETTE[i % 4]; }
  function legendeRepartition(postes) {
    const total = postes.reduce((a, d) => a + num(d.montant), 0) || 1;
    return postes.map((d, i) => `<li data-i="${i}"><i style="background:${couleurNature(d, i)}"></i><span title="${esc(d.libelle)}">${esc(d.libelle)}</span><b>${xaf(d.montant)}</b><em>${Math.round(num(d.montant) / total * 100)} %</em></li>`).join('');
  }
  function dessinerRepartition(hote, legende, postes) {
    if (!postes.length) { hote.innerHTML = vide('Aucun décaissement validé sur la période.'); legende.innerHTML = ''; return; }
    const total = postes.reduce((a, d) => a + num(d.montant), 0), u = unite(total);
    const S = 190, r = 70, sw = 24, circ = 2 * Math.PI * r;
    let acc = 0;
    const s = [`<svg width="${S}" height="${S}" viewBox="0 0 ${S} ${S}" role="img" aria-label="Décaissements par nature"><g transform="rotate(-90 ${S / 2} ${S / 2})">`];
    postes.forEach((d, i) => {
      const len = num(d.montant) / total * circ;
      s.push(`<circle class="tp-arc" data-i="${i}" cx="${S / 2}" cy="${S / 2}" r="${r}" fill="none" stroke="${couleurNature(d, i)}" stroke-width="${sw}" stroke-dasharray="0 ${circ}" data-len="${Math.max(len - 2, 0.1)}" data-circ="${circ}" stroke-dashoffset="${-acc}" style="transition-delay:${REDUIT ? 0 : i * 140}ms"/>`);
      acc += len;
    });
    s.push(`</g><text x="${S / 2}" y="${S / 2 - 4}" text-anchor="middle" class="tp-centre" data-compte="${total / u.diviseur}" data-format="dec" data-dec="${u.diviseur === 1e6 ? 2 : 0}">0</text>
      <text x="${S / 2}" y="${S / 2 + 16}" text-anchor="middle" class="tp-axe">${u.libelle} décaissés</text></svg>`);
    hote.innerHTML = s.join('');
    legende.innerHTML = legendeRepartition(postes);
    const tip = infobulle(hote.parentElement);
    const focus = i => {
      hote.querySelectorAll('.tp-arc').forEach(a => { a.style.opacity = i === null || +a.dataset.i === i ? 1 : 0.35; });
      legende.querySelectorAll('li').forEach(l => l.classList.toggle('tp-dim', i !== null && +l.dataset.i !== i));
    };
    hote.querySelectorAll('.tp-arc').forEach(a => {
      a.addEventListener('mouseenter', e => {
        const d = postes[+a.dataset.i], rect = hote.parentElement.getBoundingClientRect();
        focus(+a.dataset.i);
        tip.montrer(`<div class="tp-tt-h">${esc(d.libelle)}</div><b>${xaf(d.montant)}</b> · ${Math.round(d.montant / total * 100)} % des décaissements`, e.clientX - rect.left, e.clientY - rect.top);
      });
      a.addEventListener('mouseleave', () => { focus(null); tip.cacher(); });
    });
    legende.querySelectorAll('li').forEach(l => {
      l.addEventListener('mouseenter', () => focus(+l.dataset.i));
      l.addEventListener('mouseleave', () => focus(null));
    });
  }

  /* ── 4. Évolution des soldes par compte (aires empilées) ── */
  function dessinerSoldes(hote, sm) {
    const comptes = (sm?.comptes || []);
    if (!comptes.length) { hote.innerHTML = vide('Aucun compte visible.'); return; }
    const n = sm.mois.length;
    // Une aire empilée ne sait pas montrer un solde négatif : on l'empile à
    // zéro et on le signale dans la légende et l'infobulle.
    const negatifs = comptes.filter(c => c.soldes.some(v => v < 0)).map(c => c.libelle);
    const totaux = sm.mois.map((_, i) => comptes.reduce((s, c) => s + num(c.soldes[i]), 0));
    const cumul = sm.mois.map((_, i) => comptes.reduce((s, c) => s + Math.max(0, num(c.soldes[i])), 0));
    const u = unite(Math.max(...cumul, ...totaux.map(Math.abs))), v = x => x / u.diviseur;
    const W = hote.clientWidth || 640, H = 300, m = { t: 36, r: W < 480 ? 12 : 120, b: 28, l: 44 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const { max, pas } = echelle(v(Math.max(...cumul, 1)));
    const x = i => m.l + iw * i / (n - 1), y = val => m.t + ih - Math.max(0, val) / max * ih;
    const piles = []; let base = Array(n).fill(0);
    comptes.forEach((c, k) => { const top = base.map((b, i) => b + Math.max(0, v(c.soldes[i]))); piles.push({ c, coul: PALETTE[k % PALETTE.length], bas: base, haut: top }); base = top; });
    const s = [`<svg width="${W}" height="${H}" role="img" aria-label="Évolution des soldes de fin de mois par compte">`];
    grilleY(s, m, W, y, max, pas, u);
    s.push('<g class="tp-reveal">');
    piles.forEach(p => {
      const up = p.haut.map((val, i) => `${x(i)},${y(val)}`).join(' L');
      const dn = p.bas.map((val, i) => `${x(i)},${y(val)}`).reverse().join(' L');
      s.push(`<path d="M${up} L${dn} Z" fill="${p.coul}" fill-opacity=".85" class="tp-aire"/>`);
    });
    s.push(`<path d="M${totaux.map((t, i) => `${x(i)},${y(v(t))}`).join(' L')}" fill="none" class="tp-ligne-total" stroke-width="2"/>`);
    const li = n - 1, dd = decimales(pas) || 1;
    if (m.r > 60) {
      const pl = piles.map(p => ({ p, ly: y((p.bas[li] + p.haut[li]) / 2) + 4 })).sort((a, b) => a.ly - b.ly);
      for (let i = 1; i < pl.length; i++) if (pl[i].ly - pl[i - 1].ly < 14) pl[i].ly = pl[i - 1].ly + 14;
      pl.forEach(o => s.push(`<text x="${x(li) + 8}" y="${o.ly}" class="tp-lbl">${esc(court(o.p.c.libelle, 11))} ${dec(v(o.p.c.soldes[li]), dd)}</text>`));
      s.push(`<text x="${x(li) + 8}" y="${Math.max(y(v(totaux[li])) - 6, m.t - 2)}" class="tp-lbl tp-fort">Total ${dec(v(totaux[li]), dd)}</text>`);
    }
    s.push('</g>');
    sm.mois.forEach((l, i) => { if (i % 2 === 1 || i === li) s.push(`<text x="${x(i)}" y="${H - 8}" class="tp-axe" text-anchor="middle">${esc(l)}</text>`); });
    s.push(`<line class="tp-xh" x1="0" x2="0" y1="${m.t}" y2="${m.t + ih}" stroke-width="1" opacity="0"/>`);
    s.push(`<rect class="tp-hitzone" x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent"/></svg>`);
    const leg = `<div class="tp-legende">${piles.map(p => `<span style="--c:${p.coul}">${esc(p.c.libelle)}</span>`).join('')}<span class="tp-lg-total">Trésorerie nette</span></div>`
      + (negatifs.length ? `<p class="tp-note">Solde négatif sur ${esc(negatifs.join(', '))} : compté à zéro dans l’empilement, déduit du total.</p>` : '');
    hote.innerHTML = leg + s.join('');
    const tip = infobulle(hote), xh = hote.querySelector('.tp-xh'), zone = hote.querySelector('.tp-hitzone');
    zone.addEventListener('mousemove', e => {
      const rect = zone.getBoundingClientRect();
      const i = Math.max(0, Math.min(n - 1, Math.round((e.clientX - rect.left) / iw * (n - 1))));
      xh.setAttribute('x1', x(i)); xh.setAttribute('x2', x(i)); xh.setAttribute('opacity', 0.35);
      const top = hote.querySelector('svg').getBoundingClientRect().top - hote.getBoundingClientRect().top;
      tip.montrer(`<div class="tp-tt-h">Fin ${esc(sm.mois[i])}${i === li ? ' (à date)' : ''}</div>` + piles.slice().reverse().map(p =>
        `<div class="tp-tt-r"><i style="background:${p.coul}"></i>${esc(p.c.libelle)}<b>${xaf(p.c.soldes[i])}</b></div>`).join('')
        + `<div class="tp-tt-f">Trésorerie nette ${xaf(totaux[i] * 1)}</div>`, x(i), top + m.t + 20);
    });
    zone.addEventListener('mouseleave', () => { xh.setAttribute('opacity', 0); tip.cacher(); });
  }

  /* ── 5. Principaux encaissements clients ── */
  function barresClients(clients) {
    if (!clients.length) return vide('Aucun encaissement validé sur la période.');
    const max = Math.max(...clients.map(c => num(c.montant)), 1), u = unite(max);
    return clients.map((c, i) => `<div class="tp-barre" title="${esc(c.libelle)} : ${xaf(c.montant)}"><span>${esc(c.libelle)}</span><div class="tp-piste"><div class="tp-plein tp-hgrow" style="width:${num(c.montant) / max * 100}%;transition-delay:${REDUIT ? 0 : i * 80}ms"></div></div><span class="tp-mt">${dec(num(c.montant) / u.diviseur, u.diviseur === 1 ? 0 : 1)} ${u.court || 'XAF'}</span></div>`).join('');
  }

  /* ── Icônes (traits SVG, pas d'emojis) ── */
  const ICONES = {
    approuver: '<path d="M9 12l2 2 4-4M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>',
    anomalie: '<path d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/>',
    compta: '<path d="M9 7h6m-6 4h6m-6 4h3M5 3h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2z"/>',
    piece: '<path d="M15.17 7l-6.59 6.59a2 2 0 102.83 2.83l6.41-6.59a4 4 0 00-5.66-5.66l-6.4 6.58a6 6 0 108.49 8.49L20.5 13"/>',
    sortie: '<path d="M17 13l-5 5m0 0l-5-5m5 5V6"/>',
    entree: '<path d="M7 11l5-5m0 0l5 5m-5-5v12"/>',
  };
  const icone = k => `<svg class="tp-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONES[k]}</svg>`;

  /* ── État et chargement ── */
  const etat = { periode: 'mois', positions: [], pilotage: null, attente: 0, anomalies: 0, actions: {} };
  let requete = null;

  async function charger(api) {
    const [pos, pil, att, ano] = await Promise.all([
      api('/operations/positions').catch(() => null),
      api('/operations/pilotage?periode=' + encodeURIComponent(etat.periode)).catch(() => null),
      api('/operations/decaissements/pending-count').catch(() => null),
      api('/operations/sync-errors').catch(() => null),
    ]);
    etat.positions = pos?.positions || (Array.isArray(pos) ? pos : []);
    etat.pilotage = pil;
    etat.attente = num(att?.count);
    const c = ano?.counts;
    etat.anomalies = c && typeof c === 'object' ? (Number.isFinite(Number(c.total)) ? num(c.total) : Object.values(c).reduce((s, v) => s + (Number.isFinite(Number(v)) ? Number(v) : 0), 0)) : (ano?.rows?.length || 0);
  }

  function gabarit() {
    return `
      <section class="tp-tete">
        <div class="tp-carte tp-total">
          <div class="tp-lbl-h">Trésorerie nette enregistrée</div>
          <div class="tp-grand"><span id="tp-total-val">0</span> XAF</div>
          <div class="tp-delta" id="tp-total-delta"></div>
        </div>
        <div class="tp-comptes" id="tp-comptes"></div>
      </section>

      <section class="tp-carte tp-jour" aria-labelledby="tp-jour-titre">
        <div class="tp-carte-tete">
          <div><h2 id="tp-jour-titre">Flux du jour</h2><div class="tp-aide" id="tp-jour-date"></div></div>
          <div class="tp-jour-actions">
            <button type="button" class="tp-btn" data-action="journal-jour-dec">${icone('sortie')}Voir les décaissements du jour</button>
            <button type="button" class="tp-btn tp-btn-sec" data-action="journal-jour">Tous les flux du jour</button>
          </div>
        </div>
        <div class="tp-kpis" id="tp-kpis"></div>
      </section>

      <div class="tp-periodes" role="group" aria-label="Période d’analyse">
        ${PERIODES.map(([k, l]) => `<button type="button" data-periode="${k}" aria-pressed="${k === etat.periode}">${l}</button>`).join('')}
      </div>

      <div class="tp-grille">
        <section class="tp-carte">
          <div class="tp-carte-tete">
            <div><h2>Encaissements et décaissements vs prévisionnel</h2><div class="tp-aide" id="tp-combine-aide"></div></div>
            <div class="tp-legende" id="tp-combine-legende"></div>
          </div>
          <div class="tp-graphe" id="tp-combine"></div>
        </section>
        <section class="tp-carte tp-controles">
          <h2>Points de contrôle</h2>
          <div class="tp-aide">Un clic ouvre la liste concernée</div>
          <ul id="tp-controles"></ul>
        </section>
      </div>

      <div class="tp-grille">
        <section class="tp-carte">
          <div class="tp-carte-tete">
            <div><h2>Pont de trésorerie : ouverture → clôture</h2><div class="tp-aide" id="tp-pont-aide"></div></div>
            <div class="tp-legende"><span style="--c:${C.solde}">Trésorerie</span><span style="--c:${C.enc}">Encaissement</span><span style="--c:${C.dec}">Décaissement</span></div>
          </div>
          <div class="tp-graphe" id="tp-pont"></div>
        </section>
        <section class="tp-carte">
          <h2>Décaissements par nature</h2>
          <div class="tp-aide" id="tp-nature-aide"></div>
          <div class="tp-anneau tp-graphe"><div id="tp-anneau"></div><ul class="tp-anneau-leg" id="tp-anneau-leg"></ul></div>
        </section>
      </div>

      <div class="tp-grille">
        <section class="tp-carte">
          <h2>Évolution des soldes par compte</h2>
          <div class="tp-aide">Solde de fin de mois, comptes empilés · 12 derniers mois · le trait foncé est la trésorerie nette</div>
          <div class="tp-graphe" id="tp-soldes"></div>
        </section>
        <section class="tp-carte">
          <h2>Principaux encaissements clients</h2>
          <div class="tp-aide" id="tp-clients-aide"></div>
          <div class="tp-barres" id="tp-clients"></div>
        </section>
      </div>`;
  }

  function rendreTete(conteneur) {
    const total = etat.positions.reduce((s, p) => s + num(p.solde), 0);
    const val = conteneur.querySelector('#tp-total-val');
    val.dataset.compte = total;
    const pont = etat.pilotage?.pont;
    conteneur.querySelector('#tp-total-delta').textContent = pont
      ? `${pont.cloture - pont.ouverture >= 0 ? '▲' : '▼'} ${signe(pont.cloture - pont.ouverture)} XAF ${COURANTE[etat.pilotage.periode] || ''}`
      : '';
    conteneur.querySelector('#tp-comptes').innerHTML = etat.positions.map((p, k) => {
      const solde = num(p.solde), enc = num(p.encaissement_today), sor = num(p.decaissement_today);
      const etatSolde = solde < 0 ? '<span class="tp-pill tp-crit">Solde négatif</span>' : '';
      return `<button type="button" class="tp-carte tp-compte" data-action="journal-compte" data-id="${num(p.id)}" style="--c:${PALETTE[k % PALETTE.length]}">
        <span class="tp-compte-nom"><i></i>${esc(p.libelle || p.code || 'Compte')}</span>
        <span class="tp-compte-val${solde < 0 ? ' tp-neg' : ''}">${entier(solde)}<small>XAF</small></span>
        <span class="tp-compte-meta">${enc || sor ? `Aujourd’hui : <b class="tp-txt-enc">+${entier(enc)}</b> / <b class="tp-txt-dec">−${entier(sor)}</b>` : 'Aucun flux aujourd’hui'}${etatSolde}</span>
      </button>`;
    }).join('') || vide('Aucun compte de trésorerie visible.');
  }

  function rendreJour(conteneur) {
    const j = etat.pilotage?.jour || { encaissements: 0, decaissements: 0, flux_net: 0, nb_encaissements: 0, nb_decaissements: 0 };
    conteneur.querySelector('#tp-jour-date').textContent = etat.pilotage ? 'Opérations validées du ' + dateFr(etat.pilotage.aujourd_hui) + ' · virements internes neutralisés' : '';
    const pl = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
    conteneur.querySelector('#tp-kpis').innerHTML = `
      <div class="tp-kpi"><span class="tp-kpi-l"><i style="background:${C.dec}"></i>Décaissements du jour</span><b>${entier(j.decaissements)}<small> XAF</small></b><span class="tp-kpi-s">${pl(j.nb_decaissements, 'opération')}</span></div>
      <div class="tp-kpi"><span class="tp-kpi-l"><i style="background:${C.enc}"></i>Encaissements du jour</span><b>${entier(j.encaissements)}<small> XAF</small></b><span class="tp-kpi-s">${pl(j.nb_encaissements, 'opération')}</span></div>
      <div class="tp-kpi"><span class="tp-kpi-l">Flux net du jour</span><b class="${j.flux_net < 0 ? 'tp-neg' : ''}">${signe(j.flux_net)}<small> XAF</small></b><span class="tp-kpi-s">Encaissements − décaissements</span></div>
      <div class="tp-kpi"><span class="tp-kpi-l">Décaissements en attente d’approbation</span><b>${etat.attente}</b><button type="button" class="tp-lien" data-action="decaissements">Ouvrir la file</button></div>`;
  }

  function rendreControles(conteneur) {
    const c = etat.pilotage?.controles || {};
    const items = [
      ['approuver', 'Décaissements à approuver', etat.attente, 'decaissements', etat.attente > 0],
      ['anomalie', 'Anomalies à traiter', etat.anomalies, 'anomalies', etat.anomalies > 0],
      ['compta', 'Opérations non comptabilisées', num(c.non_comptabilisees), 'comptabilite', false],
      ['piece', 'Pièces justificatives manquantes', num(c.sans_piece), 'sans-piece', false],
    ];
    conteneur.querySelector('#tp-controles').innerHTML = items.map(([ic, l, n, a, urgent]) =>
      `<li class="${urgent ? 'tp-urgent' : ''}"><button type="button" data-action="${a}">${icone(ic)}<span>${l}</span><b>${entier(n)}</b></button></li>`).join('')
      + `<li class="tp-note">Comptabilisation et pièces : depuis le ${esc(dateFr(c.depuis || ''))}</li>`;
  }

  function rendreGraphes(conteneur) {
    const p = etat.pilotage;
    const hotes = ['#tp-combine', '#tp-pont', '#tp-anneau', '#tp-soldes', '#tp-clients'].map(s => conteneur.querySelector(s));
    if (!p) { hotes.forEach(h => { h.innerHTML = vide('Données indisponibles. Réessayez dans un instant.'); }); return; }
    const avecPrev = p.previsionnel_disponible;
    conteneur.querySelector('#tp-combine-legende').innerHTML = `<span style="--c:${C.enc}">Encaissements</span><span style="--c:${C.dec}">Décaissements</span>${avecPrev ? '<span class="tp-lg-dash">Prévisionnel d’encaissement</span>' : ''}`;
    const u = dessinerCombine(hotes[0], p.serie, avecPrev);
    conteneur.querySelector('#tp-combine-aide').textContent = `Opérations validées ${LEGENDE_PERIODE[p.periode]}${u ? ' · en ' + (u.diviseur === 1e6 ? 'millions de XAF' : u.diviseur === 1e3 ? 'milliers de XAF' : 'XAF') : ''}${avecPrev ? '' : ' · aucun prévisionnel saisi ou accessible'}`;
    const periodeTxt = `du ${dateFr(p.pont.debut)} au ${dateFr(p.pont.fin)}`;
    conteneur.querySelector('#tp-pont-aide').textContent = `Tous comptes visibles · ${periodeTxt}`;
    conteneur.querySelector('#tp-nature-aide').textContent = `Décaissements validés ${periodeTxt} · par rubrique`;
    conteneur.querySelector('#tp-clients-aide').textContent = `Encaissements validés ${periodeTxt} · 5 premiers tiers`;
    dessinerPont(hotes[1], p.pont);
    dessinerRepartition(hotes[2], conteneur.querySelector('#tp-anneau-leg'), p.repartition_decaissements || []);
    dessinerSoldes(hotes[3], p.soldes_mensuels);
    hotes[4].innerHTML = barresClients(p.principaux_clients || []);
    conteneur.querySelectorAll('.tp-graphe, .tp-barres').forEach(armer);
  }

  function rendre(conteneur) {
    rendreTete(conteneur);
    rendreJour(conteneur);
    rendreControles(conteneur);
    rendreGraphes(conteneur);
    armer(conteneur.querySelector('.tp-total'));
  }

  function brancher(conteneur, api) {
    if (conteneur.dataset.tpBranche) return;
    conteneur.dataset.tpBranche = '1';
    conteneur.addEventListener('click', async e => {
      const bp = e.target.closest('[data-periode]');
      if (bp) {
        etat.periode = bp.dataset.periode;
        conteneur.querySelectorAll('[data-periode]').forEach(b => b.setAttribute('aria-pressed', String(b === bp)));
        const p = await api('/operations/pilotage?periode=' + encodeURIComponent(etat.periode)).catch(() => null);
        if (p) etat.pilotage = p;
        rendreTete(conteneur); rendreGraphes(conteneur);
        return;
      }
      const ba = e.target.closest('[data-action]');
      if (ba && typeof etat.actions[ba.dataset.action] === 'function') etat.actions[ba.dataset.action](ba.dataset);
    });
    let minuterie;
    root.addEventListener('resize', () => {
      clearTimeout(minuterie);
      minuterie = setTimeout(() => { if (conteneur.offsetParent !== null && etat.pilotage) rendreGraphes(conteneur); }, 160);
    });
  }

  /**
   * Ouvre la vue dans `conteneur`. `options.api` est la fonction de requête
   * de la coquille ; `options.actions` relie les boutons aux écrans existants.
   */
  async function ouvrir(conteneur, options = {}) {
    if (!conteneur) return;
    const api = options.api || root.api;
    etat.actions = options.actions || {};
    if (!conteneur.querySelector('.tp-tete')) conteneur.innerHTML = gabarit();
    brancher(conteneur, api);
    const moi = requete = charger(api);
    await moi;
    if (moi !== requete) return;
    rendre(conteneur);
  }

  const api = { ouvrir, unite, echelle, barresClients, legendeRepartition, postesDuPont };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TalaTresorerie = api;
})(typeof window !== 'undefined' ? window : globalThis);
