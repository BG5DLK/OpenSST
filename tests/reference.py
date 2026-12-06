#!/usr/bin/env python3
"""Extract machine-readable metrics or independently check primary outcomes."""
import argparse
import csv
import math
import statistics as st
import sys
from collections import Counter
from pathlib import Path

TOL = 1e-7
CHECKS = 0


def close(actual, expected, label):
    global CHECKS
    if expected is None:
        assert actual in ('', None), (label, actual, expected)
    else:
        assert actual not in ('', None), (label, actual, expected)
        assert math.isclose(float(actual), float(expected), rel_tol=TOL, abs_tol=TOL), (label, actual, expected)
    CHECKS += 1


def read(filename):
    with open(filename, newline='', encoding='utf-8-sig') as source:
        parser = csv.DictReader(source)
        rows = list(parser)
    assert rows and all(None not in r and None not in r.values() for r in rows), filename
    return rows


def check_round_two(rows, raw, formal, metrics, metric):
    phase = 'main'
    param, value = ('parameter', 'value')
    cfg = {r[param]: r[value] for r in rows if r['record_type'] == 'config'}
    n_planned = int(cfg['blocks']) * int(cfg['tpb'])
    segments = [(float(r['event_time_perf_ms']), float(r['event_end_perf_ms'])) for r in rows
                if r['record_type'] == 'session_event' and r['event_type'] == 'active_clock_segment' and r['phase'] == phase]
    assert all(a <= b for a, b in segments)
    assert all(prior[1] <= after[0] for prior, after in zip(segments, segments[1:]))
    def seconds(row):
        onset = float(row['software_onset_perf_ms'])
        passed = 0
        for lo, hi in segments:
            if lo <= onset <= hi:
                return (passed + onset - lo) / 1000
            passed += hi - lo
        raise AssertionError(('onset outside active clock', row['trial_id']))
    def rt(row):
        return float(row['rt_ms']) if row['outcome'] == 'correct' else None
        return float(row['response_rt_ms']) if row['outcome'] == 'hit' and row['early_rt'] == '0' else None
    def ordinal(row):
        index = int(row['trial_id'].rsplit(':', 1)[1]) - 1
        return (int(row['block'])-1) * int(cfg['tpb']) + index
        return index//2 if cfg['paradigm'] == 'cpt-ax' else index
    def adjacent(a,b):
        return (a['block'],a['segment_id']) == (b['block'],b['segment_id']) and ordinal(b) == ordinal(a)+1
    def counts(records, group, condition):
        for id_, keep in [('go_n',lambda r:r['trial_type']=='go'),('stop_n',lambda r:r['trial_type']=='stop')]:
            metric(id_,sum(keep(r) for r in records),group=group,condition=condition)
        values = [rt(r) for r in records if rt(r) is not None]
        metric('rt_median',st.median(values) if values else None,group=group,condition=condition)
    time = {r['trial_id']: seconds(r) for r in formal}
    pts = [(time[r['trial_id']]/60, rt(r)) for r in formal if rt(r) is not None]
    trend = st.linear_regression(*zip(*pts)).slope if len({x for x,_ in pts})>1 else None
    metric('rt_time_slope',trend)
    halves = (n_planned+1)//2
    counts([r for r in formal if ordinal(r)<halves],'half','first')
    counts([r for r in formal if ordinal(r)>=halves],'half','second')
    for name, step in [('fixed_60s',60),('rolling_60s_step_30s',30)]:
        max_t = max(time.values(),default=-1)
        bins = {}
        for lo in range(0,math.floor(max_t/step)*step+1,step):
            members = [r for r in formal if lo <= time[r['trial_id']] < lo+60]
            if members:
                bins[str(lo)] = members
        assert {key for group,key,id_ in metrics if group==name and id_=='rt_median'} == set(bins)
        for key, members in bins.items():
            counts(members,name,key)
            metric('rt_median',int(key),group=name,condition=key,col='window_start_s')
            metric('rt_median',int(key)+60,group=name,condition=key,col='window_end_s')
            if (name,key,'window_coverage_s') in metrics:
                onsets = [time[r['trial_id']] for r in members]
                metric('window_coverage_s',max(onsets)-min(onsets),group=name,condition=key)
                metric('window_coverage_s',len(onsets),group=name,condition=key,col='n')
                values = [rt(r) for r in members if rt(r) is not None]
                center = st.median(values) if values else None
                mad = st.median(abs(x-center) for x in values) if values else None
                cv = st.stdev(values)/st.fmean(values) if len(values)>1 and st.fmean(values)>0 else None
                for id_, value in [('rt_median', center),('rt_mad',mad),('rt_cv',cv)]:
                    metric(id_,value,group=name,condition=key)
                    metric(id_,len(values),group=name,condition=key,col='n')

    deltas = []
    error_outcomes = {'miss','fa','omission','wrong','fail','early'}
    after_error = []
    for a,b in zip(formal,formal[1:]):
        if not adjacent(a,b):
            continue
        if a['outcome'] in error_outcomes:
            after_error.append(b['outcome'] in error_outcomes)
        if rt(a) is None or rt(b) is None:
            continue
        deltas.append((rt(b)-rt(a))**2)
    metric('rt_rmssd',len(deltas),col='n')
    metric('rt_rmssd',math.sqrt(st.fmean(deltas)) if deltas else None)
    metric('error_after_error',len(after_error),col='denominator')
    metric('error_after_error',st.fmean(after_error) if after_error else None)
    condition=lambda r:(r['trial_type'],r['direction'])
    ref={'correct','success'}
    next_eligible=lambda b:b['trial_type']=='go'
    pairs=[(i,a,b,(a['block'],a['segment_id'],condition(a),condition(b)))
           for i,(a,b) in enumerate(zip(formal,formal[1:])) if adjacent(a,b) and next_eligible(b)]
    for label in set(a['outcome'] for _,a,_,_ in pairs)-ref:
        found,next_diff,pre_diff,acc_diff=set(),[],[],[]
        for i,a,b,key in pairs:
            if a['outcome']!=label:
                continue
            options=[r for r in pairs if r[1]['outcome'] in ref and r[3]==key and r[0] not in found
                     and abs(ordinal(b)-ordinal(r[2]))>1]
            if not options:
                continue
            j,_,base,_=min(options,key=lambda r:abs(ordinal(b)-ordinal(r[2])))
            found.add(j)
            if rt(b) is not None and rt(base) is not None:
                next_diff.append(rt(b)-rt(base))
            if i and adjacent(formal[i-1],a) and condition(formal[i-1])==condition(b) and rt(formal[i-1]) is not None and rt(b) is not None:
                pre_diff.append(rt(b)-rt(formal[i-1]))
            acc_diff.append((b['outcome'] in ref)-(base['outcome'] in ref))
        for id_, xs in [('post_rt_difference',next_diff),('post_minus_pre_rt',pre_diff),('post_accuracy_difference',acc_diff)]:
            metric(id_,len(xs),group='previous_outcome',condition=label,col='n')
            metric(id_,st.fmean(xs) if xs else None,group='previous_outcome',condition=label)
    def wilson(id_, successes, n):
        z=st.NormalDist().inv_cdf(.975)
        if n:
            p=successes/n
            d=1+z*z/n
            center=(p+z*z/(2*n))/d
            span=z*math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d
            if n and metrics['overall','',id_]['ci_method']!='wilson_95_descriptive':
                raise AssertionError(id_)
        metric(id_,max(0,center-span) if n else None,col='ci_low')
        metric(id_,min(1,center+span) if n else None,col='ci_high')
    go=[r for r in formal if r['trial_type']=='go']
    stops=[r for r in formal if r['trial_type']=='stop']
    responses=[float(r['rt_ms']) for r in go if r['outcome']!='omission']
    maximum=float(cfg['maxRT'])
    values=sorted(responses+[maximum]*(len(go)-len(responses)))
    def software(t):
        if cfg['stopSig']=='audio':
            return float(t['audio_output_estimate_ms'])-float(t['go_onset_perf_ms']) if t['audio_output_estimate_ms'] else None
        return float(t['ssd_actual_ms']) if t['ssd_actual_ms'] else None
    mapped={r['trial_id']:software(r) for r in stops if software(r) is not None and 0<=software(r)<maximum}
    planned=st.fmean(float(t['ssd_plan_ms']) for t in stops) if stops else None
    mixed=st.fmean(mapped.get(t['trial_id'],float(t['ssd_plan_ms'])) for t in stops) if stops else None
    variants=[
        ('ssrt_integration',stops,planned),
        ('ssrt_integration_software_mixed',stops,mixed),
        ('ssrt_integration_mapped_stop_subset',[t for t in stops if t['trial_id'] in mapped],st.fmean(mapped.values()) if mapped else None),
        ('ssrt_median_historical',stops,planned)
    ]
    for id_,subset,delay in variants:
        fails=[float(t['rt_ms']) for t in subset if t['outcome']!='success']
        probability=len(fails)/len(subset) if subset else None
        rank=max(1,math.floor(len(values)*probability+.5))-1 if values and subset else None
        historical=id_=='ssrt_median_historical'
        selected=(st.median(values) if historical else values[rank]) if rank is not None else None
        estimate=selected-delay if selected is not None else None
        blocked=(not responses or not subset or not .25<=probability<=.75 or estimate<=0 or
                 (fails and st.fmean(fails)>st.fmean(responses)) or
                 ((len(values)//2 if historical else rank)>=len(responses)))
        metric(id_,estimate)
        metric(id_,len(subset),col='denominator')
        assert (metrics['overall','',id_]['status']=='invalid') == bool(blocked)
    wilson('stop_response_probability',sum(t['outcome']!='success' for t in stops),len(stops))
    # Verify applied steps using all raw Stop updates, including practice and any subsequently quarantined record.
    state={}
    for t in raw:
        if t['trial_type']!='stop' or not t['ssd_before_update_ms']:
            continue
        track=t['staircase_direction']
        before=float(t['ssd_before_update_ms'])
        exp=state.get(track,float(cfg['ssdInit']))
        close(before,exp,(t['trial_id'],'before'))
        assert before==float(t['ssd_plan_ms'])
        step=float(cfg['ssdStep'])*(1 if t['outcome']=='success' else -1)
        after=max(float(cfg['ssdMin']),min(float(cfg['ssdMax']),before+step))
        close(t['ssd_after_update_ms'],after,(t['trial_id'],'after'))
        state[track]=after


def check_file(filename):
    rows = read(filename)
    kinds = Counter(row['record_type'] for row in rows)
    session = {r['session_uid'] for r in rows}
    assert len(session) == 1 and '' not in session, filename
    assert len({r['protocol_fingerprint'] for r in rows}) == 1, filename
    assert rows[0]['protocol_id'].startswith('open-sst'), filename
    phase = 'main'
    raw = [r for r in rows if r['record_type'] == 'trial']
    identifiers = {r['trial_id'] for r in raw}
    assert len(identifiers) == len(raw) and '' not in identifiers
    assert all(not r['trial_id'] or r['trial_id'] in identifiers for r in rows if r['record_type'] in ('input_event','frame','raf_frame'))
    formal = [r for r in raw if r['phase'] == phase and r['trial_state'] == 'completed' and r['technical_valid'] == '1']
    metrics = {(r['condition_type'], r['condition_value'], r['metric_id']): r for r in rows if r['record_type'] == 'metric'}
    assert len(metrics) == kinds['metric'], ('duplicate metric identity', filename)
    scoring = {r['algorithm_version'] for r in metrics.values()}
    current_scoring = scoring in ({'2026.12.2'}, {'2026.12.3'}, {'2026.12.6'})
    for r in metrics.values():
        assert r['status'] in {'valid','caution','invalid','not_applicable'}
        assert r['algorithm_version'] and r['analysis_set_id']
        assert int(r['n']) >= 0
        if r['estimate']:
            assert math.isfinite(float(r['estimate']))
    def metric(key, expected, *, group='overall', condition='', col='estimate'):
        close(metrics[(group,condition,key)][col], expected, (filename,key,col))
    def percentage(a,b):
        return a/b if b else None
    cfg = {r['parameter']: r['value'] for r in rows if r['record_type'] == 'config'}
    deadline = int(cfg['maxRT'])
    go = [r for r in formal if r['trial_type'] == 'go']
    stop = [r for r in formal if r['trial_type'] == 'stop']
    trial_type = Counter(r['outcome'] for r in go)
    failed = [r for r in stop if r['outcome'] in ('early','fail')]
    p = percentage(len(failed),len(stop))
    metric('stop_response_probability',p)
    metric('go_omission_rate',percentage(trial_type['omission'],len(go)))
    metric('go_choice_error_rate',percentage(trial_type['wrong'],len(go)))
    metric('stop_n',len(stop))
    rt = [float(r['response_rt_raw_ms']) for r in go if r['outcome'] == 'correct']
    distribution = sorted(float(r['response_rt_raw_ms']) if r['outcome']!='omission' else deadline for r in go)
    if distribution and stop:
        index = max(1, math.floor(len(distribution)*p + .5)) - 1
        mean_delay = st.fmean(float(r['ssd_plan_ms']) for r in stop)
        metric('ssrt_integration',distribution[index]-mean_delay)
        metric('ssd_planned_mean',mean_delay)
        if current_scoring and index >= len(go)-trial_type['omission']:
            row = metrics['overall', '', 'ssrt_integration']
            assert row['status']=='invalid' and 'integration_rank_in_omissions' in row['reason']
    else:
        metric('ssrt_integration',None)
    metric('rt_median',st.median(rt) if rt else None)
    metric('rt_mean',st.fmean(rt) if rt else None)
    metric('rt_sd',st.stdev(rt) if len(rt)>1 else None)
    if len(rt)>1:
        q = st.quantiles(rt, n=100, method='inclusive')
        metric('rt_p90',q[89])
        metric('rt_mad',st.median(abs(x-st.median(rt)) for x in rt))
    if scoring in ({'2026.12.3'}, {'2026.12.6'}):
        check_round_two(rows,raw,formal,metrics,metric)
    if scoring == {'2026.12.6'}:
        check_dynamics(rows,formal,metric,metrics)
    print(f'PASS {Path(filename).name}: formal usable={len(formal)}, raw trials={len(raw)}, metrics={kinds["metric"]}, input events={kinds["input_event"]}')


def check_dynamics(rows,formal,metric,metrics):
    cfg={r['parameter']:r['value'] for r in rows if r['record_type']=='config'}
    position=lambda row:int(row['trial_id'].rsplit(':',1)[1])-1
    rt=lambda row:float(row['rt_ms']) if row['outcome']=='correct' else None
    compare_condition=lambda a,b:True
    rules=[('go_omission',lambda r:r['trial_type']=='go',lambda r:r['outcome']=='omission'),
           ('stop_failure',lambda r:r['trial_type']=='stop',lambda r:r['outcome']!='success')]
    original_value='value'
    moment=[rt(row) for row in formal if rt(row) is not None]
    p90=(st.quantiles(moment,n=100,method='inclusive')[89] if len(moment)>1 else moment[0] if moment else None)
    slow=sum(p90 is not None and x>p90 for x in moment)
    metric('slow_rt_threshold_ms',p90)
    metric('slow_rt_n',slow if moment else None)
    metric('slow_rt_rate',slow/len(moment) if moment else None)
    grouped={}
    chain=0
    previous=None
    for r in formal:
        if previous is None or (previous['block'],previous['segment_id'],position(previous)+1)!=(r['block'],r['segment_id'],position(r)):
            chain+=1
        grouped.setdefault(chain,[]).append(r)
        previous=r
    for lag in range(1,6):
        pairs=[(rt(a),rt(b)) for group in grouped.values() for a,b in zip(group,group[lag:])
               if rt(a) is not None and rt(b) is not None and compare_condition(a,b)]
        corr=None
        if len(pairs)>=3:
            x,y=zip(*pairs)
            if len(set(x))>1 and len(set(y))>1:
                corr=st.correlation(x,y)
        metric('rt_autocorrelation',corr,group='trial_lag',condition=str(lag))
        metric('rt_autocorrelation',len(pairs),group='trial_lag',condition=str(lag),col='n')
    for key,opportunity,error in rules:
        lengths=[]
        n=0
        for group in grouped.values():
            eligible=[r for r in group if opportunity(r)]
            n+=len(eligible)
            current=[]
            for r in [*eligible,None]:
                if r is not None and error(r):
                    current.append(r)
                elif current:
                    first=current[0]
                    condition=f"{key}/{first['block']}/{position(first)+1}"
                    metric('error_run_length',len(current),group='error_sequence_start',condition=condition)
                    lengths.append(len(current));current=[]
        metric('error_run_n',len(lengths) if n else None,group='error_sequence',condition=key)
        metric('error_run_longest',max(lengths,default=0) if n else None,group='error_sequence',condition=key)
        for length,count in Counter(lengths).items():
            metric('error_run_length_n',count,group='error_sequence_length',condition=f'{key}/{length}')
    for r in rows:
        if r['record_type']!='input_event':
            continue
        assert not r['event_time_perf_ms'] or float(r['event_time_perf_ms'])<=float(r['event_handled_perf_ms'])
        if r['event_reason'] not in ('epoch_timestamp_normalized','handler_time_fallback','future_event_timestamp','invalid_timestamp_origin'):
            assert r[original_value]==r['event_time_perf_ms'],r['event_class']
    raw=[r for r in rows if r['record_type']=='trial' and r['phase']=='main' and r['go_onset_perf_ms'] and r['trial_type']=='stop']
    for track in (['left','right'] if cfg['sepSsd']=='true' else ['both']):
        trials=[r for r in raw if track=='both' or track==r['direction']]
        applied=[r for r in trials if r['ssd_after_update_ms']]
        eligible=sum(r['technical_valid']=='1' for r in applied)
        for label,count in [('eligible',eligible),('excluded',len(applied)-eligible),('missing',len(trials)-len(applied))]:
            metric(f'staircase_updates_{label}_n',count,group='staircase',condition=track)


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--extract', action='store_true', help='Write the metric long table to stdout')
    p.add_argument('csv', nargs='+')
    args = p.parse_args()
    if args.extract:
        fields = ['participant_id', 'session_uid', 'protocol_id', 'protocol_fingerprint', 'condition_type', 'condition_value',
                  'metric_id', 'estimate', 'unit', 'n', 'denominator', 'ci_low', 'ci_high', 'ci_method', 'status', 'reason',
                  'algorithm_version', 'analysis_set_id', 'window_start_s', 'window_end_s']
        out = csv.DictWriter(sys.stdout, fieldnames=fields, extrasaction='ignore')
        out.writeheader()
        for filename in args.csv:
            out.writerows(r for r in read(filename) if r['record_type']=='metric')
    else:
        for filename in args.csv:
            check_file(filename)
        print(f'{CHECKS} independent numeric comparisons passed (abs/rel {TOL:g})')


if __name__ == '__main__':
    main()
