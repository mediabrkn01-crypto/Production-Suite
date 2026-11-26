// deno test supabase/functions/academic-meet/duration_test.ts
// SIMULATED participant-session data (mock Meet intervals) — not a live Google Meet run.
import { durationVerdict, mergeIntervals, totalSeconds } from "./duration.ts";

const assert = (c: unknown, m: string) => { if (!c) throw new Error(m); };
const eq = (a: unknown, b: unknown, m: string) => assert(JSON.stringify(a) === JSON.stringify(b), `${m}: got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);
const T0 = Date.UTC(2026, 10, 26, 4, 30);            // 10:00 IST
const at = (min: number) => T0 + min * 60000;
const iv = (a: number, b: number): [number, number] => [at(a), at(b)];
const AFTER = at(60 + 30);                            // well after end + reconcile delay
const tr = (ivs: [number, number][], assigned = true, id = "t1") => ({ trainer_id: id, name: id, assigned, iv: ivs });
const run = (trainers: any[], o: any = {}) => durationVerdict({ trainers, schedStart: at(0), schedEnd: at(o.len ?? 60), meetingEnd: o.mEnd === undefined ? at(o.len ?? 60) : o.mEnd, now: o.now ?? AFTER + (o.len ? (o.len - 60) * 60000 : 0), policy: o.policy });

Deno.test("1 exact 60 → verified", () => { const v = run([tr([iv(0, 60)])]); eq([v.status, v.shortfall_minutes, v.difference_minutes], ["verified", 0, 0], "60/60"); });
Deno.test("2 55 of 60 → short 5", () => { const v = run([tr([iv(0, 55)])], { mEnd: at(55) }); eq([v.status, v.shortfall_minutes], ["short", 5], "55/60"); });
Deno.test("3 45 of 60 → short 15", () => { const v = run([tr([iv(0, 45)])], { mEnd: at(45) }); eq([v.status, v.shortfall_minutes], ["short", 15], "45/60"); });
Deno.test("4 longer than scheduled → verified, +diff", () => { const v = run([tr([iv(0, 70)])], { mEnd: at(70), now: at(100) }); eq([v.status, v.difference_minutes], ["verified", 10], "70/60"); });
Deno.test("5 late join 10:05 → short 5", () => { const v = run([tr([iv(5, 60)])]); eq([v.status, v.shortfall_minutes], ["short", 5], "late"); });
Deno.test("5b early join does not cover early leave", () => { const v = run([tr([iv(-10, 50)])], { mEnd: at(50) }); eq([v.status, v.shortfall_minutes], ["short", 10], "early join"); eq(v.trainer_seconds, 3600, "full connected kept separately"); });
Deno.test("6 reconnect 0-25,27-60 → 58, short 2", () => { const v = run([tr([iv(0, 25), iv(27, 60)])]); eq([v.status, Math.round(v.coverage_seconds / 60), v.shortfall_minutes], ["short", 58, 2], "reconnect"); eq(v.trainers[0].intervals.length, 2, "intervals stored"); });
Deno.test("7 two devices overlapping → not double counted", () => { const v = run([tr([iv(0, 60), iv(10, 50)])]); eq([v.status, v.trainer_seconds], ["verified", 3600], "devices"); });
Deno.test("11 two trainers handover 0-30 / 30-60 → coverage 60, each 30", () => {
  const v = run([tr([iv(0, 30)], true, "a"), tr([iv(30, 60)], false, "b")]);
  eq([v.status, v.coverage_seconds, v.trainer_seconds, v.trainers.map((t) => t.seconds)], ["verified", 3600, 1800, [1800, 1800]], "handover");
});
Deno.test("11b co-teaching overlap → union", () => { const v = run([tr([iv(0, 60)], true, "a"), tr([iv(0, 60)], false, "b")]); eq(v.coverage_seconds, 3600, "overlap union"); });
Deno.test("12 sync delay: meeting ended, inside reconcile window → processing, no alert", () => { const v = run([tr([iv(0, 40)])], { mEnd: at(40), now: at(62) }); eq([v.status, v.final], ["processing", false], "delay"); });
Deno.test("12b meeting still open → processing", () => { const v = run([tr([iv(0, 40)])], { mEnd: null, now: at(200) }); eq([v.status, v.final], ["processing", false], "open"); });
Deno.test("16 trainer not identified → unavailable, never short/zero", () => { const v = run([]); eq([v.status, v.shortfall_minutes], ["unavailable", 0], "no trainer"); assert(v.reason, "reason"); });
Deno.test("grace 5 → 55/60 verified, 54/60 short", () => {
  eq(run([tr([iv(0, 55)])], { policy: { graceMinutes: 5 } }).status, "verified", "grace ok");
  eq(run([tr([iv(0, 54)])], { policy: { graceMinutes: 5 } }).status, "short", "grace exceeded");
});
Deno.test("30 / 45 / 90 min classes use their own length", () => {
  eq(run([tr([iv(0, 30)])], { len: 30 }).status, "verified", "30");
  eq(run([tr([iv(0, 40)])], { len: 45 }).shortfall_minutes, 5, "45");
  eq(run([tr([iv(0, 90)])], { len: 90 }).status, "verified", "90");
});
Deno.test("seconds: 59m45s rounds to 60 → verified; 59m20s → short 1", () => {
  eq(run([tr([[at(0), at(60) - 15000]])]).status, "verified", "59:45");
  eq(run([tr([[at(0), at(60) - 40000]])]).shortfall_minutes, 1, "59:20");
});
Deno.test("8/9 student union", () => {
  eq(totalSeconds([iv(0, 30), iv(20, 48)]), 48 * 60, "overlap");
  eq(mergeIntervals([iv(0, 10), iv(15, 20)]).length, 2, "reconnect kept separate");
});
