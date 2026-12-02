'use strict';
function validateUsername(u) {
  if (typeof u !== 'string' || !/^[A-Za-z0-9_.-]{3,32}$/.test(u) || ['__proto__','constructor','prototype'].includes(u.toLowerCase())) {
    return "Nom d'utilisateur invalide (3-32 caractères : lettres, chiffres, . _ -)";
  }
  return null;
}
function validateEmail(e) {
  if (!e) return null; // email optionnel -> celui du propriétaire
  if (typeof e !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) return 'Adresse email invalide';
  if (e.length > 254) return 'Adresse email trop longue';
  return null;
}
function passwordIssues(p) {
  const out = [];
  if (typeof p !== 'string' || p.length > 1024) return ['un mot de passe valide (1024 caractères maximum)'];
  if (!p || p.length < 8) out.push('au moins 8 caractères');
  if (!/[A-Z]/.test(p || '')) out.push('une majuscule');
  if (!/[a-z]/.test(p || '')) out.push('une minuscule');
  if (!/[0-9]/.test(p || '')) out.push('un chiffre');
  return out;
}


function validateObject(req,res,next){if(req.body!=null&&(typeof req.body!=='object'||Array.isArray(req.body)))return res.status(400).json({success:false,error:'Corps de requête invalide'});next();}
module.exports={validateUsername,validateEmail,passwordIssues,validateObject};
