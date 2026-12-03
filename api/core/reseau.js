/**
 * Appels réseau avec reprise.
 *
 * POURQUOI CE MODULE
 * Mesure réelle : une requête vers Telegram met 8,7 secondes à aboutir depuis
 * cette connexion. Les délais par défaut de fetch coupent parfois avant la
 * réponse, et l'appel échoue avec un « fetch failed » alors qu'il était valide —
 * le message Telegram partait donc une fois sur deux.
 *
 * Plutôt que d'imposer une dépendance supplémentaire, on reprend l'appel
 * quelques fois, avec un délai généreux. Une erreur réseau passagère ne doit pas
 * faire perdre une alerte.
 */

/** Délai maximal d'un essai (large : le réseau est lent, pas cassé). */
const DELAI_MS = 45000;

/**
 * fetch qui réessaie en cas d'échec réseau.
 *
 * @param {string} url
 * @param {object} options  options de fetch (method, headers, body…)
 * @param {number} essais   nombre total de tentatives (3 par défaut)
 * @returns {Promise<Response>} la réponse HTTP (même si elle est en erreur : un
 *   404 ou un 400 est une réponse, et c'est à l'appelant de la juger)
 */
async function fetchAvecReprise(url, options = {}, essais = 3) {
  if(!Number.isSafeInteger(essais)||essais<1||essais>10)throw Error('Nombre de tentatives invalide');
  const {retryUnsafe=false,...fetchOptions}=options;
  const method=String(fetchOptions.method||'GET').toUpperCase();
  const attempts=['GET','HEAD','OPTIONS'].includes(method)||retryUnsafe===true?essais:1;
  const callerSignal=fetchOptions.signal;
  let derniere = null;
  for (let i = 1; i <= attempts; i++) {
    try {
      callerSignal?.throwIfAborted();
      const timeout=AbortSignal.timeout(DELAI_MS);
      const signal=callerSignal?AbortSignal.any([callerSignal,timeout]):timeout;
      const r = await fetch(url, { ...fetchOptions, signal });
      // Une réponse HTTP, même en erreur, est un succès réseau : on la rend.
      return r;
    } catch (e) {
      derniere = e;
      if(callerSignal?.aborted)throw callerSignal.reason;
      if (i < attempts) {
        // On laisse respirer le réseau avant de réessayer.
        await require('node:timers/promises').setTimeout(700*i,undefined,{signal:callerSignal});
      }
    }
  }
  throw new Error(`Réseau injoignable après ${attempts} tentative(s)`,{cause:derniere});
}

module.exports = { fetchAvecReprise, DELAI_MS };
