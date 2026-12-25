'use strict'
// Route only direct, fully supported requests. Classification never executes a tool.
const {routineRequest}=require('./routine.cjs');
const {planRequest}=require('../tasks/planner.cjs');
async function routeChat(input,signal){
 if(typeof input!=='string'||input.length>600||/[\p{Cc}\p{Cf}]/u.test(input))return null;
 const text=input.trim().replace(/^nexus(?:\s*[, :]\s*|\s+)/i,'').trim();
 // Questions, quoted text, and incomplete commands stay in conversation.
 if(!text||text.endsWith('?'))return null;
 const routine=routineRequest(text);
 if(routine)return routine.text;
 try{
  // No planning provider is supplied. Only the existing deterministic desktop parser
  // can return a ready plan here. Research stays under the explicit PC task control.
  const plan=await planRequest(text,{signal});
  return plan.status==='ready'?text:null;
 }catch(err){if(signal.aborted)throw err;return null}
}
module.exports={routeChat};
