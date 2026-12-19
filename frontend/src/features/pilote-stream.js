'use strict';

(function(root) {
  const interruption = 'Flux de réponse interrompu. Vérifie l’historique avant de renvoyer.';
  const maxFrame = 256 * 1024;

  async function lire(response, { onDelta = () => {}, onReset = () => {} } = {}) {
    if (!response.body || typeof response.body.getReader !== 'function') throw Error(interruption);
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal:true });
    let buffer = '';
    let type = '';
    let donnees = [];
    let taille = 0;

    function ligne(line) {
      if (line === '') {
        const evenement = type;
        const data = donnees;
        type = '';
        donnees = [];
        taille = 0;
        if (!data.length || !['delta','reset','done','error'].includes(evenement)) return;
        let valeur;
        try { valeur = JSON.parse(data.join('\n')); } catch { throw Error(interruption); }
        if (!valeur || typeof valeur !== 'object' || Array.isArray(valeur)) throw Error(interruption);
        switch (evenement) {
          case 'delta':
            if (typeof valeur.text !== 'string') throw Error(interruption);
            onDelta(valeur.text);
            break;
          case 'reset':
            onReset();
            break;
          case 'error':
            throw Error(typeof valeur.error === 'string' && valeur.error.trim() ? valeur.error : interruption);
          case 'done':
            if (valeur.success !== true || typeof valeur.texte !== 'string' || !valeur.texte.trim() ||
              !Number.isSafeInteger(valeur.revision) || valeur.revision < 0) throw Error(interruption);
            return valeur;
        }
        return;
      }
      if (line.startsWith(':')) return;
      const colon = line.indexOf(':');
      const champ = colon < 0 ? line : line.slice(0,colon);
      let valeur = colon < 0 ? '' : line.slice(colon+1);
      if (valeur.startsWith(' ')) valeur = valeur.slice(1);
      if (champ === 'event') type = valeur;
      if (champ === 'data') {
        taille += valeur.length + 1;
        if (taille > maxFrame) throw Error(interruption);
        donnees.push(valeur);
      }
    }

    try {
      while (true) {
        let bloc;
        try {
          bloc = await reader.read();
          buffer += decoder.decode(bloc.value, { stream:!bloc.done });
        } catch { throw Error(interruption); }
        // CR, CRLF and LF are valid. Hold a trailing CR until the next
        // chunk to avoid treating a split CRLF as two line terminators.
        let debut = 0;
        for (let i = 0; i < buffer.length; i++) {
          const code = buffer.charCodeAt(i);
          if (code !== 10 && code !== 13) continue;
          if (code === 13 && i === buffer.length-1 && !bloc.done) break;
          const fin = i;
          if (code === 13 && buffer.charCodeAt(i+1) === 10) i++;
          const verdict = ligne(buffer.slice(debut,fin));
          if (verdict) return verdict;
          debut = i+1;
        }
        buffer = buffer.slice(debut);
        if (bloc.done || buffer.length > maxFrame) throw Error(interruption);
      }
    } finally {
      // A terminal event is authoritative; don't hold the reader open.
      // Do not wait for the network to acknowledge a cancelled read.
      void reader.cancel().catch(()=>{});
      reader.releaseLock();
    }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { lire };
  else root.PiloteStream = Object.freeze({ lire });
})(typeof window !== 'undefined' ? window : globalThis);
