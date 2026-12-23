import { readFileSync } from 'node:fs';
import { createPlanner } from '../src/engine/load';
const D = new URL('../public/data/', import.meta.url);
export const read = (f: string) => JSON.parse(readFileSync(new URL(f, D), 'utf8'));
export async function nodePlanner() {
  const b = readFileSync(new URL('walk.bin', D));
  return createPlanner(read('transit.json'), b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
}
export const hospitals = () => read('hospitals.json').hospitals as { id: string; n: string; d: string; t: string; y: number; x: number }[];
