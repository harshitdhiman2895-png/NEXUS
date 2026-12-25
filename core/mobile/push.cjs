'use strict'
const crypto=require('node:crypto')
const idPattern=/^mcresult_\d{13}_[a-f0-9]{32}$/
function subscription(value){
 if(value===null)return null
 if(!value||typeof value.endpoint!=='string'||value.endpoint.length>2048)throw Error('Invalid push endpoint')
 const u=new URL(value.endpoint)
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||!['web.push.apple.com','fcm.googleapis.com','updates.push.services.mozilla.com'].includes(u.hostname))throw Error('Unsupported push service')
 const {p256dh,auth}=value.keys||{}
 if(typeof p256dh!=='string'||typeof auth!=='string'||!/^[-_a-zA-Z0-9]{87}$/.test(p256dh)||!/^[-_a-zA-Z0-9]{22}$/.test(auth))throw Error('Invalid push keys')
 if(Buffer.from(p256dh,'base64url')[0]!==4)throw Error('Invalid encryption key')
 return {endpoint:u.href,keys:{p256dh,auth}}
}
function createPush(web,load=()=>require('./call-push-runtime/node_modules/web-push')){
 let provider,keys
 function publicKey(){try{provider||=load();keys||=provider.generateVAPIDKeys();return keys.publicKey}catch{return null}}
 async function notify(sub,id){
  if(!idPattern.test(id)||!sub||!publicKey())return false
  try{await provider.sendNotification(subscription(sub),JSON.stringify({id}),{
  vapidDetails:{subject:new URL(web).origin,publicKey:keys.publicKey,privateKey:keys.privateKey},TTL:3600,timeout:10000,urgency:'normal'});return true}catch{return false}
 }
 return {publicKey,notify}
}
function resultId(){return 'mcresult_'+Date.now()+'_'+crypto.randomBytes(16).toString('hex')}
module.exports={subscription,createPush,resultId,idPattern}
