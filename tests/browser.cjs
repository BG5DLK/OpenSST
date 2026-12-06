const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const fs=require('node:fs/promises');
const {chromium,firefox}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root=path.resolve(__dirname,'..');
const save=process.env.SAMPLE_DIR;
const sst='SST_revised.html';
let passed=0;
function pass(text){passed++; console.log('PASS '+text);}
// Full sessions drive each 16 ms frame without a real timer delay per frame.
async function installProtocolClock(page) {
  await page.addInitScript(()=>{
    let now=1000, nextId=0, resume;
    const timers=new Map(), channel=new MessageChannel();
    channel.port1.onmessage=()=>resume();
    const flush=()=>new Promise(resolve=>{resume=resolve;channel.port2.postMessage(null);});
    const schedule=(callback,at)=>{
      const id=++nextId;
      timers.set(id,{at,callback});
      return id;
    };
    Object.defineProperty(performance,'now',{value:()=>now});
    window.requestAnimationFrame=fn=>schedule(()=>fn(now),now+16-now%16);
    window.cancelAnimationFrame=id=>timers.delete(id);
    window.setTimeout=(fn,delay=0,...args)=>schedule(()=>fn(...args),now+Math.max(0,Number(delay)||0));
    window.clearTimeout=id=>timers.delete(id);
    window.advanceProtocolClock=async (ms,skip=false)=>{
      const limit=now+ms;
      if (skip) for (const timer of timers.values()) timer.at=Math.max(limit,timer.at);
      while (true) {
        let firstId=null, first=null;
        for (const [id,timer] of timers) {
          if (timer.at<=limit && (!first||timer.at<first.at)) { firstId=id; first=timer; }
        }
        if (!first) break;
        timers.delete(firstId);
        now=first.at;
        first.callback();
        await flush();
      }
      now=limit;
    };
  });
}
async function pageFor(browser,file,viewport={width:1200,height:800},fullProtocol=false) {
  const context=await browser.newContext({viewport,offline:true,acceptDownloads:true});
  const page=await context.newPage(), errors=[], network=[];
  page.on('pageerror',err=>errors.push(String(err)));
  const localFile=browser.browserType().name()==='firefox';
  const url=localFile?pathToFileURL(path.join(root,file)).href:'https://experiment.invalid/'+file;
  if (!localFile) await page.route(url,route=>route.fulfill({path:path.join(root,file),contentType:'text/html; charset=utf-8'}));
  page.on('request',req=>{if (req.url()!==url && /^https?:/.test(req.url())) network.push(req.url());});
  page.on('dialog',d=>d.accept());
  if (fullProtocol) await installProtocolClock(page);
  else {
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now()+4000));
  }
  await page.goto(url);
  if (!fullProtocol) await page.evaluate(() => {
    // Browser automation input timestamps need the same origin as the installed virtual clock.
    Object.defineProperty(Event.prototype,'timeStamp',{configurable:true,get(){return performance.now();}});
  });
  return {page,context,finish:async()=>{assert.deepEqual(errors,[]); assert.deepEqual(network,[]);await context.close();}};
}
async function download(page,id,name) {
  const future=page.waitForEvent('download');
  await page.locator(id).click();
  const file=await future;
  const filename=await file.path();
  if (save) await file.saveAs(path.join(save,name));
  const text=await fs.readFile(filename,'utf8');
  assert.ok(text.startsWith('\uFEFFrecord_type,'));
  assert.ok(text.includes(',metric_id,'));
  assert.ok(!text.includes('NaN'));
  return text;
}
async function defaultCheck(browser,which) {
  const {page,finish}=await pageFor(browser,sst);
  const value=await page.evaluate(()=>Object.assign({},CFG));
  const expected=
    {pid:'P01',session:'1',goPractice:10,practice:24,tpb:60,blocks:4,stopProb:.25,ssdInit:250,ssdStep:50,
      fix:500,maxRT:1250,itiMin:800,itiMax:1200,keys:'arrows',stopSig:'both',sepSsd:true,mainFb:false};
  for(const [k,v] of Object.entries(expected)) assert.equal(value[k],v,k);
  await finish(); pass(which+' default settings '+sst);
}
async function runSst(browser,which) {
  const {page,finish}=await pageFor(browser,sst);
  await page.locator('#license-close').click();
  await page.evaluate(()=>{
    for (const [id,value] of Object.entries({'cfg-stopsig':'visual','cfg-gopractice':2,'cfg-practice':8,'cfg-tpb':20,'cfg-blocks':1,
      'cfg-fix':200,'cfg-maxrt':650,'cfg-iti1':200,'cfg-iti2':301,'cfg-pid':'=P01'})) document.getElementById(id).value=value;
    document.documentElement.requestFullscreen=()=>Promise.reject(new Error('Test without fullscreen'));
    const original=Data.session;
    Data.session=(...args)=>({...original(...args),seed:'browser-sst-sequence-v1'});
  });
  await page.locator('#btn-start').click();
  await page.locator('#btn-practice').click();
  await page.clock.runFor(19000);
  await page.locator('#btn-continue').click();
  const seq=await page.evaluate(()=>trialsLog.filter(t=>t.phase==='main').map(t=>[t.type,t.dir]));
  assert.equal(seq.length,20);
  for(let i=0;i<20;i++) {
    for(let j=0;j<30;j++) {
      const visible=await page.evaluate(i=>currentTrial?.ordinal===i&&activeStage==='stim',i);
      if (visible) break;
      await page.clock.runFor(35);
    }
    if(i%2===0){
      await page.clock.runFor(110);
      await page.keyboard.press(seq[i][1]==='left'?'ArrowLeft':'ArrowRight');
      await page.keyboard.down(seq[i][1]==='left'?'ArrowLeft':'ArrowRight');
      await page.keyboard.down(seq[i][1]==='left'?'ArrowLeft':'ArrowRight');
      await page.keyboard.up(seq[i][1]==='left'?'ArrowLeft':'ArrowRight');
    }
    await page.clock.runFor(530);
  }
  await page.clock.runFor(2000);
  await page.locator('#view-results:not(.hidden)').waitFor({state:'visible'});
  const q=await page.evaluate(()=>currentReport.quality);
  assert.equal(q.records.completed,20); assert.deepEqual(q.issues,[]);
  assert.equal(await page.locator('.research-core tbody tr').count(),6);
  await page.locator('.research-heading select').selectOption('en');
  assert.equal(await page.locator('.research-heading h2').textContent(),'Results report');
  await page.locator('.research-audit.research-trials summary').click();
  assert.equal(await page.locator('#trial-table tbody tr').count(),30);
  const csv=await download(page,'#btn-export-all','SST_'+which+'.csv');
  assert.ok(csv.includes("'=P01"));
  assert.ok(csv.includes('key_repeat'));
  if (which==='Chromium') {
    const pdf=await page.pdf({preferCSSPageSize:true,path:process.env.PDF_DIR&&path.join(process.env.PDF_DIR,'SST_print.pdf')});
    assert.equal(pdf.subarray(0,4).toString(),'%PDF');
  }
  await page.locator('#btn-restart').click();
  await page.locator('#view-setup:not(.hidden)').waitFor({state:'visible'});
  await finish();pass(which+' SST practice → main → report → CSV → restart');
}
async function edges(browser){
  const t=await pageFor(browser,sst);
  await t.page.evaluate(()=>{
    Object.assign(CFG,{stopSig:'audio',tpb:20,blocks:1,fix:200,maxRT:600,itiMin:200,itiMax:300,ssdInit:60});
    document.documentElement.requestFullscreen=()=>Promise.reject(new Error('test'));
    playTone=()=>({ok:false,at:null});
    startSession(true);
  });
  for(let j=0;j<20;j++) {
    await t.page.clock.runFor(950);
    if (await t.page.evaluate(()=>trialsLog.some(e=>e.state==='technical_invalid'))) break;
  }
  await t.page.evaluate(()=>interruptSession('user'));
  const s=await t.page.evaluate(()=>({n:currentReport.summary.nStop,invalid:trialsLog.find(t=>t.technicalReason==='stop_audio_failed').state,
    updates:trialsLog.filter(t=>t.technicalReason==='stop_audio_failed'&&Number.isFinite(t.ssdStepApplied)).length}));
  assert.deepEqual(s,{n:0,invalid:'technical_invalid',updates:0});
  await t.finish();pass('Chromium SST audio failure is excluded and does not update staircase');
}
async function acquisitionRegressions(browser,which) {
  const s=await pageFor(browser,sst);
  const actual=await s.page.evaluate(async()=>{
    let now=100, frame;
    Object.defineProperty(performance,'now',{value:()=>now});
    Clock.sub=fn=>{frame=fn;}; Clock.start=()=>{}; Clock.unsub=()=>{};
    Object.assign(CFG,{stopSig:'audio',fix:500,maxRT:1250,sepSsd:false,ssdMin:50,ssdMax:1500,ssdStep:50});
    async function trial(delay) {
      ssdState={both:1000}; let cancelled=false;
      playTone=()=>({ok:true,at:now,output:now+delay,cancel:()=>{cancelled=true;}});
      const stop={type:'stop',dir:'right',phase:'main',outcome:null};
      const done=presentTrial(stop,'main');
      now+=500; frame(now);
      now+=1225; frame(now);
      now+=25; frame(now);
      await done; settleSstTrial();
      return {outcome:stop.outcome,state:stop.state,reason:stop.technicalReason??null,nextSSD:ssdState.both,cancelled};
    }
    const outcomes=[await trial(50),await trial(25),await trial(10)];

    showView('view-instructions');
    const gates=[], starts=[];
    runAudioPreflight=()=>new Promise(resolve=>gates.push(resolve));
    startSession=skip=>{starts.push(skip); showTask();};
    document.getElementById('audio-confirm').checked=true;
    const practice=document.getElementById('btn-practice');
    const skip=document.getElementById('btn-skip');
    practice.click(); skip.click();
    const held=practice.disabled && skip.disabled;
    for(const release of gates) release(true);
    await Promise.resolve(); await Promise.resolve();
    return {outcomes,startup:{pending:gates.length,held,starts,released:!practice.disabled && !skip.disabled}};
  });
  const invalid={outcome:'technical_invalid',state:'technical_invalid',reason:'stop_audio_output_after_deadline',nextSSD:1000,cancelled:true};
  assert.deepEqual(actual.outcomes,[invalid,invalid,{outcome:'success',state:'completed',reason:null,nextSSD:1050,cancelled:false}]);
  assert.deepEqual(actual.startup,{pending:1,held:true,starts:[false],released:true});
  await s.finish();
  pass(which+' SST deadline exclusions and single-session startup');
}
async function roundTwoBoundaries(browser,which) {
  const s=await pageFor(browser,sst);
  const late=await s.page.evaluate(async()=>{
    let frame, now=1000;
    Object.defineProperty(performance,'now',{value:()=>now});
    Clock.sub=fn=>{frame=fn}; Clock.unsub=()=>{}; Clock.start=()=>{};
    Object.assign(CFG,{stopSig:'visual',sepSsd:true}); ssdState={left:250,right:250};
    taskActive=true; acquisition={inputs:[],events:[]}; trialsLog=[];
    const send=(t,ts,repeat=false)=>{
      const e=new KeyboardEvent('keydown',{key:t.dir==='left'?'ArrowLeft':'ArrowRight',repeat});
      Object.defineProperty(e,'timeStamp',{value:ts});
      window.dispatchEvent(e);
      const r=acquisition.inputs.at(-1); return [r.event_class,r.trial_id??null];
    };
    async function finish(dir,id,type='stop') {
      const t={id,type,dir,phase:'main',state:'planned'};
      trialsLog.push(t);
      const done=presentTrial(t,'main');
      now+=500; frame(now); now+=(t.ssd??250); frame(now); now=t.windowEndAt; frame(now); await done;
      return t;
    }
    const initial=await finish('left','before');
    const duplicateRepeat=send(initial,initial.t0+450,true);
    const atCutoff=send(initial,initial.windowEndAt);
    const beforeCommit=send(initial,initial.windowEndAt-1);
    settleSstTrial();
    const afterBefore=ssdState.left;
    const committed=await finish('left','committed'); settleSstTrial();
    const descendant=await finish('left','descendant'); settleSstTrial();
    const other=await finish('right','other'); settleSstTrial();
    const afterCommit=send(committed,committed.t0+400);
    const later=await finish('left','later'); settleSstTrial();
    const go=await finish('right','go','go');
    const delayedGo=send(go,go.windowEndAt-1); settleSstTrial();
    return {duplicateRepeat,atCutoff,beforeCommit,afterBefore,afterCommit,delayedGo,
      trials:[initial,committed,descendant,other,later,go].map(t=>[t.id,t.state,t.technicalReason??null,t.ssdAfterUpdate??null]),
      ssd:ssdState};
  });
  assert.deepEqual(late,{duplicateRepeat:['key_repeat','before'],atCutoff:['window_outside',null],
    beforeCommit:['late_in_window','before'],afterBefore:250,afterCommit:['late_in_window','committed'],
    delayedGo:['late_in_window','go'],trials:[
      ['before','technical_invalid','late_response_after_settlement',null],
      ['committed','technical_invalid','late_response_after_settlement',300],
      ['descendant','technical_invalid','ssd_after_late_input',350],
      ['other','completed',null,300],['later','technical_invalid','ssd_after_late_input',400],
      ['go','technical_invalid','late_response_after_settlement',null]],ssd:{left:400,right:300}});
  await s.finish(); pass(which+' SST in-window delayed input before/after SSD commit, deadline and independent staircases');
}

