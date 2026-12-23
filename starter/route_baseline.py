"""Pure Python nonnegative-cost Dijkstra on a *time-expanded* event graph.
Synthetic baseline only. Graph builder must enforce real schedule/transfer feasibility.
Each node distinguishes time, direction and trip state; this solver does not infer them.
"""
from dataclasses import dataclass
from heapq import heappop, heappush
from itertools import count
from math import isfinite
from typing import Mapping, Sequence

@dataclass(frozen=True)
class Edge:
    to: str
    minutes: float
    walk_minutes: float = 0
    transfer: int = 0
    def __post_init__(self):
        for x in (self.minutes, self.walk_minutes, self.transfer):
            if not isfinite(x) or x < 0:
                raise ValueError("nonnegative finite costs required")
        if self.walk_minutes > self.minutes or self.transfer not in (0, 1):
            raise ValueError("invalid walking minutes or transfer count")

def solve(graph: Mapping[str, Sequence[Edge]], start: str, goal: str,
          walk_penalty: float = 1.0, transfer_penalty: float = 8.0):
    if any(not isfinite(x) or x < 0 for x in (walk_penalty, transfer_penalty)):
        raise ValueError("nonnegative finite penalties required")
    if start not in graph or goal not in graph:
        raise ValueError("unknown start or goal")
    seq = count()
    q = [(0.0, next(seq), start)]
    best = {start: 0.0}
    parent = {}
    while q:
        cost, _, u = heappop(q)
        if cost != best[u]:
            continue
        if u == goal:
            path, edges = [u], []
            while u != start:
                u, edge = parent[u]
                path.append(u); edges.append(edge)
            return {"nodes": list(reversed(path)), "score": cost,
                    "minutes": sum(e.minutes for e in edges),
                    "walk_minutes": sum(e.walk_minutes for e in edges),
                    "transfers": sum(e.transfer for e in edges)}
        for e in graph.get(u, ()):
            if e.to not in graph:
                raise ValueError("edge references missing event")
            c = cost + e.minutes + walk_penalty*e.walk_minutes + transfer_penalty*e.transfer
            if c < best.get(e.to, float("inf")):
                best[e.to] = c; parent[e.to] = (u, e)
                heappush(q, (c, next(seq), e.to))
    return None
