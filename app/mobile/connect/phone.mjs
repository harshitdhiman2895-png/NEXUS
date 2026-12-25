import {makeResults,resultPattern} from './results.mjs'
import {makeVoice} from './voice.mjs'
import {makeHistory} from './history.mjs'
import {identity,channel,token} from './wire.mjs'
import {initializeApp} from 'firebase/app'
import {getAuth,GoogleAuthProvider,setPersistence,inMemoryPersistence,signInWithPopup,signOut,onAuthStateChanged} from 'firebase/auth'
import {getFirestore,doc,collection,query,orderBy,startAfter,limit,getDocsFromServer,getDocFromServer,onSnapshot,setDoc,documentId,startAt,endAt,deleteDoc} from 'firebase/firestore'
import config from './config.mjs'
const $=id=>document.getElementById(id),say=t=>$('status').textContent=t
const [room,peer]=location.hash.slice(1).split('.')
let invite=/^[-\w]{27}$/.test(room)&&/^[-\w]{87}$/.test(peer)?{room,peer}:null
const requestedResult=new URLSearchParams(location.search||'').get('result')
history.replaceState(null,'',location.pathname)
let auth,db,historyReader,account,link=null,tab='connect',historyEpoch=0,listCursor=null,turnCursor=null,selected=null
let resultReader,resultsEpoch=0,callSince=0,callTicker=null,resultUtterance=null,swRegistration=null
const authorized=a=>!!a&&account===a&&auth?.currentUser?.uid===a.uid
const alive=l=>!!l&&link===l&&authorized(l.account)
function verify(a){if(!authorized(a))throw Error('Account changed')}
function article(t,own=false){const el=document.createElement('article');el.textContent=t;if(own)el.className='mine';return el}
function voiceAvailable(){return !!(alive(link)&&link.connected&&tab==='connect'&&!document.hidden)}
function voiceState({live,state,supported,canSpeak,canReplay}){
 $('reactorStage').dataset.call=String(live);$('callControls').hidden=!live;$('callClock').hidden=!live
 if(live&&!callSince){callSince=Date.now();$('callCaption').textContent='Speak when ready.';const tick=()=>{const sec=Math.floor((Date.now()-callSince)/1000);$('callClock').textContent=String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0')};tick();callTicker=setInterval(tick,1000)}
 if(!live&&callSince){clearInterval(callTicker);callTicker=null;callSince=0;$('callCaption').textContent=''}
 $('callCancel').hidden=!link?.job
 $('hearReply').hidden=!(state==='blocked'||(canReplay&&state==='listening'&&!link?.job))
 $('hearReply').textContent=state==='blocked'?'Hear reply':'Replay last reply'
 $('continueListening').hidden=state!=='blocked'||!live||!!link?.job

 $('reactorLabel').textContent=live?'END':'START'
 $('liveVoice').setAttribute('aria-pressed',String(live));$('liveVoice').setAttribute('aria-label',live?'End call':'Start call')
 $('liveVoice').disabled=!live&&(!supported||!canSpeak||!!link?.job||!!link?.enrolling||!voiceAvailable())
 $('reactorStage').dataset.state=state
 $('voiceStatus').textContent=({idle:link?.job?'Request in progress':'Start call',listening:'Listening…',dictating:'Dictating…',waiting:'Working…',speaking:'Speaking…',blocked:'Tap to hear reply'})[state]||'Start call'
}
const voice=makeVoice({
 Recognizer:window.SpeechRecognition||window.webkitSpeechRecognition,synthesis:window.speechSynthesis,Utterance:window.SpeechSynthesisUtterance,
 language:navigator.language||'en-IN',greeting:'NEXUS online.',setAudioMode:mode=>{if(navigator.audioSession)navigator.audioSession.type=mode},available:voiceAvailable,canListen:()=>!link?.job,
 sendChat:text=>submitVoice(text),
 fillDraft:()=>{},onTranscript:text=>{if(voice.active)$('callCaption').textContent=text},onState:voiceState,onError:message=>{$('voiceStatus').textContent=message}
})
function updateVoice(){voiceState({live:voice.active,state:voice.state,supported:voice.supported,canSpeak:voice.canSpeak,canReplay:voice.canReplay})}
function lock(on){
 $('pendingTask').hidden=!link?.job
 $('cancel').disabled=false;$('callCancel').disabled=false
 $('alerts').disabled=on||!link?.connected||!!link?.enrolling
 updateVoice()
}
function clearHistory(){
 historyEpoch++;listCursor=turnCursor=selected=null
 $('historyList').replaceChildren();$('historyThread').replaceChildren();$('historyTitle').textContent='';$('historyStatus').textContent=''
 $('historyDetail').hidden=true;$('historyList').hidden=false;$('moreChats').hidden=$('moreTurns').hidden=true
 $('refresh').disabled=false
}
function showTab(next){
 if(!authorized(account))return
 stopResultSpeech();tab=next;resultsEpoch++;$('results').hidden=next!=='chats';$('chats').hidden=next!=='chats';$('connect').hidden=next!=='connect'
 $('chatsTab').setAttribute('aria-pressed',String(next==='chats'));$('connectTab').setAttribute('aria-pressed',String(next==='connect'))
 if(next==='chats'){voice.stop();void loadChats(false);void loadResults()}
 else{updateVoice()}
}
async function loadChats(append=false){
 if(!authorized(account))return
 const a=account
 if(!append)clearHistory()
 const epoch=++historyEpoch
 $('refresh').disabled=true;$('moreChats').disabled=true;$('historyStatus').textContent='Loading conversations…'
 try{
  const r=await historyReader.list(a,append?listCursor:null)
  if(!authorized(a)||epoch!==historyEpoch)return
  listCursor=r.cursor
  for(const item of r.items){
   const b=document.createElement('button');b.type='button';b.className='history-card'
   const title=document.createElement('strong');title.textContent=item.title
   const time=document.createElement('small');time.textContent=item.updatedAt?new Date(item.updatedAt).toLocaleDateString():'Saved chat'
   b.append(title,time);b.onclick=()=>openChat(item);$('historyList').append(b)
  }
  $('moreChats').hidden=!r.more
  $('historyStatus').textContent=$('historyList').children.length?'':r.more?'Load more to see older conversations.':'No saved conversations yet. Turn on cloud chat history in NEXUS Settings to save new conversations.'
 }catch{if(authorized(a)&&epoch===historyEpoch)$('historyStatus').textContent='Unable to load chats. Check your internet connection and try again.'}
 finally{if(authorized(a)&&epoch===historyEpoch){$('refresh').disabled=false;$('moreChats').disabled=false}}
}
async function openChat(item){
 if(!authorized(account))return
 selected=item;turnCursor=null
 $('historyList').hidden=true;$('moreChats').hidden=true;$('historyDetail').hidden=false;$('moreTurns').hidden=true
 $('historyTitle').textContent=item.title;$('historyThread').replaceChildren()
 await loadTurns(false)
}
async function loadTurns(append){
 if(!authorized(account)||!selected)return
 const a=account,item=selected,epoch=++historyEpoch
 $('moreTurns').disabled=true;$('historyStatus').textContent='Loading messages…'
 try{
  const r=await historyReader.load(a,item.id,append?turnCursor:null)
  if(!authorized(a)||epoch!==historyEpoch||selected!==item)return
  turnCursor=r.cursor
  const parts=r.messages.map(m=>article(m.content,m.role==='user'))
  if(append)$('historyThread').prepend(...parts);else $('historyThread').replaceChildren(...parts)
  $('moreTurns').hidden=!r.more;$('historyStatus').textContent=parts.length?'':'No saved messages.'
 }catch{if(authorized(a)&&epoch===historyEpoch)$('historyStatus').textContent='Conversation unavailable or changed. Reopen it.'}
 finally{if(authorized(a)&&epoch===historyEpoch)$('moreTurns').disabled=false}
}
async function write(l,m){
 if(!alive(l)||!l.key)throw Error('Link unavailable')
 const packet=await l.key.seal(m)
 if(!alive(l))throw Error('Link changed')
 return setDoc(l.ref,m.kind==='hello'?{...packet,pub:m.pub}:packet)
}
function stopLink(message){
 const l=link;link=null;l?.off?.();clearTimeout(l?.expiry);clearInterval(l?.poll)
 if(l)l.key=null
 voice.stop();stopResultSpeech();$('alertStatus').textContent='';$('alerts').textContent='Enable alerts';$('pairLink').value='';$('lastResult').textContent='';$('lastResult').hidden=true;$('hearResult').hidden=true;
 $('pendingStatus').textContent='';$('trustStatus').textContent=''
 $('room').hidden=true;$('pairInfo').hidden=false;$('exit').hidden=true
 $('pairTitle').textContent='Pair with your PC';$('code').textContent=''
 $('hint').textContent='Open Mobile Connect on your PC and scan a fresh QR code to reconnect.'
 say(message);lock(false)
}
async function read(l,snap){
 if(!alive(l))return
 if(!snap.exists()){if(l.connected&&!snap.metadata?.fromCache)stopLink('PC disconnected.');return}
 const m=await l.key.open(snap.data())
 if(!alive(l))return
 if(m.state==='paired'&&!l.connected){
  l.connected=true;l.pushKey=m.pushKey;l.trusted=m.trustedRoutine===true;clearTimeout(l.expiry)
  l.expiry=setTimeout(()=>{if(alive(l))stopLink('Session expired.')},Math.max(0,m.until-Date.now()))
  $('pairInfo').hidden=true;$('room').hidden=false
  say('PC connected · Local Ollama')
  $('trustStatus').textContent=l.trusted?'Routine actions allowed · this pairing only':'PC task review enabled'
  lock(false)
 }else if(m.state==='notify'&&l.enrolling===m.id){
 l.enrolling=null;if(!m.error){l.alerts=m.enabled===true;l.pushEnabled=m.push===true;}$('alerts').textContent=l.alerts?'Disable alerts':'Enable alerts';$('alertStatus').textContent=m.error?'Could not update alert settings.':l.alerts?(l.pushEnabled?'Web notifications and saved results enabled for this pairing.':'Saved results enabled. Web notifications unavailable.'):'Alerts disabled.';lock(false)
 }else if(l.connected&&l.job&&m.id===l.job.id){
  if(m.kind==='task')l.job.kind='task'
  if(m.state==='running'){l.job.updatedAt=Date.now();say(m.text);$('pendingStatus').textContent=m.text;if(voice.active)$('callCaption').textContent=m.text}
  else{
   if(!['done','error'].includes(m.state))return
   const kind=l.job.kind;l.job=null
   if(voice.active)$('callCaption').textContent=m.text
   if(kind==='task'){$('lastResult').hidden=false;$('lastResult').textContent=m.text;$('hearResult').hidden=false}
   lock(false);say('PC connected')
   voice.reply(m.text,{isTask:kind==='task'})
  }
 }
}
async function beginPair(a,inv){
 if(!authorized(a)||link)return
 const l=link={account:a,connected:false,job:null,sequence:Promise.resolve()}
 try{
  const me=await identity()
  if(!alive(l))return
  l.key=await channel(me,inv.peer,a.uid,inv.room,false)
  if(!alive(l))return
  const path=suffix=>doc(db,'users',a.uid,'automations','mc1_'+inv.room+suffix)
  l.ref=path('_in');$('code').textContent=l.key.code;$('exit').hidden=false
  $('hint').textContent='Verify this code on your PC and choose the pairing permissions.';say('Waiting for PC approval…')
  l.expiry=setTimeout(()=>{if(alive(l))stopLink('Pairing expired.')},180000)
  l.out=path('_out')
  const processSnapshot=snap=>{l.sequence=l.sequence.then(()=>read(l,snap)).catch(()=>{})}
  l.off=onSnapshot(l.out,processSnapshot,()=>{if(alive(l))stopLink('Firestore unavailable.')})
  // Read-only recovery if the live listener fails to deliver a final update.
  // No command is resent and authenticated encryption rejects old packets.
  l.poll=setInterval(async()=>{
   if(!alive(l)||!l.connected||!l.job||l.polling||document.hidden)return
   if(Date.now()-l.job.updatedAt>20000){
    const message='Waiting for the PC result. The task has not been confirmed.'
    $('pendingStatus').textContent=message;if(voice.active)$('callCaption').textContent=message
   }
   l.polling=true
   try{const snap=await getDocFromServer(l.out);if(alive(l))processSnapshot(snap)}catch{}
   finally{l.polling=false}
  },5000)
  await write(l,{kind:'hello',pub:me.pub})
 }catch{if(alive(l))stopLink('Pairing unavailable. Scan a fresh QR code.')}
}
async function login(){
 $('login').disabled=true
 try{
  const r=await signInWithPopup(auth,new GoogleAuthProvider())
  account=Object.freeze({uid:r.user.uid})
  const a=account,inv=invite;invite=null;verify(a)
  $('welcome').hidden=true;$('tabs').hidden=$('signout').hidden=false
  showTab(!inv&&resultPattern.test(requestedResult||'')?'chats':'connect');if(resultPattern.test(requestedResult||''))$('results').open=true;if(inv)await beginPair(a,inv)
 }catch(err){$('loginStatus').textContent='Google sign-in failed. '+(err.code||'Try again.');$('login').disabled=false}
}
function clearAccount(){
 account=null;invite=null;stopLink('Signed out.');clearHistory();resultsEpoch++;$('resultsList').replaceChildren();$('resultsStatus').textContent='';$('results').hidden=true;$('results').open=false
 $('tabs').hidden=$('chats').hidden=$('connect').hidden=$('signout').hidden=true
 $('welcome').hidden=false;$('login').disabled=false;$('loginStatus').textContent='Signed out.'
}
async function disconnect(){
 const l=link
 if(!l)return
 try{await Promise.race([write(l,{kind:'bye'}),new Promise(r=>setTimeout(r,1000))])}catch{}
 if(link===l)stopLink('Disconnected.')
}
$('login').onclick=login
$('exit').onclick=disconnect
$('signout').onclick=async()=>{await disconnect();clearAccount();try{await signOut(auth)}catch{}}
$('chatsTab').onclick=()=>showTab('chats');$('connectTab').onclick=()=>showTab('connect')
$('refresh').onclick=()=>loadChats(false);$('backChats').onclick=()=>loadChats(false)
$('moreChats').onclick=()=>loadChats(true);$('moreTurns').onclick=()=>loadTurns(true)
// Voice is the only request input. Explicit research still uses the existing
// task planner and PC approval flow; ordinary questions stay in chat.
async function submitVoice(input){
 const l=link,display=String(input||'').trim().slice(0,600)
 if(!display||!alive(l)||!l.connected||l.job||l.enrolling||!voice.active||!voiceAvailable())return false
 let text=display,kind='chat'
 const explicit=/^(?:nexus[ ,:]+)?(?:pc task[ ,:]+)(.+)$/i.exec(text)
 if(explicit){kind='task';text=explicit[1].trim()}
 else if(/^(?:nexus[ ,:]+)?research\s+\S/i.test(text)&&!text.endsWith('?')){
  kind='task';text=text.replace(/^nexus[ ,:]+/i,'').replace(/[.!]$/,'')
 }
 l.job={id:token(),kind,updatedAt:Date.now()};voice.beforeSend();lock(true)
 $('lastResult').hidden=true;$('hearResult').hidden=true;$('lastResult').textContent='';$('callCaption').textContent=display
 $('pendingStatus').textContent='Sending request…';say('Sending to PC…')
 const id=l.job.id
 void write(l,{kind,text,id}).catch(()=>{if(alive(l)&&l.job?.id===id)stopLink('Could not send. Reconnect to retry.')})
 return true
}
$('cancel').onclick=async()=>{const l=link;if(!alive(l)||!l.job)return;voice.stop();$('cancel').disabled=$('callCancel').disabled=true;$('pendingStatus').textContent='Cancellation requested…';say('Cancellation requested…')
 try{await write(l,{kind:'cancel',id:l.job.id})}catch{if(alive(l))stopLink('Connection lost. Check the PC.')}} 
$('hearResult').onclick=()=>{if(!voice.active&&voiceAvailable()&&!link?.job)voice.speak($('lastResult').textContent)};
$('hearReply').onclick=()=>voice.replay();$('continueListening').onclick=()=>voice.continueListening();$('endCall').onclick=()=>voice.stop();$('callCancel').onclick=()=>$('cancel').onclick()
$('liveVoice').onclick=()=>{
 if(voice.active){voice.stop();return}
 if(link?.job||link?.enrolling||!voiceAvailable())return
 $('lastResult').hidden=true;$('hearResult').hidden=true;voice.start()
}
$('voiceNote').textContent=!voice.supported?'Voice recognition is unavailable in this browser. Open NEXUS in a supported browser.':'Microphone audio may be processed by your browser service. Calls work while this screen is open.'
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){stopResultSpeech();voice.stop()}
 else updateVoice()
})
window.addEventListener('pagehide',()=>{stopResultSpeech();voice.stop()})

