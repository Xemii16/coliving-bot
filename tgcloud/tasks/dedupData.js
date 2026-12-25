import { deduplicateAllData } from '../lib/dbHelpers.js';

export default async function (_input, _ctx) {
  const summary = await deduplicateAllData();
  console.info('dedupData finished:', summary);
}
