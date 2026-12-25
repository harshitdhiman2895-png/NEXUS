'use strict'
// A notification contains a result identifier only. Never cache account content.
const idPattern=/^mcresult_\d{13}_[a-f0-9]{32}$/
self.addEventListener('push',event=>{
 let id;try{id=event.data.json().id}catch{}
 if(!idPattern.test(id||''))return
 event.waitUntil(self.registration.showNotification('NEXUS task update',{
  body:'Your PC has a task result. Open NEXUS to hear it.',tag:id,data:{id},icon:'icon.png'
 }))
})
self.addEventListener('notificationclick',event=>{
 event.notification.close()
 const id=event.notification.data?.id
 if(!idPattern.test(id||''))return
 const url=new URL('./',self.registration.scope);url.searchParams.set('result',id)
 event.waitUntil(self.clients.openWindow(url.href))
})
