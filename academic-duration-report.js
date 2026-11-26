/* ════════════════════════════════════════════════════════════════════════════
   Live Class Duration Report — Academic Head (Reports tab, academics.html).

   Reads academic_live_classes (verified duration columns from 20261126_live_class_duration.sql,
   written by the academic-meet edge function from Google Meet participant sessions) + batches /
   trainers / courses / students for names. Read-only, never estimates: a class whose Meet data
   isn't verified is shown with its status (Processing / Data Unavailable / Sync Failed) and is
   counted separately — never as 0 minutes of attendance.

   Exports: Class-wise · Trainer-wise · Student-wise · Monthly — Excel / CSV / PDF (BEDuration).
   "Connected" = Google Meet presence. It is not teaching quality or productivity, and nothing
   here feeds salary, penalties or discipline.
   ════════════════════════════════════════════════════════════════════════════ */
(function () {
  if (window.LCDReport) return;
  var TZ = 'Asia/Kolkata';
  var S = { rows: [], recs: [], open: {}, policy: null, loading: false, loadedOnce: false };

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[<>&"']/g, function (c) { return { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(t, m, ms) { if (typeof window.showToast === 'function') window.showToast(t, m, ms); }
  function today() { return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date()); }
  function nowMin() { var p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()).split(':').map(Number); return p[0] * 60 + p[1]; }
  function toMin(t) { var m = String(t || '').match(/^(\d{1,2}):(\d{2})/); return m ? (+m[1]) * 60 + (+m[2]) : null; }
  function fmtT(min) { if (min == null) return '—'; var h = Math.floor(min / 60) % 24, mm = min % 60; return ((h + 11) % 12 + 1) + ':' + String(mm).padStart(2, '0') + ' ' + (h < 12 ? 'AM' : 'PM'); }
  function clock(ts) { return ts ? new Date(ts).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }) : '—'; }
  function dshort(iso) { return new Date(iso + 'T00:00:00Z').toLocaleDateString('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }); }
  function isHead() { return typeof window.isCurrentlyAcademicHead === 'function' ? !!window.isCurrentlyAcademicHead() : false; }
  function D() { return window.BEDuration; }

  function api(action, payload) {
    var BS = window.BESession, me = (typeof currentUser !== 'undefined' && currentUser) || {};
    var token = BS && BS.token((me.username || '').toLowerCase());
    if (!BS || !token) return Promise.reject(new Error('Your session has expired. Please sign in again.'));
    return fetch(BS.url + '/functions/v1/academic-meet', { method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: BS.anonKey, Authorization: 'Bearer ' + BS.anonKey, 'x-erp-session': token },
      body: JSON.stringify(Object.assign({ action: action }, payload || {})) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || !j.ok) throw new Error(j.message || 'Service error (' + r.status + ')'); return j; }); });
  }

  // ── period ──
  function range() {
    var mode = ($('lcd_mode') || {}).value || 'month', t = today();
    if (mode === 'date') { var d = ($('lcd_d1') || {}).value || t; return [d, d]; }
    if (mode === 'range') { var a = ($('lcd_d1') || {}).value || t, b = ($('lcd_d2') || {}).value || a; return a <= b ? [a, b] : [b, a]; }
    if (mode === 'year') { var y = ($('lcd_year') || {}).value || t.slice(0, 4); return [y + '-01-01', y + '-12-31']; }
    var m = ($('lcd_month') || {}).value || t.slice(0, 7);
    var last = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
    return [m + '-01', m + '-' + String(last).padStart(2, '0')];
  }
  function periodLabel() { var r = range(); return r[0] === r[1] ? dshort(r[0]) : dshort(r[0]) + ' – ' + dshort(r[1]); }

  async function fetchAll(from, to) {
    var out = [], step = 1000;
    for (var i = 0; i < 20; i++) {
      var r = await sb.from('academic_live_classes').select('*').gte('class_date', from).lte('class_date', to).order('class_date').order('start_time').range(i * step, i * step + step - 1);
      if (r.error) throw r.error;
      out = out.concat(r.data || []);
      if (!r.data || r.data.length < step) break;
    }
    return out;
  }

  async function load() {
    var host = $('lcdReport'); if (!host) return;
    if (!isHead()) { host.style.display = 'none'; return; }
    host.style.display = '';
    if (!S.loadedOnce) { shell(); S.loadedOnce = true; }
    if (S.loading) return; S.loading = true;
    $('lcd_body').innerHTML = '<div class="loading">Loading…</div>';
    try {
      var rg = range();
      var res = await Promise.all([
        fetchAll(rg[0], rg[1]),
        sb.from('batches').select('id,name,course_id,capacity'),
        sb.from('trainers').select('id,name'),
        sb.from('courses').select('id,name,type'),
        sb.from('academic_duration_policy').select('grace_minutes').eq('id', 1).maybeSingle().then(function (r) { return r; }, function () { return { data: null }; })
      ]);
      var rows = res[0];
      var bat = {}, tr = {}, crs = {};
      (res[1].data || []).forEach(function (b) { bat[b.id] = b; });
      (res[2].data || []).forEach(function (t) { tr[t.id] = t.name; });
      (res[3].data || []).forEach(function (c) { crs[c.id] = c; });
      S.policy = res[4].data;
      S.migrated = rows.length ? Object.prototype.hasOwnProperty.call(rows[0], 'duration_status') : true;
      var stuIds = {}; rows.forEach(function (r) { (r.attendance_suggestion || []).forEach(function (x) { if (x.student_id) stuIds[x.student_id] = 1; }); });
      var stu = {}, ids = Object.keys(stuIds);
      for (var i = 0; i < ids.length; i += 300) {
        var sr = await sb.from('students').select('id,uin,name').in('id', ids.slice(i, i + 300));
        (sr.data || []).forEach(function (s) { stu[s.id] = s; });
      }
      S.stu = stu;
      S.recs = rows.map(function (r) { return rec(r, bat, tr, crs); });
      fillFilters();
      render();
    } catch (e) {
      $('lcd_body').innerHTML = '<div class="empty">Could not load the duration report — ' + esc(e.message || e) + '</div>';
    } finally { S.loading = false; }
  }

  function rec(r, bat, tr, crs) {
    var b = bat[r.batch_id] || {}, c = crs[b.course_id] || {};
    var sMin = toMin(r.start_time), eMin = toMin(r.end_time);
    var t = today(), ended = r.class_date < t || (r.class_date === t && eMin != null && nowMin() >= eMin);
    var st = D().status(r, ended), verified = D().verifiedData(st.key);
    var exp = r.expected_minutes != null ? r.expected_minutes : (sMin != null && eMin != null ? eMin - sMin : null);
    var sugg = r.attendance_suggestion || [], joined = sugg.filter(function (x) { return x.minutes > 0; }).length;
    return {
      r: r, key: r.occurrence_key, date: r.class_date, startMin: sMin, endMin: eMin,
      batch: b.name || r.summary || '—', batchId: r.batch_id, course: c.name || '', type: r.class_kind === 'oto' || +b.capacity === 1 ? '1:1' : 'Group',
      trainer: tr[r.trainer_id] || '—', trainerId: r.trainer_id,
      expected: exp, meeting: r.actual_duration_minutes, connected: verified ? D().secMin(r.trainer_coverage_seconds) : null,
      ownConnected: verified ? D().secMin(r.trainer_seconds) : null,
      diff: verified ? r.duration_difference_minutes : null, shortfall: st.key === 'short' ? (r.duration_shortfall_minutes || 0) : 0,
      st: st, verified: verified, ended: ended,
      students: sugg, joined: joined, rosterCount: sugg.length
    };
  }

  // ── filters ──
  function filtered() {
    var fT = val('lcd_tr'), fB = val('lcd_batch'), fS = val('lcd_stu').toLowerCase(), fK = val('lcd_type'), fSt = val('lcd_st');
    return S.recs.filter(function (x) {
      if (fT && String(x.trainerId) !== fT) return false;
      if (fB && String(x.batchId) !== fB) return false;
      if (fK && x.type !== fK) return false;
      if (fSt) { if (fSt === 'pending' ? !(x.st.key === 'processing' || x.st.key === 'live' || x.st.key === 'scheduled') : fSt === 'nodata' ? !(x.st.key === 'unavailable' || x.st.key === 'sync_failed') : x.st.key !== fSt) return false; }
      if (fS && !x.students.some(function (s) { var u = S.stu[s.student_id]; return String(s.name || '').toLowerCase().indexOf(fS) >= 0 || (u && String(u.uin || '').toLowerCase().indexOf(fS) >= 0); })) return false;
      return true;
    });
  }
  function val(id) { var e = $(id); return e ? String(e.value || '') : ''; }
  function fillFilters() {
    var keep = function (id, opts, all) {
      var el = $(id); if (!el) return; var cur = el.value;
      el.innerHTML = '<option value="">' + all + '</option>' + opts.map(function (o) { return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>'; }).join('');
      if (opts.some(function (o) { return String(o[0]) === cur; })) el.value = cur;
    };
    var tset = {}, bset = {};
    S.recs.forEach(function (x) { if (x.trainerId) tset[x.trainerId] = x.trainer; if (x.batchId) bset[x.batchId] = x.batch; });
    keep('lcd_tr', Object.keys(tset).map(function (k) { return [k, tset[k]]; }).sort(function (a, b) { return a[1].localeCompare(b[1]); }), 'All trainers');
    keep('lcd_batch', Object.keys(bset).map(function (k) { return [k, bset[k]]; }).sort(function (a, b) { return a[1].localeCompare(b[1]); }), 'All batches');
  }

  // ── aggregates ──
  function counted(x) { return x.st.key !== 'cancelled' && x.st.key !== 'no_meet' && x.st.key !== 'scheduled'; }
  function totals(list) {
    var t = { classes: 0, schedMin: 0, verifiedClasses: 0, verifiedSchedMin: 0, connectedMin: 0, short: 0, shortfall: 0, pending: 0, nodata: 0, excused: 0 };
    list.forEach(function (x) {
      if (!counted(x)) return;
      t.classes++; t.schedMin += x.expected || 0;
      if (x.verified) { t.verifiedClasses++; t.verifiedSchedMin += x.expected || 0; t.connectedMin += x.connected || 0; }
      if (x.st.key === 'short') { t.short++; t.shortfall += x.shortfall; }
      if (x.st.key === 'excused') t.excused++;
      if (x.st.key === 'processing' || x.st.key === 'live') t.pending++;
      if (x.st.key === 'unavailable' || x.st.key === 'sync_failed') t.nodata++;
    });
    return t;
  }
  function groupBy(list, key, label) {
    var m = {};
    list.forEach(function (x) { var k = x[key] || '—'; (m[k] = m[k] || { label: x[label], list: [] }).list.push(x); });
    return Object.keys(m).map(function (k) { return { id: k, label: m[k].label, t: totals(m[k].list) }; }).sort(function (a, b) { return String(a.label).localeCompare(String(b.label)); });
  }

  /** Per trainer: classes ASSIGNED to them + their OWN Meet connected time (also when they taught
   *  someone else's class as handover / co-trainer). Another trainer's minutes are never credited. */
  function trainerGroups(list) {
    var m = {};
    var get = function (id, name) { return (m[id] = m[id] || { id: id, label: name, assigned: [], ownMin: 0, coMin: 0, coClasses: 0 }); };
    list.forEach(function (x) {
      if (x.trainerId) get(x.trainerId, x.trainer).assigned.push(x);
      if (!x.verified) return;
      (x.r.trainer_presence || []).forEach(function (p) {
        var g = get(p.trainer_id, p.name), mn = Math.round((p.seconds || 0) / 60);
        if (p.assigned && p.trainer_id === x.trainerId) g.ownMin += mn; else { g.coMin += mn; g.coClasses++; }
      });
    });
    return Object.keys(m).map(function (k) { var g = m[k]; g.t = totals(g.assigned); return g; }).sort(function (a, b) { return String(a.label).localeCompare(String(b.label)); });
  }

  // ── render ──
  function shell() {
    var t = today();
    $('lcdReport').innerHTML = '<div class="rpx-card-h"><h3>Live Class Duration Report</h3><span>Google Meet connected time vs scheduled class length</span></div>'
      + '<div class="lcd-f">'
      + '<select id="lcd_mode"><option value="date">Date</option><option value="range">Date range</option><option value="month" selected>Month</option><option value="year">Year</option></select>'
      + '<input type="date" id="lcd_d1" value="' + t + '"><input type="date" id="lcd_d2" value="' + t + '"><input type="month" id="lcd_month" value="' + t.slice(0, 7) + '"><input type="number" id="lcd_year" min="2024" max="2100" value="' + t.slice(0, 4) + '">'
      + '<select id="lcd_tr"><option value="">All trainers</option></select><select id="lcd_batch"><option value="">All batches</option></select>'
      + '<input type="search" id="lcd_stu" placeholder="Student name / ID">'
      + '<select id="lcd_type"><option value="">All class types</option><option>Group</option><option>1:1</option></select>'
      + '<select id="lcd_st"><option value="">All statuses</option><option value="verified">Verified</option><option value="short">Short Duration</option><option value="excused">Authorised shorter</option><option value="pending">Processing / Live</option><option value="nodata">Unavailable / Sync failed</option><option value="cancelled">Cancelled</option><option value="no_meet">No Google Meet</option></select>'
      + '</div><div id="lcd_body"></div>';
    var root = $('lcdReport');
    root.addEventListener('change', function (e) {
      var id = e.target.id;
      if (id === 'lcd_mode') syncModeInputs();
      if (['lcd_mode', 'lcd_d1', 'lcd_d2', 'lcd_month', 'lcd_year'].indexOf(id) >= 0) return load();
      if (['lcd_tr', 'lcd_batch', 'lcd_type', 'lcd_st'].indexOf(id) >= 0) render();
    });
    root.addEventListener('input', function (e) { if (e.target.id === 'lcd_stu') { clearTimeout(S.tq); S.tq = setTimeout(render, 250); } });
    root.addEventListener('click', onClick);
    syncModeInputs();
  }
  function syncModeInputs() {
    var m = val('lcd_mode') || 'month';
    var show = { lcd_d1: m === 'date' || m === 'range', lcd_d2: m === 'range', lcd_month: m === 'month', lcd_year: m === 'year' };
    Object.keys(show).forEach(function (id) { var e = $(id); if (e) e.style.display = show[id] ? '' : 'none'; });
  }

  function badge(st) { return '<span class="lcd-b t-' + st.tone + '">' + esc(st.label) + '</span>'; }

  function render() {
    var body = $('lcd_body'); if (!body) return;
    var list = filtered(), t = totals(list), Dd = D();
    if (!S.migrated) body.innerHTML = '<div class="lcd-warn">Run <b>supabase/migrations/20261126_live_class_duration.sql</b> to start verified duration tracking. Until then no class shows a verified duration.</div>';
    else body.innerHTML = '';
    var kpi = function (k, l, v, s) { return '<div class="rpx-kpi" style="--k:' + k + ';cursor:default"><span class="rpx-k-l">' + l + '</span><b>' + v + '</b><span class="rpx-k-s">' + s + '</span></div>'; };
    var h = '<div class="rpx-kpis lcd-kpis">'
      + kpi('#60a5fa', 'Scheduled hours', Dd.hm(t.schedMin), t.classes + ' class' + (t.classes === 1 ? '' : 'es') + ' with Google Meet')
      + kpi('#34d399', 'Verified trainer hours', Dd.hm(t.connectedMin), 'of ' + Dd.hm(t.verifiedSchedMin) + ' verified schedule · presence')
      + kpi('#a78bfa', 'Completed classes', String(t.verifiedClasses), t.pending + ' processing · ' + t.nodata + ' unavailable')
      + kpi('#f43f5e', 'Short-duration classes', String(t.short), t.short ? Dd.hm(t.shortfall) + ' total shortfall' : 'none in this period')
      + '</div>';
    h += '<div class="lcd-bar"><span>' + esc(periodLabel()) + ' · ' + list.length + ' class' + (list.length === 1 ? '' : 'es') + '</span><span class="lcd-sp"></span>'
      + '<label class="lcd-grace" title="Minutes a class may run under its scheduled length before it is flagged">Grace <input type="number" id="lcd_grace" min="0" max="30" value="' + esc(S.policy ? S.policy.grace_minutes : 0) + '"> min <button type="button" data-lcd-grace>Save</button></label>'
      + '<select id="lcd_rep"><option value="class">Class-wise report</option><option value="trainer">Trainer-wise report</option><option value="student">Student-wise report</option><option value="monthly">Monthly academic report</option></select>'
      + '<button type="button" class="lcd-dl" data-lcd-dl="xlsx">Excel</button><button type="button" class="lcd-dl" data-lcd-dl="csv">CSV</button><button type="button" class="lcd-dl" data-lcd-dl="pdf">PDF</button></div>';

    if (!list.length) { body.innerHTML += h + '<div class="empty">No live classes in this period.</div>'; return; }
    h += '<div class="lcd-tw"><table class="lcd-t"><thead><tr><th>Date</th><th>Trainer</th><th>Batch</th><th>Scheduled</th><th>Actual (trainer)</th><th>Difference</th><th>Status</th></tr></thead><tbody>';
    list.forEach(function (x) {
      var open = !!S.open[x.key];
      h += '<tr class="lcd-r' + (open ? ' on' : '') + '" data-lcd-key="' + esc(x.key) + '"><td>' + esc(dshort(x.date)) + '<small>' + esc(fmtT(x.startMin)) + '</small></td><td>' + esc(x.trainer) + '</td><td>' + esc(x.batch) + '<small>' + esc(x.type) + '</small></td>'
        + '<td>' + (x.expected != null ? x.expected + 'm' : '—') + '</td><td>' + (x.verified ? x.connected + 'm' : '<span class="lcd-na">—</span>') + '</td>'
        + '<td class="' + (x.diff < 0 ? 'neg' : x.diff > 0 ? 'pos' : '') + '">' + (x.verified ? esc(Dd.diff(x.diff)) : '—') + '</td><td>' + badge(x.st) + '</td></tr>';
      if (open) h += '<tr class="lcd-dr"><td colspan="7">' + detail(x) + '</td></tr>';
    });
    h += '</tbody></table></div>';
    var trs = trainerGroups(list);
    h += '<div class="rpx-card-h" style="margin-top:16px"><h3>Trainer summary</h3><span>Connected time is a Google Meet presence metric — not teaching quality, and not used for pay or penalties.</span></div>'
      + '<div class="lcd-tw"><table class="lcd-t"><thead><tr><th>Trainer</th><th>Classes</th><th>Verified</th><th>Scheduled hrs</th><th>Own connected hrs</th><th>Handover / co-taught</th><th>Short</th><th>Shortfall</th><th>Pending / unavailable</th></tr></thead><tbody>'
      + trs.map(function (g) { var a = g.t; return '<tr><td>' + esc(g.label) + '</td><td>' + a.classes + '</td><td>' + a.verifiedClasses + '</td><td>' + Dd.hm(a.schedMin) + '</td><td>' + Dd.hm(g.ownMin) + '</td><td>' + (g.coClasses ? Dd.hm(g.coMin) + ' · ' + g.coClasses + ' class' + (g.coClasses === 1 ? '' : 'es') : '—') + '</td><td' + (a.short ? ' class="neg"' : '') + '>' + a.short + '</td><td>' + (a.shortfall ? a.shortfall + 'm' : '—') + '</td><td>' + (a.pending + a.nodata) + '</td></tr>'; }).join('')
      + '</tbody></table></div>';
    body.innerHTML += h;
    if (window.lucide) try { lucide.createIcons(); } catch (e) {}
  }

  function detail(x) {
    var r = x.r, Dd = D(), parts = r.meet_participants || [], byId = {};
    parts.forEach(function (p) { if (p.id) byId[p.id] = p; });
    var ivs = function (a) { return (a || []).map(function (i) { return clock(i.start) + '–' + clock(i.end); }).join(', ') || '—'; };
    var h = '<div class="lcd-d"><div class="lcd-dg">'
      + '<div><small>Scheduled</small><b>' + esc(fmtT(x.startMin) + ' – ' + fmtT(x.endMin)) + '</b><span>' + (x.expected != null ? x.expected + ' min' : '') + '</span></div>'
      + '<div><small>Meeting (Google Meet)</small><b>' + (r.actual_start ? esc(clock(r.actual_start) + ' – ' + clock(r.actual_end)) : '—') + '</b><span>' + (r.actual_duration_minutes != null ? r.actual_duration_minutes + ' min' : '') + '</span></div>'
      + '<div><small>Trainer first join / last leave</small><b>' + esc(clock(r.trainer_join_at) + ' – ' + clock(r.trainer_leave_at)) + '</b><span>' + (x.verified ? 'counted ' + x.connected + ' min' : esc(x.st.label)) + '</span></div>'
      + '<div><small>Students joined</small><b>' + x.joined + ' / ' + x.rosterCount + '</b><span>' + parts.filter(function (p) { return p.role === 'unmatched'; }).length + ' unmatched name(s) to review</span></div></div>';
    if (r.duration_reason && !x.verified) h += '<div class="lcd-note">' + esc(r.duration_reason) + '</div>';
    if (x.st.key === 'excused') h += '<div class="lcd-note">Authorised shorter session — ' + esc(r.duration_excused_reason || '') + ' (' + esc(String(r.duration_excused_by || '').split('@')[0]) + ')</div>';
    (r.trainer_presence || []).forEach(function (t) { h += '<div class="lcd-line"><b>' + esc(t.name) + (t.assigned ? '' : ' · handover / co-trainer') + '</b><span>' + esc(ivs(t.intervals)) + ' = ' + Math.round((t.seconds || 0) / 60) + ' min</span></div>'; });
    if (x.students.length) {
      h += '<table class="lcd-t lcd-st"><thead><tr><th>Student</th><th>ID</th><th>Join</th><th>Leave</th><th>Connected</th><th>Joins</th><th>Participation</th></tr></thead><tbody>'
        + x.students.map(function (s) { var p = byId[s.student_id] || {}, u = S.stu[s.student_id] || {}; return '<tr><td>' + esc(s.name) + '</td><td>' + esc(u.uin || '') + '</td><td>' + esc(clock(p.first)) + '</td><td>' + esc(clock(p.last)) + '</td><td>' + (x.verified || s.minutes ? s.minutes + 'm' : '—') + '</td><td>' + (p.sessions || 0) + '</td><td>' + esc(s.suggested === 'present' ? 'Present (≥ half)' : s.suggested === 'review' ? 'Partial' : 'Did not join') + '</td></tr>'; }).join('')
        + '</tbody></table>';
    }
    h += '<div class="lcd-da"><button type="button" class="lcd-dl" data-lcd-one="xlsx" data-k="' + esc(x.key) + '">Excel</button><button type="button" class="lcd-dl" data-lcd-one="csv" data-k="' + esc(x.key) + '">CSV</button><button type="button" class="lcd-dl" data-lcd-one="pdf" data-k="' + esc(x.key) + '">PDF</button></div>';
    return h + '</div>';
  }

  // ── export sheets ──
  function classRow(x) {
    return [x.date, fmtT(x.startMin), fmtT(x.endMin), x.batch, x.type, x.course, x.trainer, x.expected,
      x.r.actual_duration_minutes != null ? x.r.actual_duration_minutes : '', x.verified ? x.connected : 'n/a', x.verified ? x.diff : 'n/a', x.st.label,
      x.rosterCount ? x.joined + ' of ' + x.rosterCount + ' joined' : '', !x.verified && x.r.duration_reason ? x.r.duration_reason : ''];
  }
  var CLASS_COLS = ['Date', 'Start', 'End', 'Batch / class', 'Type', 'Course', 'Assigned trainer', 'Expected (min)', 'Meeting (min)', 'Trainer connected (min)', 'Difference (min)', 'Status', 'Student attendance', 'Note'];
  var NOTE = 'Connected time = Google Meet presence (sessions merged, overlaps counted once), not teaching or speaking time. n/a = duration not verified (processing / unavailable / sync failed) — never counted as zero.';
  function trainerSheet(list) {
    return { name: 'Trainer-wise', columns: ['Trainer', 'Period', 'Scheduled classes', 'Completed (verified) classes', 'Scheduled hours', 'Scheduled hours (decimal)', 'Own verified connected hours', 'Own verified connected (decimal)', 'Handover / co-taught (min)', 'Shortfall (min)', 'Short-duration classes', 'Authorised shorter', 'Pending / unavailable'],
      rows: trainerGroups(list).map(function (g) { var a = g.t, Dd = D(); return [g.label, periodLabel(), a.classes, a.verifiedClasses, Dd.hm(a.schedMin), Dd.dec(a.schedMin), Dd.hm(g.ownMin), Dd.dec(g.ownMin), g.coMin, a.shortfall, a.short, a.excused, a.pending + a.nodata]; }),
      note: NOTE + ' Shortfall is per class (class coverage incl. any handover trainer) and belongs to the class\u2019s assigned trainer; each trainer\u2019s connected hours are their own sessions only.' };
  }
  function studentSheet(list) {
    var rows = [];
    list.forEach(function (x) {
      if (!counted(x)) return;
      var by = {}; (x.r.meet_participants || []).forEach(function (p) { if (p.id) by[p.id] = p; });
      x.students.forEach(function (s) {
        var p = by[s.student_id] || {}, u = S.stu[s.student_id] || {};
        rows.push([s.name, u.uin || '', x.batch, x.date, x.expected, x.verified || s.minutes ? s.minutes : 'n/a', x.verified ? x.connected : 'n/a',
          p.first ? clock(p.first) : '', p.last ? clock(p.last) : '', p.sessions || 0, s.suggested === 'present' ? 'Present (>= half)' : s.suggested === 'review' ? 'Partial' : 'Did not join', x.st.label]);
      });
    });
    var fS = val('lcd_stu').toLowerCase();
    if (fS) rows = rows.filter(function (r) { return String(r[0]).toLowerCase().indexOf(fS) >= 0 || String(r[1]).toLowerCase().indexOf(fS) >= 0; });
    return { name: 'Student-wise', columns: ['Student', 'Student ID', 'Batch', 'Class date', 'Scheduled (min)', 'Student connected (min)', 'Trainer connected (min)', 'First join', 'Last leave', 'Joins', 'Attendance (Meet suggestion)', 'Class duration status'],
      rows: rows, note: 'Suggested from Google Meet presence; confirmed attendance is the one saved in Class & Attendance. Unmatched Meet names are excluded (flagged for review in the class).' };
  }
  function monthlySheets(list) {
    var t = totals(list), Dd = D();
    var sum = { name: 'Summary', columns: ['Metric', 'Value', 'Decimal hours'], rows: [
      ['Period', periodLabel(), ''], ['Classes with Google Meet', t.classes, ''],
      ['Total scheduled class hours', Dd.hm(t.schedMin), Dd.dec(t.schedMin)],
      ['Total verified trainer connected hours', Dd.hm(t.connectedMin), Dd.dec(t.connectedMin)],
      ['Completed (verified) sessions', t.verifiedClasses, ''], ['Short-duration sessions', t.short, ''], ['Total shortfall', Dd.hm(t.shortfall), Dd.dec(t.shortfall)],
      ['Authorised shorter sessions', t.excused, ''], ['Pending (processing / live)', t.pending, ''], ['Unavailable / sync failed', t.nodata, '']], note: NOTE };
    var batch = { name: 'Batch-wise', columns: ['Batch', 'Classes', 'Verified', 'Scheduled hours', 'Verified connected hours', 'Short', 'Shortfall (min)', 'Pending / unavailable'],
      rows: groupBy(list, 'batchId', 'batch').map(function (g) { var a = g.t; return [g.label, a.classes, a.verifiedClasses, Dd.hm(a.schedMin), Dd.hm(a.connectedMin), a.short, a.shortfall, a.pending + a.nodata]; }) };
    return [sum, trainerSheet(list), batch];
  }

  async function exportReport(fmt) {
    var list = filtered(), kind = val('lcd_rep') || 'class', rg = range();
    var sheets = kind === 'trainer' ? [trainerSheet(list)] : kind === 'student' ? [studentSheet(list)] : kind === 'monthly' ? monthlySheets(list)
      : [{ name: 'Class-wise', columns: CLASS_COLS, rows: list.map(classRow), note: NOTE }];
    var title = { class: 'Class-wise', trainer: 'Trainer-wise', student: 'Student-wise', monthly: 'Monthly Academic' }[kind] + ' Duration Report · ' + periodLabel();
    await D().download(fmt, 'Live_Class_Duration_' + kind + '_' + rg[0] + '_' + rg[1], title, sheets);
  }
  async function exportOne(fmt, key) {
    var x = S.recs.find(function (r) { return r.key === key; }); if (!x) return;
    var parts = x.r.meet_participants || [];
    var ivs = function (a) { return (a || []).map(function (i) { return clock(i.start) + '-' + clock(i.end); }).join('; '); };
    await D().download(fmt, 'Class_Duration_' + x.date + '_' + x.batch, 'Live Class Duration — ' + x.batch + ' · ' + dshort(x.date), [
      { name: 'Class', columns: CLASS_COLS, rows: [classRow(x)] },
      { name: 'Trainer participation', columns: ['Trainer', 'Role', 'Connected intervals', 'Connected (min)'], rows: (x.r.trainer_presence || []).map(function (t) { return [t.name, t.assigned ? 'Assigned' : 'Handover / co-trainer', ivs(t.intervals), Math.round((t.seconds || 0) / 60)]; }) },
      { name: 'Participants', columns: ['Name', 'Type', 'First join', 'Last leave', 'Joins', 'Connected intervals', 'Connected (min)'], rows: parts.map(function (p) { return [p.name, p.role === 'unmatched' ? 'Not on roster (review)' : p.role, clock(p.first), clock(p.last), p.sessions || '', ivs(p.intervals), p.minutes]; }), note: NOTE }
    ]);
  }

  function onClick(e) {
    var t = e.target.closest('button, tr[data-lcd-key]'); if (!t) return;
    if (t.hasAttribute('data-lcd-key')) { var k = t.getAttribute('data-lcd-key'); S.open[k] = !S.open[k]; render(); return; }
    if (t.hasAttribute('data-lcd-dl')) { exportReport(t.getAttribute('data-lcd-dl')).catch(function (er) { toast('error', er.message || 'Download failed.'); }); return; }
    if (t.hasAttribute('data-lcd-one')) { e.stopPropagation(); exportOne(t.getAttribute('data-lcd-one'), t.getAttribute('data-k')).catch(function (er) { toast('error', er.message || 'Download failed.'); }); return; }
    if (t.hasAttribute('data-lcd-grace')) {
      var g = Math.max(0, Math.min(30, Math.round(Number(val('lcd_grace')) || 0)));
      t.disabled = true;
      api('set_duration_policy', { graceMinutes: g }).then(function (j) { S.policy = { grace_minutes: j.graceMinutes }; toast('success', 'Grace period set to ' + j.graceMinutes + ' min — applies to classes verified from now on.'); })
        .catch(function (er) { toast('error', er.message); }).then(function () { t.disabled = false; });
    }
  }

  /** Open the report focused on one class (from a notification). */
  async function openClass(key) {
    if (typeof window.acadSwitchTab === 'function') window.acadSwitchTab('reports');
    var m = /:(\d{4}-\d{2}-\d{2})$/.exec(key || '');
    if (!S.loadedOnce) { await load(); }
    if (m && $('lcd_mode')) { $('lcd_mode').value = 'date'; $('lcd_d1').value = m[1]; syncModeInputs(); }
    else if ($('lcd_mode')) { $('lcd_mode').value = 'range'; $('lcd_d1').value = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10); $('lcd_d2').value = today(); syncModeInputs(); }
    S.open = {}; S.open[key] = true;
    await load();
    var row = document.querySelector('[data-lcd-key="' + (window.CSS && CSS.escape ? CSS.escape(key) : key) + '"]');
    if (row) row.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  // Live: the edge function writes academic_live_classes → refresh the open report.
  function subscribe() {
    if (S.sub || !window.BELive) return; S.sub = true;
    BELive.on('acad-duration-report', ['academic_live_classes'], function () { var tab = document.getElementById('tab-acad-reports'); if (tab && tab.classList.contains('on') && S.loadedOnce) load(); }, { debounce: 3000 });
  }

  window.LCDReport = { load: function () { subscribe(); return load(); }, openClass: openClass, _totals: totals, _rec: rec };
})();