async function fullDefault(browser,which) {
  const {page,finish}=await pageFor(browser,sst,undefined,true);
  const task='SST';
  await page.locator('#license-close').click();
  await page.evaluate(()=>{
    document.documentElement.requestFullscreen=()=>Promise.reject(new Error('Headless fixture'));
    runAudioPreflight=async()=>true;
    playTone=()=>({ok:true,at:performance.now(),output:performance.now()+15,cancel:()=>{}});
    const make=Data.session;
    Data.session=(...args)=>({...make(...args),seed:'round-two-sst'});
    const original=setStage;
    setStage=(stage,e,msg)=>{
      original(stage,e,msg);
      if (stage!=='stim') return;
      const respond=e.type==='go'?e.idx%19!==0:e.idx%2===0;
      if (!respond) return;
      setTimeout(()=>{
        const key=e.type==='go'&&e.idx%13===0?(e.dir==='left'?'ArrowRight':'ArrowLeft'):(e.dir==='left'?'ArrowLeft':'ArrowRight');
        const event=new KeyboardEvent('keydown',{key});
        Object.defineProperty(event,'timeStamp',{value:performance.now()});
        window.dispatchEvent(event);
      },310+e.idx%5*45);
    };
  });
  await page.locator('#btn-start').click();
  await page.locator('#audio-confirm').check();
  await page.locator('#btn-practice').click();
  const config=await page.evaluate(()=>({formal:CFG.blocks*CFG.tpb,practice:CFG.goPractice+CFG.practice,blocks:CFG.blocks}));
  assert.equal(config.formal,240);
  assert.equal(config.practice,34);
  let breaks=0;
  for (let j=0;j<140;j++) {
    const state=await page.evaluate(()=>({
      report:!document.getElementById('view-results').classList.contains('hidden'),
      overlay:!document.getElementById('view-break').classList.contains('hidden')
    }));
    if (state.report) break;
    if (state.overlay) {
      if (breaks===1) await page.evaluate(()=>advanceProtocolClock(180000,true));
      breaks++;
      await page.locator('#btn-continue').click();
    }
    await page.evaluate(()=>advanceProtocolClock(16000));
  }
  assert.equal(breaks,config.blocks);
  const records=await page.evaluate(()=>{
    const report=currentReport;
    const all=trialsLog;
    const session=acquisition;
    const active=session.events.filter(e=>e.event_type==='active_clock_segment'&&e.phase==='main');
    const [first,second]=active;
    const formal=all.filter(e=>e.phase==='main'&&e.kind!=='extra');
    return {formal:formal.length,practice:all.filter(e=>e.phase==='practice'&&e.kind!=='extra').length,
      counted:report.quality.records.completed,status:report.quality.technicalStatus,
      stops:formal.filter(e=>e.type==='stop').length,active:active.length,
      omittedBreak:second.event_time_perf_ms-first.event_end_perf_ms,
      inputs:session.inputs.length};
  });
  assert.equal(records.formal,config.formal); assert.equal(records.counted,config.formal);
  assert.equal(records.practice,config.practice); assert.equal(records.status,'completed');
  assert.equal(records.active,config.blocks); assert.ok(records.omittedBreak>=180000); assert.ok(records.inputs>0);
  assert.equal(records.stops,60);
  await download(page,'#btn-export-all',task+'_default_'+which+'.csv');
  await finish(); pass(which+' '+task+' full default: '+config.practice+' practice, '+config.formal+' formal, '+config.blocks+' blocks, 180 s break');
}

