"""Synthetic event graph baseline. Not a live routing engine.
Each event must encode time/trip/direction; ride edges never imply alighting.
Access labels describe physical paths, not live verification.
"""
from dataclasses import dataclass
from heapq import heappop, heappush
from itertools import count
from math import isfinite

@dataclass(frozen=True)
class Edge:
    to: str
    minutes: float
    walk_m: float = 0
    transfers: int = 0
    kind: str = "walk"
    access: str = "unknown"
    outage: bool = False

    def __post_init__(self):
        if any(not isfinite(x) or x < 0 for x in (self.minutes, self.walk_m, self.transfers)):
            raise ValueError("invalid cost")
        if self.transfers not in (0, 1) or self.kind not in ("walk", "board", "alight", "transfer", "ride", "wait"):
            raise ValueError("invalid edge")
        if self.access not in ("step_free", "stairs", "unknown"):
            raise ValueError("invalid access")
        if self.kind in ("ride", "wait") and self.walk_m:
            raise ValueError("ride/wait cannot include walking")

def solve(graph, start, goal, *, avoid_stairs=True, max_extra_minutes=30):
    """Pareto label search; walk-first within fastest feasible + detour.
    Unverified pathways excluded in strict mode, but in-train travel allowed.
    Production: enforce user limits on continuous walk, timetable feasibility,
    live-status uncertainty, and path provenance before returning guidance.
    """
    if start not in graph or goal not in graph or not isfinite(max_extra_minutes) or max_extra_minutes < 0:
        raise ValueError("invalid input")
    for edges in graph.values():
        if any(e.to not in graph for e in edges):
            raise ValueError("missing event")
    serial = count()
    labels = {start: [(0., 0, 0.)]}
    queue = [(0., next(serial), start, (0., 0, 0.), [start])]
    results = []
    def dominates(a,b):
        return all(x <= y for x,y in zip(a,b))
    fastest = None
    while queue:
        _, _, node, cost, path = heappop(queue)
        if cost not in labels[node]:
            continue
        if fastest is not None and cost[0] > fastest + max_extra_minutes:
            break
        if node == goal:
            fastest = cost[0] if fastest is None else fastest
            results.append((cost, path))
            continue
        for e in graph[node]:
            if e.kind not in ("ride", "wait"):
                if e.outage or (avoid_stairs and e.access != "step_free"):
                    continue
            c = (cost[0]+e.minutes, cost[1]+e.transfers, cost[2]+e.walk_m)
            if fastest is not None and c[0] > fastest + max_extra_minutes:
                continue
            old = labels.setdefault(e.to, [])
            if any(dominates(x,c) for x in old):
                continue
            old[:] = [x for x in old if not dominates(c,x)]
            old.append(c)
            heappush(queue, (c[0], next(serial), e.to, c, path+[e.to]))
    if not results:
        return None
    (minutes, transfers, walk_m), path = min(results, key=lambda r:(r[0][2],r[0][1],r[0][0]))
    return dict(nodes=path, minutes=minutes, transfers=transfers, walk_m=walk_m)
