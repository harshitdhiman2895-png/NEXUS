export const resultPattern=/^mcresult_\d{13}_[a-f0-9]{32}$/
export function makeResults({db,api,verify}){
 const valid=d=>d&&d.type==='mobile-task-result'&&Number.isSafeInteger(d.createdAt)&&typeof d.text==='string'&&d.text.length<=6000
 const data=s=>{const d=s.data();return resultPattern.test(s.id)&&valid(d)?{id:s.id,text:d.text,createdAt:d.createdAt}:null}
 const col=a=>api.collection(db,'users',a.uid,'automations')
 const ref=(a,id)=>api.doc(db,'users',a.uid,'automations',id)
 return {
 async list(a){verify(a);const r=await api.getDocsFromServer(api.query(col(a),api.orderBy(api.documentId(),'desc'),api.startAt('mcresult_\uf8ff'),api.endAt('mcresult_'),api.limit(30)));verify(a);return r.docs.map(data).filter(Boolean)},
 async get(a,id){verify(a);if(!resultPattern.test(id))return null;const r=await api.getDocFromServer(ref(a,id));verify(a);return r.exists()?data(r):null},
 async remove(a,id){verify(a);if(!resultPattern.test(id))throw Error('Invalid result');await api.deleteDoc(ref(a,id));verify(a)}
 }
}
