'use strict'
const {test}=require('node:test'),a=require('node:assert/strict')
const {routineRequest,permitsRoutine}=require('./routine.cjs')
test('only explicit single-action known routine commands match',()=>{
 a.equal(routineRequest('Nexus, open Calculator.',{wake:true}).step.value,'calculator')
 a.equal(routineRequest('Nexus, check PC memory',{wake:true}).step.action,'system.summary')
 for(const t of ['open calculator','Nexus, download games','Nexus, open calculator then open terminal','Nexus, open File Explorer','Nexus, open calculator & whoami','Nexus, open notepad.exe','Nexus, run Powershell','Nexus, what is Calculator?'])a.equal(routineRequest(t,{wake:true}),null,t)
})
test('automatic approval requires exact validated plan, never voice or remote permission fields',()=>{
 const text='Open calculator',good={status:'ready',steps:[{action:'application.launch',value:'calculator'}]}
 a.equal(permitsRoutine(text,good),true)
 a.equal(permitsRoutine(text,{status:'ready',steps:[...good.steps,{action:'system.summary',value:''}]}),false)
 a.equal(permitsRoutine('Open File Explorer',{status:'ready',steps:[{action:'application.launch',value:'explorer'}]}),false)
 a.equal(permitsRoutine('Open calculator and open Notepad',good),false)
 a.equal(permitsRoutine(text,{status:'ready',steps:[{action:'application.launch',value:'explorer'}]}),false)
})
test('phone and desktop grammar agree on supported voice commands',async()=>{
 const web=await import('../../app/mobile/connect/routine.mjs').catch(()=>import('./routine.mjs'))
 for(const t of ['Nexus, open Notepad','Nexus, check my ram','Nexus, open explorer','Nexus, open Calculator and close it'])a.deepEqual(web.routineRequest(t,{wake:true}),routineRequest(t,{wake:true}))
})
