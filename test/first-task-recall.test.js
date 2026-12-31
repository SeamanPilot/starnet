/* node test/first-task-recall.test.js — THE FIRST TASK IS NEVER LOST TO A FAILED RUN (bug 159d44fc).

   YOUR FIRST TASK → "Start this task" sends the Commander's task for them (PitchStore.startHandoff → launchDirective →
   Chat.send). The composer's ArrowUp recall (chat.js sentHistory) was filled only by the composer's own Enter paths, so
   when that first run failed at the provider the composer was empty and ArrowUp brought back nothing: a beginner had to
   retype their very first task. This proves:
     1. a launched hand-off records the exact task in the composer's recall (Chat.rememberSent), once;
     2. a launch that did not go out records nothing (the task goes back into the composer instead, as before);
     3. chat.js exposes rememberSent as the composer's own recordSent (same dedupe, same cap, same reset rules);
     4. a run the PROVIDER failed brings the hand-off back with the task in its box, also after a reload; a retry that gets
        through completes it; a stop, a success or another agent's failure does not bring it back. */
'use strict';
const fs = require('fs');
const path = require('path');
const A = require('./_assert.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');

global.Pitch = require('../frontend/app/pitch.js');
const mem = {};
global.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
global.U = { bus: A.makeBus() };
global.DossierStore = { summary: () => ({ known: [], blank: [] }) };
global.UnderstandingStore = { readiness: () => ({ ready: true, reasons: [] }) };
global.Dialogue = { node: async () => null, setStage() {} };
const { PitchStore } = require('../frontend/app/pitchstore.js');

(async () => {
  // ---- 1 + 2. the hand-off launch makes the task recallable ----
  {
    const remembered = [], prefilled = [];
    let allow = false;
    global.Chat = { isBusy: () => false, prefill: t => prefilled.push(t), rememberSent: t => remembered.push(t) };
    PitchStore.reset();
    PitchStore.init({ getPurpose: () => '', launchDirective: () => allow });
    PitchStore.armFirstMove('Build a tiny weather app');
    const task = 'Build a tiny weather app that shows tomorrow in Lisbon';
    A.eq(PitchStore.startHandoff(task), false, 'a launch that did not go out reports so');
    A.eq(remembered, [], 'a task that was never sent is not recorded as sent');
    A.eq(prefilled, [task], '…it goes back into the composer, as before');
    allow = true;
    A.eq(PitchStore.startHandoff(task), true, 'the launch goes out');
    A.eq(remembered, [task], 'the sent first task is in the composer\'s ArrowUp recall, exactly as sent');
    A.eq(PitchStore.handoffPending(), false, 'the hand-off is done');
    // an older page whose Chat has no rememberSent still launches
    global.Chat = { isBusy: () => false, prefill() {} };
    PitchStore.reset(); PitchStore.init({ getPurpose: () => '', launchDirective: () => true }); PitchStore.armFirstMove('x');
    A.eq(PitchStore.startHandoff('another task'), true, 'a Chat without rememberSent still launches');
    delete global.Chat;
  }

  // ---- 4. a provider failure brings the hand-off back ----
  {
    global.RunOutcome = require('../frontend/app/runoutcome.js');
    global.Chat = { isBusy: () => false, prefill() {}, rememberSent() {} };
    const tasks = new Set(['r1', 'r2', 'r3']);
    const deps = { getPurpose: () => '', launchDirective: () => true, wasTaskRun: id => tasks.has(id) };
    const end = (runId, reason, failureCode, agentId) => U.bus.emit('agent.run.end', { agentId: agentId || 'agent', runId, reason, turns: 0, usd: 0, ...(failureCode ? { failureCode } : {}) });
    const task = 'Sort my notes into three piles';
    const launch = () => { global.U.bus = A.makeBus(); PitchStore.reset(); PitchStore.init(deps); A.eq(PitchStore.startHandoff(task), true, 'the first task goes out'); };

    launch();
    end('chatter', 'error', 'unreachable'); end('r1', 'error', 'unreachable', 'crew-2');
    A.eq(PitchStore.handoffPending(), false, 'a run that is not the first task does not settle it');
    end('r1', 'error', 'unreachable');
    A.eq([PitchStore.handoffPending(), PitchStore._state().handoffDraft], [true, task], 'a provider failure brings the hand-off back, the task in its box');
    global.U.bus = A.makeBus(); PitchStore.init(deps);
    A.eq([PitchStore.handoffPending(), PitchStore._state().handoffDraft], [true, task], '...and it is still there after a reload');
    end('r2', 'error', 'rate_limit');
    A.eq(PitchStore.handoffPending(), true, 'a retry the provider fails too keeps it');
    end('r2', 'cancelled');
    A.eq(PitchStore.handoffPending(), true, 'a stopped retry keeps it');
    end('r3', 'done');
    A.eq(PitchStore.handoffPending(), false, 'a retry that gets through completes it');
    global.U.bus = A.makeBus(); PitchStore.init(deps);
    A.eq(PitchStore.handoffPending(), false, '...for good');

    for (const [reason, code] of [['done'], ['clarifying'], ['cancelled'], ['error', 'incomplete_work']]) {
      launch(); end('r1', reason, code);
      A.eq(PitchStore.handoffPending(), false, 'a first task that ended "' + (code || reason) + '" does not come back');
    }

    // the Commander sends it again from the message box and the provider fails that one too
    launch(); end('r1', 'error', 'overloaded');
    A.eq(PitchStore.noteCommsTask('Sort my notes, please'), true, 'sending it from COMMS completes the hand-off');
    end('r2', 'error', 'overloaded');
    A.eq([PitchStore.handoffPending(), PitchStore._state().handoffDraft], [true, 'Sort my notes, please'], '...until the provider fails that run as well');
    PitchStore.reset(); delete global.Chat;
  }

  // ---- 3. chat.js: rememberSent IS the composer's recordSent ----
  {
    const src = readFrontendFile('frontend/app/chat.js');
    const ret = src.lastIndexOf('return { init, load, paintTitle');
    A.ok(ret > 0 && /\brememberSent: recordSent\b/.test(src.slice(ret, src.indexOf('})();', ret))), 'Chat exports rememberSent as the composer\'s own recordSent');
  }

  A.report('first-task-recall');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
