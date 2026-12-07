// POST /functions/v1/festive — the org-wide festive look (be-festive.js). Deploy --no-verify-jwt;
// the caller is identified by their ERP session token (x-erp-session), access re-read from HR.
//
//   {action:"get"}            current mode + whether I may change it
//   {action:"set", mode}      off | christmas | newyear | auto   — ADMIN ONLY
//
// Admin = the Master Admin system account, an "admin" login in user_roster, or leadership
// (founder / co-founder / managing director / director / manager system role). Everyone else
// can only read. The table (erp_festive_settings) has no write policies — only this function
// (service role) writes it.
import { adminClient, JarvisAuthError, resolveAuthContext } from "../_shared/jarvis/auth.ts";

const MODES = ["off", "christmas", "newyear", "auto"];
const LEADERS = ["founder", "co_founder", "managing_director", "director", "manager"];
const cors = (req: Request) => ({
  "Access-Control-Allow-Origin": req.headers.get("origin") || "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-erp-session",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});
const out = (req: Request, status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const lc = (s: unknown) => String(s ?? "").trim().toLowerCase();

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return out(req, 405, { error: "Use POST." });
  let a;
  try { a = await resolveAuthContext(req); } catch (e) {
    if (e instanceof JarvisAuthError) return out(req, e.status, { error: e.message, code: e.code });
    return out(req, 500, { error: "Could not verify your sign-in right now." });
  }
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* empty */ }
  const db = adminClient();
  const [emp, roster] = await Promise.all([
    db.from("hr_employees").select("account_type,system_role").eq("id", a.employeeId).maybeSingle(),
    db.from("user_roster").select("role").ilike("email", a.email.replace(/[\\%_]/g, (c) => "\\" + c)).limit(1),
  ]);
  const e = emp.data || {};
  const isAdmin = e.account_type === "system" || lc(roster.data?.[0]?.role) === "admin" || LEADERS.includes(lc(e.system_role));
  const cur = await db.from("erp_festive_settings").select("mode,updated_by,updated_at").eq("id", 1).maybeSingle();

  if (body.action === "set") {
    if (!isAdmin) return out(req, 403, { error: "Only an admin can change the festive look." });
    const mode = String(body.mode || "");
    if (!MODES.includes(mode)) return out(req, 400, { error: "Unknown mode." });
    const r = await db.from("erp_festive_settings").upsert({ id: 1, mode, updated_by: a.name || a.email, updated_at: new Date().toISOString() }).select("mode,updated_by,updated_at").maybeSingle();
    if (r.error) return out(req, 500, { error: r.error.message });
    await db.from("hr_audit_log").insert({ action: "festive_look_changed", meta: { from: cur.data?.mode || "off", to: mode, by: a.email } }).then(() => {}, () => {});
    return out(req, 200, { ok: true, ...r.data, can_edit: true });
  }
  return out(req, 200, { ok: true, mode: cur.data?.mode || "off", updated_by: cur.data?.updated_by || null, updated_at: cur.data?.updated_at || null, can_edit: isAdmin });
});
