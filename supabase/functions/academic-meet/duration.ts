// ════════════════════════════════════════════════════════════════════════════
// Live class DURATION — pure calculation, no I/O (unit-tested in duration_test.ts).
//
// Inputs are Google Meet participant-session intervals ([startMs, endMs]) that syncMeetReport
// already reads from conferenceRecords → participants → participantSessions. Nothing here ever
// derives a duration from the scheduled time or from the ERP Join / End buttons.
//
// Four separate metrics (never mixed):
//   scheduled      endMin − startMin of the class in the ERP schedule
//   meeting        first conference start → last conference end (the Meet call itself)
//   trainer        union of the trainer's own participant sessions (reconnects / two devices
//                  are merged, never double-counted)
//   student        union of each student's sessions
//
// Verdict (trainer presence vs required duration):
//   counted = trainer-side union clipped to [scheduled start, ∞) — joining the call early does not
//             cover leaving early; staying past the end (an extension) does count.
//   short   when counted (nearest minute) < scheduled − grace (grace = Academic Head setting, default 0).
//   Trainer side = the assigned trainer plus any OTHER ERP trainer matched in the call (handover /
//   co-teaching): their union is the class coverage, each trainer's own minutes stay separate.
// "Connected" is Google Meet presence — not speaking or teaching time.
// ════════════════════════════════════════════════════════════════════════════

export type Iv = [number, number];

/** Overlap-merged, sorted intervals (zero/negative-length ones dropped). */
export function mergeIntervals(iv: Iv[]): Iv[] {
  const s = iv.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a).map(([a, b]) => [a, b] as Iv).sort((p, q) => p[0] - q[0]);
  const out: Iv[] = [];
  for (const [a, b] of s) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

export function totalSeconds(iv: Iv[]): number {
  return Math.round(mergeIntervals(iv).reduce((n, [a, b]) => n + (b - a), 0) / 1000);
}

/** Union clipped to start at `from` (ms). */
export function clipFrom(iv: Iv[], from: number): Iv[] {
  return mergeIntervals(iv).map(([a, b]) => [Math.max(a, from), b] as Iv).filter(([a, b]) => b > a);
}

export interface DurationPolicy { graceMinutes: number; reconcileDelayMinutes: number; giveUpHours: number }
export const DEFAULT_POLICY: DurationPolicy = { graceMinutes: 0, reconcileDelayMinutes: 15, giveUpHours: 48 };

export type DurationStatus = "processing" | "verified" | "short" | "unavailable";

export interface TrainerPresence { trainer_id: string; name: string; assigned: boolean; seconds: number; intervals: { start: string; end: string }[] }

export interface DurationVerdict {
  status: DurationStatus;
  final: boolean;                 // false → keep reconciling (Meet may still add a reconnect)
  expected_minutes: number;
  trainer_seconds: number;        // assigned trainer only, full union
  coverage_seconds: number;       // all ERP trainers in the call, union, from scheduled start
  shortfall_minutes: number;      // 0 unless short
  difference_minutes: number;     // counted − expected (negative = short)
  reason: string | null;
  trainers: TrainerPresence[];
}

const iso = (t: number) => new Date(t).toISOString();

/**
 * @param trainers  matched ERP trainers in this call (assigned flag on the class's trainer)
 * @param schedStart / schedEnd   scheduled window (ms)
 * @param meetingEnd last conference record end (ms), or null while a record is still open
 * @param now       server time (ms)
 */
export function durationVerdict(args: {
  trainers: { trainer_id: string; name: string; assigned: boolean; iv: Iv[] }[];
  schedStart: number; schedEnd: number; meetingEnd: number | null; now: number;
  policy?: Partial<DurationPolicy>;
}): DurationVerdict {
  const p = { ...DEFAULT_POLICY, ...(args.policy || {}) };
  const expected = Math.max(0, Math.round((args.schedEnd - args.schedStart) / 60000));
  const trainers: TrainerPresence[] = args.trainers.map((t) => ({
    trainer_id: t.trainer_id, name: t.name, assigned: t.assigned, seconds: totalSeconds(t.iv),
    intervals: mergeIntervals(t.iv).map(([a, b]) => ({ start: iso(a), end: iso(b) })),
  }));
  const assigned = args.trainers.find((t) => t.assigned);
  const trainerSeconds = assigned ? totalSeconds(assigned.iv) : 0;
  const coverageIv = clipFrom(args.trainers.flatMap((t) => t.iv), args.schedStart);
  const coverage = totalSeconds(coverageIv);
  const countedMin = Math.round(coverage / 60);          // nearest minute (Meet times carry seconds)
  const base = { expected_minutes: expected, trainer_seconds: trainerSeconds, coverage_seconds: coverage, trainers, difference_minutes: countedMin - expected };

  // Finality: the call has ended AND the reconciliation delay has passed after both the call end
  // and the scheduled end — a trainer who drops and rejoins is never flagged mid-class.
  const settleAt = Math.max(args.meetingEnd ?? Infinity, args.schedEnd) + p.reconcileDelayMinutes * 60000;
  const settled = args.meetingEnd != null && args.now >= settleAt;

  if (!args.trainers.length) {
    return { ...base, status: settled ? "unavailable" : "processing", final: settled, shortfall_minutes: 0, difference_minutes: 0,
      reason: "The trainer could not be identified among the Google Meet participants (Meet shares display names, not emails) — duration not verified." };
  }
  if (!settled) return { ...base, status: "processing", final: false, shortfall_minutes: 0, reason: null };
  const shortfall = Math.max(0, expected - countedMin);
  if (shortfall > Math.max(0, p.graceMinutes)) return { ...base, status: "short", final: true, shortfall_minutes: shortfall, reason: null };
  return { ...base, status: "verified", final: true, shortfall_minutes: 0, reason: null };
}

export const fmtMin = (m: number) => (m >= 60 ? Math.floor(m / 60) + "h " + (m % 60) + "m" : m + "m");
