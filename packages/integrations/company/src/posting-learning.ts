import { latestPostingPass, type PostingRecord } from "./posting-memory.ts";
export function postingLearningBatch(records: readonly PostingRecord[]) {
  const after = latestPostingPass(records)?.through ?? 0;
  const unread = records
    .filter(
      (one) =>
        one.seq > after && one.kind !== "dream" && one.kind !== "dream_retired",
    )
    .sort((a, b) => a.seq - b.seq);
  const batch: PostingRecord[] = [];
  let size = 0;
  for (const record of unread) {
    const next = JSON.stringify(record).length;
    if (batch.length >= 12 || size + next > 8000) break;
    batch.push(record);
    size += next;
  }
  return {
    after,
    through: batch.at(-1)?.seq ?? after,
    source_ids: batch.map((one) => one.id),
    records: batch,
    unread: unread.length,
    remaining: unread.length - batch.length,
    blocked: unread.length > 0 && batch.length === 0,
  };
}
