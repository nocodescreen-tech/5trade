'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../server.js'), 'utf8').replace(/\r\n/g, '\n');
const providers = source.slice(source.indexOf('async function appelNvidia('), source.indexOf('// ─────────────────────────────────────────────────────────────\n// Sessions'));
const reply = (text, finish = 'stop') => ({choices:[{message:{content:text},finish_reason:finish}]});
function runWith({nvidia, gemini = null}) {
  const requested = [];
  const call = vm.runInNewContext(providers+'\nanalyserIA', {
    process:{env:{NVIDIA_API_KEY:'fixture', ...(gemini ? {GEMINI_API_KEY:'fixture'} : {})}},
    console:{warn(){},log(){}}, NVIDIA_URL:'https://nvidia.test', NVIDIA_MODELS:['first'],
    NVIDIA_BUDGET_TOTAL_MS:20000, AbortSignal, Couts:{enregistrer(){}},
    aiModelRegistry:{select:()=>[{id:'first'}],recordFailure(){},recordSuccess(){}},
    globalThis: {
      fetch: async () => {
        requested.push('gemini');
        return {ok:true,json:async()=>gemini};
      }
    },
    fetch: async (_url, req) => {
      requested.push(JSON.parse(req.body).max_tokens);
      const output = nvidia.shift();
      return {ok:true,text:async()=>JSON.stringify(output)};
    }
  });
  return {call,requested};
}
const geminiResult = (text, finishReason) => ({candidates:[{finishReason,content:{parts:[{text}]}}]});
const opts = {route:'chat',maxTokens:1800};
test('Pilote retries when NVIDIA returns a nonempty incomplete response; only returns the complete response', async () => {
  const f = runWith({nvidia:[reply('Phrase qui s’inter…','length'),reply('Voici la réponse complète.')]});
  assert.equal(await f.call([],opts),'Voici la réponse complète.');
  assert.deepEqual(f.requested,[3800,11400]);
});
test('Pilote falls back to a complete Gemini answer and refuses a truncated fallback', async () => {
  for (const reason of ['STOP','MAX_TOKENS']) {
    const f = runWith({nvidia:[reply('brouillon','length'),reply('encore coupé','length')],gemini:geminiResult('Réponse Gemini.',reason)});
    if (reason==='STOP') assert.equal(await f.call([],opts),'Réponse Gemini.');
    else await assert.rejects(f.call([],opts),e=>e.status===503&&e.code==='AI_CHAT_INCOMPLETE');
    assert.deepEqual(f.requested,[3800,11400,'gemini']);
  }
});
test('Pilote preserves assistant messages longer than 8000 characters after reload', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'pilote-historique-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const old = process.env.CHAT_HISTORIQUE_FICHIER;
  process.env.CHAT_HISTORIQUE_FICHIER=path.join(dir,'messages.json');
  const DB = require('../core/db');
  const client = DB.client;
  DB.client = () => null;
  try {
    const H = require('../chat-crud/historique');
    const full='A'.repeat(8500)+'\nDernière phrase complète.';
    assert.equal((await H.enregistrer({utilisateur:'fixture',role:'assistant',texte:full})).ok,true);
    assert.equal((await H.lister({utilisateur:'fixture'}))[0].texte,full);
    assert.equal((await H.enregistrer({utilisateur:'fixture',role:'assistant',texte:'a'.repeat(32001)})).ok,false);
    assert.equal((await H.lister({utilisateur:'fixture'})).length,1);
  } finally {
    DB.client = client;
    if (old===undefined) delete process.env.CHAT_HISTORIQUE_FICHIER;
    else process.env.CHAT_HISTORIQUE_FICHIER=old;
  }
});

test('Pilote returns an explicit interruption instead of silently cutting the user prompt or result', async () => {
  const src = fs.readFileSync(require.resolve('../chat-crud/index.js'), 'utf8');
  const code = src.slice(src.indexOf('async function repondreLibre('), src.indexOf('// Confirmations en attente'));
  const libre = vm.runInNewContext(code+'\nrepondreLibre',{
    PROMPT_SYSTEME:'fixture',
    require:()=>({lister:async()=>[]}),
    contexteTempsReel:async()=>''
  });
  const question = 'Préfixe'+'1'.repeat(5000)+'Une exigence importante à la fin.';
  const answer = await libre(question,{ia:async messages=>{
    assert.equal(messages.at(-1).content,question);
    throw Object.assign(Error('internal detail'),{code:'AI_CHAT_INCOMPLETE'});
  }});
  assert.match(answer.texte,/génération s’est interrompue/);
  assert.doesNotMatch(answer.texte,/internal detail/);
  assert.equal(answer.action,null);
});
