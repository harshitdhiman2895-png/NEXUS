"use strict";
// Deterministic, narrow permission scope. No AI-produced command can expand it.
function routineRequest(text,{wake=false}={}){
 if(typeof text!=='string'||text.length>100||/[\p{Cc}\p{Cf}]/u.test(text))return null
 let t=text.trim().toLowerCase().replace(/[.!?]$/,'').trim()
 if(wake){if(!/^nexus[, :]\s*/.test(t))return null;t=t.replace(/^nexus[, :]\s*/,'')}
 t=t.replace(/^please\s+/,'').replace(/\s+please$/,'')
 const launch=/^(?:open|launch|start) (calculator|notepad)$/.exec(t)
 if(launch)return {text:'Open '+launch[1],step:{action:'application.launch',value:launch[1]}}
 if(/^(?:check|show|report) (?:my )?(?:(?:pc|system|computer) )?(?:memory|ram|cpu|system status|status|uptime|system information)$/.test(t)||/^(?:check|show|report) (?:my )?(?:pc|computer|system)$/.test(t))return {text:'Check PC memory',step:{action:'system.summary',value:''}}
 return null
}
function permitsRoutine(text,plan){
 const expected=routineRequest(text)
 return !!expected&&plan?.status==='ready'&&Array.isArray(plan.steps)&&plan.steps.length===1&&plan.steps[0]?.action===expected.step.action&&plan.steps[0]?.value===expected.step.value
}
module.exports={routineRequest,permitsRoutine}
