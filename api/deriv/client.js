/**
 * 5trade — Connecteur Deriv (REST PAT + WebSocket OTP)
 * 
 * Permet l'authentification avec App ID et Token API,
 * la vérification du compte (solde, loginid, réel/démo),
 * sans passage d'ordres pendant la migration.
 */

const path = require('path');
const WebSocket = require(require.resolve('ws', { paths: [path.join(__dirname, '..')] }));
const DB = require('../core/db');
const crypto = require('node:crypto');

function encryptionKey() {
  const raw = process.env.DERIV_TOKEN_KEY || '';
  if (!/^[a-fA-F0-9]{64}$/.test(raw)) throw new Error('DERIV_TOKEN_KEY absent ou invalide : configurez une clé hexadécimale de 32 octets côté serveur');
  return Buffer.from(raw, 'hex');
}
function protectConfig(cfg) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from('5trade:deriv:v1'));
  const encrypted = Buffer.concat([cipher.update(cfg.apiToken, 'utf8'), cipher.final()]);
  const { apiToken, ...publicFields } = cfg;
  return { ...publicFields, tokenEncrypted: { v: 1, iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex'), data: encrypted.toString('hex') } };
}
function unprotectConfig(cfg) {
  if (!cfg?.tokenEncrypted) return cfg;
  const t = cfg.tokenEncrypted;
  try {
    if (t.v !== 1) throw new Error('version');
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(t.iv, 'hex'));
    decipher.setAAD(Buffer.from('5trade:deriv:v1'));
    decipher.setAuthTag(Buffer.from(t.tag, 'hex'));
    const apiToken = Buffer.concat([decipher.update(Buffer.from(t.data, 'hex')), decipher.final()]).toString('utf8');
    const { tokenEncrypted, ...fields } = cfg;
    return { ...fields, apiToken };
  } catch {
    throw new Error('Deriv : token illisible ou clé de chiffrement incorrecte. Vérifiez DERIV_TOKEN_KEY.');
  }
}


const DEFAULT_APP_ID = process.env.DERIV_APP_ID || '';
const BASE = 'https://api.derivws.com';
const ACCOUNTS = '/trading/v1/options/accounts';

function finiteValue(v){
  if(typeof v!=='number'&&(typeof v!=='string'||!v.trim()))return null;
  const n=Number(v);return Number.isFinite(n)?n:null;
}
function normaliserPortefeuille(rows){
  if(!Array.isArray(rows)||rows.length>10000)throw new Error('Deriv : portefeuille inattendu');
  const ids=new Set();
  return rows.map(r=>{
    const id=r?.contract_id;
    if(!Number.isSafeInteger(id)||id<=0||ids.has(id)||typeof r.underlying_symbol!=='string'||!/^\w{2,30}$/.test(r.underlying_symbol)||typeof r.contract_type!=='string'||!r.contract_type||typeof r.currency!=='string'||!/^[A-Z0-9]{2,12}$/.test(r.currency))throw new Error('Deriv : contrat ouvert invalide ou dupliqué');
    ids.add(id);
    const stake=finiteValue(r.buy_price),payout=finiteValue(r.payout);
    if(stake===null||stake<0||(payout!==null&&payout<0))throw new Error('Deriv : montant de contrat invalide');
    const timestamp=v=>Number.isSafeInteger(v)&&v>0&&v<=8640000000000?v*1000:null;
    return {id,symbol:r.underlying_symbol,type:r.contract_type,currency:r.currency,buyPrice:stake,payout,dateStart:timestamp(r.date_start),expiry:timestamp(r.expiry_time)};
  });
}

class DerivClient {
  constructor() {
    this._cachedConfig = null;
    this._portfolioRead = false;
    this._demoTickets = new Map();
    this._demoPurchaseBusy = false;
    this._demoUncertain = null;
  }

