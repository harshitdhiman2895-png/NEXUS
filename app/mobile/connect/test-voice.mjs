import {test} from 'node:test'
import assert from 'node:assert/strict'
import {makeVoice} from './voice.mjs'
function fixture(options={}){
 let visible=true,ready=true
 const records=[],speech=[],sent=[],draft=[],states=[],errors=[],timers=new Map()
 let timerId=0
 class Recognition{
  constructor(){records.push(this)}
  start(){this.started=true}
  abort(){this.aborted=true;this.onend?.()}
  stop(){this.onend?.()}
  transcript(value){this.onresult({results:[Object.assign([{transcript:value}],{isFinal:true})],resultIndex:0});this.onend()}
 }
 class Utterance{constructor(text){this.text=text}}
 const synth={speak:u=>speech.push(u),cancel(){this.cancelled=true}}
 const v=makeVoice({Recognizer:Recognition,synthesis:synth,Utterance,language:'en-IN',available:()=>visible,canListen:()=>ready,
 sendChat:async t=>{sent.push(t);ready=false;v.beforeSend();return true},fillDraft:t=>draft.push(t),onState:s=>states.push(s),onError:e=>errors.push(e),
 setTimer:fn=>{timers.set(++timerId,fn);return timerId},clearTimer:id=>timers.delete(id),...options})
 return {v,records,speech,sent,draft,states,errors,timers,synth,
  available:n=>{visible=n},ready:n=>{ready=n}}
}
const flush=()=>new Promise(r=>setImmediate(r))
test('voice chat sends one transcript, waits, speaks, then listens again',async()=>{
 const f=fixture();assert.equal(f.v.start(),true)
 f.records[0].transcript('Hello NEXUS');await flush()
 assert.deepEqual(f.sent,['Hello NEXUS']);assert.equal(f.v.state,'waiting')
 f.ready(true);f.v.reply('Hello from PC')
 assert.equal(f.v.state,'speaking');assert.equal(f.records.length,1)
 f.speech[0].onend();assert.equal(f.v.state,'listening');assert.equal(f.records.length,2)
 f.v.stop();assert.equal(f.records[1].aborted,true);assert.equal(f.timers.size,0)
})
test('stopping prevents late microphone events and speech restarts',async()=>{
 const f=fixture();f.v.start();const r=f.records[0]
 f.v.stop();r.transcript('late');await flush();assert.deepEqual(f.sent,[])
 f.v.start();f.records[1].transcript('a question');await flush();f.ready(true)
 f.v.reply('answer');const u=f.speech.at(-1);f.v.stop();u.onend()
 assert.equal(f.records.length,2);assert.equal(f.v.active,false);assert.equal(f.synth.cancelled,true)
})
test('recognition stays off when page or account is unavailable',async()=>{
 const f=fixture();f.v.start();f.available(false);f.records[0].transcript('private');await flush()
 assert.equal(f.sent.length,0);assert.equal(f.v.active,false);assert.equal(f.v.start(),false)
 f.v.reply('A result',{readTask:true,isTask:true});assert.equal(f.speech.length,0)
})
test('manual dictation only fills a draft, never sends a PC action',async()=>{
 const f=fixture();f.v.dictate();f.records[0].transcript('Open Calculator')
 await flush();assert.deepEqual(f.draft,['Open Calculator']);assert.deepEqual(f.sent,[])
})
test('task result playback is optional and never activates microphone',()=>{
 const f=fixture();f.v.reply('Task completed',{isTask:true});assert.equal(f.speech.length,0)
 f.v.reply('Task completed',{isTask:true,readTask:true});assert.equal(f.speech.length,1)
 f.speech[0].onend();assert.equal(f.records.length,0)
})
test('permission errors, empty transcripts and timeouts stop listening',async()=>{
 const f=fixture();f.v.start();f.records[0].onerror({error:'not-allowed'})
 assert.equal(f.v.active,false);assert.match(f.errors.at(-1),/permission/)
 f.v.start();f.records[1].onend();assert.match(f.errors.at(-1),/No speech/)
 f.v.start();[...f.timers.values()][0]();assert.equal(f.v.active,false)
 await flush();assert.equal(f.sent.length,0)
})
test('unsupported browser does not attempt recording or playback',()=>{
 const f=fixture({Recognizer:undefined,synthesis:undefined,Utterance:undefined})
 assert.equal(f.v.start(),false);assert.equal(f.v.speak('hello'),false);assert.equal(f.v.active,false)
})
test('long transcripts and speech are bounded',async()=>{
 const f=fixture();f.v.start();f.records[0].transcript('a'.repeat(900));await flush()
 assert.equal(f.sent[0].length,600);f.ready(true);f.v.reply('b'.repeat(6000))
 assert.ok(f.speech[0].text.length<960)
})
test('final speech is sent without waiting for recognition onend and interim text never executes',async()=>{
 const f=fixture();f.v.start();const r=f.records[0]
 r.onresult({results:[Object.assign([{transcript:'Open'}],{isFinal:false})],resultIndex:0});await flush();assert.deepEqual(f.sent,[])
 r.onresult({results:[Object.assign([{transcript:'Open Calculator'}],{isFinal:true})],resultIndex:0});await flush()
 assert.deepEqual(f.sent,['Open Calculator']);r.onend();await flush();assert.equal(f.sent.length,1)
});
test('old final speech is discarded if a call ends and restarts before dispatch',async()=>{
 const f=fixture();f.v.start();const r=f.records[0]
 r.onresult({results:[Object.assign([{transcript:'Open Calculator'}],{isFinal:true})],resultIndex:0})
 f.v.stop();f.v.start();await flush();assert.deepEqual(f.sent,[]);f.v.stop()
});
test('call starts with audible greeting from the user gesture then switches to recording',()=>{
 const modes=[],f=fixture({greeting:'NEXUS online.',setAudioMode:m=>modes.push(m)})
 assert.equal(f.v.start(),true);assert.equal(f.speech[0].text,'NEXUS online.');assert.equal(f.records.length,0)
 assert.equal(modes.at(-1),'playback');f.speech[0].onstart();f.speech[0].onend()
 assert.equal(f.records.length,1);assert.equal(modes.at(-1),'play-and-record');f.v.stop()
})
test('missing speech startup retries, then shows a tap-to-replay control',()=>{
 const f=fixture({greeting:'NEXUS online.'})
 f.v.start()
 const first=f.speech[0];[...f.timers.values()][0]()
 assert.equal(f.speech.length,1);[...f.timers.values()][0]()
 assert.equal(f.speech.length,2);first.onend();assert.equal(f.records.length,0)
 f.speech[1].onerror();assert.equal(f.v.state,'blocked');assert.equal(f.v.active,true)
 assert.equal(f.v.replay(),true);assert.equal(f.speech.length,3)
 f.speech[2].onstart();f.speech[2].onend();assert.equal(f.records.length,1);f.v.stop()
})
test('reply waits for microphone release without delaying the submitted transcript',async()=>{
 const f=fixture();f.v.start();const r=f.records[0];r.abort=()=>{}
 r.onresult({results:[Object.assign([{transcript:'Open Calculator'}],{isFinal:true})],resultIndex:0})
 await flush();assert.deepEqual(f.sent,['Open Calculator']);f.ready(true)
 f.v.reply('Calculator is open.');assert.equal(f.speech.length,0)
 r.onend();assert.equal(f.speech[0].text,'Calculator is open.');f.v.stop()
})
test('end call cancels deferred speech and retry so nothing plays unexpectedly',async()=>{
 const f=fixture();f.v.start();const r=f.records[0];r.abort=()=>{}
 r.onresult({results:[Object.assign([{transcript:'Open Calculator'}],{isFinal:true})],resultIndex:0});await flush()
 f.ready(true);f.v.reply('Calculator is open.');f.v.stop();r.onend();assert.equal(f.speech.length,0)
})

test('after playback failure a call can resume listening without a new pairing',async()=>{
 const f=fixture();f.v.start();f.records[0].transcript('Open Calculator');await flush();f.ready(true);
 f.v.reply('Calculator is open.');
 f.speech[0].onstart();f.speech[0].onerror();
 assert.equal(f.v.state,'blocked');assert.equal(f.v.continueListening(),true);
 assert.equal(f.v.state,'listening');f.records[1].transcript('Open Notepad');await flush();
 assert.deepEqual(f.sent,['Open Calculator','Open Notepad']);f.v.stop()
});

test('manual replay remains available if browser reports speech ended but device was silent',async()=>{
 const f=fixture();f.v.start();f.records[0].transcript('Open Calculator');await flush();f.ready(true);
 f.v.reply('Calculator is open.');f.speech[0].onend();
 assert.equal(f.v.state,'listening');assert.equal(f.v.canReplay,true);
 assert.equal(f.v.replay(),true);assert.equal(f.speech.at(-1).text,'Calculator is open.');
 f.speech.at(-1).onend();assert.equal(f.v.state,'listening');f.v.stop()
});
