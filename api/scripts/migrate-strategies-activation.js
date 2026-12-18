#!/usr/bin/env node
'use strict';
/**
 * One-shot idempotent migration to unblock existing strategies stuck with
 * actif: false, knowledgeReview.statut: 'a_verifier', seuilRegles > regles.length,
 * or un-normalized structured.marchesDeclares.
 *
 * Usage:
 *   node api/scripts/migrate-strategies-activation.js --dry-run   (default)
 *   node api/scripts/migrate-strategies-activation.js --apply
 */

const fs = require('node:fs');
const path = require('node:path');
const DB = require('../core/db');
const Signals = require('../engine/signals');
const { bilanExecutabilite, normaliserMarchesDeclares } = require('../core/knowledge-description');
const { DATA_DIR } = require('../core/dossiers');

async function main() {
  const apply = process.argv.includes('--apply');
  await DB.init();
  const strategies = await DB.listStrategies();

  const plan = [];
  const blocked = [];

  for (const doc of (strategies || [])) {
    if (!doc || (doc.type && doc.type !== 'strategy')) continue;
    const needsCheck = doc.source === 'decrite' || doc.knowledgeReview?.statut === 'a_verifier' || doc.actif === false;
    if (!needsCheck) continue;

    const candidat = { ...doc };
    if (!candidat.supportedMarkets?.length && !candidat.marches?.length) {
      const m = normaliserMarchesDeclares(candidat.structured?.marchesDeclares);
      candidat.supportedMarkets = m;
      candidat.marches = m;
    }
    if (candidat.moteur?.regles?.length && candidat.moteur.seuilRegles > candidat.moteur.regles.length) {
      candidat.moteur = { ...candidat.moteur, seuilRegles: candidat.moteur.regles.length };
    }

    const review = doc.sourceAnalysis
      ? bilanExecutabilite(doc.sourceAnalysis, candidat.moteur || {})
      : { statut: 'valide', blocages: [] };

    const check = Signals.profilDepuisStrategie(candidat, { ignorerReview: true, ignorerActif: true });

    if (review.statut === 'valide' && check.executable === true) {
      candidat.knowledgeReview = {
        ...(doc.knowledgeReview || {}),
        statut: 'valide',
        blocages: [],
        migratedAt: new Date().toISOString()
      };
      candidat.actif = true;
      candidat.updatedAt = new Date().toISOString();
      plan.push({ before: doc, after: candidat });
    } else {
      blocked.push({
        id: doc.id,
        title: doc.title,
        reasons: [...(review.blocages || []), ...(check.erreurs || [])]
      });
    }
  }

  console.log(`[migrate-strategies] Mode: ${apply ? 'APPLY' : 'DRY-RUN'}`);
  console.log(`[migrate-strategies] Eligible for activation: ${plan.length}`);
  for (const p of plan) console.log(`  + ${p.after.id} (${p.after.title}) -> actif=true, markets=${JSON.stringify(p.after.supportedMarkets)}`);
  console.log(`[migrate-strategies] Kept blocked (technical gaps): ${blocked.length}`);
  for (const b of blocked) console.log(`  - ${b.id} (${b.title}): ${b.reasons.join(' ; ')}`);

  if (apply && plan.length > 0) {
    const backupFile = path.join(DATA_DIR, `strategies-backup-${Date.now()}.json`);
    fs.mkdirSync(path.dirname(backupFile), { recursive: true });
    fs.writeFileSync(backupFile, JSON.stringify(strategies, null, 2), 'utf8');
    console.log(`[migrate-strategies] Backup written: ${backupFile}`);

    for (const item of plan) {
      await DB.replaceStrategyRecord(item.after, item.before);
    }
    console.log(`[migrate-strategies] Applied ${plan.length} strategy update(s).`);
  }
}

if (require.main === module) {
  main().then(() => process.exit(0)).catch((e) => {
    console.error('[migrate-strategies] Error:', e);
    process.exit(1);
  });
}

module.exports = { main };
