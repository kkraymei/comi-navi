import fs from 'node:fs';
import { EventIndex, NavGraph, type EventPackage, type NetworkData, type VenuePackage } from '../src/index.ts';

const read = <T>(f: string): T => JSON.parse(fs.readFileSync(new URL(`../../../packs/${f}`, import.meta.url), 'utf8')) as T;
export const venue = read<VenuePackage>('venues/tokyo-big-sight/tokyo-big-sight.venue.json');
export const demo = read<EventPackage>('events/demo/demo.event.json');
export const index = new EventIndex(demo);
export const graph = NavGraph.build(venue, demo);

/** 可复现的随机数 */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; };
}

/** 两层小场馆：1F 是 40 m 方环，2F 一条走廊，楼梯与电梯相连，另有单向捷径和限时横道 */
export function tinyVenue(network: Partial<NetworkData> = {}): VenuePackage {
  return {
    ...venue, id: 'tiny', spaces: [], pois: [],
    levels: [{ id: '1F', name: '1F', ordinal: 0, elevation: 0 }, { id: '2F', name: '2F', ordinal: 1, elevation: 6 }],
    conditions: [{ id: 'gate', label: '横道', defaultEnabled: false, hours: ['12:00', '14:00'] }],
    network: {
      levels: ['1F', '2F'],
      //        0          1          2           3          4(2F)       5(2F)
      nodes: [[0, 0, 0], [40, 0, 0], [40, 40, 0], [0, 40, 0], [0, 40, 1], [40, 40, 1]],
      // kind：1 走廊、5 楼梯、7 电梯、4 横道
      edges: [[0, 1, 1, 0], [1, 2, 1, 0], [2, 3, 1, 0], [0, 3, 1, 1], [3, 4, 5, 0], [4, 5, 1, 0], [5, 2, 7, 0], [1, 3, 4, 0]],
      portals: {}, conditions: { 7: 'gate' }, ...network,
    },
  };
}
