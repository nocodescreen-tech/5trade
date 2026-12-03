'use strict';
function create(db,getSession){
 async function me(req,res){
  const session=getSession(req);
  if(!session)return res.status(401).json({error:'Non authentifié'});
  const account=await db.getAccount();
  if(!account||account.username!==session.username||account.verified!==true)return res.status(401).json({error:'Compte introuvable ou non vérifié'});
  return res.json({success:true,user:{username:account.username,email:account.email,handle:account.handle}});
 }
 async function accountExists(req,res){return res.json({exists:!!(await db.getAccount())});}
 return {me,accountExists};
}
module.exports={create};
