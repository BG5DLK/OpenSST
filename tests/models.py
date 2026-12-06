#!/usr/bin/env python3
"""Research simulations of candidate intervals and monotone SSD curves."""
import numpy as np
from scipy.special import ndtr

STOP_CENTER = 220
CUTOFF = 1250
BOOT = 199


def simulate(rng, n, stop_center, go_center, omission, trigger, slowing):
    indices = np.concatenate([i*60+np.sort(rng.choice(60, 15, replace=False)) for i in range(4)])
    stop = np.zeros(240, dtype=bool)
    stop[indices] = True
    directions = np.stack([np.concatenate([rng.permutation([0]*8+[1]*7) for _ in range(4)]) for _ in range(n)])
    primary = rng.normal(go_center, 85, (n, 240))+slowing*(np.arange(240)>=120)
    lapse = rng.random((n, 240)) < omission
    go = np.where(lapse | (primary >= CUTOFF), CUTOFF, np.maximum(primary, 100))
    latent = rng.normal(stop_center, 35, (n, 60))
    failed_trigger = rng.random((n, 60)) < trigger
    steps = np.full((n, 2), 250)
    observed = np.empty((n, 60))
    responses = np.zeros((n, 60), dtype=bool)
    participant = np.arange(n)
    for j, i in enumerate(indices):
        track = directions[:, j]
        observed[:, j] = steps[participant, track]
        responses[:, j] = (go[:, i]<CUTOFF) & (failed_trigger[:, j] | (go[:, i]<observed[:, j]+latent[:, j]))
        steps[participant, track] = np.clip(observed[:, j]+np.where(responses[:, j], -50, 50), 50, 1000)
    return go[:, ~stop], observed, responses, np.where(responses,go[:, stop],0)


def estimate(go, ssd, responds, failed_rt):
    ordered = np.sort(go, axis=1)
    p = responds.mean(axis=1)
    rank = np.maximum(1, np.floor(go.shape[1]*p+.5).astype(int))-1
    picked = ordered[np.arange(len(go)), rank]
    values = picked-ssd.mean(axis=1)
    observed_go=go<CUTOFF
    go_mean=np.divide(np.sum(np.where(observed_go,go,0),axis=1),observed_go.sum(axis=1),
                      out=np.full(len(go),np.nan),where=observed_go.any(axis=1))
    failed_mean=np.divide(failed_rt.sum(axis=1),responds.sum(axis=1),
                          out=np.full(len(go),np.nan),where=responds.any(axis=1))
    return np.where((p>=.25)&(p<=.75)&(picked<CUTOFF)&(values>0)&(failed_mean<=go_mean),values,np.nan)


def monotone(ssd, outcome):
    levels, ix, n = np.unique(ssd, return_inverse=True, return_counts=True)
    if len(levels)<3 or np.all(outcome==outcome[0]):
        return None
    blocks=[]
    for j, (total, hits) in enumerate(zip(n, np.bincount(ix,weights=outcome))):
        blocks.append([j,j+1,total,hits])
        while len(blocks)>1 and blocks[-2][3]/blocks[-2][2]>blocks[-1][3]/blocks[-1][2]:
            right=blocks.pop()
            left=blocks.pop()
            blocks.append([left[0],right[1],left[2]+right[2],left[3]+right[3]])
    fitted=np.empty(len(levels))
    for lo,hi,total,hits in blocks:
        fitted[lo:hi]=hits/total
    return levels, fitted, n


def interval(values):
    available=values[np.isfinite(values)]
    return np.quantile(available,[.025,.975]) if len(available)>=.8*BOOT else None


def run(seed, reps):
    rng=np.random.default_rng(seed)
    for label, omissions, trigger, slowing in [('clean',0,0,0),('omission',.18,0,0),('trigger_and_slowing',.04,.20,130)]:
        go, ssds, responses, failed_rt=simulate(rng,reps,STOP_CENTER,540,omissions,trigger,slowing)
        estimates=estimate(go,ssds,responses,failed_rt)
        coverage=[0,0]; bad=[0,0]; widths=[[],[]]; curve_errors=[]
        for idx, result in enumerate(estimates):
            fit=monotone(ssds[idx],responses[idx])
            if fit is not None:
                levels, p, weight=fit
                truth=ndtr((levels+STOP_CENTER-540)/np.hypot(85,35))
                curve_errors.append(float(np.average(abs(p-truth),weights=weight)))
            if not np.isfinite(result):
                bad[0]+=1; bad[1]+=1
                continue
            go_index=rng.integers(go.shape[1],size=(BOOT,go.shape[1]))
            stop_index=rng.integers(ssds.shape[1],size=(BOOT,ssds.shape[1]))
            independent=estimate(go[idx,go_index],ssds[idx,stop_index],responses[idx,stop_index],failed_rt[idx,stop_index])
            observed_center=np.mean(go[idx,go[idx]<CUTOFF])
            adaptive_inputs=simulate(rng,BOOT,result,observed_center,float(np.mean(go[idx]>=CUTOFF)),0,0)
            adaptive=estimate(*adaptive_inputs)
            for j, values in enumerate([independent,adaptive]):
                ci=interval(values)
                if ci is None:
                    bad[j]+=1
                    continue
                lo,hi=ci
                widths[j].append(hi-lo)
                coverage[j]+=int(lo<=STOP_CENTER<=hi)
        bias=float(np.nanmean(estimates))-STOP_CENTER
        rmse=float(np.sqrt(np.nanmean((estimates-STOP_CENTER)**2)))
        for j, method in enumerate(['independent','adaptive_plugin']):
            passed=.90<=coverage[j]/reps<=.98 and bad[j]/reps<=.10 and abs(bias)<=25
            print(f"{seed} {label} {method}: coverage={coverage[j]}/{reps} failed={bad[j]}/{reps} "
                  f"point_bias_ms={bias:.2f} point_rmse_ms={rmse:.2f} mean_width_ms={np.mean(widths[j]):.2f} "
                  f"gate={'PASS' if passed else 'FAIL'}")
        curve=np.mean(curve_errors)
        print(f"{seed} {label} PAVA: fitted={len(curve_errors)}/{reps}, clean_reference_mae={curve:.3f} "
              f"gate={'PASS' if label=='clean' and len(curve_errors)/reps>=.9 and curve<=.15 else 'FAIL' if label=='clean' else 'STRESS_ONLY'}")


if __name__=='__main__':
    assert monotone(np.array([250, 250]),np.array([True, False])) is None
    assert monotone(np.array([50, 100, 150]),np.ones(3,dtype=bool)) is None
    print("PASS sparse and constant inhibition fixtures rejected")
    for phase_seed in (63001, 63002):
        run(phase_seed,140)
