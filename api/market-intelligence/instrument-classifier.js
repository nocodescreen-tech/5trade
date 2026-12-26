/**
 * Market Intelligence — classification d'instrument.
 *
 * Le nom du symbole ne suffit pas : « US30 » désigne un indice chez un broker et
 * autre chose ailleurs, « frxXAUUSD » porte un préfixe de courtier, « BTCUSDT »
 * n'est pas une paire de devises. Ce module classe ce qu'il peut prouver, et
 * déclare « inconnu » le reste — il n'invente jamais un profil.
 *
 * Aucune dépendance : utilisable par le moteur, les routes et les tests.
 */

/** Familles reconnues. `synthetique` n'est pas un marché : c'est une fabrication. */
const CLASSES = {
  forex: { libelle: 'Forex', devises: true, continu: false },
  indices: { libelle: 'Indices', devises: false, continu: false },
  metaux: { libelle: 'Métaux', devises: false, continu: false },
  energies: { libelle: 'Énergies', devises: false, continu: false },
  crypto: { libelle: 'Crypto', devises: false, continu: true },
  synthetique: { libelle: 'Indice synthétique', devises: false, continu: true },
  inconnu: { libelle: 'Inconnu', devises: false, continu: false }
};

const DEVISES = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'AUD', 'NZD', 'CAD', 'CNH', 'MXN', 'ZAR', 'TRY', 'SEK', 'NOK', 'SGD', 'HKD'];

// Indices : noms de contrat chez les courtiers et les fournisseurs.
const INDICES = [
  'US30', 'DJI', 'DOW', 'NAS100', 'NASDAQ', 'US100', 'USTEC', 'SPX500', 'SP500', 'US500',
  'GER40', 'DE40', 'DAX', 'UK100', 'FTSE', 'FRA40', 'CAC', 'JP225', 'NIKKEI', 'HK50',
  'AUS200', 'EU50', 'STOXX', 'RUSSELL', 'US2000'
];

const METAUX = ['XAU', 'XAG', 'XPT', 'XPD', 'GOLD', 'SILVER', 'PLATINUM'];
// XTI/XBR : les contrats pétrole de Deriv (XTIUSD, XBRUSD) ne s'écrivent pas WTI/BRENT.
const ENERGIES = ['WTI', 'BRENT', 'XTI', 'XBR', 'USOIL', 'UKOIL', 'NATGAS', 'NGAS', 'CL', 'NG', 'GASOLINE', 'HEATOIL'];
const CRYPTO = ['BTC', 'ETH', 'SOL', 'XRP', 'ADA', 'DOGE', 'BNB', 'LTC', 'DOT', 'AVAX', 'MATIC', 'LINK', 'TRX', 'TON'];

/** Indices synthétiques Deriv : R_10..R_100, BOOM/CRASH/STEP, 1HZ… */
const SYNTHETIQUE = /^(R\d+|BOOM\d*|CRASH\d*|STEP\w*|JD\d+|STPRNG\d*|1HZ\d+\w*)$/;

const net = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const sansPrefixeCourtier = s => s.replace(/^(FRX|CFI|FX|IDX|CASH|SPOT)/, '');

// Identity snapshot only, not historical coverage, trading hours or product eligibility.
// Public active_symbols:'brief', req_id:2461, exact scoped fields sorted by symbol.
// https://developers.deriv.com/docs/data/active-symbols/
const observedAt='2026-12-26T13:37:24.303Z';
const identitySha256='5489a706ed8aa5fa8b2bdaf5411007e9e2e96c257fedec3fa571dd28994d4ee4';
const rows=Object.freeze([
 {symbol:'cryBTCUSD',market:'cryptocurrency',submarket:'non_stable_coin',name:'BTC/USD'},
 {symbol:'cryETHUSD',market:'cryptocurrency',submarket:'non_stable_coin',name:'ETH/USD'},
 {symbol:'OTC_DJI',market:'indices',submarket:'americas_OTC',name:'Wall Street 30'},
 {symbol:'OTC_FCHI',market:'indices',submarket:'europe_OTC',name:'France 40'},
 {symbol:'OTC_FTSE',market:'indices',submarket:'europe_OTC',name:'UK 100'},
 {symbol:'OTC_GDAXI',market:'indices',submarket:'europe_OTC',name:'Germany 40'},
 {symbol:'OTC_HSI',market:'indices',submarket:'asia_oceania_OTC',name:'Hong Kong 50'},
 {symbol:'OTC_N225',market:'indices',submarket:'asia_oceania_OTC',name:'Japan 225'},
 {symbol:'OTC_NDX',market:'indices',submarket:'americas_OTC',name:'US Tech 100'},
 {symbol:'OTC_SPC',market:'indices',submarket:'americas_OTC',name:'US 500'},
 {symbol:'OTC_SX5E',market:'indices',submarket:'europe_OTC',name:'Euro 50'}
].map(Object.freeze));
const isScopedFamily=s=>/^(OTC|CRY)/i.test(String(s||'').trim());
function derivProductIdentity(symbol,meta={}){
 if(meta.provider!=='deriv')return null;
 const row=rows.find(r=>r.symbol===symbol);
 if(!row)return null;
 const types=row.market==='indices'?['INDEX','INDICES']:['CRYPTO','CRYPTOCURRENCY'];
 if(meta.type&&!types.includes(String(meta.type).toUpperCase()))return null;
 if(meta.market&&meta.market!==row.market)return null;
 if(meta.submarket&&meta.submarket!==row.submarket)return null;
 return {...row,provider:'deriv',family:row.market==='indices'?'indices_otc_deriv':'crypto_deriv',
  label:row.market==='indices'?row.name+' — OTC Deriv':row.name+' — flux Deriv (hors spot Binance)',
  provenance:{source:'active_symbols',observedAt,identitySha256},
  profilAnalytiqueValide:false,qualificationAutorisee:false};
}

