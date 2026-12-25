"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createEngine } = require("./engine.cjs");
const { createExtendedDesktopEngine, getDesktopActions, resolveCheckFile, resolveWindowsApp } = require("./desktop.cjs");

test("only fixed Windows application names resolve", () => {
    assert.equal(resolveWindowsApp("notepad", "C:\\Windows"), "C:\\Windows\\System32\\notepad.exe");
    assert.throws(() => resolveWindowsApp("cmd.exe", "C:\\Windows"), /not approved/);
    assert.throws(() => resolveWindowsApp("../cmd.exe", "C:\\Windows"), /not approved/);
});

test("only registered actions and exact parameter shapes accepted", () => {
    const engine = createExtendedDesktopEngine();
    assert.throws(() => engine.submit("terminal.exec", { command: "echo hello" }), /not registered/);
    assert.throws(() => engine.submit("application.launch", { app: "powershell" }), /Invalid/);
    assert.throws(() => engine.submit("application.launch", { app: "notepad", args: ["file"] }), /Invalid/);
    assert.throws(() => engine.submit("project.syntax-check", { fileId: "../.env" }), /Invalid/);
});

test("read-only syntax checker checks an existing project module", async () => {
    const engine = createExtendedDesktopEngine();
    const job = engine.submit("project.syntax-check", { fileId: "engine" });
    const result = await engine.wait(job.id);
    assert.equal(result.status, "succeeded");
    assert.equal(result.result.syntaxValid, true);
    assert.equal(result.result.exitCode, 0);
});

test("syntax check does not execute source and reports invalid syntax", async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-syntax-test-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.mkdirSync(path.join(root, "core", "tasks"), { recursive: true });
    const target = path.join(root, "core", "tasks", "engine.cjs");
    const sentinel = path.join(root, "should-not-exist");
    fs.writeFileSync(target, 'require("node:fs").writeFileSync(' + JSON.stringify(sentinel) + ', "executed");');
    const engine = createEngine(getDesktopActions(root));
    let job = engine.submit("project.syntax-check", { fileId: "engine" });
    let result = await engine.wait(job.id);
    assert.equal(result.result.syntaxValid, true);
    assert.equal(fs.existsSync(sentinel), false);
    fs.writeFileSync(target, "const = ;");
    job = engine.submit("project.syntax-check", { fileId: "engine" });
    result = await engine.wait(job.id);
    assert.equal(result.status, "succeeded");
    assert.equal(result.result.syntaxValid, false);
    assert.notEqual(result.result.exitCode, 0);
});

test("unapproved paths rejected", () => {
    assert.throws(() => resolveCheckFile(process.cwd(), "../.env"), /not approved/);
});

const {EventEmitter}=require('node:events');
const {launchApp,probeWindow}=require('./desktop.cjs');
test('GUI task completes on accepted launch and independent window check, without exit',async()=>{
 const child=new EventEmitter();child.unref=()=>{child.unrefed=true};child.kill=()=>{throw Error('Do not close launched app')};
 const p=launchApp('calculator',new AbortController().signal,{platform:'win32',systemRoot:'C:\\Windows',stat:()=>({isFile:()=>true}),launch:(exe,args,opt)=>{assert.match(exe,/calc\.exe$/);assert.equal(opt.shell,false);queueMicrotask(()=>child.emit('spawn'));return child},confirm:async()=>true});
 const result=await p;assert.deepEqual(result,{app:'calculator',launchRequested:true,windowConfirmed:true});assert.equal(child.unrefed,true);
});
test('Unconfirmed GUI window is not reported as verified',async()=>{
 const child=new EventEmitter();child.unref=()=>{};child.kill=()=>{};
 const result=await launchApp('notepad',new AbortController().signal,{platform:'win32',systemRoot:'C:\\Windows',stat:()=>({isFile:()=>true}),launch:()=>{queueMicrotask(()=>child.emit('spawn'));return child},confirm:async()=>false});
 assert.equal(result.windowConfirmed,false);
});
test('Window check is fixed, scoped, bounded and distinguishes failure',async()=>{
 const signal=new AbortController().signal;
 const opts={systemRoot:'C:\\Windows',exec:(file,args,options,cb)=>{assert.match(file,/powershell\.exe$/i);assert.ok(args.at(-1).includes("CalculatorApp"));assert.ok(options.timeout<=3500);queueMicrotask(()=>cb(null,'OPEN'));return {kill(){}}}};
 assert.equal(await probeWindow('calculator',signal,opts),true);
 assert.equal(await probeWindow('evil',signal,opts),false);
 assert.equal(await probeWindow('calculator',signal,{...opts,exec:(_f,_a,_o,cb)=>{queueMicrotask(()=>cb(Error('no window'),''));return {kill(){}}}}),false)
});

test('accepted Windows PID settles without spawn or exit event, even if unref throws',async()=>{
 const child=new EventEmitter();child.pid=1234;child.unref=()=>{throw Error('unref unavailable')};child.kill=()=>{throw Error('must not close accepted app')};
 const result=await launchApp('calculator',new AbortController().signal,{platform:'win32',systemRoot:'C:\\Windows',stat:()=>({isFile:()=>true}),launch:()=>child,confirm:async()=>true});
 assert.deepEqual(result,{app:'calculator',launchRequested:true,windowConfirmed:true});
});
test('missing Windows process event and PID times out without false success',async()=>{
 const child=new EventEmitter();child.unref=()=>{};child.kill=()=>{};
 await assert.rejects(launchApp('calculator',new AbortController().signal,{platform:'win32',systemRoot:'C:\\Windows',stat:()=>({isFile:()=>true}),launch:()=>child,confirm:async()=>true}),/acceptance could not be verified/);
});
test('never-settling window probe has a deadline and does not claim a verified window',async()=>{
 const child=new EventEmitter();child.pid=1234;child.unref=()=>{};
 const result=await launchApp('calculator',new AbortController().signal,{platform:'win32',systemRoot:'C:\\Windows',stat:()=>({isFile:()=>true}),launch:()=>child,confirm:()=>new Promise(()=>{})});
 assert.equal(result.windowConfirmed,false);
});
