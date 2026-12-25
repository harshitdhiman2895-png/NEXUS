const c=globalThis.crypto, s=c.subtle, enc=new TextEncoder()
const bytes=n=>c.getRandomValues(new Uint8Array(n))
export function encode(a){return btoa(Array.from(new Uint8Array(a),i=>String.fromCharCode(i)).join('')).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')}
function decode(t){if(typeof t!=='string'||!/^[-_\w]+$/.test(t)||t.length>60000)throw Error('Invalid data')
return Uint8Array.from(atob(t.replaceAll('-','+').replaceAll('_','/')),i=>i.charCodeAt(0))}
export const token=()=>encode(bytes(20))
export async function identity(){
 const k=await s.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveBits'])
 return {privateKey:k.privateKey,pub:encode(await s.exportKey('raw',k.publicKey))}
}
export async function channel(me,peer,uid,id,pc){
 if(peer?.length!==87||!uid||!/^[-\w]{27}$/.test(id))throw Error('Bad pair')
 const pub=await s.importKey('raw',decode(peer),{name:'ECDH',namedCurve:'P-256'},false,[])
 const shared=await s.deriveBits({name:'ECDH',public:pub},me.privateKey,256)
 const root=await s.importKey('raw',shared,'HKDF',false,['deriveBits'])
 const salt=enc.encode(JSON.stringify(['nexus1',uid,id,...(pc?[me.pub,peer]:[peer,me.pub])]))
 const derive=label=>s.deriveBits({name:'HKDF',hash:'SHA-256',salt,info:enc.encode(label)},root,256)
 const code=String(new DataView(await derive('verify')).getUint32(0)%1000000).padStart(6,'0')
 const key=async name=>s.importKey('raw',await derive(name),'AES-GCM',false,['encrypt','decrypt'])
 const out=await key(pc?'reply':'request'),input=await key(pc?'request':'reply')
 let sent=0,received=0
 return {code,async seal(body){
 const iv=bytes(12),n=++sent
 const data=enc.encode(JSON.stringify({n,time:Date.now(),body}))
 if(data.length>42000)throw Error('Message too long')
 return {iv:encode(iv),box:encode(await s.encrypt({name:'AES-GCM',iv},out,data))}
 },async open(packet){
 if(packet?.iv?.length!==16)throw Error('Missing nonce')
 const data=await s.decrypt({name:'AES-GCM',iv:decode(packet.iv)},input,decode(packet.box))
 const {n,time,body}=JSON.parse(new TextDecoder().decode(data))
 if(!Number.isSafeInteger(n)||n<=received||!Number.isSafeInteger(time)||Math.abs(Date.now()-time)>120000)throw Error('Expired or repeated')
 received=n
 return body
 }}
}
