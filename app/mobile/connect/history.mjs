// Reads use the same account-scoped collection and turn format as desktop NEXUS.
export function makeHistory({db,api,assertAccount,pageSize=20,turnSize=12}){
 const {collection,doc,query,orderBy,startAfter,limit,getDocsFromServer,getDocFromServer}=api
 const idOk=id=>typeof id==='string'&&/^nexus-[a-f0-9-]{36}$/i.test(id)
 const root=account=>collection(db,'users',account.uid,'chats')
 async function list(account,cursor=null){
  assertAccount(account)
  const q=query(root(account),orderBy('updatedAt','desc'),...(cursor?[startAfter(cursor)]:[]),limit(pageSize))
  const snap=await getDocsFromServer(q);assertAccount(account)
  return {items:snap.docs.filter(d=>idOk(d.id)&&d.data().deleted!==true).map(d=>{
   const x=d.data();return {id:d.id,title:typeof x.title==='string'&&x.title.trim()?x.title.slice(0,80):'Conversation',updatedAt:x.updatedAt?.toMillis?.()||0}
  }),cursor:snap.docs.at(-1)||null,more:snap.docs.length===pageSize}
 }
 async function load(account,id,cursor=null){
  assertAccount(account);if(!idOk(id))throw Error('Invalid chat')
  const ref=doc(root(account),id)
  const meta=await getDocFromServer(ref);assertAccount(account)
  if(!meta.exists()||meta.data().deleted===true)throw Error('Chat unavailable')
  const version=meta.data().nextSequence
  const snap=await getDocsFromServer(query(collection(ref,'turns'),orderBy('sequence','desc'),...(cursor?[startAfter(cursor)]:[]),limit(turnSize)))
  assertAccount(account)
  const latest=await getDocFromServer(ref);assertAccount(account)
  if(!latest.exists()||latest.data().deleted===true||latest.data().nextSequence!==version)throw Error('Chat changed; reopen')
  const turns=snap.docs.map(d=>d.data()).filter(d=>Number.isSafeInteger(d.sequence)&&typeof d.user==='string'&&typeof d.assistant==='string').sort((a,b)=>a.sequence-b.sequence)
  return {messages:turns.flatMap(d=>[{role:'user',content:d.user},{role:'assistant',content:d.assistant}]),cursor:snap.docs.at(-1)||null,more:snap.docs.length===turnSize}
 }
 return {list,load}
}