function stopResultSpeech(){
 if(resultUtterance){resultUtterance=null;try{window.speechSynthesis.cancel()}catch{}}
 $('stopResultSpeech').hidden=true
}
function speakResult(text,a){
 if(!authorized(a)||tab!=='chats'||document.hidden||!window.speechSynthesis||!window.SpeechSynthesisUtterance)return
 stopResultSpeech()
 const u=new window.SpeechSynthesisUtterance(text.length>900?text.slice(0,900)+' … Read the full result on screen.':text)
 resultUtterance=u;u.lang=navigator.language||'en-IN';u.onend=u.onerror=()=>{if(resultUtterance===u){resultUtterance=null;$('stopResultSpeech').hidden=true}}
 $('stopResultSpeech').hidden=false;try{window.speechSynthesis.speak(u)}catch{stopResultSpeech()}
}
async function loadResults(){
 if(!authorized(account))return
 const a=account,epoch=++resultsEpoch;$('resultsList').replaceChildren();$('resultsStatus').textContent='Loading…'
 try{
  const rows=await resultReader.list(a)
  if(resultPattern.test(requestedResult||'')&&!rows.some(x=>x.id===requestedResult)){const item=await resultReader.get(a,requestedResult);if(item)rows.unshift(item)}
  if(!authorized(a)||epoch!==resultsEpoch||tab!=='chats')return
  for(const row of rows){
   const card=document.createElement('div');card.className='result-card'
   const date=document.createElement('small');date.textContent=new Date(row.createdAt).toLocaleString()
   const body=document.createElement('p');body.textContent=row.text
   const actions=document.createElement('nav'),read=document.createElement('button'),remove=document.createElement('button')
   read.textContent='Read aloud';read.onclick=()=>speakResult(row.text,a);read.disabled=!voice.canSpeak
   remove.textContent='Delete';remove.onclick=async()=>{if(!authorized(a)||!window.confirm('Delete this saved task result?'))return;stopResultSpeech();try{await resultReader.remove(a,row.id);if(authorized(a))void loadResults()}catch{if(authorized(a))$('resultsStatus').textContent='Deletion failed.'}}
   actions.append(read,remove);card.append(date,body,actions);$('resultsList').append(card)
  }
  $('resultsStatus').textContent=rows.length?'Most recent 30 saved results.':'No saved task results yet.'
 }catch{if(authorized(a)&&epoch===resultsEpoch)$('resultsStatus').textContent='Could not load task results.'}
}
$('refreshResults').onclick=loadResults;$('stopResultSpeech').onclick=stopResultSpeech
$('pastePair').onsubmit=async e=>{
 e.preventDefault();if(!authorized(account)||link)return
 try{const u=new URL($('pairLink').value),[r,p]=u.hash.slice(1).split('.');if(u.origin!==location.origin||u.pathname!==location.pathname||!/^[-\w]{27}$/.test(r)||!/^[-\w]{87}$/.test(p))throw Error();$('pairLink').value='';await beginPair(account,{room:r,peer:p})}catch{say('Use a fresh pairing link from this NEXUS preview.')}
}
if(navigator.serviceWorker){
 navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready).then(r=>{swRegistration=r}).catch(()=>{})
}
function decodeKey(key){return Uint8Array.from(atob(key.replaceAll('-','+').replaceAll('_','/')),x=>x.charCodeAt(0))}
$('alerts').onclick=async()=>{
 const l=link;if(!alive(l)||!l.connected||l.job||l.enrolling)return
 const id=token();l.enrolling=id;lock(true);$('cancel').hidden=true
 try{
  let subscription=null
  if(!l.alerts&&l.pushKey&&swRegistration?.pushManager&&window.Notification){
   try{
    const permission=await window.Notification.requestPermission()
    if(permission==='granted'&&alive(l)){
     const mgr=swRegistration.pushManager,key=decodeKey(l.pushKey);let sub=await mgr.getSubscription()
     if(sub&&String(new Uint8Array(sub.options.applicationServerKey||[]))!==String(key)){await sub.unsubscribe();sub=null}
     if(!sub)sub=await mgr.subscribe({userVisibleOnly:true,applicationServerKey:key})
     subscription=sub.toJSON()
    }
   }catch{}
  }
  if(!alive(l))return
  if(l.alerts&&swRegistration?.pushManager){try{await (await swRegistration.pushManager.getSubscription())?.unsubscribe()}catch{}}
  await write(l,{kind:l.alerts?'notify-off':'notify-on',id,subscription})
  if(alive(l)&&l.enrolling===id){setTimeout(()=>{if(alive(l)&&l.enrolling===id){l.enrolling=null;$('alertStatus').textContent='Alert confirmation unavailable. Reconnect to retry.';lock(false)}},15000)}
 }catch{if(alive(l)){l.enrolling=null;$('alertStatus').textContent='Alert update failed.';lock(false)}}
}

updateVoice()
try{
 const app=initializeApp(config);auth=getAuth(app);db=getFirestore(app)
 resultReader=makeResults({db,api:{doc,collection,query,orderBy,documentId,startAt,endAt,limit,getDocsFromServer,getDocFromServer,deleteDoc},verify});
 historyReader=makeHistory({db,api:{doc,collection,query,orderBy,startAfter,limit,getDocsFromServer,getDocFromServer},assertAccount:verify})
 await setPersistence(auth,inMemoryPersistence)
 onAuthStateChanged(auth,user=>{if(account&&user?.uid!==account.uid)clearAccount()})
 $('loginStatus').textContent='';$('login').disabled=false
}catch{$('loginStatus').textContent='Unable to start Firebase.'}
