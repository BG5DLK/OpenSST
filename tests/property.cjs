const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const seed=Number(process.argv[2]??20261206)>>>0;
let state=seed, handled=1000;
const origin=1760000000000;
function integer(lo,hi) {
  state=(Math.imul(1664525,state)+1013904223)>>>0;
  return lo+Math.floor((state/4294967296)*(hi-lo+1));
}
const pick=choices=>choices[integer(0,choices.length-1)];
const doc={getElementById:()=>null,addEventListener(){}};
const context={document:doc,module:{exports:{}},performance:{now:()=>handled,timeOrigin:origin},
  crypto:require('node:crypto').webcrypto,TextEncoder};
const html=fs.readFileSync(path.join(__dirname,'..','SST_revised.html'),'utf8');
const source=html.match(/<script>([\s\S]*?)<\/script>/)[1];
vm.runInNewContext(source+'\n'+'Object.assign(module.exports,{setDesign:(p,rng)=>{CFG.stopProb=p;sequenceRandom=rng},resetStaircases:()=>{ssdState={left:250,right:250};CFG.sepSsd=true},updateStaircase,currentSSD:dir=>ssdState[dir]})',context);
const app=context.module.exports;
const rowsOf=(n,make)=>Array.from({length:n},(_,i)=>make(i));
const count=(rows,fn)=>rows.filter(fn).length;
const checkFinite=metrics=>{
  assert.ok(metrics.every(m=>m.estimate===null||Number.isFinite(m.estimate)));
  assert.equal(new Set(metrics.map(m=>[m.metric_id,m.condition_type,m.condition_value].join('|'))).size,metrics.length);
};
function forCases(n,group,fn) {
  let i=0;
  try { for(;i<n;i++) fn(i); }
  catch(e) { console.error('Reproduce: node tests/property.cjs '+seed+' (group '+group+', case '+i+')'); throw e; }
  console.log('PASS '+group+' '+n+' (seed '+seed+')');
}
forCases(10000,'input timing and pointer cases',i=>{
  const offset=integer(1,400), at=integer(900,1500);
  handled=at;
  const form=i%8;
  const ev=[
    {timeStamp:at-offset,type:'keydown'},
    {timeStamp:origin+at-offset,type:'keydown'},
    {timeStamp:at+offset,type:'keydown'},
    {timeStamp:Infinity,type:'keydown'},
    {timeStamp:at,type:'keydown',repeat:true},
    {timeStamp:at-offset,type:'pointerdown',button:2,isPrimary:true},
    {timeStamp:at-offset,type:'pointerdown',button:0,isPrimary:false},
    {timeStamp:at,type:'pointerdown',button:0,isPrimary:true}
  ][form];
  const expectedTime=[at-offset,at-offset,null,at,at,at-offset,at-offset,at][form];
  const expectedClass=['accepted','accepted','invalid_timestamp','accepted','key_repeat','ignored_pointer','ignored_pointer','accepted'][form];
  const s={inputs:[]};
  let calls=0;
  const actual=app.Data.input(s,ev,()=>({id:'t',t0:500}),()=>{calls++;return 'accepted';});
  assert.equal(actual,expectedClass);
  assert.equal(calls,expectedClass==='accepted'?1:0);
  assert.equal(s.inputs[0].event_time_perf_ms,expectedTime);
  assert.equal(s.inputs[0].event_handled_perf_ms,at);
  if(form===7) assert.equal(s.inputs[0].event_reason,null);
});
const cfg={...app.DEFAULT_CONFIG};
forCases(1200,'frozen stimulus draws',i=>{
  const n=integer(20,175), p=integer(10,50)/100, key='fixture-'+seed+'-'+i;
  const build=()=>{
    app.setDesign(p,app.Data.rng(key));
    return app.buildBlock(n,'main');
  };
  const a=build(),b=build();
  assert.equal(JSON.stringify(a),JSON.stringify(b));
  assert.equal(a.length,n);
  const stop=a.filter(t=>t.type==='stop'),go=a.filter(t=>t.type==='go');
  assert.equal(stop.length,Math.round(n*p));
  for(const group of [stop,go]) assert.equal(count(group,t=>t.dir==='left'),Math.ceil(group.length/2));
});
function behavior(n,i,deep=false) {
  const rows=rowsOf(n,ordinal=>{
    const type=integer(0,3)===0?'stop':'go', phase=integer(0,12)===0?'practice':'main';
    const outcome=type==='go'?pick(['correct','wrong','omission']):pick(['success','fail','early']);
    const state=pick(['completed','completed','completed','interrupted','technical_invalid','not_presented']);
    const rt=['success','omission'].includes(outcome)?null:pick([-1,1250,integer(0,1249),integer(0,1249)]);
    return {id:'t'+ordinal,block:Math.floor(ordinal/60)+1,ordinal:ordinal%60,segment:1+Math.floor(ordinal/60),
      t0:ordinal*2000,activeOnsetMs:ordinal*2000,dir:pick(['left','right']),type,phase,outcome,state,rt,ssd:integer(50,1000)};
  });
  const valid=rows.filter(t=>t.state==='completed'&&t.phase==='main');
  const go=valid.filter(t=>t.type==='go'&&(t.outcome==='omission'||(t.rt>=0&&t.rt<1250)));
  const stop=valid.filter(t=>t.type==='stop'&&(t.outcome==='success'||(t.rt>=0&&t.rt<1250)));
  const report=app.computeSummary(rows,cfg,false,!deep);
  assert.equal(report.nGo,go.length);
  assert.equal(report.nStop,stop.length);
  assert.equal(report.nGo,report.nWrong+report.nGoCorr+report.nOmit);
  const responded=count(stop,t=>t.outcome!=='success');
  assert.equal(report.stopSucc+responded,report.nStop);
  assert.equal(report.pRespond,stop.length?100*(responded/stop.length):null);
  assert.equal(report.nEarly,count(stop,t=>t.outcome==='early'));
  if(deep) checkFinite(report.metrics);
}
forCases(10000,'scoring trajectory cases',i=>behavior(integer(1,18),i,i%25===0));
forCases(100,'full-size scoring sessions',i=>behavior(240,i,true));
forCases(1000,'two-track SSD state sequences',i=>{
  const next={left:250,right:250};
  app.resetStaircases();
  for(let j=0;j<24;j++){
    const dir=pick(['left','right']);
    const outcome=i%3===0?'success':i%3===1?'early':pick(['fail','success','early']);
    const state=j%7===0?'technical_invalid':'completed';
    const trial={type:'stop',dir,outcome,state};
    const before=next[dir];
    if(state==='completed') next[dir]=Math.min(1000,Math.max(50,before+(outcome==='success'?50:-50)));
    app.updateStaircase(trial);
    assert.equal(trial.ssdAfterUpdate,state==='completed'?next[dir]:undefined);
    assert.equal(app.currentSSD(dir),next[dir]);
  }
});
