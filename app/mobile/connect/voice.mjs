// Browser voice controls. Only one microphone or speech operation at a time.
export function makeVoice({Recognizer,synthesis,Utterance,language,available,canListen,sendChat,fillDraft,onState,onError,onTranscript=()=>{},setAudioMode=()=>{},greeting='',
 setTimer=setTimeout,clearTimer=clearTimeout}) {
 let live=false,rec=null,utter=null,listenTimer,speechTimer,state='idle',epoch=0,startTimer=null,releaseTimer=null,releasing=null,queuedSpeech=null,blocked=null,lastReply=null
 const supported=typeof Recognizer==='function'
 const canSpeak=!!synthesis&&typeof Utterance==='function'
 const notify=next=>{state=next;onState({live,state,supported,canSpeak,canReplay:!!lastReply&&live})}
 function audio(mode){try{setAudioMode(mode)}catch{}}
 function micReleased(r){
  if(releasing!==r)return
  releasing=null;clearTimer(releaseTimer)
  const next=queuedSpeech;queuedSpeech=null;if(next)next()
 }
 function haltMic(){
  const old=rec;rec=null;clearTimer(listenTimer)
  if(old){
   releasing=old
   clearTimer(releaseTimer)
   releaseTimer=setTimer(()=>micReleased(old),900)
   try{old.abort()}catch{micReleased(old)}
  }
 }
 function haltSpeech(){
  const old=utter;utter=null;queuedSpeech=null;clearTimer(startTimer);clearTimer(speechTimer)
  if(old)try{synthesis.cancel()}catch{}
 }
 function stop(){epoch++;live=false;blocked=null;lastReply=null;haltMic();haltSpeech();clearTimer(releaseTimer);releasing=null;audio('auto');notify('idle')}
 function fail(message){stop();onError(message)}
 function listen(kind){
  if(!available()||!canListen()){stop();return false}
  haltMic();haltSpeech();blocked=null;audio('play-and-record')
  if(!supported){fail('Use the microphone on your phone keyboard for dictation.');return false}
  let r,transcript='',speechEnded=false
  const turn=++epoch
  try{
   r=new Recognizer();rec=r;r.lang=language;r.interimResults=true;r.continuous=false;r.maxAlternatives=1
   function finish(){
    if(rec!==r)return
    // Final recognition is the boundary. Never wait for a delayed onend
    // event, and never send provisional (interim) words.
    haltMic()
    if(!available()||!canListen()){stop();return}
    if(kind==='dictation'){notify('idle');if(transcript)fillDraft(transcript);return}
    if(!live||!transcript){stop();if(!transcript)onError('No speech detected. Start voice chat again when ready.');return}
    notify('waiting')
    Promise.resolve().then(()=>{
     if(turn!==epoch||!live||!available()||!canListen())return false
     return sendChat(transcript)
    }).then(ok=>{if(!ok&&live&&turn===epoch)stop()}).catch(()=>{if(turn===epoch)fail('Unable to send voice message.')})
   }
   r.onresult=e=>{
    if(rec!==r)return
    if(!available()||!canListen()){stop();return}
    // SpeechRecognition.results is cumulative. Rebuild text, avoiding
    // duplicated fragments if the browser repeats earlier results.
    let final='',interim=''
    for(let i=0;i<e.results.length;i++){
     const result=e.results[i],word=result[0]?.transcript||''
     if(result.isFinal!==false)final=(final+' '+word).trim()
     else interim=(interim+' '+word).trim()
    }
    transcript=final.slice(0,600)
    onTranscript((final+' '+interim).trim().slice(0,600))
    if(transcript&&!interim)finish()
   }
   r.onspeechend=()=>{
    if(rec!==r||speechEnded)return
    speechEnded=true
    try{r.stop()}catch{}
   }
   r.onerror=e=>{
    if(rec!==r)return
    fail(e.error==='not-allowed'||e.error==='service-not-allowed'?'Microphone permission unavailable. Check browser settings.':'Voice recognition stopped. Start again.')
   }
   r.onend=()=>{if(rec===r)finish();micReleased(r)}
   notify(kind==='dictation'?'dictating':'listening')
   r.start()
   // End on silence or a stuck recognizer. A fresh gesture can resume.
   if(rec===r)listenTimer=setTimer(()=>{if(rec===r)fail('Microphone timed out. Start again when ready.')},35000)
   return true
  }catch{fail('Microphone could not start. Use keyboard dictation.');return false}
 }
 function start(){
  if(!canSpeak){fail('Speech output is unavailable in this browser.');return false}
  if(!available()||!canListen())return false
  stop();live=true;if(greeting)return speak(greeting,true);return listen('conversation')
 }
 function dictate(){
  if(state==='dictating'&&rec){try{rec.stop()}catch{stop()}return}
  stop();listen('dictation')
 }
 function beforeSend(){lastReply=null;haltMic();haltSpeech();notify(live?'waiting':'idle')}
 function speak(text,resume=false){
  haltMic();haltSpeech();blocked=null
  if(!available()||!canSpeak||typeof text!=='string'||!text.trim()){stop();return false}
  if(resume&&live)lastReply=text
  const spoken=text.length>900?text.slice(0,900)+' … See the full response in the chat.':text
  const playbackEpoch=epoch
  function allowed(){return playbackEpoch===epoch&&available()&&(!resume||live)}
  function blockedReply(message){
   haltSpeech()
   if(!allowed())return
   blocked={text,resume};notify('blocked');onError(message)
  }
  function attempt(retry){
   if(!allowed())return
   try{
    audio('playback')
    const u=new Utterance(spoken);utter=u;u.volume=1;u.rate=1
    // Prefer a device voice matching the language, but let the browser
    // select its default on retry when a preferred voice is unavailable.
    let voices=[]
    try{voices=synthesis.getVoices?.()||[]}catch{}
    const lang=String(language||'en-US').toLowerCase()
    const preferred=!retry&&(voices.find(v=>v.localService&&String(v.lang).toLowerCase()===lang)||voices.find(v=>v.localService&&String(v.lang).toLowerCase().split('-')[0]===lang.split('-')[0])||voices.find(v=>String(v.lang).toLowerCase()===lang))
    if(preferred){u.voice=preferred;u.lang=preferred.lang}
    else if(!retry)u.lang=language
    let started=false
    function failed(){
     if(utter!==u)return
     haltSpeech()
     if(!allowed())return
     // Retry silent startup once. Never repeat speech after it has begun.
     if(!started&&!retry)startTimer=setTimer(()=>attempt(true),180)
     else blockedReply('Audio could not play. Tap Hear reply or Continue listening.')
    }
    u.onstart=()=>{if(utter===u){started=true;clearTimer(startTimer)}}
    u.onend=()=>{
     if(utter!==u)return
     utter=null;clearTimer(startTimer);clearTimer(speechTimer);notify('idle')
     if(resume&&live&&available()&&canListen())listen('conversation')
     else if(live)stop()
     else audio('auto')
    }
    u.onerror=failed
    notify('speaking')
    try{synthesis.resume?.()}catch{}
    synthesis.speak(u)
    if(utter===u&&!started)startTimer=setTimer(failed,2500)
    if(utter===u)speechTimer=setTimer(()=>{if(utter===u)blockedReply('Speech playback timed out. Tap Hear reply or Continue listening.')},Math.max(8500,Math.min(90000,spoken.length*110)))
   }catch{blockedReply('Speech playback could not start. Tap Hear reply or Continue listening.')}
  }
  notify('speaking')
  if(releasing)queuedSpeech=()=>attempt(false)
  else attempt(false)
  return true
 }
 function replay(){
  if(!available()||!canListen()||state==='speaking'||state==='waiting')return false
  if(blocked){const {text,resume}=blocked;return speak(text,resume)}
  if(live&&lastReply)return speak(lastReply,true)
  return false
 }
 function continueListening(){
  if(!blocked||!live||!available()||!canListen())return false
  return listen('conversation')
 }
 function reply(text,{readTask=false,isTask=false}={}){
  if(!available()){stop();return}
  if(live||readTask&&isTask)speak(text,live)
  else notify('idle')
 }
 return {start,stop,dictate,beforeSend,speak,reply,replay,continueListening,get active(){return live},get state(){return state},get canReplay(){return !!lastReply&&live},supported,canSpeak}
}
