"use strict";
const {app,dialog,safeStorage} = require("electron");
const fs = require("node:fs"), path = require("node:path");
const {auth} = require("../cloud/firebase");
const {GoogleAuthProvider,signInWithCredential,signOut,setPersistence,inMemoryPersistence} = require("firebase/auth");
const {authorize,credentials} = require("./google");
const file = () => path.join(app.getPath("userData"),"nexus-google-v1.bin");
const remove = () => fs.rmSync(file(),{force:true});
let pending = false;
async function exclusive(fn) {
  if (pending) throw Error("Account busy");
  pending = true;
  try {
    if (auth.app.options.projectId !== "nexux-93741") throw Error("Wrong project");
    return await fn();
  } finally { pending = false; }
}
async function save(uid,refresh,client) {
  if (!refresh || !(await safeStorage.isAsyncEncryptionAvailable())) throw Error("Cannot persist");
  const bytes = await safeStorage.encryptStringAsync(JSON.stringify({uid,refresh,client:client.client_id}));
  const tmp = file()+"."+require("node:crypto").randomUUID();
  try {
    fs.writeFileSync(tmp,bytes,{flag:"wx",mode:0o600});
    fs.renameSync(tmp,file());
  } finally { fs.rmSync(tmp,{force:true}); }
}
async function authenticate(tokens,expected) {
  if (!tokens.id_token && !tokens.access_token) throw Error("No Google credential");
  const credential=GoogleAuthProvider.credential(tokens.id_token || null,tokens.id_token ? null : tokens.access_token);
  const {user}=await signInWithCredential(auth,credential);
  if (!user?.uid || (expected && user.uid!==expected)) {
    await signOut(auth);
    throw Error("Unexpected account");
  }
  return user.uid;
}
async function restore() {
  await app.whenReady();
  await setPersistence(auth,inMemoryPersistence);
  if (!fs.existsSync(file())) return;
  try {
    const client=credentials();
    const decoded=await safeStorage.decryptStringAsync(fs.readFileSync(file()));
    const saved=JSON.parse(decoded.result);
    if (!saved.uid || !saved.refresh || saved.client!==client.client_id) throw Error("Invalid session");
    const body=new URLSearchParams({grant_type:"refresh_token",client_id:client.client_id,refresh_token:saved.refresh});
    if(client.client_secret) body.set("client_secret",client.client_secret);
    const response=await fetch("https://oauth2.googleapis.com/token",{
      method:"POST",body,redirect:"error",signal:AbortSignal.timeout(15000)
    });
    const tokens=await response.json();
    if(!response.ok) {
      if(tokens.error==="invalid_grant") remove();
      throw Error("Refresh unavailable");
    }
    await authenticate(tokens,saved.uid);
    if(tokens.refresh_token || decoded.shouldReEncrypt) await save(saved.uid,tokens.refresh_token || saved.refresh,client);
    console.log("[NEXUS AUTH] Session restored.");
  } catch {
    if(auth.currentUser) await signOut(auth);
    const choice=await dialog.showMessageBox({type:"warning",title:"NEXUS",
      message:"Could not restore your account.",
      detail:"Check your connection or sign in again. You can also forget this device's saved login.",
      buttons:["Continue as guest","Forget saved login"],defaultId:0,cancelId:0});
    if(choice.response===1) remove();
  }
}
let startup;
function ready(){return startup ??= restore();}
async function signIn(openBrowser){
  await ready();
  return exclusive(async()=>{
    if(auth.currentUser) throw Error("Sign out before switching accounts");
    const client=credentials();
    const answer=await dialog.showMessageBox({title:"NEXUS",type:"question",
      message:"Stay signed in on this Windows account?",
      detail:"NEXUS can encrypt and save a login token for restart. Anyone using this Windows login could open your account. Chats and memories are not synced.",
      buttons:["This session only","Stay signed in","Cancel"],defaultId:0,cancelId:2});
    if(answer.response===2) throw Error("Cancelled");
    const remember=answer.response===1;
    const tokens=await authorize(openBrowser,client,180000,remember);
    remove();
    const uid=await authenticate(tokens);
    if(remember){
      try { await save(uid,tokens.refresh_token,client); }
      catch { await dialog.showMessageBox({type:"warning",message:"Signed in for this session only. The saved login could not be created."}); }
    }
    return {uid};
  });
}
async function logout(){
  await ready();
  return exclusive(async()=>{remove();await signOut(auth);});
}
module.exports={signIn,logout,ready};