async function thirdRound(browser,which) {
  const {page,finish}=await pageFor(browser,sst);
  const cases=await page.evaluate(async()=>{
    let now=1000, frame;
    Object.defineProperty(performance,'now',{value:()=>now});
    Clock.sub=fn=>{frame=fn;}; Clock.start=()=>{}; Clock.unsub=()=>{};
    Object.assign(CFG,{sepSsd:false,fix:500,maxRT:1250,ssdStep:50});
    acquisition={inputs:[],events:[]}; taskActive=true;
    const outcomes=[];
    function send(ts){
      const key=new KeyboardEvent('keydown',{key:'ArrowLeft'});
      Object.defineProperty(key,'timeStamp',{value:ts});
      window.dispatchEvent(key);
      return acquisition.inputs.at(-1).event_class;
    }
    for(const mode of ['visual','audio','both']) for(const offset of [-.125,0,.125]){
      const trial={id:mode+offset,dir:'left',type:'stop',state:'planned',phase:'main'};
      trialsLog=[trial]; ssdState={both:250}; CFG.stopSig=mode;
      playTone=()=>({ok:true,at:now,output:now+15,cancel(){}});
      const done=presentTrial(trial,'main');
      now+=500; frame(now); now+=250; frame(now);
      const anchor=now+(mode==='audio'?15:0);
      now=anchor+25;
      const reject=send(now+1);
      const event=send(anchor+offset);
      await done; settleSstTrial();
      outcomes.push([reject,event,trial.outcome,trial.ssdAfterUpdate]);
    }
    return outcomes;
  });
  const expected=[['invalid_timestamp','before_stop','early',200],['invalid_timestamp','accepted','fail',200],['invalid_timestamp','accepted','fail',200]];
  assert.deepEqual(cases,[...expected,...expected,...expected]);
  await finish();
  pass(which+' SST visual/tone/dual signal exact boundaries, timestamp validity and unchanged SSD steps');
}
(async()=>{
  for (const which of process.argv.slice(2).length?process.argv.slice(2):['Chromium','Firefox']) {
    const browser=which==='Chromium'?await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']}):await firefox.launch();
    try{
      await defaultCheck(browser,which);
      await runSst(browser,which);
      await acquisitionRegressions(browser,which);
      await roundTwoBoundaries(browser,which);
      await thirdRound(browser,which);
      await fullDefault(browser,which);
      if(which==='Chromium') await edges(browser);
    } finally {await browser.close();}
  }
  console.log(passed+' browser checks passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
