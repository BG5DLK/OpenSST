// Controlled software scheduling plus one short, real-time browser smoke run.
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const task='SST';
const url='https://qa3.invalid/';
const file=path.join(__dirname,'..',task+'_revised.html');

async function open(browser,controlled) {
  const page=await browser.newPage({offline:true});
  const errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  await page.route(url,route=>route.fulfill({path:file,contentType:'text/html; charset=utf-8'}));
  if(controlled) await page.addInitScript(()=>{
    let time=1000,id=0;
    const callbacks=new Map();
    Object.defineProperty(performance,'now',{value:()=>time});
    window.requestAnimationFrame=fn=>{callbacks.set(++id,fn);return id;};
    window.cancelAnimationFrame=key=>callbacks.delete(key);
    window.qaAdvance=delta=>{
      time+=delta;
      const ready=[...callbacks.values()];
      callbacks.clear();
      ready.forEach(fn=>fn(time));
    };
  });
  await page.goto(url);
  return {page, close:async()=>{assert.deepEqual(errors,[]);await page.close();}};
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
  try {
    for(const gap of [16,50,100,250,500,1000]){
      const {page,close}=await open(browser,true);
      const outcome=await page.evaluate(({task,gap})=>{
        if(task==='SST'){
          document.documentElement.requestFullscreen=()=>Promise.reject(new Error('headless'));
          Object.assign(CFG,{stopSig:'visual',blocks:1});
          startSession(true);
          for(let i=0;i<33;i++) qaAdvance(16);
          const original=currentTrial;
          qaAdvance(gap);
          const result={state:original.state,reasons:acquisition.events.map(e=>e.event_type),
            completed:trialsLog.filter(e=>e.state==='completed').length};
          interruptSession('user');
          return result;
        }
        runner=new Runner({...readCfg(),paradigm:'cpt-x',trials:20,dur:250,isi:1000,isiVar:'fixed'},{subject:'QA'});
        runner.start('test');
        qaAdvance(16);
        const original=runner.events[0];
        for(let i=0;i<3;i++) qaAdvance(gap);
        const result={state:original.state,paused:runner.paused,reason:runner.pauseReason||null,completed:runner.events.filter(e=>e.state==='completed').length};
        runner.finish(true);
        return result;
      },{task,gap});
      if(task==='SST') {
        assert.equal(outcome.state,gap>=250?'interrupted':'presented');
        assert.equal(outcome.reasons.includes('pause'),gap>=250);
      } else {
        assert.equal(outcome.paused,gap>80);
        assert.equal(outcome.reason,gap>80?'timing_drift':null);
        assert.equal(outcome.state,gap>80?'interrupted':'presented');
      }
      assert.equal(outcome.completed,0);
      console.log('PASS injected frame '+gap+' ms '+JSON.stringify(outcome));
      await close();
    }
    const {page,close}=await open(browser,false);
    await page.evaluate(task=>{
      if(task==='SST'){
        document.documentElement.requestFullscreen=()=>Promise.reject(new Error('headless'));
        Object.assign(CFG,{stopSig:'visual',tpb:4,blocks:1,maxRT:440,fix:200,itiMin:180,itiMax:250,ssdInit:100});
        startSession(true);
      } else {
        runner=new Runner({...readCfg(),paradigm:'cpt-x',trials:4,dur:250,isi:280,isiVar:'fixed'},{subject:'QA'});
        runner.start('test');
      }
    },task);
    const blocking=await page.evaluate(()=>new Promise(resolve=>{
      setTimeout(()=>{
        const time=performance.now();
        while(performance.now()-time<68) { /* deliberately busy in this test */ }
        resolve(performance.now()-time);
      },80);
    }));
    assert.ok(blocking>=68);
    await page.locator(task==='SST'?'#view-results:not(.hidden)':'#view-report.active').waitFor({state:'visible',timeout:12000});
    const observed=await page.evaluate(task=>task==='SST'?{
      complete:currentReport.quality.records.completed,longTasks:Clock.getSessionStats().longTasks
    }:{complete:runner.sessionSummary.n,longTasks:runner.sessionSummary.timingQuality.longTasks},task);
    assert.equal(observed.complete,4);
    assert.ok(observed.longTasks>=1);
    console.log('PASS real-time four-record browser run with '+blocking.toFixed(1)+' ms active block and '+observed.longTasks+' Long Tasks record(s)');
    await close();
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
