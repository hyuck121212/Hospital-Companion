import { Network } from './network';
import { Planner } from './planner';
import type { TransitData } from './types';
import { WalkGraph } from './walk';

export async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const u = new Uint8Array(buf, 0, 2);
  if (u[0] !== 0x1f || u[1] !== 0x8b) return buf; // 서버가 이미 풀어서 보낸 경우
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
export async function createPlanner(transit: TransitData, walkGz: ArrayBuffer) {
  return new Planner(new Network(transit, new WalkGraph(await gunzip(walkGz))));
}
