'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Parseur = require('../chat-crud/parseur');
const Routeur = require('../chat-crud/routeur');
const Validateur = require('../chat-crud/validateur');
const Strategies = require('../chat-crud/commandes/strategies');

test('parseur & routeur reconnaissent création, modification, suppression et backtest QuantLab de stratégie', async () => {
  const pCreate = Parseur.parser('je veux que tu ajoutes une stratégie Supply and Demand sur R_75 5m');
  assert.equal(pCreate.verbe, 'CRÉE');
  assert.equal(Routeur.router(pCreate).domaine, 'strategies');

  const pBacktest = Parseur.parser('backteste Supply and Demand sur R_75 5m');
  assert.equal(pBacktest.verbe, 'BACKTESTE');
  assert.equal(Routeur.router(pBacktest).domaine, 'strategies');
  assert.equal((await Validateur.evaluer(pBacktest)).confirmation_requise, false);

  const pEdit = Parseur.parser('modifie la stratégie Supply and Demand sur R_75 15m');
  assert.equal(pEdit.verbe, 'MODIFIE');
  assert.equal(Routeur.router(pEdit).domaine, 'strategies');
});

test('Strategies.creer construit une fiche complète, sans blocage et admissible dans QuantLab', async () => {
  const DB = require('../core/db');
  const origSave = DB.saveStrategyRecord;
  const origList = DB.listStrategies;
  const origRemove = DB.removeStrategyRecord;
  const saved = [];
  DB.saveStrategyRecord = async (doc) => {
    const idx = saved.findIndex((s) => s.id === doc.id);
    if (idx >= 0) saved[idx] = doc;
    else saved.push(doc);
    return doc;
  };
  DB.listStrategies = async () => saved;
  DB.removeStrategyRecord = async (id) => {
    const idx = saved.findIndex((s) => s.id === id);
    if (idx >= 0) saved.splice(idx, 1);
    return true;
  };
  try {
    const created = await Strategies.creer('Supply and Demand MTF sur R_75 5m');
    assert.equal(created.ok, true);
    assert.equal(created.quantLabEligible, true);
    assert.ok(created.requiredUnits.includes('5m'));
    assert.equal(saved.length, 1);
    assert.equal(saved[0].knowledgeReview?.statut, 'valide');

    const bt = await Strategies.backtester(created.titre + ' sur R_75 5m');
    assert.equal(bt.ok, true);
    assert.equal(bt.quantLabEligible, true);

    const mod = await Strategies.modifier(created.id + ' sur R_75 15m');
    assert.equal(mod.ok, true);
    assert.equal(mod.quantLabEligible, true);

    const del = await Strategies.supprimer(created.id, { confirmed: true });
    assert.equal(del.ok, true);
    assert.equal(del.supprimee, true);
    assert.equal(saved.length, 0);
  } finally {
    DB.saveStrategyRecord = origSave;
    DB.listStrategies = origList;
    DB.removeStrategyRecord = origRemove;
  }
});
