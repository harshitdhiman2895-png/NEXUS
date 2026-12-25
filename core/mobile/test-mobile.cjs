'use strict'
const test=require('node:test'),a=require('node:assert/strict'),path=require('node:path'),{pathToFileURL}=require('node:url')
const pause=ms=>new Promise(r=>setTimeout(r,ms))
async function until(fn){for(let i=0;i<250;i++){if(fn())return;await pause(15)}throw Error('Timed out in mobile test')}
test('Pairing codes, direction, wrong account, fresh keys and tampering',async()=>{
 const {identity,token,channel}=await import('./wire.mjs')
 const pc=await identity(),phone=await identity(),id=token()
 const p=await channel(pc,phone.pub,'a',id,true),q=await channel(phone,pc.pub,'a',id,false)
 a.equal(p.code,q.code)
 const msg=await p.seal({text:'test'})
 await a.rejects(p.open(msg))
 await a.rejects((await channel(phone,pc.pub,'b',id,false)).open(msg))
 await a.rejects((await channel(phone,pc.pub,'a',token(),false)).open(msg))
 await a.rejects(q.open({...msg,box:(msg.box[0]==='A'?'B':'A')+msg.box.slice(1)}))
 a.deepEqual(await q.open(msg),{text:'test'})
 await a.rejects(q.open(msg))
})
test('Simulated desktop and phone with real crypto, approval, chat, progress, cancellation and revocation',async t=>{
 const {identity,channel,token}=await import('./wire.mjs')
 const {createTaskController}=require('../tasks/controller.cjs')
 const {planRequest,executePlan}=require('../tasks/planner.cjs')
 let account={uid:'owner',generation:2},receive,handle,quit,changed,approvals=[],denied=false,pairChoice=1,executions=0,waiting=false,historyEnabled=true,savedTurns=[],launched=[],results=[],pushes=[],holdResult=null,releaseResult=null,holdAck=false
 const ok=x=>x.uid===account.uid&&x.generation===account.generation
 const assertSession=x=>a.ok(ok(x))
 const tasks=createTaskController({assertSession,beginGuard:()=>({assertValid(){},finish(){}}),planRequest,executePlan,
 createRunner:cb=>({submit(action,input){executions++;launched.push([action,input]);cb({action,status:'running',progress:45});return {id:1}},
 async wait(){while(waiting)await pause(10);const [action,input]=launched.at(-1);return {status:'succeeded',action,result:action==='application.launch'?{app:input.app,launchRequested:true,windowConfirmed:true}:{memoryTotalMB:8000,memoryAvailableMB:2000,logicalProcessors:4}}},
 stop(){waiting=false}})})
 const replies=[],frame={url:pathToFileURL(path.resolve(__dirname,'../../app/renderer/index.html')).href}
 const win={isDestroyed:()=>false,webContents:{mainFrame:frame}},e={sender:win.webContents,senderFrame:frame}
 const mocks={
 electron:{app:{on:(_,f)=>quit=f},ipcMain:{handle:(_,f)=>handle=f},dialog:{showMessageBox:async(_,opts)=>{approvals.push(opts.message);return {response:denied?0:opts.buttons.length===3?pairChoice:1}}}},
 qrcode:{toDataURL:async x=>x},'firebase/firestore':{doc:(_, ...p)=>p.join('/'),deleteDoc:async()=>{},setDoc:async(ref,m)=>{if(ref.includes('mcresult_')){if(holdResult)await holdResult;results.push([ref,m])}else {replies.push(m);if(holdAck)await new Promise(()=>{})}},onSnapshot:(ref,fn)=>{a.match(ref,/users\/owner\/automations/);receive=fn;return ()=>{}}},
 'firebase/auth':{onAuthStateChanged:(_,fn)=>changed=fn},'../cloud/firebase':{},'../cloud/chats':{getEnabled:async()=>historyEnabled,append:async(...args)=>savedTurns.push(args)},'../auth/session':{ready:async()=>{}},
 '../cloud/sync':{captureSession:()=>account,isSessionValid:ok,assertSession},'./preview.json':{url:'https://test.web.app/'},'./call-push-runtime/node_modules/web-push':{generateVAPIDKeys:()=>({publicKey:'pub',privateKey:'priv'}),sendNotification:async(...args)=>pushes.push(args)}
 }
 const pushModule=require('./push.cjs');mocks['./push.cjs']={...pushModule,createPush:web=>pushModule.createPush(web,()=>mocks['./call-push-runtime/node_modules/web-push'])};
 const Mod=require('node:module'),orig=Mod._load
 try{Mod._load=function(name,...args){return Object.hasOwn(mocks,name)?mocks[name]:orig.call(this,name,...args)}
 require('./bridge.cjs').install(()=>win,tasks)}finally{Mod._load=orig}
 t.after(()=>quit())
 const old=global.fetch;global.fetch=async()=>Response.json({message:{content:'local answer'}});t.after(()=>global.fetch=old)
 a.equal((await handle({...e,senderFrame:{}},'pair')).phase,'error')
 const join=async()=>{
 const r=await handle(e,'pair'),[room,pub]=new URL(r.qr).hash.slice(1).split('.')
 const phone=await identity(),keys=await channel(phone,pub,'owner',room,false)
 const emit=async m=>{const data={...await keys.seal(m),pub:phone.pub};receive({exists:()=>true,data:()=>data})}
 await emit({kind:'hello',pub:phone.pub});await until(()=>replies.length)
 const paired=await keys.open(replies.shift());a.equal(paired.state,'paired');a.equal(paired.trustedRoutine,pairChoice===2);a.ok(approvals.at(-1).includes(keys.code))
 return {keys,emit}
 }
 const {keys,emit}=await join()
 const sub={endpoint:'https://fcm.googleapis.com/fcm/send/test',keys:{p256dh:Buffer.concat([Buffer.from([4]),Buffer.alloc(64)]).toString('base64url'),auth:Buffer.alloc(16).toString('base64url')}}
 async function next(){await until(()=>replies.length);return keys.open(replies.shift())}
 async function done(){let x;do{x=await next()}while(x.state==='running');await pause(20);return x}
 await emit({kind:'chat',id:token(),text:'Hi'});const chat=await done();a.equal(chat.text,'local answer');a.equal(chat.saved,'saved');a.equal(savedTurns.length,1);a.equal(savedTurns[0][0].uid,'owner');a.match(savedTurns[0][1],/^nexus-/)
 historyEnabled=false;await emit({kind:'chat',id:token(),text:'Off'});a.equal((await done()).saved,'disabled');a.equal(savedTurns.length,1)
 historyEnabled=true;await emit({kind:'new-chat',id:token(),text:'New chat'});a.match((await done()).text,/New conversation/);
 await emit({kind:'chat',id:token(),text:'Hi again'});a.equal((await done()).saved,'saved');a.notEqual(savedTurns[1][1],savedTurns[0][1]);
 a.equal(results.length,0);await emit({kind:'notify-on',id:token(),subscription:sub});a.equal((await next()).push,true);
 denied=true;await emit({kind:'chat',id:token(),text:'Check PC memory'})
 a.match((await done()).text,/Declined/);a.equal(executions,0)
 denied=false;holdResult=new Promise(r=>releaseResult=r);await emit({kind:'task',id:token(),text:'Check PC memory'})
 a.match((await done()).text,/2000 MB/);a.equal(executions,1);a.equal(results.length,1);releaseResult();holdResult=null;await until(()=>results.length===2);a.equal(pushes.length,2);a.match(results[1][0],/^users\/owner\/automations\/mcresult_/);a.match(results[1][1].text,/2000 MB/);a.deepEqual(Object.keys(JSON.parse(pushes[1][1])),['id'])
 waiting=true;const id=token();await emit({kind:'task',id,text:'Check PC memory'})
 await until(()=>executions===2);await emit({kind:'cancel',id});a.match((await done()).text,/cancel/i)
 a.equal(results.length,3);const count=pushes.length;await handle(e,'revoke');await emit({kind:'task',text:'Check PC memory',id:token()});await pause(40);a.equal(executions,2);a.equal(pushes.length,count)
 pairChoice=2;const second=await join()
 a.equal((await handle(e,'status')).trustedRoutine,true)
 async function secondDone(){let x;do{await until(()=>replies.length);x=await second.keys.open(replies.shift())}while(x.state==='running');await pause(20);return x}
 const before=approvals.length;holdAck=true
 await second.emit({kind:'chat',id:token(),text:'Open notepad'});const routed=await secondDone();a.equal(routed.kind,'task');a.match(routed.text,/Notepad is open/);a.deepEqual(launched.at(-1),['application.launch',{app:'notepad'}]);a.equal(approvals.length,before);a.equal(executions,3)
 holdAck=false;denied=true;await second.emit({kind:'chat',id:token(),text:'Open File Explorer'})
 a.match((await secondDone()).text,/Declined/);a.equal(approvals.length,before+1);a.equal(executions,3)
 denied=false;await second.emit({kind:'chat',id:token(),text:'Open Calculator and open Notepad'})
 a.match((await secondDone()).text,/completed/);a.equal(approvals.length,before+2);a.equal(executions,5)
 await second.emit({kind:'chat',id:token(),text:'How do I open Notepad?'});a.equal((await secondDone()).kind,'chat');a.equal(executions,5)
 account={uid:'someone',generation:4};changed();a.equal((await handle(e,'status')).phase,'idle')
 await second.emit({kind:'task',id:token(),text:'Open Notepad'});await pause(40);a.equal(executions,5);a.equal(pushes.length,count)
})
