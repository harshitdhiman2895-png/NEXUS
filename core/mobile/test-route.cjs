'use strict'
const {test}=require('node:test'),a=require('node:assert/strict')
const {routeChat}=require('./route.cjs')
const route=t=>routeChat(t,new AbortController().signal)
test('direct commands route from ordinary chat using the existing validated capabilities',async()=>{
 for(const [text,expected] of [
  ['Open notepad','Open notepad'],
  ['Nexus, open Calculator.','Open calculator'],
  ['Please check my PC memory','Check PC memory'],
  ['open File Explorer','open File Explorer'],
  ['Check backend syntax','Check backend syntax'],
  ['Open calculator and open notepad','Open calculator and open notepad'],
  ['Nexus open notepad','Open notepad'],
 ])a.equal(await route(text),expected,text)
})
test('questions, negation, quotations, unsupported and partial commands do not route',async()=>{
 for(const text of ['Hi','What is Notepad?','How can I open Notepad?','Open notepad?','Do not open notepad','“open notepad”','Tell me how to open Notepad','open notepad and run terminal','open calculator & whoami','open calculator then download games','Nexus, run arbitrary code','Research photosynthesis','open notepad\nopen calculator'])a.equal(await route(text),null,text)
})
