'use strict';
function create(db){
 async function list(){const rows=await db.listStrategies();return (rows||[]).slice().sort((a,b)=>new Date(b.createdAt||b.uploadDate||0)-new Date(a.createdAt||a.uploadDate||0));}
 return {list};
}
module.exports={create};
