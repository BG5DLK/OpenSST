const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
function load(filename, supplement='', globals={}) {
  const code=fs.readFileSync(filename,'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
  const context={document:{getElementById:()=>null,addEventListener(){}},module:{exports:{}},...globals};
  vm.runInNewContext(code.replace("if (typeof document !== 'undefined') init();","")+'\n'+supplement,context,{filename});
  return context.module.exports;
}
let passed=0;
function check(name,fn) {fn(); passed++; console.log('PASS '+name);}
const sst=load(path.join(root,'SST_revised.html'),'Object.assign(module.exports,{CFG,planBlock,setSeed:r=>{sequenceRandom=r;}});');
const sCfg={...sst.DEFAULT_CONFIG};

const appr=(a,b,t=1e-7)=>assert.ok(Math.abs(a-b)<=t,a+' vs '+b);

const go=(outcome,rt)=>({state:'completed',type:'go',phase:'main',outcome,rt});
const stop=(outcome,ssd,rt,ssdActual)=>({state:'completed',type:'stop',phase:'main',outcome,ssd,rt,ssdActual,dir:'left'});

const metric=(m,id,type='overall',key='')=>m.metrics.find(x=>x.metric_id===id&&x.condition_type===type&&x.condition_value===key);

const sTrials=[go('correct',300),go('wrong',400),go('correct',500),go('omission',null),stop('early',200,190),stop('success',250,null,264)];
check('SST planned/mixed SSD, wrong direction, pre-signal and omission replacement',()=>{
  const m=sst.computeSummary(sTrials,sCfg);
  assert.equal(m.ssrtAudit.selectedGoRT,400); assert.equal(m.ssrtAudit.omissionReplacementN,1);
  assert.equal(m.ssrtAudit.rankIndex1Based,2); assert.equal(m.ssrtInt,175);
  assert.equal(metric(m,'ssrt_integration_software_mixed').estimate,168);
  assert.equal(m.ssrtStatus,'caution'); assert.equal(m.nWrong,1);
});
check('SST omission placeholder is audited but blocks an SSRT when half-rank rounds into omissions',()=>{
  const trials=[go('correct',400),go('omission',null),go('omission',null),stop('fail',250,220,260),stop('success',300,null,310)];
  const m=sst.computeSummary(trials,sCfg);
  assert.equal(m.ssrtAudit.rankIndex1Based,2); assert.equal(m.ssrtAudit.selectedGoRT,1250);
  assert.equal(m.ssrtInt,null);
  assert.equal(metric(m,'ssrt_integration').estimate,975);
  assert.equal(metric(m,'ssrt_integration').status,'invalid');
  assert.match(m.ssrtReason,/integration_rank_in_omissions/);
});
check('SST empty, extreme Stop responses, failed race check and nonpositive latency',()=>{
  for (const rows of [sTrials.slice(0,4),[...sTrials.slice(0,4),stop('success',250,null)],
      [go('correct',200),stop('fail',100,201),stop('success',200,null)],
      [go('correct',200),stop('fail',300,100),stop('success',300,null)]]) {
    const m=sst.computeSummary(rows,sCfg);
    assert.equal(m.ssrtInt,null); assert.equal(m.ssrtStatus,'invalid');
  }
  assert.equal(sst.computeSummary([...sTrials,{...stop('success',250,null),state:'technical_invalid'}],sCfg).nStop,2);
});
check('SST stale or malformed SSD values excluded; 0.25/0.75 are inclusive',()=>{
  const four=[stop('early',200,190),stop('success',250,null),stop('success',250,null),stop('success',250,null)];
  for (const stops of [four,[...four.slice(0,2),stop('early',200,190),stop('early',200,190)]]) {
    const m=sst.computeSummary([...sTrials.slice(0,4),...stops,stop('success',2000,null)],sCfg);
    assert.equal(m.nStop,4); assert.notEqual(m.ssrtStatus,'invalid');
  }
});

check('Type 7, sample SD, MAD, Wilson and finite missing moments',()=>{
  const d=sst.Stats.dist([100,200,300,400,500]);
  assert.equal(d.median,300); assert.equal(d.p90,460); assert.equal(d.iqr,200); assert.equal(d.mad,100);
  appr(d.sd,158.11388300841898); appr(d.excess_kurtosis,-1.2); assert.equal(d.skewness,0);
  appr(sst.Stats.wilson(5,10)[0],0.236593090512564); assert.equal(sst.Stats.dist([200]).sd,null);
});

check('SST seeded trial counts and repeatability',()=>{
  const series=seed=>{sst.setSeed(sst.Data.rng(seed));return sst.buildBlock(60,'main').map(x=>[x.type,x.dir]);};
  assert.deepEqual(series('A'),series('A')); assert.notDeepEqual(series('A'),series('B'));
  assert.equal(series('A').filter(t=>t[0]==='stop').length,15);
});

check('SST SSRT variants independently gate nonpositive estimates, mapped P(respond) and omission rank',()=>{
  const relevant=(summary,id)=>metric(summary,id);
  const responders=[300,320,350,360].map(rt=>go('correct',rt));
  const delays=[stop('fail',200,280,400),stop('success',200,null,400)];
  const summary=sst.computeSummary([...responders,...delays],sCfg);
  assert.notEqual(summary.ssrtStatus,'invalid');
  for(const id of ['ssrt_integration_software_mixed','ssrt_integration_mapped_stop_subset']) {
    assert.equal(relevant(summary,id).estimate,-80);
    assert.equal(relevant(summary,id).status,'invalid');
    assert.match(relevant(summary,id).reason,/nonpositive_ssrt/);
  }
  const subset=sst.computeSummary([...responders,stop('early',200,190,180),stop('early',200,190),stop('success',200,null),stop('success',200,null)],sCfg);
  assert.notEqual(subset.ssrtStatus,'invalid');
  assert.match(relevant(subset,'ssrt_integration_mapped_stop_subset').reason,/stop_response_probability/);
  const race=sst.computeSummary([...responders,stop('fail',200,380,200),stop('success',200,null,200),stop('early',200,190),stop('success',200,null)],sCfg);
  assert.notEqual(race.ssrtStatus,'invalid');
  assert.match(relevant(race,'ssrt_integration_mapped_stop_subset').reason,/race_model_check/);
  const omissions=sst.computeSummary([go('correct',300),go('correct',320),go('omission'),go('omission'),
    stop('fail',200,250),stop('success',200,null),stop('success',200,null),stop('success',200,null)],sCfg);
  assert.notEqual(omissions.ssrtStatus,'invalid');
  assert.match(relevant(omissions,'ssrt_median_historical').reason,/integration_rank_in_omissions/);
});

check('Post-error matching requires uninterrupted ordinal adjacency and a comparable reference',()=>{
  const rows=[['go','wrong',300],['go','correct',500],['stop','success',null],['go','correct',200],
    ['go','correct',300],['go','correct',350],['stop','early',100],['go','correct',250]]
    .map(([type,outcome,rt],ordinal)=>({type,outcome,rt,ordinal,block:1,segment:1,dir:'left'}));
  const correct=e=>e.outcome==='correct';
  const result=sst.Stats.matched(rows,e=>['correct','success'].includes(e.outcome)?'reference':e.outcome,
    e=>correct(e)?e.rt:null,correct,e=>e.type+':'+e.dir,e=>e.type==='go');
  const compare=label=>result.find(r=>r.condition_value===label&&r.metric_id==='post_rt_difference');
  assert.equal(compare('wrong').estimate,200); assert.equal(compare('early').estimate,50);
  const cluster=result.find(r=>r.metric_id==='error_after_error');
  assert.equal(cluster.n,2); assert.equal(cluster.ci_method,null);
});

check('CSV escapes formula prefixes and preserves numbers and CRLF',()=>{
  const esc=sst.Data.escCSV;
  assert.equal(esc(' =SUM(1)'),"' =SUM(1)"); assert.equal(esc(-1),'-1');
  assert.equal(esc('a\r\n"b"'),'"a\r\n""b"""'); assert.equal(esc(Infinity),'');
});

if (process.argv[2]) check('Frozen HTML: CSV header and protocol behavior match supplied baseline',()=>{
  const baseline=load(process.argv[2],'Object.assign(module.exports,{DEFAULT_CONFIG});');
  const shape="Object.assign(module.exports,{csvShape:Csv.build(SST_LEGACY_HEADER,{protocol:'test-v1'},[{record_type:'trial'}])});";
  assert.equal(load(path.join(root,'SST_revised.html'),shape).csvShape,load(process.argv[2],shape).csvShape);

  assert.equal(JSON.stringify(baseline.DEFAULT_CONFIG),JSON.stringify(sst.DEFAULT_CONFIG));
});

console.log(passed+' assertion groups passed');
