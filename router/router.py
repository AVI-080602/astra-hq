"""Model router v1: pick sonnet / opus / fable for a task, with reasons. Standard library only.

    python router.py score "task text"        -> tier + score + reasons (add --json for machines)
    python router.py eval                     -> accuracy on cases.jsonl (cases written by hand: optimistic!)
    python router.py log --task "..." --tier opus --outcome good|redo|bad [--note "..."]
    python router.py stats                    -> per-tier outcomes from router_log.jsonl + tuning hints

How the score works (weights are judgment, not benchmark data; calibrate them with the log):
  + risk       money, prod, client code, pricing/discount rules, security, deletes, migrations   (+2 each, cap 4)
  + reasoning  debug / why / trade-off / design / review / plan                                (+2 each, cap 4)
  + scope      refactor / across / end to end / pipeline / from scratch / build                (+1 each, cap 3)
  + length     long briefs are usually bigger jobs                                             (+1 over 60 words, +2 over 150)
  + steps      "then ... then ..." chains                                                      (+1)
  - routine    status / list / show / read / how many / summarise                              (-2 each, cap -4)
Tiers: score <= 2 sonnet | 3+ opus | fable only if score >= 6 AND scope points >= 2. An explicit "use opus/sonnet/fable" in the text wins.
"""
import argparse, json, re, sys
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).parent
LOG = HERE / "router_log.jsonl"

RISK = r"\b(prod(uction)?|deploy\w*|payments?|billing|invoices?|refunds?|discounts?|pricing|prices?|rules?|customer data|client code|security|credentials?|secrets?|passwords?|tokens?|migrat\w+|database|schema|delete|drop|force|rollback|legal|contract|tax|trading|orders?)\b"
REASON = r"\b(why|debug\w*|bugs?|flaky|root cause|intermittent|investigat\w+|diagnos\w+|trade-?offs?|compare|decide|should we|recommend\w*|best way|strategy|plan|architect\w*|design|review|audit|figure out|research\w*)\b"
SCOPE = r"\b(refactor\w*|rewrite|across|every|entire|whole|end[- ]to[- ]end|pipeline|system|from scratch|build|all (the )?(files|projects|pages|clips))\b"
CONTEXT = r"\b(tests?|product|until (then|i('| a)?m (home|back))|while i('| a)?m (away|out)|overnight)\b"
ROUTINE = r"(^\s*(what|which|how many|show|list|status|check|read|open|remind|is there|where)\b)|\b(status|progress|how many|where is|summar(y|ise|ize)|what time)\b"
OVERRIDE = re.compile(r"\buse (sonnet|opus|fable)\b", re.I)


def score(task: str) -> dict:
    t = task.strip()
    m = OVERRIDE.search(t)
    if m:
        return {"tier": m.group(1).lower(), "score": None, "reasons": ["explicit override in the message"]}
    low = t.lower()
    words = len(low.split())
    parts, s = [], 0

    def add(label, pattern, per, cap):
        nonlocal s
        hits = sorted(set(x.group(0) for x in re.finditer(pattern, low)))
        if hits:
            pts = max(min(per * len(hits), cap), -cap) if per > 0 else min(max(per * len(hits), cap), 0)
            s += pts
            parts.append(f"{pts:+d} {label}: {', '.join(hits)[:60]}")

    add("risk", RISK, 2, 4)
    add("reasoning", REASON, 2, 4)
    before = s
    add("scope", SCOPE, 1, 3)
    scope_pts = s - before
    add("context", CONTEXT, 1, 2)
    add("routine", ROUTINE, -2, -4)
    if words > 150:
        s += 2; parts.append("+2 long brief")
    elif words > 60:
        s += 1; parts.append("+1 long brief")
    if len(re.findall(r"\bthen\b|\bafter that\b|\bnext,", low)) >= 2:
        s += 1; parts.append("+1 multi-step")
    tier = "sonnet" if s <= 2 else "fable" if (s >= 6 and scope_pts >= 2) else "opus"
    return {"tier": tier, "score": s, "reasons": parts or ["no signals, default to the cheap tier"]}


def cmd_eval():
    cases = [json.loads(l) for l in (HERE / "cases.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
    ok, miss = 0, []
    for c in cases:
        r = score(c["task"])
        if r["tier"] == c["tier"]:
            ok += 1
        else:
            miss.append((c, r))
    print(f"{ok}/{len(cases)} = {ok/len(cases):.0%} match  (cases and rules were both written by hand, so this is optimistic)")
    for c, r in miss:
        print(f"  want {c['tier']:6} got {r['tier']:6} score={r['score']}  {c['task'][:80]}")
    # cost of being wrong: under-routing a hard task is worse than over-routing an easy one
    order = {"sonnet": 0, "opus": 1, "fable": 2}
    under = sum(order[r["tier"]] < order[c["tier"]] for c, r in miss)
    print(f"  under-routed (too cheap for the task): {under}   over-routed (more than needed): {len(miss) - under}")


def cmd_log(a):
    row = {"ts": datetime.now().isoformat(timespec="seconds"), "task": a.task, "tier": a.tier,
           "outcome": a.outcome, "note": a.note, "predicted": score(a.task)["tier"]}
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(json.dumps(row, ensure_ascii=True) + "\n")
    print("logged")


def cmd_stats():
    if not LOG.exists():
        print("no log yet: after each task run  router.py log --task ... --tier ... --outcome good|redo|bad"); return
    rows = [json.loads(l) for l in LOG.read_text(encoding="utf-8").splitlines() if l.strip()]
    by = defaultdict(Counter)
    for r in rows:
        by[r["tier"]][r["outcome"]] += 1
    for tier in ("sonnet", "opus", "fable"):
        c = by.get(tier)
        if not c:
            continue
        n = sum(c.values())
        print(f"{tier:6} n={n:3}  good={c['good']}  redo={c['redo']}  bad={c['bad']}  bad+redo={((c['redo']+c['bad'])/n):.0%}")
        if n >= 10 and (c["redo"] + c["bad"]) / n > 0.25:
            print(f"       hint: {tier} fails too often. Lower the threshold so more tasks go one tier up.")
        if tier != "sonnet" and n >= 10 and (c["redo"] + c["bad"]) / n < 0.05:
            print(f"       hint: {tier} almost never fails. Try pushing borderline tasks one tier down to save allowance.")
    mism = [r for r in rows if r["predicted"] != r["tier"]]
    print(f"{len(mism)} of {len(rows)} logged tasks used a different tier than the router suggested")


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("score"); p.add_argument("task"); p.add_argument("--json", action="store_true")
    sub.add_parser("eval"); sub.add_parser("stats")
    p = sub.add_parser("log"); p.add_argument("--task", required=True); p.add_argument("--tier", required=True, choices=["sonnet", "opus", "fable"])
    p.add_argument("--outcome", required=True, choices=["good", "redo", "bad"]); p.add_argument("--note", default="")
    a = ap.parse_args()
    if a.cmd == "score":
        r = score(a.task)
        print(json.dumps(r, ensure_ascii=True) if a.json else f"{r['tier'].upper()}  (score {r['score']})\n  " + "\n  ".join(r["reasons"]))
    elif a.cmd == "eval": cmd_eval()
    elif a.cmd == "log": cmd_log(a)
    else: cmd_stats()


if __name__ == "__main__":
    main()
