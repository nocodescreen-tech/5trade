'use strict';

// Pure validation: never log credentials or require optional providers.
function inspect(env = process.env) {
  const errors = [], warnings = [];
  const present = k => typeof env[k] === 'string' && env[k].trim() !== '';
  function integer(k,min,max) {
    if (!present(k)) return;
    const v=Number(env[k]);
    if (!Number.isSafeInteger(v)||v<min||v>max) errors.push(k+' : entier attendu entre '+min+' et '+max);
  }
  integer('PORT',1,65535);
  if(present('TRUST_PROXY')&&!/^(?:[0-9]|10|loopback)$/.test(env.TRUST_PROXY.trim()))errors.push('TRUST_PROXY : utiliser loopback ou un nombre de sauts de 0 à 10');
  integer('DB_MAX',1,50);
  integer('OTP_TTL_MINUTES',1,1440);
  integer('OTP_MAX_ATTEMPTS',1,100);
  integer('NVIDIA_TIMEOUT_MS',1000,300000);
  integer('NVIDIA_BUDGET_TOTAL_MS',1000,600000);
  integer('BACKUP_GARDER',1,10000);
  if (present('BACKUP_INTERVALLE_H') && (!Number.isFinite(Number(env.BACKUP_INTERVALLE_H)) || Number(env.BACKUP_INTERVALLE_H)<1/60 || Number(env.BACKUP_INTERVALLE_H)>Math.floor(2147483647/3600000))) errors.push('BACKUP_INTERVALLE_H : intervalle invalide');
  if (env.NODE_ENV==='production'&&!present('DATABASE_URL')) errors.push('DATABASE_URL obligatoire en production');
  if (present('DATABASE_URL')) {
    try { const u=new URL(env.DATABASE_URL); if (!['postgres:','postgresql:'].includes(u.protocol)||!u.hostname||u.pathname.length<2) throw Error(); }
    catch { errors.push('DATABASE_URL : URL PostgreSQL invalide'); }
  }
  if(env.NODE_ENV==='production'&&!present('OWNER_EMAIL'))warnings.push('OWNER_EMAIL : première inscription désactivée tant que non configuré');
  if (!present('NVIDIA_API_KEY')) warnings.push('NVIDIA : non configuré');
  if (!(present('BREVO_API_KEY')||present('RESEND_API_KEY')||(present('SMTP_HOST')&&present('SMTP_USER')&&present('SMTP_PASS')))) warnings.push('E-mail : configuration à vérifier');
  if (present('DERIV_API_TOKEN')&&!present('DERIV_APP_ID')) warnings.push('Deriv : APP ID absent');
  if (env.NODE_ENV==='production'&&!present('DATA_DIR')) warnings.push('DATA_DIR : persistance du volume à vérifier');
  return {errors,warnings};
}
function validate(env=process.env) {
  const result=inspect(env);
  if(result.errors.length) throw new Error(result.errors.join(' ; '));
  return result;
}
module.exports={inspect,validate};
