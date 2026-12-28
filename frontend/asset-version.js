'use strict';

const {createHash}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');

// The application scripts are first-party assets. Their URLs must change when
// their bytes change: a fresh HTML shell alone cannot invalidate cached JS.
function versionApplicationScripts(html,root){
 return html.replace(/(\bsrc=)(["'])(\/?(?:src|build)\/[^"'\s?#]+\.js)(?:\?[^"']*)?\2/g,
  (_,prefix,quote,asset)=>{
   const hash=createHash('sha256').update(readFileSync(join(root,asset.replace(/^\//,'')))).digest('hex').slice(0,20);
   return `${prefix}${quote}${asset}?v=${hash}${quote}`;
  });
}
module.exports={versionApplicationScripts};
