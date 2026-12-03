'use strict';
function create(service){
 const handle=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){const status=e.public===true?e.status:503;res.status(status).json({success:false,error:e.public===true?e.message:'Journal indisponible'});}};
 return {
  list:handle(async(req,res)=>res.json({success:true,...await service.stats()})),
  stats:handle(async(req,res)=>res.json({success:true,stats:(await service.stats()).stats})),
  open:handle(async(req,res)=>res.json({success:true,...await service.open(req.body)})),
  update:handle(async(req,res)=>res.json({success:true,trade:await service.update(req.params.id,req.body)})),
  remove:handle(async(req,res)=>{await service.remove(req.params.id);res.json({success:true});})
 };
}
module.exports={create};
