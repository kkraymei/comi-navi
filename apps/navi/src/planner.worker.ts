import { solvePlan, type PlanInput } from '@cmmap/core';

self.onmessage = (e: MessageEvent<{ id: number; input: PlanInput }>) => {
  try { self.postMessage({ id: e.data.id, result: solvePlan(e.data.input) }); }
  catch (err) { self.postMessage({ id: e.data.id, error: String(err) }); }
};