  async _rest(appId, token, endpoint, method = 'GET') {
    let response;
    try {
      response = await fetch(BASE + endpoint, {
        method, redirect: 'error', signal: AbortSignal.timeout(12000),
        headers: { Authorization: 'Bearer ' + token, 'Deriv-App-ID': appId, Accept: 'application/json' }
      });
    } catch {
      throw new Error('Deriv : réseau REST indisponible ou délai dépassé');
    }
    if (!response.ok) {
      const reasons = { 401: 'PAT ou App ID invalide', 403: 'permission trade manquante ou accès refusé', 429: 'limite de requêtes atteinte', 404: 'compte Options introuvable' };
      throw new Error('Deriv HTTP ' + response.status + ' : ' + (reasons[response.status] || 'service indisponible ou requête refusée'));
    }
    try { return await response.json(); }
    catch { throw new Error('Deriv : réponse REST non JSON'); }
  }

  async _connectCluster(url, timeoutMs = 10000) {
    let target;
    try { target = new URL(url); } catch { throw new Error('Deriv : URL OTP invalide'); }
    if (target.protocol !== 'wss:' || target.host !== 'api.derivws.com' ||
        !['/trading/v1/options/ws/demo', '/trading/v1/options/ws/real'].includes(target.pathname) ||
        !target.searchParams.get('otp') || target.username || target.password) {
      throw new Error('Deriv : URL OTP invalide');
    }
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(target.toString(), { handshakeTimeout: timeoutMs });
      const timer = setTimeout(() => { ws.terminate(); reject(new Error('Deriv : délai WebSocket dépassé')); }, timeoutMs);
      // Ne jamais propager une erreur susceptible de contenir l'URL OTP.
      ws.on('error', () => { clearTimeout(timer); reject(new Error('Deriv : connexion WebSocket impossible')); });
      ws.once('open', () => { clearTimeout(timer); resolve(ws); });
      ws.once('close', () => { clearTimeout(timer); reject(new Error('Deriv : WebSocket fermé')); });
    });
  }

  async _openAccount(appId, token, account) {
    const result = await this._rest(appId, token, ACCOUNTS + '/' + encodeURIComponent(account.loginid) + '/otp', 'POST');
    const url = result?.data?.url;
    if (typeof url !== 'string') throw new Error('Deriv : URL OTP absente');
    const expected = '/trading/v1/options/ws/' + (account.isVirtual ? 'demo' : 'real');
    let parsed;
    try { parsed = new URL(url); } catch { throw new Error('Deriv : URL OTP invalide'); }
    if (parsed.pathname !== expected) throw new Error('Deriv : type de compte OTP incohérent');
    return this._connectCluster(url);
  }

  /**
   * Envoie une requête JSON unique et attend la réponse correspondante
   */
  _ask(ws, payload, msgTypeExpected, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const reqId = payload.req_id || Math.floor(Math.random() * 100000);
      payload.req_id = reqId;

      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`Délai dépassé pour la requête Deriv (${msgTypeExpected || 'inconnue'})`));
      }, timeoutMs);

      const onMessage = (raw) => {
        let msg;
        try { msg = JSON.parse(raw.toString()); } catch { return; }
        if (msg.req_id === reqId) {
          cleanup();
          if (msg.error) {
            return reject(new Error('Deriv : requête WebSocket refusée'));
          }
          if (msgTypeExpected && msg.msg_type !== msgTypeExpected) return reject(new Error('Deriv : réponse inattendue'));
          resolve(msg);
        }
      };

      const onClose = () => {cleanup();reject(new Error('Deriv : WebSocket fermé avant réponse'));};
      const onError = (err) => {
        cleanup();
        reject(new Error('Deriv : communication WebSocket interrompue'));
      };

      const cleanup = () => {
        clearTimeout(timer);
        try { ws.removeListener('message', onMessage); } catch {}
        try { ws.removeListener('error', onError); } catch {}
        try { ws.removeListener('close', onClose); } catch {}
      };

      ws.on('message', onMessage);
      ws.on('error', onError);
      ws.on('close', onClose);

      try {
        ws.send(JSON.stringify(payload));
      } catch (err) {
        cleanup();
        reject(new Error('Deriv : envoi WebSocket impossible'));
      }
    });
  }

  /**
   * Vérifie et autorise un compte avec son App ID et son Token API
   * Renvoie les informations complètes du compte en cas de succès
   */
  async verifierEtAutoriser(appId, apiToken, accountId = null) {
    if (typeof apiToken !== 'string' || !apiToken.trim()) return { ok: false, error: 'Token API Deriv manquant' };
    const id = String(appId || DEFAULT_APP_ID).trim();
    if (!id) return { ok: false, error: 'App ID Deriv manquant' };
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id) || apiToken.length > 4096 || /\s/.test(apiToken.trim())) return { ok:false,error:'Deriv : identifiants invalides' };
    if (accountId !== null && (typeof accountId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(accountId))) return {ok:false,error:'Deriv : identifiant de compte invalide'};
    let ws;
    try {
      const result = await this._rest(id, apiToken.trim(), ACCOUNTS);
      if (!Array.isArray(result?.data)) throw new Error('Deriv : liste de comptes inattendue');
      const accounts = result.data.filter(a => a && typeof a.account_id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(a.account_id) &&
        ['demo', 'real'].includes(a.account_type) && a.status === 'active').map(a => ({
          loginid: a.account_id, currency: a.currency, isVirtual: a.account_type === 'demo',
          typeCompte: a.account_type === 'demo' ? 'Démo' : 'Réel'
        }));
      const demos = accounts.filter(a => a.isVirtual);
      const account = accountId ? accounts.find(a => a.loginid === accountId) : demos.length === 1 ? demos[0] : null;
      if (!account) return { ok: false, error: 'Deriv : aucun compte démo actif ou compte sélectionné introuvable', accounts };
      ws = await this._openAccount(id, apiToken.trim(), account);
      const res = await this._ask(ws, { balance: 1, req_id: 1 }, 'balance');
      const balance = res?.balance?.balance;
      if (!(typeof balance === 'number' || (typeof balance === 'string' && balance.trim() !== '')) || !Number.isFinite(Number(balance))) throw new Error('Deriv : solde absent ou invalide');
      if (res.balance.loginid && res.balance.loginid !== account.loginid) throw new Error('Deriv : compte retourné incohérent');
      return { ok: true, account: { ...account, balance: Number(balance), currency: res.balance.currency || account.currency }, accounts };
    } catch (err) {
      return { ok: false, error: err.message };
    } finally {
      if (ws) try { ws.close(); } catch {}
    }
  }

  /**
   * Enregistre la configuration Deriv dans la couche de persistance
   */
  async enregistrer(appId, apiToken, accountId = null) {
    try { encryptionKey(); } catch (err) { return { success: false, error: err.message }; }
    const test = await this.verifierEtAutoriser(appId, apiToken, accountId);
    if (!test.ok) {
      return { success: false, error: test.error, accounts: test.accounts || [] };
    }
    const config = {
      appId: String(appId || DEFAULT_APP_ID).trim() || DEFAULT_APP_ID,
      apiToken: apiToken.trim(),
      account: test.account,
      updatedAt: new Date().toISOString(),
      actif: true
    };
    for (const key of this._demoTickets.keys()) this._dropDemoTicket(key);
    await DB.kvEcrire('deriv_config', protectConfig(config));
    this._cachedConfig = config;
    return {
      success: true,
      message: `Compte Deriv ${test.account.loginid} (${test.account.typeCompte}) connecté avec succès !`,
      account: test.account
    };
  }

  /**
   * Lit la configuration Deriv persistée
   */
  async lireConfig() {
    const stored = await DB.kvLire('deriv_config', null);
    const cfg = unprotectConfig(stored);
    if (cfg?.apiToken && !stored.tokenEncrypted) {
      await DB.kvEcrire('deriv_config', protectConfig(cfg));
    }
    this._cachedConfig = cfg;
    return cfg;
  }

  /**
   * Renvoie le statut public du connecteur Deriv (sans exposer le token secret)
   */
  async obtenirStatut() {
    const cfg = await this.lireConfig();
    if (!cfg || !cfg.actif || !cfg.apiToken) {
      return {
        connecte: false,
        appId: DEFAULT_APP_ID,
        message: 'Aucun compte Deriv associé. Entre ton Token et App ID.'
      };
    }
    // Token masqué pour la sécurité (ex: a1b2••••••••w9z0)
    const tokenMasque = '••••••••';

    return {
      connecte: true,
      appId: cfg.appId,
      tokenMasque,
      updatedAt: cfg.updatedAt,
      account: cfg.account || null,
      connectionVerifiedAt:cfg.updatedAt||null,
      ordersEnabled:false,
      mode:'lecture_seule'
    };
  }

  /**
   * Récupère le solde en direct depuis Deriv
   */
  async rafraichirSolde() {
    const cfg = await this.lireConfig();
    if (!cfg || !cfg.actif || !cfg.apiToken) {
      throw new Error('Deriv non configuré');
    }
    if (!cfg.account?.loginid) throw new Error('Deriv : compte associé manquant, reconnectez le compte');
    const test = await this.verifierEtAutoriser(cfg.appId, cfg.apiToken, cfg.account.loginid);
    if (test.ok && test.account) {
      const current = unprotectConfig(await DB.kvLire('deriv_config', null));
      if (!current?.actif || current.appId !== cfg.appId || current.apiToken !== cfg.apiToken ||
          current.account?.loginid !== cfg.account?.loginid) {
        throw new Error('Deriv : configuration modifiée pendant la lecture');
      }
      // A balance read must not recreate a disconnected account.
      return test.account;
    }
    throw new Error(test.error || 'Échec d\'actualisation du solde Deriv');
  }

  // Compatibilité avec la modale historique : jamais de compte réel par défaut.
  async portefeuilleDemo() {
    return this.portefeuilleCompte('demo', { compteAssocieSeulement: true });
  }

  // Consultation uniquement. Le type sélectionné ne modifie pas le compte associé.
  async portefeuilleCompte(type, { compteAssocieSeulement = false } = {}) {
    if (!['demo', 'real'].includes(type)) throw new Error('Deriv : type de compte invalide');
    if (this._portfolioRead) throw new Error('Deriv : lecture déjà en cours');
    this._portfolioRead = true;
    let ws;
    const startedAt = Date.now();
    const isVirtual = type === 'demo';
    const label = isVirtual ? 'démo' : 'réel';
    try {
      const cfg = await this.lireConfig();
      if (!cfg?.actif || !cfg.apiToken) throw new Error('Deriv : connexion du courtier requise');
      if (compteAssocieSeulement && (!cfg.account?.loginid || cfg.account.isVirtual !== isVirtual)) {
        throw new Error('Deriv : compte ' + label + ' associé requis');
      }
      const result = await this._rest(cfg.appId, cfg.apiToken, ACCOUNTS);
      if (!Array.isArray(result?.data)) throw new Error('Deriv : liste de comptes inattendue');
      const eligible = result.data.filter(a => a && a.account_type === type && a.status === 'active' &&
        typeof a.account_id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(a.account_id));
      const associated = cfg.account?.isVirtual === isVirtual
        ? eligible.filter(a => a.account_id === cfg.account.loginid) : [];
      const account = associated.length === 1 ? associated[0] : !compteAssocieSeulement && eligible.length === 1 ? eligible[0] : null;
      if (!account) {
        if (eligible.length > 1) throw new Error('Deriv : plusieurs comptes ' + label + ' actifs, sélectionnez le compte exact sur Deriv.');
        throw new Error('Deriv : aucun compte ' + label + ' actif accessible avec cette connexion.');
      }
      ws = await this._openAccount(cfg.appId, cfg.apiToken, { loginid: account.account_id, isVirtual });
      const b = await this._ask(ws, { balance: 1, req_id: 1 }, 'balance');
      const balance = finiteValue(b?.balance?.balance);
      const currency = b?.balance?.currency;
      if (balance === null || typeof currency !== 'string' || !/^[A-Z0-9]{2,12}$/.test(currency) ||
          (b.balance.loginid && b.balance.loginid !== account.account_id) ||
          (account.currency && currency !== account.currency)) throw new Error('Deriv : solde ou identité incohérents');
      const p = await this._ask(ws, { portfolio: 1, req_id: 2 }, 'portfolio');
      const contracts = normaliserPortefeuille(p?.portfolio?.contracts);
      const current = unprotectConfig(await DB.kvLire('deriv_config', null));
      if (!current?.actif || current.appId !== cfg.appId || current.apiToken !== cfg.apiToken ||
          current.account?.loginid !== cfg.account?.loginid || current.account?.isVirtual !== cfg.account?.isVirtual ||
          current.updatedAt !== cfg.updatedAt) throw new Error('Deriv : configuration modifiée pendant la lecture');
      if (isVirtual && this._demoUncertain?.account === account.account_id &&
          startedAt >= this._demoUncertain.at) this._demoUncertain = null;
      return { success: true, mode: 'lecture_seule', ordersEnabled: false, source: 'Deriv Options API',
        verifiedAt: new Date().toISOString(), account: { loginid: account.account_id, isVirtual, balance, currency }, contracts };
    } finally { if (ws) try { ws.close(); } catch {} this._portfolioRead = false; }
  }

  // Devis uniquement, sur cluster Démo. Ne transmet aucun ordre ni identifiant Deriv.
  async propositionDemo({ symbol, side, minutes, amount }, session = null) {
    if (this._portfolioRead) throw new Error('Deriv : lecture déjà en cours');
    this._portfolioRead = true;
    let ws;
    try {
      const cfg = await this.lireConfig();
      const demoRequired = () => Object.assign(new Error('Compte Démo actif requis'), { code: 'DEMO_REQUIRED' });
      const id = cfg?.account?.loginid;
      if (!cfg?.actif || !cfg.apiToken || cfg.account?.isVirtual !== true ||
          typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw demoRequired();
      const result = await this._rest(cfg.appId, cfg.apiToken, ACCOUNTS);
      const matches = Array.isArray(result?.data) ? result.data.filter(a => a?.account_id === id) : [];
      const account = matches.length === 1 ? matches[0] : null;
      if (account?.account_type !== 'demo' || account.status !== 'active') throw demoRequired();
      const currency = account.currency;
      if (typeof currency !== 'string' || !/^[A-Z0-9]{2,12}$/.test(currency)) throw new Error('Devise inconnue');
      ws = await this._openAccount(cfg.appId, cfg.apiToken, { loginid: id, isVirtual: true });
      const quote = await this._ask(ws, {
        proposal: 1, underlying_symbol: symbol, contract_type: side, duration: minutes,
        duration_unit: 'm', amount, basis: 'stake', currency, req_id: 1
      }, 'proposal');
      const price = finiteValue(quote?.proposal?.ask_price);
      const payout = finiteValue(quote?.proposal?.payout);
      if (price === null || price <= 0 || price > amount + 1e-8 || payout === null || payout < price) {
        throw new Error('Cotation incomplète ou prix différent de la mise');
      }
      const current = unprotectConfig(await DB.kvLire('deriv_config', null));
      if (!current?.actif || current.apiToken !== cfg.apiToken || current.appId !== cfg.appId ||
          current.account?.loginid !== id || current.account.isVirtual !== true || current.updatedAt !== cfg.updatedAt) {
        throw new Error('Compte modifié pendant la lecture');
      }
      const output = { success: true, mode: 'demo', ordersEnabled: false, symbol, side, minutes, amount,
        currency, price, payout, quotedAt: new Date().toISOString() };
      const proposal = quote?.proposal?.id;
      if (process.env.DERIV_DEMO_CONFIRM !== '0' && typeof session === 'string' &&
          /^[a-f0-9]{64}$/.test(session) && typeof proposal === 'string' &&
          /^[\w-]{32,128}$/.test(proposal) && !this._demoPurchaseBusy && this._demoUncertain?.account !== id) {
        for (const [key, entry] of this._demoTickets) if (entry.session === session) this._dropDemoTicket(key);
        if (this._demoTickets.size < 8) {
          const confirmationId = crypto.randomBytes(16).toString('hex');
          const validForMs = 25000;
          const timer = setTimeout(() => this._dropDemoTicket(confirmationId), validForMs);
          timer.unref?.();
          this._demoTickets.set(confirmationId, { session, socket: ws, cfg, proposal, price, currency,
            expires: Date.now() + validForMs, timer });
          ws = null; // La confirmation seule réutilise ce même socket Démo.
          return { ...output, confirmationId, validForMs };
        }
      }
      return output;
    } finally { if (ws) try { ws.close(); } catch {} this._portfolioRead = false; }
  }

  _dropDemoTicket(id, keepSocket = false) {
    const record = this._demoTickets.get(id);
    if (!record) return;
    this._demoTickets.delete(id);
    clearTimeout(record.timer);
    if (!keepSocket) try { record.socket.close(); } catch {}
    return record;
  }

  // Entrée dédiée à la confirmation par l’utilisateur. Ne peut pas utiliser une
  // autre session, un autre compte, un autre prix ou un identifiant d’achat du client.
  async confirmerDerivDemo(session, id, maxPrice) {
    const refuse = () => ({ success: false, mode: 'demo', status: 'not_sent' });
    if (process.env.DERIV_DEMO_CONFIRM === '0' || this._demoPurchaseBusy) return refuse();
    const record = this._demoTickets.get(id);
    if (!record || record.session !== session || record.price !== maxPrice ||
        this._demoUncertain?.account === record.cfg.account.loginid) return refuse();
    this._dropDemoTicket(id, true);
    this._demoPurchaseBusy = true;
    const { socket, cfg } = record;
    let sent = false;
    try {
      if (Date.now() >= record.expires || socket.readyState !== WebSocket.OPEN) return refuse();
      const current = unprotectConfig(await DB.kvLire('deriv_config', null));
      if (!current?.actif || current.appId !== cfg.appId || current.apiToken !== cfg.apiToken ||
          current.updatedAt !== cfg.updatedAt || current.account?.loginid !== cfg.account.loginid ||
          current.account.isVirtual !== true || Date.now() >= record.expires ||
          socket.readyState !== WebSocket.OPEN) return refuse();
      // Date expirée ou réponse perdue : jamais de nouvel essai automatique.
      sent = true;
      const response = await this._ask(socket, { buy: record.proposal, price: record.price, req_id: 2 }, 'buy', 8000);
      const contract = response?.buy?.contract_id;
      const amount = finiteValue(response?.buy?.buy_price);
      if (!Number.isSafeInteger(contract) || contract <= 0 || amount === null ||
          amount <= 0 || amount > record.price + 1e-8) throw new Error('Achat non confirmé');
      return { success: true, mode: 'demo', status: 'confirmed', contract, amount, currency: record.currency };
    } catch {
      if (!sent) return refuse();
      this._demoUncertain = { account: cfg.account.loginid, at: Date.now() };
      return { success: false, mode: 'demo', status: 'unknown' };
    } finally {
      try { socket.close(); } catch {}
      this._demoPurchaseBusy = false;
    }
  }

  async executerTrade() {
    // La connexion et le solde sont migrés; les ordres doivent attendre
    // la validation du nouveau contrat de trading et du contrôle de risque.
    return { success: false, error: 'Exécution Deriv suspendue pendant la migration API OTP' };
  }

  /**
   * Déconnecte le compte Deriv
   */
  async deconnecter() {
    for (const key of this._demoTickets.keys()) this._dropDemoTicket(key);
    await DB.kvEcrire('deriv_config', null);
    this._cachedConfig = null;
    return { success: true, message: 'Compte Deriv déconnecté' };
  }
}

module.exports = new DerivClient();
