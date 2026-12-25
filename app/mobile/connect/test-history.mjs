import {test} from 'node:test'
import a from 'node:assert/strict'
import {makeHistory} from './history.mjs'
const id='nexus-12345678-1234-1234-1234-123456789abc',d=(id,data)=>({id,data:()=>data,exists:()=>true})
function fixture(){
 let current={uid:'owner'},calls=[],records=[],meta=d(id,{nextSequence:3}),before=null
 const api={
  collection:(base,...p)=>[...base,...p],doc:(base,...p)=>[...base,...p],query:(...x)=>x,
  orderBy:(...x)=>x,startAfter:x=>({after:x}),limit:x=>({limit:x}),
  getDocsFromServer:async q=>{calls.push(q);before?.();return {docs:records}},
  getDocFromServer:async q=>{calls.push(q);return meta}
 }
 const reader=makeHistory({db:['db'],api,assertAccount:x=>a.equal(x,current),pageSize:2,turnSize:2})
 return {reader,calls,get account(){return current},records:x=>records=x,change:()=>{current={uid:'other'}},meta:x=>meta=x,before:fn=>before=fn}
}
test('account-scoped list, deleted exclusion, stable next-page cursor',async()=>{
 const f=fixture(),one=d(id,{title:'Hello',updatedAt:{toMillis:()=>9}}),two=d('nexus-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',{deleted:true})
 f.records([one,two]);const r=await f.reader.list(f.account)
 a.deepEqual(r.items,[{id,title:'Hello',updatedAt:9}]);a.equal(r.more,true)
 a.deepEqual(f.calls[0][0],['db','users','owner','chats'])
 await f.reader.list(f.account,r.cursor);a.equal(f.calls[1][2].after,two)
})
test('loads turns in sequence order and rejects changed accounts',async()=>{
 const f=fixture()
 f.records([d('2',{sequence:2,user:'U2',assistant:'A2'}),d('1',{sequence:1,user:'U1',assistant:'A1'})])
 const r=await f.reader.load(f.account,id);a.deepEqual(r.messages.map(x=>x.content),['U1','A1','U2','A2'])
 a.deepEqual(f.calls[1][0],['db','users','owner','chats',id,'turns'])
 const acc=f.account;f.before(()=>f.change());await a.rejects(f.reader.load(acc,id))
})
test('deleted chats and malformed conversation paths cannot be loaded',async()=>{
 const f=fixture();f.meta(d(id,{deleted:true}));await a.rejects(f.reader.load(f.account,id))
 await a.rejects(f.reader.load(f.account,'../../other'))
})
