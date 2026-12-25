'use strict'
const test=require('node:test'),a=require('node:assert/strict')
const {subscription,createPush,resultId,idPattern}=require('./push.cjs')
const sub={endpoint:'https://fcm.googleapis.com/fcm/send/example',keys:{p256dh:Buffer.concat([Buffer.from([4]),Buffer.alloc(64)]).toString('base64url'),auth:Buffer.alloc(16).toString('base64url')}}
test('Push scope rejects private addresses, lookalike hosts, credentials and invalid keys',()=>{
 a.deepEqual(subscription(sub),sub);a.equal(subscription(null),null)
 for(const endpoint of ['https://127.0.0.1/x','http://fcm.googleapis.com/x','https://fcm.googleapis.com.evil.example/x','https://evil@fcm.googleapis.com/x','https://fcm.googleapis.com:444/x','https://fcm.googleapis.com/x#secret'])a.throws(()=>subscription({...sub,endpoint}))
 a.throws(()=>subscription({...sub,keys:{}}))
})
test('Push sends identifiers only, generic payload, finite TTL and per-process keys',async()=>{
 const calls=[];const mock={generateVAPIDKeys:()=>({publicKey:'pub',privateKey:'private'}),sendNotification:async(...args)=>calls.push(args)}
 const p=createPush('https://test.web.app',()=>mock);a.equal(p.publicKey(),'pub')
 const id=resultId();a.ok(idPattern.test(id));a.equal(await p.notify(sub,id),true);a.deepEqual(JSON.parse(calls[0][1]),{id});a.equal(calls[0][2].vapidDetails.subject,'https://test.web.app');a.equal(calls[0][2].timeout,10000);a.equal(await p.notify(sub,'evil'),false);a.equal(calls.length,1)
 a.equal(createPush('https://test.web.app',()=>{throw Error()}).publicKey(),null)
})
