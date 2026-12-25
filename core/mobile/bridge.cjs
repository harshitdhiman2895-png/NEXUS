"use strict";
const crypto=require('node:crypto'), {permitsRoutine}=require('./routine.cjs');
const {subscription,createPush,resultId}=require('./push.cjs');
const {routeChat}=require('./route.cjs');
const {app,dialog,ipcMain}=require('electron'), QR=require('qrcode');
const {doc,setDoc,deleteDoc,onSnapshot}=require('firebase/firestore');
const {onAuthStateChanged}=require('firebase/auth');
const {db,auth}=require('../cloud/firebase'),sync=require('../cloud/sync'),session=require('../auth/session');
const {pathToFileURL}=require('node:url'),path=require('node:path');
const web=require('./preview.json').url;
const page=pathToFileURL(path.resolve(__dirname,'../../app/renderer/index.html')).href;
const chats=require('../cloud/chats');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const active=new Set(['planning','awaiting_approval','confirming','running','cancelling']);
function resultText(st){
 const items=st.result?.results||[];
 if(st.state==='completed'&&items.length===1&&items[0].status==='succeeded'&&items[0].result?.launchRequested){
  const d=items[0].result,label=({calculator:'Calculator',notepad:'Notepad',explorer:'File Explorer'})[d.app]||'The application';
  return d.windowConfirmed===true?label+' is open.':'Windows accepted the launch request for '+label+'. I could not verify the window.';
 }
 let lines=[st.state,st.notice];
 for(const j of st.result?.results||[]){
 const d=j.result||{};
 lines.push(j.action+' · '+j.status);
 if(d.memoryTotalMB)lines.push(d.memoryAvailableMB+' MB available of '+d.memoryTotalMB+' MB · '+d.logicalProcessors+' processors');
 if(d.launchRequested){const label=({calculator:'Calculator',notepad:'Notepad',explorer:'File Explorer'})[d.app]||'the application';lines.push(d.windowConfirmed===true?label+' is open.':'Windows accepted the launch request for '+label+'. The window could not be confirmed.');}
 if(d.file)lines.push(d.file+' · '+(d.syntaxValid?'Syntax valid':'Check failed'));
 if(d.evidence)for(const e of d.evidence.slice(0,6))lines.push([e.title,e.excerpt||e.note,e.url].join('\n'));
 }
 return lines.filter(Boolean).join('\n').slice(0,6000);
}
function install(getWindow,tasks){
 let link=null,opening=false,notice='Disconnected';
 const push=createPush(web);
 console.log('[NEXUS MOBILE 3.4] Call bridge ready.');
 const valid=l=>!!l&&link===l&&sync.isSessionValid(l.account)&&Date.now()<l.until;
 function stop(reason){
 const l=link;link=null;notice=reason;
 if(!l)return;
 l.alerts=null;clearInterval(l.timer);l.off?.();l.job?.abort();
 if(l.task)try{tasks.cancel(l.account,l.task)}catch{}
 // Discard session keys locally even when cleanup cannot reach Firestore.
 if(sync.isSessionValid(l.account))Promise.allSettled([deleteDoc(l.rx),deleteDoc(l.tx)]);
 }
 function send(l,body){
 l.writes=l.writes.then(async()=>{
 if(!valid(l))return;
 const msg=await l.keys.seal(body);
 if(valid(l)){
 // Initiate encrypted writes in order, but never gate terminal delivery
 // or release of the job on the server ACK for a progress write.
 const ack=setDoc(l.tx,msg);
 Promise.resolve(ack).catch(()=>{if(valid(l))stop('Connection lost. Pair again.')});
 }
 }).catch(()=>{if(link===l)stop('Connection lost. Pair again.')});
 return l.writes;
 }
 async function approve(l,question,detail){
 const w=getWindow();if(!valid(l)||!w||w.isDestroyed())return false;
 const r=await dialog.showMessageBox(w,{type:'question',title:'NEXUS Mobile',message:question,detail,
 buttons:['Decline','Approve'],defaultId:0,cancelId:0,noLink:true});
 return valid(l)&&!w.isDestroyed()&&r.response===1;
 }
 // Pairing is the only place a trusted routine scope can be granted.
 async function approvePair(l){
  const w=getWindow();if(!valid(l)||!w||w.isDestroyed())return false;
  const r=await dialog.showMessageBox(w,{type:'question',title:'NEXUS Mobile',message:'Does your phone show '+l.keys.code+'?',
   detail:'Check the number. Approve routine actions to allow system summaries, Calculator and Notepad without further prompts for this pairing only. All other supported tasks will still require PC approval.',
   buttons:['Decline','Pair with task review','Pair and allow routine actions'],defaultId:0,cancelId:0,noLink:true});
  if(!valid(l)||w.isDestroyed()||![1,2].includes(r.response))return false;
  l.trustedRoutine=r.response===2;return true;
 }
 async function saveChat(l,user,assistant){
  try{
   if(!valid(l)||l.job.signal.aborted)return 'unavailable';
   if(!await chats.getEnabled(l.account)){l.chatId=null;l.sequence=1;return 'disabled'}
   if(!valid(l)||l.job.signal.aborted)return 'unavailable';
   if(!l.chatId){l.chatId='nexus-'+crypto.randomUUID();l.sequence=1}
   await chats.append(l.account,l.chatId,l.sequence,user,assistant);
   if(!valid(l))return 'unavailable';
   l.sequence++;return 'saved'
  }catch{l.chatId=null;l.sequence=1;return 'unavailable'}
 }
 async function completion(l,text){
 if(!valid(l)||!l.alerts)return null;
 const alerts=l.alerts,id=resultId();
 try{
  await setDoc(doc(db,'users',l.account.uid,'automations',id),{type:'mobile-task-result',createdAt:Date.now(),text:String(text).slice(0,6000)});
  if(!valid(l)||l.alerts!==alerts)return null;
  if(alerts.subscription)void push.notify(alerts.subscription,id);
  return id;
 }catch{return null}
 }
 async function work(l,m){
 const {id}=m;let {kind,text}=m;
 const reply=(state,body,extra={})=>{
  if(!valid(l))return Promise.resolve();
  if(state==='done'||state==='error')console.log('[NEXUS MOBILE 3.4] Terminal result queued:',kind,state);
  return send(l,{id,state,text:body,kind,...extra});
 };
 try{
 if(kind==='chat'){
  const direct=await routeChat(text,l.job.signal);
  if(!valid(l))return;if(l.job.signal.aborted)throw Error();
  if(direct){kind='task';text=direct}
 }
 if(kind==='new-chat'){
 l.history=[];l.chatId=null;l.sequence=1;await reply('done','New conversation ready.');return;
 }
 if(kind==='chat'){
 await reply('running','Thinking on the PC…');
 if(!valid(l))return;if(l.job.signal.aborted)throw Error();
 const res=await fetch('http://127.0.0.1:11434/api/chat',{method:'POST',redirect:'error',
 headers:{'Content-Type':'application/json'},signal:AbortSignal.any([l.job.signal,AbortSignal.timeout(150000)]),
 body:JSON.stringify({model:'qwen2.5:7b',stream:false,options:{num_predict:700,num_ctx:4096},
 messages:[{role:'system',content:'Chat only. You have no tools. Do not claim to have performed actions.'},...l.history,{role:'user',content:text}]})});
 if(!res.ok)throw Error();
 const answer=(await res.json()).message?.content?.trim().slice(0,6000);
 if(!answer||!valid(l)||l.job.signal.aborted)throw Error();
 l.history.push({role:'user',content:text},{role:'assistant',content:answer});l.history=l.history.slice(-6);
 const saved=await saveChat(l,text,answer);
 if(!valid(l)||l.job.signal.aborted)throw Error();
 await reply('done',answer,{saved});return;
 }
 if(!valid(l))return;if(l.job.signal.aborted)throw Error();
 const start=tasks.start(l.account,text);l.task=start.id;
 let asked=false,last='',declined=false;
 while(valid(l)){
 const st=tasks.status(l.account);
 if(st.id!==start.id)throw Error();
 if(!active.has(st.state)){
 const body=declined?'Declined on PC':resultText(st);
 console.log('[NEXUS MOBILE 3.4] Task terminal:',st.state);
 await reply('done',body);
 void completion(l,body);return;
 }
 if(l.job.signal.aborted)tasks.cancel(l.account,start.id);
 else if(st.state==='awaiting_approval'&&!asked){
 asked=true;
 tasks.run(l.account,start.id,async plan=>{
 if(valid(l)&&!l.job.signal.aborted&&l.trustedRoutine&&permitsRoutine(text,plan)){
 console.log('[NEXUS MOBILE] Trusted routine action approved for active pairing.');
 return true;
 }
 const detail=plan.steps.map((step,i)=>(i+1)+'. '+step.action+' '+step.value).join('\n');
 const ok=await approve(l,'Run this phone request?',detail+'\n\nResults go to the paired phone. Research topics go to public APIs.');
 declined=!ok;return ok&&!l.job.signal.aborted;
 });
 }else if(asked&&st.state==='awaiting_approval')tasks.cancel(l.account,start.id);
 const value=st.state+(st.progress?' · '+st.progress.action+' '+st.progress.percent+'%':'');
 if(last!==value){last=value;void reply('running',value)}
 await wait(100);
 }
 }catch{
 if(valid(l)){
 const body=l.job.signal.aborted?'Cancelled':kind==='chat'?'Local Ollama unavailable. Check qwen2.5:7b.':'Task unavailable. Check the PC Task Center.';
 await reply('error',body);
 if(kind==='task')void completion(l,body);
 }
 }finally{l.task=null;l.job=null;l.id=null}
 }
 async function receive(l,data){
 if(!valid(l))return;
 if(l.phase==='waiting'){
 const keys=await l.wire.channel(l.me,data.pub,l.account.uid,l.room,true);
 const hello=await keys.open(data);
 if(!valid(l)||hello?.pub!==data.pub||hello?.kind!=='hello'||l.phase!=='waiting')return;
 l.keys=keys;l.phase='checking';l.qr=null;
 const ok=await approvePair(l);
 if(!valid(l))return;
 if(!ok){stop('Pairing declined');return}
 l.phase='connected';l.until=Date.now()+8*3600000;
 await send(l,{state:'paired',until:l.until,trustedRoutine:l.trustedRoutine===true,pushKey:push.publicKey()});return;
 }
 if(l.phase!=='connected')return;
 const m=await l.keys.open(data);
 if(!valid(l)||!m)return;
 if(['notify-on','notify-off'].includes(m.kind)&&/^[-\w]{27}$/.test(m.id)&&!l.job){
  try{
   const sub=m.kind==='notify-on'?subscription(m.subscription):null;
   if(sub&&!push.publicKey())throw Error();
   l.alerts=m.kind==='notify-on'?{subscription:sub}:null;
   await send(l,{id:m.id,state:'notify',enabled:!!l.alerts,push:!!sub});
  }catch{await send(l,{id:m.id,state:'notify',error:true})}
  return;
 }
 if(m.kind==='bye'){stop('Phone disconnected');return}
 if(m.kind==='cancel'&&!l.job){void send(l,{id:m.id,state:'done',text:'No active request.'});return}
 if(m.kind==='cancel'&&l.job&&m.id===l.id){
 l.job.abort();if(l.task)tasks.cancel(l.account,l.task);return;
 }
 if(!['chat','task','new-chat'].includes(m.kind)||typeof m.text!=='string'||!m.text.trim()||m.text.length>600||!/^[-\w]{27}$/.test(m.id))return;
 if(l.job){void send(l,{state:'error',id:m.id,text:'PC busy. Try again.'});return}
 l.job=new AbortController();l.id=m.id;
 void work(l,m);
 }
 async function pair(account){
 if(opening||link)throw Error();
 opening=true;
 try{
 const wire=await import('./wire.mjs'),me=await wire.identity(),room=wire.token();
 const url=new URL(web);url.hash=room+'.'+me.pub;
 const qr=await QR.toDataURL(url.href,{margin:4,width:340,errorCorrectionLevel:'M'});
 sync.assertSession(account);
 const ref=suffix=>doc(db,'users',account.uid,'automations','mc1_'+room+suffix);
 const l=link={account,wire,me,room,qr,rx:ref('_in'),tx:ref('_out'),phase:'waiting',history:[],trustedRoutine:false,chatId:null,sequence:1,
 until:Date.now()+180000,writes:Promise.resolve()};
 let reads=Promise.resolve();
 l.off=onSnapshot(l.rx,snap=>{
 if(snap.exists())reads=reads.then(()=>receive(l,snap.data())).catch(()=>{});
 },()=>{if(link===l)stop('Firestore unavailable. Check owner access to automations.')});
 l.timer=setInterval(()=>{if(!valid(l)&&link===l)stop('Session expired. Pair again.')},1000);
 }finally{opening=false}
 }
 function verify(e){
 const w=getWindow();
 if(!w||w.isDestroyed()||e.sender!==w.webContents||!e.senderFrame||e.senderFrame!==w.webContents.mainFrame||e.senderFrame.url!==page)throw Error();
 }
 ipcMain.handle('nx-mobile-v1',async(e,action)=>{
 try{
 verify(e);await session.ready();verify(e);
 const account=sync.captureSession();
 if(link&&!valid(link))stop('Session expired');
 if(action==='pair')await pair(account);
 if(action==='revoke')stop('Access revoked');
 sync.assertSession(account);
 return link?{phase:link.phase,qr:link.qr,until:link.until,trustedRoutine:link.trustedRoutine===true}:{phase:'idle',notice};
 }catch{return {phase:'error',notice:'Sign in on the PC or retry after the current pairing ends.'}}
 });
 onAuthStateChanged(auth,()=>{if(link&&!valid(link))stop('Account changed')});
 app.on('before-quit',()=>stop('Closed'));
}
module.exports={install};