/**
 * @param {string} symbol
 * @param {object} [meta] métadonnées du fournisseur : {type, base, quote, description}
 * @returns {{symbole, classe, libelle, deviseBase, deviseCote, synthetique,
 *            continu, reconnu, source, raisons:string[]}}
 */
function classifier(symbol, meta = {}) {
  const brut = net(symbol);
  const raisons = [];
  const fin = (classe, extra = {}) => ({
    symbole: String(symbol || ''),
    classe,
    libelle: CLASSES[classe].libelle,
    synthetique: classe === 'synthetique',
    continu: CLASSES[classe].continu,
    reconnu: classe !== 'inconnu',
    source: extra.source || 'symbole',
    raisons: [...raisons, ...(extra.raisons || [])],
    ...extra.champs
  });

  if (!brut) return fin('inconnu', { raisons: ['symbole vide'], source: 'aucune' });

  // Deriv's product identity is not a cash/spot market model. Protect unknown
  // aliases and contradictory providers from generic prefix heuristics.
  if(isScopedFamily(symbol)){
    const produit=derivProductIdentity(symbol,meta);
    return fin('inconnu',{source:produit?'catalogue_provider_atteste':'identite_non_etablie',
      raisons:[produit?`${produit.label} : identité attestée, profil analytique non validé`:
        'Identité OTC/crypto Deriv non attestée pour ce symbole et fournisseur'],
      champs:produit?{identiteInstrument:produit}:{} });
  }

  // 1. IDENTITÉ DU CONTRAT AVANT TOUT. Un indice synthétique Deriv accompagné
  // de métadonnées génériques « index » était classé « indice réel » : les
  // métadonnées primaient sur le nom du contrat. Le nom d'un produit synthétique
  // (R_75, BOOM1000, 1HZ…) est une identité, pas une indication.
  if (SYNTHETIQUE.test(brut)) {
    const typeMeta0 = net(meta.type);
    if (typeMeta0 && !/^(INDEX|INDICES|SYNTHETIC|SYNTHETIQUE)$/.test(typeMeta0)) {
      return fin('inconnu', { raisons: [
        `contradiction : nom de synthétique (${brut}) mais type fournisseur « ${meta.type} »`,
        'aucune classification fiable : on ne tranche pas'
      ], source: 'contradiction' });
    }
    raisons.push("nom d'indice synthétique Deriv (prix généré par le courtier)");
    return fin('synthetique');
  }

  // 2. PROXYS : un exchange cote EURUSDT, pas EURUSD. Ce n'est pas le contrat
  // Forex — le confondre fait analyser une autre série avec les règles du Forex.
  const PROXYS = {
    EURUSDT: { classe: 'crypto', de: 'EURUSD', contrat: 'USDT' },
    GBPUSDT: { classe: 'crypto', de: 'GBPUSD', contrat: 'USDT' },
    PAXGUSDT: { classe: 'metaux', de: 'XAUUSD', contrat: 'PAXG tokenisé' },
    XAUTUSDT: { classe: 'metaux', de: 'XAUUSD', contrat: 'XAUT tokenisé' }
  };
  if (PROXYS[brut]) {
    const px = PROXYS[brut];
    raisons.push(`proxy de ${px.de} (${px.contrat}) : série différente, non interchangeable`);
    return fin(px.classe, { source: 'proxy', champs: { proxy: true, proxyDe: px.de } });
  }

  // 3. Métadonnées du fournisseur (après l'identité du contrat).
  const typeMeta = net(meta.type);
  if (/^(CRYPTO|CRYPTOCURRENCY)$/.test(typeMeta)) {
    raisons.push('type fournisseur : crypto');
    return fin('crypto', { source: 'metadonnees' });
  }
  if (/^(INDEX|INDICES)$/.test(typeMeta)) {
    raisons.push('type fournisseur : indice');
    return fin('indices', { source: 'metadonnees' });
  }
  if (/^(FOREX|CURRENCY)$/.test(typeMeta)) {
    raisons.push('type fournisseur : forex');
    return fin('forex', { source: 'metadonnees' });
  }

  // 2. Indices synthétiques : aucune devise, prix fabriqué par le courtier.
  if (SYNTHETIQUE.test(brut)) {
    raisons.push('nom d\'indice synthétique Deriv (prix généré par le courtier)');
    return fin('synthetique');
  }

  const s = sansPrefixeCourtier(brut);
  if (s !== brut) raisons.push('préfixe de courtier retiré');

  // 3. Énergies et métaux : reconnaissables avant toute paire de devises.
  const energie = ENERGIES.find(e => s.startsWith(e));
  if (energie) return fin('energies', { champs: { contrat: energie } });

  const metal = METAUX.find(m => s.startsWith(m));
  if (metal) {
    const reste = s.slice(metal.length);
    const devise = DEVISES.find(d => reste.startsWith(d)) || null;
    raisons.push(`métal ${metal}${devise ? ` coté en ${devise}` : ''}`);
    return fin('metaux', { champs: { deviseCote: devise } });
  }

  // 4. Crypto : BTC, ETH… éventuellement suivi d'une devise de cotation.
  const crypto = CRYPTO.find(c => s.startsWith(c));
  if (crypto) {
    const reste = s.slice(crypto.length);
    const quote = reste.startsWith('USDT') ? 'USD' : (DEVISES.find(d => reste.startsWith(d)) || null);
    raisons.push(`crypto ${crypto}${quote ? ` cotée en ${quote}` : ''}`);
    return fin('crypto', { champs: { deviseCote: quote } });
  }

  // 5. Indices : le nom du contrat peut être suivi d'un suffixe (.cash, .spot).
  const indice = INDICES.find(i => s.startsWith(i));
  if (indice) {
    raisons.push(`contrat d'indice ${indice}`);
    return fin('indices', { champs: { contrat: indice } });
  }

  // 6. Forex : deux codes devise de 3 lettres, dans l'ordre.
  const paires = [];
  let reste = s;
  const codes = [...DEVISES].sort((a, b) => b.length - a.length);
  while (reste.length >= 3) {
    const code = codes.find(c => reste.startsWith(c));
    if (!code) break;
    paires.push(code);
    reste = reste.slice(code.length);
  }
  // Correspondance EXACTE : deux codes et RIEN d'autre. Avant, `EURUSDX`
  // était accepté comme EUR/USD (le X résiduel était ignoré) et `EURUSDT`
  // aussi — deux façons d'analyser un instrument qui n'existe pas chez le
  // fournisseur avec les règles d'un autre.
  if (paires.length === 2 && reste === '') {
    if (paires[0] === paires[1]) {
      return fin('inconnu', { raisons: [`devise de base et de cotation identiques (${paires[0]})`], source: 'incoherence' });
    }
    raisons.push(`paire de devises ${paires[0]}/${paires[1]}`);
    return fin('forex', { champs: { deviseBase: paires[0], deviseCote: paires[1] } });
  }
  if (paires.length >= 2 && reste !== '') {
    return fin('inconnu', { raisons: [
      `symbole « ${brut} » : deux devises puis « ${reste} » — paire non exacte, classification refusée`
    ], source: 'incoherence' });
  }

  // Métadonnées de paire : si le fournisseur les donne, elles doivent concorder.
  const baseMeta = net(meta.base), quoteMeta = net(meta.quote);
  if (baseMeta && quoteMeta) {
    if (paires.length === 2 && (paires[0] !== baseMeta || paires[1] !== quoteMeta)) {
      return fin('inconnu', { raisons: [
        `contradiction : symbole ${paires[0]}/${paires[1]} mais métadonnées ${baseMeta}/${quoteMeta}`
      ], source: 'contradiction' });
    }
    raisons.push(`métadonnées de paire ${baseMeta}/${quoteMeta}`);
    return fin('forex', { champs: { deviseBase: baseMeta, deviseCote: quoteMeta } });
  }

  // 7. Rien de prouvable : on le dit, on ne devine pas.
  raisons.push('aucune famille identifiable : profil non établi (le moteur ne doit pas inventer ses spécifications)');
  return fin('inconnu');
}

module.exports = { classifier, CLASSES, derivIdentityEvidence:Object.freeze({rows,observedAt,identitySha256}) };
