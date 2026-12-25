import test from 'node:test'
import a from 'node:assert/strict'
import {makeResults} from './results.mjs'
test('Result listing, direct lookup, delete and stale account guard',async()=>{
 const id='mcresult_1234567890123_'+'a'.repeat(32),owner={uid:'a'},other={uid:'b'}
 let current=owner,deleted,paths=[]
 const snap={id,exists:()=>true,data:()=>({type:'mobile-task-result',createdAt:1,text:'done'})}
 const path=(...args)=>{paths.push(args);return args}
 const reader=makeResults({db:'db',verify:account=>{if(account!==current)throw Error('Account changed')},api:{doc:path,collection:path,query:(...x)=>x,orderBy:(...x)=>x,documentId:()=>'',startAt:x=>x,endAt:x=>x,limit:x=>x,getDocsFromServer:async()=>({docs:[snap,{...snap,id:'mc1_invalid'}]}),getDocFromServer:async()=>snap,deleteDoc:async p=>deleted=p}})
 a.equal((await reader.list(owner)).length,1);a.equal((await reader.get(owner,id)).text,'done')
 a.equal(await reader.get(owner,'bad'),null);await reader.remove(owner,id);a.deepEqual(deleted,['db','users','a','automations',id])
 current=other;await a.rejects(()=>reader.list(owner));await a.rejects(()=>reader.remove(owner,id))
 a.ok(paths.every(p=>p[2]==='a'))
})
