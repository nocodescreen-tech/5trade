/**
 * Routes d'alertes — premier domaine extrait de server.js.
 *
 * Patron retenu pour le découpage progressif (le reste suivra domaine par
 * domaine) : chaque fichier de routes exporte une fonction qui reçoit l'app et
 * ses dépendances. Aucune variable globale, aucun require circulaire.
 *
 *   require('./routes/alerts')(app, { requireAuth, Alerts, sendMail, DB })
 */
module.exports = function monterAlertes(app, deps) {
  const { requireAuth, Alerts, sendMail, DB, Audit, ia } = deps;
  const Rollout = require('../delivery/rollout-mode');
  const allowDelivery = (_req, res, next) => {
    if (Rollout.allowed()) return next();
    return res.status(409).json({success:false,deliveryMode:'observation',error:'Envois externes bloqués en mode observation'});
  };
  const MASK='••••••••';
  const safeConfig=c=>({...c,telegramToken:c.telegramToken?MASK:null,telegramConfigured:!!c.telegramToken});

  /**
   * Alertes : prévenir HORS de la page quand un signal se confirme.
   * L'utilisateur ne peut pas rester devant l'onglet : sans ça, un signal
   * confirmé passe inaperçu.
   */
  app.get('/api/alerts', requireAuth, (req, res) => {
    const c = Alerts.get();
    res.json({ success: true, config: safeConfig(c), historique: c.derniers || [] });
  });

  /**
   * « Pourquoi je ne reçois rien ? » — la question qui coûte le plus de temps.
   * On énumère ce qui manque au lieu de laisser deviner.
   * Le jeton n'est jamais renvoyé, seulement sa présence.
   */
  app.get('/api/alerts/diagnostic', requireAuth, async (_req, res) => {
    const diagnostic=Alerts.diagnostic();
    const manques=[...diagnostic.manques];
    let strategiesPubliables=0,fiches=[],ciblesPlanifiees=null,profilsValides=[],registreVerifie=false;
    try {
      const Surveillance=require('../strategy-engine/surveillance');
      const profils=await deps.profilsSurveillance();
      if(!Array.isArray(profils))throw Error('Profils indisponibles');
      profilsValides=profils.filter(Surveillance.publiable);
      strategiesPubliables=profilsValides.length;
      fiches=profils.map(p=>({id:p.id,titre:p.titre||p.id,
        version:p.version,etat:p.versionEtat||null,etatBibliotheque:p.etatBibliotheque||null,publiable:Surveillance.publiable(p),
        raison:Surveillance.publiable(p)?null:(p.validationPublication?.raison||p.motif||p.versionEtat||'contrat non validé')}));
      registreVerifie=true;
      if(!strategiesPubliables)manques.push('aucune version de stratégie validée pour publier automatiquement');
    }catch{manques.push('registre des stratégies non vérifiable');}
    let planification=null;
    if(registreVerifie){
      try{
        // One snapshot is authoritative for both the count and per-market reasons.
        if(typeof Alerts.diagnosticPlanification==='function'){
          const plan=Alerts.diagnosticPlanification(profilsValides);
          if(!plan||!Array.isArray(plan.marches)||!Number.isSafeInteger(plan.ciblesPlanifiees)||plan.ciblesPlanifiees<0||
             (!strategiesPubliables&&plan.ciblesPlanifiees!==0))throw Error('plan incohérent');
          ciblesPlanifiees=plan.ciblesPlanifiees;
          planification=plan;
        }else if(strategiesPubliables>0){
          const n=Alerts.ciblesPublication(profilsValides);
          if(!Number.isSafeInteger(n)||n<0)throw Error('nombre de cibles invalide');
          ciblesPlanifiees=n;
        }else ciblesPlanifiees=0;
        if(strategiesPubliables>0&&!ciblesPlanifiees)manques.push('aucun marché actif compatible avec les versions validées');
      }catch{manques.push('cibles de surveillance non vérifiables');}
    }
    res.set('Cache-Control','no-store').json({success:true,...diagnostic,ciblesPlanifiees,planification,modeStrategies:'toutes_validees',strategies:fiches.length,anciennesSelections:diagnostic.strategies,
      fichesEnSurveillance:fiches.length,telegramConfigure:diagnostic.telegram,strategiesPubliables,fiches,pret:manques.length===0,manques});
  });

  app.put('/api/alerts', requireAuth, (req, res) => {
    try {
      const patch={...(req.body||{})};
      if(patch.telegramToken===MASK)delete patch.telegramToken;
      const c = Alerts.update(patch);
      Alerts.start();                    // applique tout de suite le nouvel intervalle
      // Changement de configuration = action sensible : elle décide de ce qui sera
      // envoyé et à qui. On trace QUI l'a fait et ce qui a changé, sans jamais
      // recopier le jeton Telegram ni l'adresse email en clair.
      if (deps.Audit) {
        deps.Audit.enregistrer({
          acteur: (req.session && req.session.user) || 'anonyme',
          action: 'alertes.config', cible: 'surveillance', ip: req.ip,
          detail: {
            actif: c.actif === true,
            marches: Array.isArray(c.marches) ? c.marches.length : 0,
            strategies: Array.isArray(c.strategies) ? c.strategies.length : 0,
            intervalleSec: Math.round((c.intervalleMs || 0) / 1000),
            telegram: !!c.telegramToken,
            email: !!c.email
          }
        }).catch(() => {});
      }
      res.json({ success: true, config: safeConfig(c) });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  /** Contrôle immédiat, sans attendre le prochain cycle. */
  app.post('/api/alerts/verifier', requireAuth, async (req, res) => {
    try {
      const r = await Alerts.verifier(true);
      res.json({ success: true, ...r });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  /**
   * Trouve l'identifiant de la conversation Telegram.
   *
   * L'utilisateur n'a qu'à écrire à son bot : on lit getUpdates et on renvoie la
   * conversation qui vient de lui parler. Sans cela il devrait pêcher cet
   * identifiant à la main dans une URL d'API — ce que personne ne fait.
   */
  app.post('/api/alerts/telegram/trouver', requireAuth, allowDelivery, async (req, res) => {
    try {
      const supplied=req.body?.token;
      const jeton=String(supplied && supplied!==MASK ? supplied : Alerts.get().telegramToken || '').trim();
      if (!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(jeton)) return res.status(400).json({ error: 'Donne d\'abord le jeton du bot (donné par BotFather).' });

      const r = await fetch(`https://api.telegram.org/bot${jeton}/getUpdates?timeout=0`, {
        signal: AbortSignal.timeout(10000) // 10s max
      });
      const d = await r.json().catch(() => ({}));
      if (!d.ok) {
        return res.status(400).json({
          error: 'Telegram refuse ce jeton. Vérifie qu’il est complet et sans espace.'
        });
      }

      const chats = [];
      for (const maj of (d.result || [])) {
        const msg = maj.message || maj.edited_message || maj.channel_post;
        if (msg && msg.chat && !chats.some(x => String(x.id) === String(msg.chat.id))) {
          chats.push({
            id: msg.chat.id,
            nom: msg.chat.title || [msg.chat.first_name, msg.chat.last_name].filter(Boolean).join(' ')
              || (msg.chat.username ? '@' + msg.chat.username : '') || 'conversation'
          });
        }
      }
      if (!chats.length) {
        return res.json({
          success: true, trouve: false,
          aide: 'Aucune conversation pour l\'instant. Ouvre Telegram, cherche ton bot, envoie-lui « salut », puis clique à nouveau.'
        });
      }
      res.json({ success: true, trouve: true, chats });
    } catch (e) {
      res.status(500).json({ error: 'Impossible de joindre Telegram' });
    }
  });

  const DeliveryTest=require('../delivery/test-delivery-ledger');
  async function testerTelegram(c, ref=null){
        const r = await (deps.fetcher||fetch)(`https://api.telegram.org/bot${c.telegramToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: c.telegramChat,
            text: ref ? '<b>'+DeliveryTest.TITLE+'</b>\n'+DeliveryTest.TEXT+'\nRéférence : '+ref
              : '<b>[TEST] 5trade — test canal Telegram (hors signal réel)</b>\n\n'
                + 'Si tu lis ce message, les alertes Telegram fonctionnent. '
                + 'Ceci est un test technique et non un signal de marché.',
            parse_mode: 'HTML',
            disable_web_page_preview: true
          }),
          signal: AbortSignal.timeout(15000) // 15s max
        });
        const d = await r.json().catch(() => ({}));
    const providerAccepted=r.ok&&d.ok===true&&Number.isSafeInteger(d.result?.message_id)&&d.result.message_id>0;
    return {providerAccepted,providerMessageId:providerAccepted?d.result.message_id:null,
      description:d.description||'HTTP '+r.status};
  }
  async function testerEmail(to, ref=null){
      return sendMail({
        singleAttempt:true,
        to,
        subject: ref? DeliveryTest.TITLE+' · '+ref : '[TEST][5trade] Test canal email (hors signal réel)',
        html: ref? `<h2>${DeliveryTest.TITLE}</h2><p>${DeliveryTest.TEXT}</p><p>Référence : ${ref}</p>` : `<div style="font-family:system-ui,sans-serif;background:#0b1017;color:#e2e8f0;padding:20px;border-radius:12px">
          <h2 style="margin:0 0 8px;color:#34d399">[TEST] Alertes opérationnelles (hors signal réel)</h2>
          <p style="color:#94a3b8;font-size:13.5px;margin:0">
            Ce message [TEST] confirme que 5trade peut te prévenir par email quand un signal
            se confirme sur les marchés surveillés. Il ne représente aucun signal ni ordre.</p></div>`
      });
  }

  /** Test d'envoi : vérifie que les canaux configurés fonctionnent vraiment. */
  app.post('/api/alerts/test', requireAuth, allowDelivery, async (req, res) => {
    try {
      const c = Alerts.get();
      const canal = String((req.body && req.body.canal) || 'email');

      if(!['telegram','email'].includes(canal))return res.status(400).json({success:false,error:'Canal de test inconnu'});

      // Telegram : un vrai message. Un jeton valide ne prouve rien — il faut que le
      // message arrive sur le téléphone.
      if (canal === 'telegram') {
        if (!c.telegramToken) return res.status(400).json({ error: 'Jeton du bot manquant.' });
        if (!c.telegramChat) {
          return res.status(400).json({ error: 'Conversation manquante : clique d\'abord sur « Trouver ma conversation ».' });
        }
        const delivery=await testerTelegram(c);
        if (!delivery.providerAccepted) {
          return res.status(400).json({
            error: `Telegram refuse l'envoi (${delivery.description}). `
              + 'Vérifie le jeton et la conversation.'
          });
        }
        return res.json({ success: true, canal: 'telegram', testOnly: true, signalRecorded: false,
          providerAccepted:true,receiptConfirmed:false,providerMessageId:delivery.providerMessageId,
          message: 'Message [TEST] accepté par Telegram ; vérifie sa réception sur ton téléphone.' });
      }

      // Email : le destinataire vient de la configuration, sinon du compte en base.
      // L'ancien code lisait une variable `account` qui n'existait pas dans cette
      // portée : le test par email échouait en 500 « account is not defined ».
      const compte = await DB.getAccount();
      const to = c.email || (compte && compte.email);
      if (!to) return res.status(400).json({ error: 'Aucun destinataire : renseigne une adresse email' });
      const acceptance=await testerEmail(to);
      if(acceptance?.ok!==true)return res.status(502).json({success:false,canal:'email',testOnly:true,signalRecorded:false,providerAccepted:false,receiptConfirmed:false,error:'Acceptation email non confirmée'});
      res.json({ success: true, canal: 'email', testOnly: true, signalRecorded: false, to,providerAccepted:true,receiptConfirmed:false,message:'Message [TEST] accepté par le service email ; vérifie ta boîte de réception.' });
    } catch { res.status(502).json({success:false,testOnly:true,signalRecorded:false,providerAccepted:false,receiptConfirmed:false,error:'Acceptation du message [TEST] non confirmée. Aucune relance automatique.'}); }
  });

  // Owner-only explicit action. The test ledger has no link to market data, Journal or broker.
  const testLedger=()=>deps.testDeliveryLedger||DeliveryTest.repository(DB.client());
  async function requireDeliveryTestOwner(req,res,next){
    try{
      const owner=await DB.getAccount();
      if(!owner||owner.role!=='owner'||!owner.id||!owner.username||req.session?.username!==owner.username)
        return res.status(403).json({success:false,error:'Recette réservée au propriétaire'});
      req.deliveryTestOwner=String(owner.id);
      return next();
    }catch{return res.status(503).json({success:false,error:'Identité propriétaire non vérifiable'});}
  }
  app.post('/api/alerts/test-chain',requireAuth,requireDeliveryTestOwner,allowDelivery,async(req,res)=>{
    const body=req.body;
    if(!body||Object.keys(body).length!==1||body.confirmation!==DeliveryTest.CONFIRMATION)
      return res.status(400).json({success:false,error:'Confirmation explicite requise ; aucun destinataire ou contenu fourni par le client'});
    let run, ledger;
    try{
      const c=Alerts.get();
      // No fallback: test exactly the destinations used by the automated path.
      if(!c.telegramToken||!c.telegramChat||!c.email)
        return res.status(409).json({success:false,error:'Configure les deux canaux avant la recette coordonnée'});
      ledger=testLedger();
      await ledger.init();
      run=await ledger.claim(req.deliveryTestOwner);
      if(!run)return res.status(429).json({success:false,error:'Une recette a déjà été réservée dans les cinq dernières minutes'});
      const [tg,email]=await Promise.allSettled([testerTelegram(c,run.id),testerEmail(c.email,run.id)]);
      const telegramAccepted=tg.status==='fulfilled'&&tg.value.providerAccepted===true;
      const outcomes={
        telegram:{providerAccepted:telegramAccepted,providerMessageId:telegramAccepted?tg.value.providerMessageId:null},
        email:{providerAccepted:email.status==='fulfilled'&&email.value?.ok===true}
      };
      const saved=await ledger.finish(run.id,req.deliveryTestOwner,outcomes);
      return res.json({success:true,...DeliveryTest.result(saved,'completed')});
    }catch{
      if(run)return res.status(503).json({success:false,...DeliveryTest.result(run,'uncertain'),
        error:'Accusés non persistés ; aucune relance automatique'});
      return res.status(503).json({success:false,error:'Registre de recette indisponible ; aucun envoi'});
    }
  });
  async function lireRecette(req,res){
    const id=req.params.id;
    if(id&&!DeliveryTest.VALID_ID.test(id))return res.status(400).json({success:false,error:'Référence invalide'});
    try{
      const ledger=testLedger();
      await ledger.init();
      const row=await (id?ledger.get(id,req.deliveryTestOwner):ledger.latest(req.deliveryTestOwner));
      if(!row)return res.status(404).json({success:false,error:'Recette introuvable'});
      return res.json({success:true,...DeliveryTest.result(row,row.finished_at?'completed':
        Date.now()-new Date(row.created_at).getTime()>60000?'uncertain':'running')});
    }catch{return res.status(503).json({success:false,error:'Registre de recette indisponible'});}
  }
  app.get('/api/alerts/test-chain',requireAuth,requireDeliveryTestOwner,lireRecette);
  app.get('/api/alerts/test-chain/:id',requireAuth,requireDeliveryTestOwner,lireRecette);

  function buildTelegramCmdCtx(c) {
    return {
      DB,
      Alerts,
      Market: deps.Market || null,
      Scan: deps.Scan || null,
      News: deps.News || null,
      DecisionEngine: deps.DecisionEngine || null,
      apiLatencyTracker: deps.apiLatencyTracker || null,
      aiModelRegistry: deps.aiModelRegistry || null,
      loadAllStrategies: deps.loadAllStrategies || null,
      genererBriefing: () => genererBriefingTelegram(c, { DB })
    };
  }

  async function processTelegramUpdate(update, c, chat) {
    const { sendOnce } = require('../delivery/telegram-outbox');
    const { executeTelegramCommand, executeTelegramCallback } = require('../delivery/telegram-commands');
    const cmdCtx = buildTelegramCmdCtx(c);
    const cb = update.callback_query;
    if (cb) {
      const cbRes = await executeTelegramCallback(cb.data, cmdCtx);
      let message = cbRes.toast || 'Action indisponible. Le journal et les ordres restent distincts.';
      if (cbRes.handled && cbRes.texte) {
        const result = await sendOnce(c.telegramToken, chat, cbRes.texte,
          { parse_mode: 'HTML', reply_markup: { inline_keyboard: cbRes.inline_keyboard } });
        if (!result.ok) message = 'Envoi non confirmé';
      }
      await fetch('https://api.telegram.org/bot' + c.telegramToken + '/answerCallbackQuery', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({callback_query_id: cb.id, text: message}),
        signal: AbortSignal.timeout(8000)
      }).catch(() => {});
    } else if (typeof update.message?.text === 'string') {
      const text = update.message.text.trim();
      // No mutating chat commands until persistent replay protection and
      // channel-bound authorization exist. All commands below are strictly read-only.
      const out = await executeTelegramCommand(text, cmdCtx);
      await sendOnce(c.telegramToken, chat, out.texte,
        { parse_mode: 'HTML', reply_markup: out.inline_keyboard ? { inline_keyboard: out.inline_keyboard } : undefined });
    }
  }

  const { createTelegramPoller } = require('../delivery/telegram-polling');
  const telegramPoller = createTelegramPoller({
    getConfig: () => Alerts.get(),
    kvStore: DB,
    onUpdate: async (update, c) => {
      const chat = update?.message?.chat?.id ?? update?.callback_query?.message?.chat?.id;
      if (!chat) return;
      await processTelegramUpdate(update, c, String(chat));
    }
  });
  if (Rollout.allowed() && (process.env.TELEGRAM_POLLING === '1' || process.env.TELEGRAM_POLLING === 'true')) {
    telegramPoller.start().catch(() => {});
  }

  // The secret is set when registering the webhook with Telegram. Private
  // chat ownership is required in addition to the shared webhook secret.
  app.post('/api/alerts/telegram/webhook', async (req, res) => {
    const { authorizeUpdate } = require('../delivery/telegram-auth');
    const c = Alerts.get();
    const update = req.body || {};
    const authorization = authorizeUpdate(update, req.get('X-Telegram-Bot-Api-Secret-Token'), process.env.TELEGRAM_WEBHOOK_SECRET, c.telegramChat);
    if (!authorization.ok) return res.status(authorization.status).json({ ok: false });
    if (!Rollout.allowed() || !c.telegramToken) return res.status(503).json({ ok: false });
    try {
      // Exclusion mutuelle : la réception webhook coupe tout polling local actif
      if (telegramPoller.status().running) {
        await telegramPoller.setWebhookMode();
      }
      // Déduplication persistante sur update_id
      const isNew = await telegramPoller.markSeen(update?.update_id);
      if (!isNew) return res.json({ ok: true, deduplicated: true });
      await processTelegramUpdate(update, c, authorization.chatId);
      return res.json({ ok: true });
    } catch (error) {
      console.error('[Telegram webhook] traitement indisponible');
      return res.status(503).json({ ok: false });
    }
  });

  /** Liste complète des commandes Telegram disponibles (lecture seule). */
  app.get('/api/alerts/telegram/commands', requireAuth, (req, res) => {
    const { TELEGRAM_COMMAND_MANIFEST } = require('../delivery/telegram-commands');
    res.json({ success: true, count: TELEGRAM_COMMAND_MANIFEST.length, commands: TELEGRAM_COMMAND_MANIFEST });
  });

  /** Enregistre le menu complet des commandes dans Telegram (Bot API setMyCommands). */
  app.post('/api/alerts/telegram/sync-commands', requireAuth, allowDelivery, async (req, res) => {
    try {
      const c = Alerts.get();
      if (!c.telegramToken) return res.status(400).json({ success: false, error: 'Jeton du bot Telegram manquant.' });
      const { TELEGRAM_COMMAND_MANIFEST } = require('../delivery/telegram-commands');
      const r = await fetch(`https://api.telegram.org/bot${c.telegramToken}/setMyCommands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commands: TELEGRAM_COMMAND_MANIFEST }),
        signal: AbortSignal.timeout(10000)
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) {
        return res.status(400).json({ success: false, error: `Telegram refuse setMyCommands (${d.description || 'HTTP ' + r.status}).` });
      }
      res.json({ success: true, synced: TELEGRAM_COMMAND_MANIFEST.length, commands: TELEGRAM_COMMAND_MANIFEST });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  /** Enregistre le webhook HTTPS Telegram (Bot API setWebhook) avec le secret serveur. */
  app.post('/api/alerts/telegram/set-webhook', requireAuth, allowDelivery, async (req, res) => {
    try {
      const c = Alerts.get();
      if (!c.telegramToken) return res.status(400).json({ success: false, error: 'Jeton du bot Telegram manquant.' });
      const secret = String(process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
      if (!secret) return res.status(400).json({ success: false, error: 'Variable serveur TELEGRAM_WEBHOOK_SECRET manquante.' });
      const requested = String(req.body?.url || '').trim();
      const inferred = `${req.protocol}://${req.get('host')}/api/alerts/telegram/webhook`;
      const webhookUrl = requested || inferred;
      if (!/^https:\/\/[a-z0-9.-]+/i.test(webhookUrl)) {
        return res.status(400).json({ success: false, error: 'URL HTTPS publique requise pour le webhook Telegram.' });
      }
      const r = await fetch(`https://api.telegram.org/bot${c.telegramToken}/setWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: webhookUrl, secret_token: secret, allowed_updates: ['message', 'callback_query'] }),
        signal: AbortSignal.timeout(10000)
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) {
        return res.status(400).json({ success: false, error: `Telegram refuse setWebhook (${d.description || 'HTTP ' + r.status}).` });
      }
      await telegramPoller.setWebhookMode();
      res.json({ success: true, url: webhookUrl, mode: 'webhook', description: d.description || 'Webhook enregistré' });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  /** Contrôle du mode polling local Telegram (getUpdates) pour développement sur localhost. */
  app.get('/api/alerts/telegram/polling', requireAuth, async (req, res) => {
    await telegramPoller.hydrate();
    res.json({ success: true, polling: telegramPoller.status() });
  });

  app.post('/api/alerts/telegram/polling/start', requireAuth, allowDelivery, async (req, res) => {
    const c = Alerts.get();
    if (!c.telegramToken || !c.telegramChat) {
      return res.status(400).json({ success: false, error: 'Jeton et identifiant chat Telegram requis pour le polling local.' });
    }
    // Exclusion mutuelle : supprime le webhook distant avant d'activer getUpdates
    await fetch(`https://api.telegram.org/bot${c.telegramToken}/deleteWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ drop_pending_updates: false }),
      signal: AbortSignal.timeout(8000)
    }).catch(() => {});
    const st = await telegramPoller.start();
    res.json({ success: true, polling: st });
  });

  app.post('/api/alerts/telegram/polling/stop', requireAuth, async (req, res) => {
    const st = await telegramPoller.stop('idle');
    res.json({ success: true, polling: st });
  });

  /**
   * Consultation du récapitulatif / briefing du jour pour l'affichage écran
   */
  app.get('/api/recap/du-jour', requireAuth, async (req, res) => {
    try {
      const c = Alerts.get();
      const briefing = await genererBriefingTelegram(c, { DB });
      res.json({
        success: true,
        texte: briefing.texte,
        date: new Date().toISOString(),
        telegramConfigure: Boolean(c && c.telegramToken && c.telegramChat)
      });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  /**
   * Envoi immédiat du récapitulatif sur Telegram depuis l'interface
   */
  app.post('/api/recap/envoyer-telegram', requireAuth, allowDelivery, async (req, res) => {
    try {
      const c = Alerts.get();
      if (!c.telegramToken || !c.telegramChat) {
        return res.status(400).json({ success: false, error: 'Telegram non configuré (jeton ou chat_id manquant)' });
      }
      const briefing = await genererBriefingTelegram(c, { DB });
      const { sendOnce } = require('../delivery/telegram-outbox');
      const envoi = await sendOnce(
        c.telegramToken,
        c.telegramChat,
        briefing.texte,
        { parse_mode: 'HTML', reply_markup: { inline_keyboard: briefing.inline_keyboard } }
      );
      if (!envoi.ok) {
        return res.status(400).json({ success: false, error: 'Livraison Telegram non confirmée' });
      }
      res.json({ success: true, message: 'Briefing envoyé avec succès sur Telegram !' });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  /**
   * Déclenchement manuel ou planifié du briefing matinal Telegram
   */
  app.post('/api/alerts/telegram/briefing', requireAuth, allowDelivery, async (req, res) => {
    try {
      const c = Alerts.get();
      if (!c.telegramToken || !c.telegramChat) {
        return res.status(400).json({ success: false, error: 'Telegram non configuré (jeton ou chat_id manquant)' });
      }
      const briefing = await genererBriefingTelegram(c, { DB });
      const result = await require('../delivery/notification-tracker').envoyerTelegramSecurise(
        c.telegramToken, c.telegramChat, briefing.texte,
        {parse_mode:'HTML', reply_markup:{inline_keyboard:briefing.inline_keyboard}});
      return res.status(result.ok ? 200 : 502).json({success:result.ok, envoye:result.ok, messageId:result.messageId || null});
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });
};

/**
 * Génère le contenu complet du briefing matinal avec statistiques réelles du journal et du compte
 */
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
async function genererBriefingTelegram(c, depsRef = {}) {
  const Risque = require('../risk/risque');
  const JournalSignaux = require('../engine/journal-signaux');
  const cfgRisque = Risque.configuration();
  const capital = cfgRisque.capital || 1000;
  const risqueMax = cfgRisque.risquePct || 1;

  const dbRef = depsRef.DB;
  let openTrades = [];
  try {
    if (dbRef && typeof dbRef.listTrades === 'function') {
      const list = await dbRef.listTrades();
      openTrades = (list || []).filter(t => t.status === 'open');
    }
  } catch {}

  let statsJournal = { gagnes: 0, perdus: 0, total: 0, rTotal: 0 };
  try {
    const st = JournalSignaux.stats();
    if (st) {
      statsJournal.gagnes = st.nbGagnants ?? st.gagnants ?? 0;
      statsJournal.perdus = st.nbPerdants ?? 0;
      statsJournal.total = st.clos ?? st.total ?? 0;
      statsJournal.rTotal = Number(st.rNet ?? st.rTotal ?? 0);
    }
  } catch {}

  const d = new Date();
  const dateStr = d.toLocaleDateString('fr-FR', { timeZone:'Africa/Kinshasa', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const heureStr = d.toLocaleTimeString('fr-FR', { timeZone:'Africa/Kinshasa', hour: '2-digit', minute: '2-digit' });
  const marches = Array.isArray(c.marches) && c.marches.length
    ? c.marches.map(m => typeof m === 'object' ? (m.symbol || m.symbole) : m).join(', ')
    : 'Forex, Synthétiques, Métaux';

  const rSigne = statsJournal.rTotal >= 0 ? `+${statsJournal.rTotal.toFixed(2)}` : statsJournal.rTotal.toFixed(2);
  const pnlEmoji = statsJournal.rTotal >= 0 ? '📈' : '📉';

  const texte = `☀️ <b>Briefing Matinal & Récapitulatif 5trade</b>\n`
    + `📅 <i>${dateStr} (${heureStr})</i>\n\n`
    + `💼 <b>Positions en cours</b> : <b>${openTrades.length}</b> ouverte(s)\n`
    + (openTrades.length ? openTrades.map(t => `   • <code>${escapeHtml(t.pair || t.symbol)}</code> (${escapeHtml(t.direction)}) — Entrée: ${escapeHtml(t.entry)} | SL: ${escapeHtml(t.sl)}`).join('\n') + '\n' : '   • Aucune position active — Disponibilité du capital non confirmée\n')
    + `\n📊 <b>Bilan du Journal Récent</b> :\n`
    + `   • Prises clôturées : <b>${escapeHtml(statsJournal.total)}</b> (✅ ${escapeHtml(statsJournal.gagnes)} W / ❌ ${escapeHtml(statsJournal.perdus)} L)\n`
    + `   • Performance nette cumulée : ${pnlEmoji} <b>${rSigne} R</b>\n\n`
    + `🛡️ <b>Gestion du Risque</b> :\n`
    + `   • Capital de référence : <b>$${escapeHtml(capital.toLocaleString('fr-FR'))}</b>\n`
    + `   • Risque max/trade : <b>${escapeHtml(risqueMax)}%</b> ($${((capital * risqueMax) / 100).toFixed(2)})\n`
    + `   • Filtres Sentinelle & RR ≥ 1.5 : <b>Actifs</b>\n\n`
    + `🎯 <b>Marchés Surveillés</b> : <code>${escapeHtml(marches)}</code>\n\n`
    + `<i>Tapez /help pour voir les 22 commandes Telegram. Modifications depuis le terminal authentifié.</i>`;

  const { MAIN_INLINE_KEYBOARD } = require('../delivery/telegram-commands');
  const inline_keyboard = MAIN_INLINE_KEYBOARD;

  return { texte, inline_keyboard };
}

module.exports.genererBriefingTelegram = genererBriefingTelegram;
module.exports.escapeHtml = escapeHtml;
