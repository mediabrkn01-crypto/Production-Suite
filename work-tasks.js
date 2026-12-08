/**
 * BEWork — the ONE work-assignment engine for the whole organisation.
 *
 * Every task is a row in `assignments` (the Media Work Assignment table):
 *   scope 'media' → shows in the Media pipeline (index.html) exactly as before
 *   scope 'org'   → any other department (Academics, Sales, HR, Management …)
 * Status flow (same words Media uses): Pending → In Progress → Completed,
 *   Rework Required (sent back by the assigner), cancelled. Overdue = past due & still open.
 * Every change appends to `history` (who / when / what) — nothing is deleted.
 *
 *   BEWork.mountMyTasks(el, { db, email, name, onNotify(task), onCount(n) })
 *       "My Assigned Tasks" for the signed-in employee + live "New work assigned" alerts.
 *   BEWork.mountManager(el, { db, actor:{name,email}, departments: null | ['education',…], title })
 *       Work Assignment board: KPIs, filters, assign / edit / reassign / cancel, history,
 *       inactive-employee warnings. departments=null → all departments (Manager).
 *
 * Realtime via BELive (one shared channel). Uploads go to the public `task-references`
 * bucket and are stored in reference_file as "name|url;;…" (same format Media uses).
 * Namespace: window.BEWork
 */
(function () {
  'use strict';
  if (window.BEWork) return;

  var DIV = { production: 'Media / Production', education: 'Academics', sales: 'Sales', hr: 'HR', accounts: 'Accounts', other: 'Management / Admin' };
  var DIV_COLOR = { production: '#a78bfa', education: '#34d399', sales: '#fbbf24', hr: '#60a5fa', accounts: '#22d3ee', other: '#94a3b8' };
  var PRIO = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['very_high', 'Urgent']];
  var PRIO_LABEL = { low: 'Low', medium: 'Medium', high: 'High', very_high: 'Urgent', urgent: 'Urgent' };
  var OPEN = ['Pending', 'In Progress', 'Rework Required'];
  var MEDIA_TYPES = ['Video Editing', 'Poster Design', 'Thumbnail', 'Social Media'];

  // ── utils ────────────────────────────────────────────────────────────────────────────
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function today() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()); }
  function fmtD(s) { if (!s) return '—'; var d = new Date(String(s).slice(0, 10) + 'T00:00:00'); return isNaN(d) ? String(s) : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function fmtIso(s) { if (!s) return ''; var d = new Date(s); return isNaN(d) ? String(s).slice(0, 10) : new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d); }
  function fmtTs(s) { if (!s) return ''; var d = new Date(s); return isNaN(d) ? '' : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); }
  function initials(n) { return String(n || '?').trim().split(/\s+/).map(function (w) { return w[0] || ''; }).slice(0, 2).join('').toUpperCase() || '?'; }
  function lc(s) { return String(s || '').trim().toLowerCase(); }
  function isOpen(t) { return OPEN.indexOf(t.status || 'Pending') > -1; }
  function isOverdue(t) { return isOpen(t) && !briefQuery(t) && t.date && /^\d{4}-\d{2}-\d{2}/.test(t.date) && String(t.date).slice(0, 10) < today(); }
  function state(t) {
    var s = t.status || 'Pending';
    if (s === 'cancelled') return 'cancelled';
    if (s === 'Rejected') return 'rejected';
    if (s === 'Completed') return 'completed';
    if (s === 'Rework Required') return 'rework';
    if (s === 'In Progress') return 'progress';
    return 'pending';
  }
  var STATE_LABEL = { pending: 'Pending', progress: 'In progress', rework: 'Rework', completed: 'Completed', cancelled: 'Cancelled', rejected: 'Rejected' };
  function toast(type, msg) { if (typeof window.showToast === 'function') window.showToast(type, msg); else console.log('[BEWork]', msg); }
  async function confirmBox(msg, title, label) {
    if (typeof window.showConfirm === 'function') return window.showConfirm(msg, { title: title, confirmLabel: label || 'Confirm' });
    if (typeof window._showSimpleConfirm === 'function') return window._showSimpleConfirm(msg, { title: title, confirmLabel: label || 'Confirm' });
    return true;
  }
  function parseRefs(str) {
    return String(str || '').split(';;').filter(Boolean).map(function (p) {
      var k = p.indexOf('|'); var name = k > -1 ? p.slice(0, k) : 'Reference'; var url = k > -1 ? p.slice(k + 1) : p;
      return { name: name === '__folder__' ? 'All reference files (folder)' : name, url: url };
    }).filter(function (r) { return /^https?:\/\//i.test(r.url); });
  }
  // ── Delivered output ───────────────────────────────────────────────────────────────
  // asset_link holds what the employee submitted. Media stores "name|url;;name|url" (Drive files)
  // plus an optional "__folder__|<drive folder>"; BEWork submissions use the same format, and a
  // bare URL is a plain link. Everything is parsed here so every view shows the real output.
  var EXT = { image: /\.(jpe?g|png|gif|webp|bmp|svg|heic|avif)$/i, video: /\.(mp4|mov|m4v|webm|mkv|avi)$/i, pdf: /\.pdf$/i,
    doc: /\.(docx?|xlsx?|pptx?|csv|txt|rtf|odt|ods|odp|key|pages|numbers)$/i, zip: /\.(zip|rar|7z|tar|gz)$/i, audio: /\.(mp3|wav|m4a|aac|ogg)$/i };
  function kindOf(name, url) {
    var n = String(name || '') + ' ' + String(url || '').split('?')[0];
    for (var k in EXT) if (EXT[k].test(String(name || '')) || EXT[k].test(String(url || '').split('?')[0])) return k;
    if (/drive\.google\.com\/drive\/folders\//i.test(url)) return 'folder';
    if (/docs\.google\.com\/(document|spreadsheets|presentation)/i.test(url)) return 'doc';
    return /drive\.google\.com\/file\//i.test(url) ? 'file' : 'link';
  }
  function parseOutput(str) {
    var raw = String(str || '').trim(); if (!raw || raw === 'None') return [];
    var parts = raw.indexOf('|') > -1 || raw.indexOf(';;') > -1 ? raw.split(';;') : [raw];
    return parts.map(function (p) {
      p = p.trim(); var k = p.indexOf('|'); var name = k > -1 ? p.slice(0, k) : ''; var url = (k > -1 ? p.slice(k + 1) : p).trim();
      if (!/^https?:\/\//i.test(url)) return null;
      var folder = name === '__folder__';
      var kind = folder ? 'folder' : kindOf(name, url);
      if (!name || folder) { try { name = folder ? 'Delivery folder' : (new URL(url).hostname.replace(/^www\./, '') + (kind === 'link' ? '' : ' file')); } catch (_) { name = 'Link'; } }
      return { name: name, url: url, kind: kind };
    }).filter(Boolean);
  }
  function driveId(url) { var m = String(url).match(/\/file\/d\/([\w-]{10,})/) || String(url).match(/[?&]id=([\w-]{10,})/); return m ? m[1] : null; }
  function previewSrc(f) {
    var id = driveId(f.url);
    if (id) return f.kind === 'image' ? 'https://drive.google.com/thumbnail?id=' + id + '&sz=w2000' : 'https://drive.google.com/file/d/' + id + '/preview';
    return f.url;
  }
  function thumbSrc(f) { var id = driveId(f.url); return id ? 'https://drive.google.com/thumbnail?id=' + id + '&sz=w1000' : f.url; }
  function downloadSrc(f) { var id = driveId(f.url); return id ? 'https://drive.google.com/uc?export=download&id=' + id : f.url; }
  function canPreview(f) { return ['image', 'video', 'pdf', 'audio'].indexOf(f.kind) > -1 || (f.kind === 'file' || f.kind === 'doc') && !!driveId(f.url); }
  var KIND_ICON = { image: '🖼️', video: '🎬', pdf: '📄', doc: '📝', zip: '🗜️', audio: '🎵', folder: '📁', file: '📎', link: '🔗' };
  var KIND_LABEL = { image: 'Image', video: 'Video', pdf: 'PDF', doc: 'Document', zip: 'Archive', audio: 'Audio', folder: 'Folder', file: 'File', link: 'Link' };
  function outputSummary(t) {
    var f = parseOutput(t.asset_link).filter(function (x) { return x.kind !== 'folder'; });
    if (!f.length) return parseOutput(t.asset_link).length ? 'Folder' : '';
    var files = f.filter(function (x) { return x.kind !== 'link'; }).length, links = f.length - files;
    return (files ? files + ' file' + (files === 1 ? '' : 's') : '') + (files && links ? ' · ' : '') + (links ? links + ' link' + (links === 1 ? '' : 's') : '');
  }
  function outputNote(t) {
    var n = String(t.explanation || '').trim(); if (n && n !== 'None') return n;
    var h = Array.isArray(t.history) ? t.history : [];
    for (var i = h.length - 1; i >= 0; i--) if (h[i].action === 'submitted') return h[i].note || '';
    return '';
  }
  function fmtFull(s) { if (!s) return ''; var d = new Date(s); return isNaN(d) ? '' : d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function filesHTML(files) {
    var imgs = files.filter(function (f) { return f.kind === 'image'; });
    return (imgs.length ? '<div class="bw-thumbs">' + imgs.map(function (f) { var i = files.indexOf(f); return '<button type="button" class="bw-thumb" data-pv="' + i + '" title="Preview ' + esc(f.name) + '"><img src="' + esc(thumbSrc(f)) + '" alt="' + esc(f.name) + '" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement(\'span\'),{textContent:\'🖼️\'}))"></button>'; }).join('') + '</div>' : '') +
      '<div class="bw-files">' + files.map(function (f, i) {
        return '<div class="bw-file bw-of"><span class="bw-fk">' + (KIND_ICON[f.kind] || '📎') + '</span><span class="bw-fn"><b>' + esc(f.name) + '</b><small>' + esc(KIND_LABEL[f.kind] || 'File') + (driveId(f.url) ? ' · Google Drive' : '') + '</small></span>' +
          '<span class="bw-fa">' + (canPreview(f) ? '<button type="button" class="bw-btn" data-pv="' + i + '">Preview</button>' : '') +
          (f.kind === 'link' || f.kind === 'folder' || f.kind === 'doc' && !driveId(f.url) ? '<a class="bw-btn" href="' + esc(f.url) + '" target="_blank" rel="noopener">Open link</a>'
            : '<a class="bw-btn" href="' + esc(downloadSrc(f)) + '" target="_blank" rel="noopener">Download</a>') + '</span></div>';
      }).join('') + '</div>';
  }
  function wirePreviews(root, files) {
    root.querySelectorAll('[data-pv]').forEach(function (b) { b.onclick = function () { preview(files[+b.dataset.pv], files); }; });
  }
  function preview(f, all) {
    if (!f) return;
    var src = previewSrc(f), drive = !!driveId(f.url), body;
    if (f.kind === 'image') body = '<img class="bw-pv-media" src="' + esc(src) + '" alt="' + esc(f.name) + '">';
    else if (f.kind === 'video' && !drive) body = '<video class="bw-pv-media" src="' + esc(src) + '" controls playsinline></video>';
    else if (f.kind === 'audio' && !drive) body = '<audio src="' + esc(src) + '" controls style="width:100%"></audio>';
    else body = '<iframe class="bw-pv-frame" src="' + esc(src) + '" allow="autoplay; fullscreen" allowfullscreen></iframe>';
    var idx = all ? all.indexOf(f) : -1, nav = all && all.filter(canPreview).length > 1;
    modal('<div class="bw-mh"><div><h3>' + esc(f.name) + '</h3><p>' + esc(KIND_LABEL[f.kind] || 'File') + (drive ? ' · Google Drive' : '') + '</p></div><button class="bw-x" data-bw-close aria-label="Close">✕</button></div>' +
      '<div class="bw-pv">' + body + '</div>' +
      '<div class="bw-mf">' + (nav ? '<button class="bw-btn ghost" data-nav="-1">‹ Previous</button><button class="bw-btn ghost" data-nav="1">Next ›</button>' : '') +
      '<a class="bw-btn" href="' + esc(f.url) + '" target="_blank" rel="noopener">Open original</a><a class="bw-btn pri" href="' + esc(downloadSrc(f)) + '" target="_blank" rel="noopener">Download</a></div>', function (ov, close) {
      ov.querySelector('.bw-modal').classList.add('bw-wide');
      ov.querySelectorAll('[data-nav]').forEach(function (b) { b.onclick = function () {
        var list = all.filter(canPreview), j = list.indexOf(f), n = list[(j + (+b.dataset.nav) + list.length) % list.length]; close(); preview(n, all); }; });
    });
  }
  function dueText(t) {
    if (!t.date) return 'No due date';
    var d = String(t.date).slice(0, 10), td = today();
    if (!isOpen(t)) return 'Due ' + fmtD(d);
    if (d < td) { var n = Math.round((new Date(td) - new Date(d)) / 864e5); return n + ' day' + (n === 1 ? '' : 's') + ' overdue'; }
    if (d === td) return 'Due today';
    var m = Math.round((new Date(d) - new Date(td)) / 864e5); return m === 1 ? 'Due tomorrow' : 'Due ' + fmtD(d);
  }
  function histAdd(t, by, action, extra) {
    var h = Array.isArray(t.history) ? t.history.slice() : [];
    var e = { at: new Date().toISOString(), by: by || 'Someone', action: action };
    if (extra) Object.keys(extra).forEach(function (k) { e[k] = extra[k]; });
    h.push(e); return h;
  }
  // ── SEND BACK TO ASSIGNER (problem in the assigned work itself — not rework) ───────────────
  // The employee who RECEIVED the work finds a mistake in the brief (wrong details, missing
  // material…) and returns it to whoever assigned it with a note. The assigner corrects the task
  // (Edit) and marks it corrected; the employee is notified. Recorded only in the task history
  // ('returned' / 'brief_corrected') — status is unchanged, so nothing else in the ERP moves.
  function briefQuery(t) {
    var h = Array.isArray(t && t.history) ? t.history : [];
    for (var i = h.length - 1; i >= 0; i--) { var x = h[i]; if (!x) continue; if (x.action === 'returned') return x; if (x.action === 'brief_corrected') return null; }
    return null;
  }
  async function assignerOf(db, t) {
    var id = t.created_by_id || t.reviewer_id || null, nm = t.assigned_by || t.created_by || '';
    var r = { data: null };
    try {
      if (id) r = await db.from('hr_employees').select('id,full_name,portal_email').eq('id', id).maybeSingle();
      if (!r.data && nm) r = await db.from('hr_employees').select('id,full_name,portal_email').ilike('full_name', nm.replace(/[%_]/g, '')).limit(1).maybeSingle();
    } catch (_) {}
    return r.data ? { id: r.data.id, name: r.data.full_name, email: lc(r.data.portal_email) } : { id: null, name: nm, email: '' };
  }
  function pushNote(db, row) { if (row.recipient_email) db.from('erp_notifications').upsert([row], { onConflict: 'recipient_email,dedupe_key', ignoreDuplicates: true }).then(function () {}, function () {}); }
  async function sendBackToAssigner(db, id, note, by) {
    var t = (await db.from('assignments').select('*').eq('id', id).maybeSingle()).data;
    if (!t) throw new Error('This work no longer exists.');
    if (!isOpen(t)) throw new Error('Only work that is still open can be sent back.');
    if (briefQuery(t)) throw new Error('Already sent back — waiting for the assigner to correct it.');
    var r = await saveRow(db, t.id, { history: histAdd(t, by, 'returned', { note: note }) });
    if (r.error) throw new Error(r.error.message);
    var as = await assignerOf(db, t);
    pushNote(db, { recipient_email: as.email, recipient_employee_id: as.id, type: 'work_returned', title: 'Work sent back to you',
      message: by + ' sent back “' + (t.topic || 'work') + '”: ' + note, entity_type: 'assignment', entity_id: String(t.id),
      dedupe_key: 'work-ret:' + t.id + ':' + Date.now(), link: 'work:' + t.id, metadata: { title: t.topic, by: by } });
    return as;
  }
  async function markBriefCorrected(db, id, note, by) {
    var t = (await db.from('assignments').select('*').eq('id', id).maybeSingle()).data;
    if (!t) throw new Error('This work no longer exists.');
    if (!briefQuery(t)) return t;
    var r = await saveRow(db, t.id, { history: histAdd(t, by, 'brief_corrected', { note: note || undefined }) });
    if (r.error) throw new Error(r.error.message);
    pushNote(db, { recipient_email: lc(t.employee_email), recipient_employee_id: t.employee_id || null, type: 'work_corrected', title: 'Work corrected — continue',
      message: by + ' corrected “' + (t.topic || 'work') + '”' + (note ? ': ' + note : '') + '. Please continue.', entity_type: 'assignment', entity_id: String(t.id),
      dedupe_key: 'work-fix:' + t.id + ':' + Date.now(), link: 'work:' + t.id, metadata: { title: t.topic, by: by } });
    return t;
  }
  function briefBanner(t, forAssigner) {
    var q = briefQuery(t); if (!q) return '';
    return '<div class="bw-warn"><b>↩ Sent back to the assigner</b>' + (q.by ? ' by ' + esc(q.by) : '') + (q.at ? ' · ' + esc(fmtTs(q.at)) : '') + '<br>' + esc(q.note || '') +
      '<br><small style="opacity:.75">' + (forAssigner ? 'Correct the task (Edit), then press “Corrected — resend”.' : 'Waiting for the assigner to correct it.') + '</small></div>';
  }
  async function hasCols(db) {
    if (hasCols._v != null) return hasCols._v;
    try { var r = await db.from('assignments').select('scope,history').limit(1); hasCols._v = !r.error; } catch (e) { hasCols._v = false; }
    return hasCols._v;
  }
  // Update that survives a database where the migration hasn't run yet (drops new columns).
  // Server-checked create path (supabase/functions/work): org-wide HR / leadership assignment and
  // multi-person projects. Used when a board is mounted with { server: true }.
  async function workApi(action, body) {
    var B = window.BESession || {}, em = workApi.email || undefined, tk = B.ensure ? await B.ensure(em) : (B.token ? B.token(em) : null);
    if (!tk) throw new Error('Your session has expired. Please sign in again.');
    var r = await fetch(B.url + '/functions/v1/work', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: B.anonKey, Authorization: 'Bearer ' + B.anonKey, 'x-erp-session': tk }, body: JSON.stringify(Object.assign({ action: action }, body || {})) });
    var j = {}; try { j = await r.json(); } catch (_) {}
    if (r.status === 401 && !(body && body._retry) && B.clear && B.ensure && j.code === 'SESSION_EXPIRED') { try { B.clear(em || B.currentEmail()); } catch (_) {} if (await B.ensure(em)) return workApi(action, Object.assign({}, body || {}, { _retry: true })); }
    if (!r.ok) throw new Error(j.error || 'Work assignment is unavailable right now.');
    return j;
  }
  // Notification Center entry for work created in the browser (individual / team); the server path
  // writes its own. "View Work" deep-links to the task (link work:<id>).
  function notifyNew(db, rows, actor) {
    var list = rows.filter(function (r) { return r && r.employee_email; }).map(function (r) {
      return { recipient_email: lc(r.employee_email), recipient_employee_id: r.employee_id || null, type: 'work_assigned', title: 'New work assigned',
        message: actor + ' assigned you “' + (r.topic || 'work') + '”' + (r.date ? ' · due ' + fmtD(r.date) : '') + '.', entity_type: 'assignment', entity_id: String(r.id),
        dedupe_key: 'work-new:' + r.id + (r.member ? ':' + lc(r.employee_email) : ''), link: 'work:' + r.id, metadata: { title: r.topic, due: r.date, by: actor } };
    });
    if (list.length) db.from('erp_notifications').upsert(list, { onConflict: 'recipient_email,dedupe_key', ignoreDuplicates: true }).then(function () {}, function () {});
  }
  async function saveRow(db, id, patch) {
    var ok = await hasCols(db), p = Object.assign({}, patch);
    if (!ok) ['scope', 'department', 'employee_id', 'created_by', 'created_at', 'updated_at', 'started_at', 'completed_at', 'progress', 'reference_link', 'history'].forEach(function (k) { delete p[k]; });
    if (!(await hasTeams(db))) TEAM_COLS.forEach(function (k) { delete p[k]; });
    return id == null ? db.from('assignments').insert([p]) : db.from('assignments').update(p).eq('id', id);
  }
  // Phones (Android Chrome especially) hand the page a *temporary* link to a picked file — e.g. a
  // WhatsApp voice note or a Drive/Photos item. By the time the user fills the form and taps
  // Assign, that link has often expired: the upload preflight goes out but the body can't be read,
  // so nothing uploads and nothing is assigned. Fix: copy the bytes into memory the moment a file
  // is picked, and give it a proper extension when the phone leaves it off.
  var MIME_EXT = { 'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/amr': 'amr', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/webm': 'webm',
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/3gpp': '3gp', 'video/webm': 'webm',
    'application/pdf': 'pdf', 'text/plain': 'txt', 'application/zip': 'zip' };
  function withExt(f) {
    var n = f.name || 'file', base = String(f.type || '').split(';')[0].trim().toLowerCase();
    if (/\.[a-z0-9]{2,5}$/i.test(n) || !MIME_EXT[base]) return n;
    return n + '.' + MIME_EXT[base];
  }
  // input → in-memory File copies (skips files over maxMB; tells the user about unreadable ones)
  async function grabFiles(input, maxMB, bigMsg) {
    var list = Array.prototype.slice.call((input && input.files) || []), out = [];
    for (var f of list) {
      if (f.size > maxMB * 1024 * 1024) { toast('warning', f.name + (bigMsg || ' is over ' + maxMB + ' MB — skipped.')); continue; }
      try { var buf = await f.arrayBuffer(); out.push(new File([buf], withExt(f), { type: f.type || 'application/octet-stream', lastModified: f.lastModified })); }
      catch (e) { toast('error', 'Could not read “' + f.name + '” from this device. Save it to the phone first (Download), then add it again.'); }
    }
    if (input) input.value = '';
    return out;
  }
  async function uploadFiles(db, files, onPct) {
    var out = [], i = 0;
    for (var f of files) {
      var path = 'work/' + Date.now() + '_' + Math.random().toString(36).slice(2, 7) + '_' + f.name.replace(/[^\w.\-]+/g, '_');
      var r;
      for (var attempt = 0; attempt < 2; attempt++) {
        try { r = await db.storage.from('task-references').upload(path, f, { upsert: false, contentType: f.type || undefined }); }
        catch (e) { r = { error: e }; }
        if (!r.error || !/fetch|network|load failed/i.test(String(r.error.message || r.error))) break;
        await new Promise(function (res) { setTimeout(res, 1200); });
      }
      if (r.error) {
        var m = String(r.error.message || r.error);
        throw new Error(/fetch|network|load failed/i.test(m) ? 'Could not upload “' + f.name + '” — check the internet connection and try again.' : m);
      }
      var u = db.storage.from('task-references').getPublicUrl(path);
      out.push({ name: f.name, url: u.data.publicUrl });
      i++; if (onPct) onPct(Math.round(i / files.length * 100));
    }
    return out;
  }

  // ── team / collaborative tasks (20261013_work_teams.sql) ─────────────────────────────
  // ONE shared assignments row (assignment_type 'team') + assignment_members (many-to-many,
  // soft-removed for audit) + assignment_activity (comments + team output files).
  var TEAM_COLS = ['assignment_type', 'team_lead_id', 'final_submitted_by'];
  var CONTRIB = { not_started: 'Not started', in_progress: 'In progress', done: 'Contribution done' };
  async function hasTeams(db) {
    if (hasTeams._v != null) return hasTeams._v;
    try { var r = await db.from('assignment_members').select('id').limit(1); hasTeams._v = !r.error; } catch (e) { hasTeams._v = false; }
    return hasTeams._v;
  }
  function isTeam(t) { return t && t.assignment_type === 'team'; }
  async function loadMembers(db, ids) {
    var map = {}; ids = (ids || []).map(String);
    if (!ids.length || !(await hasTeams(db))) return map;
    var r = await db.from('assignment_members').select('*').in('assignment_id', ids).order('joined_at');
    (r.data || []).forEach(function (m) { (map[String(m.assignment_id)] = map[String(m.assignment_id)] || []).push(m); });
    return map;
  }
  function activeMembers(list) { return (list || []).filter(function (m) { return !m.removed_at; }); }
  async function loadActivity(db, id) {
    if (!(await hasTeams(db))) return [];
    var r = await db.from('assignment_activity').select('*').eq('assignment_id', id).order('created_at');
    return r.data || [];
  }
  // ── employee photos: the same small-thumbnail cache as HR (localStorage be_hr_thumbs_v1,
  //    keyed by employee id + photo_sig) so photos download once and then load instantly. ──
  var THUMB_KEY = 'be_hr_thumbs_v1', PHOTOS = {};
  function thumbCache() { try { return JSON.parse(localStorage.getItem(THUMB_KEY) || '{}') || {}; } catch (_) { return {}; } }
  function makeThumb(dataUrl, size) {
    return new Promise(function (res) {
      var img = new Image();
      img.onload = function () { try { var s = size || 112, c = document.createElement('canvas'); c.width = c.height = s;
        var k = Math.max(s / img.width, s / img.height), w = img.width * k, h = img.height * k;
        c.getContext('2d').drawImage(img, (s - w) / 2, (s - h) / 2, w, h); res(c.toDataURL('image/jpeg', 0.82)); } catch (_) { res(null); } };
      img.onerror = function () { res(null); }; img.src = dataUrl;
    });
  }
  /** Avatar: photo when known, else department-coloured initials. Live-patched by data-ava. */
  function ava(id, name, dep, cls) {
    var t = id && PHOTOS[id];
    return '<span class="bw-pk-ava' + (cls ? ' ' + cls : '') + '" data-ava="' + esc(id || '') + '" style="--dc:' + (DIV_COLOR[dep] || '#94a3b8') + '">' + (t ? '<img src="' + t + '" alt="">' : esc(initials(name))) + '</span>';
  }
  var _hydrating = {};
  async function hydratePhotos(db, ids) {
    ids = (ids || []).filter(function (id) { return id && !_hydrating[id]; });
    if (!ids.length) return;
    ids.forEach(function (id) { _hydrating[id] = 1; });
    try {
      var cache = thumbCache();
      var sig = await db.from('hr_employees').select('id,photo_sig').in('id', ids);
      var need = [];
      (sig.data || []).forEach(function (r) {
        var c = cache[r.id];
        if (!r.photo_sig) { PHOTOS[r.id] = null; return; }
        if (c && c.s === r.photo_sig && c.t) PHOTOS[r.id] = c.t; else need.push(r.id);
      });
      paintPhotos();
      for (var i = 0; i < need.length; i += 6) {   // small batches — each photo is ~70 KB
        var r = await db.from('hr_employees').select('id,photo_base64,photo_sig').in('id', need.slice(i, i + 6));
        for (var d of (r.data || [])) {
          if (!d.photo_base64) continue;
          var t = await makeThumb(d.photo_base64, 112);
          if (t) { PHOTOS[d.id] = t; cache[d.id] = { s: d.photo_sig || null, t: t }; }
        }
        try { localStorage.setItem(THUMB_KEY, JSON.stringify(cache)); } catch (_) {}
        paintPhotos();
      }
    } catch (_) { /* initials stay */ }
  }
  function paintPhotos() {
    document.querySelectorAll('[data-ava]').forEach(function (el) {
      var t = PHOTOS[el.dataset.ava];
      if (t && !el.querySelector('img')) el.innerHTML = '<img src="' + t + '" alt="">';
    });
  }
  var _teamLive = false;
  function liveTeamBlocks() {
    if (_teamLive || !window.BELive) return; _teamLive = true;
    BELive.on('bework-team-live', ['assignment_activity', 'assignment_members'], function (evs, info) {
      var ids = {}; (evs || []).forEach(function (e) { var n = e.new || {}, p = e.old || {}; ids[String(n.assignment_id || p.assignment_id)] = 1; });
      document.querySelectorAll('.bw-teamblk[data-task]').forEach(function (b) { if ((info && info.resync) || ids[b.dataset.task]) { if (b._refresh) b._refresh(); } });
    }, { debounce: 250 });
  }
  function teamBadge() { return '<span class="bw-team">TEAM WORK</span>'; }
  function teamDeps(mem) { var d = {}; activeMembers(mem).forEach(function (m) { if (m.department) d[m.department] = 1; }); return Object.keys(d); }
  function teamNames(mem, exceptEmail) { return activeMembers(mem).filter(function (m) { return lc(m.employee_email) !== lc(exceptEmail); }).map(function (m) { return m.employee_name || m.employee_email; }); }
  function joinNames(a) { return a.length <= 1 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  /** Team block for the task modal (members, roles, contributions, activity, team outputs). */
  function teamHTML(t, mem, acts, o) {
    if (o && o.db) hydratePhotos(o.db, (mem || []).map(function (m) { return m.employee_id; }));
    return '<div class="bw-teamblk" data-task="' + esc(t.id) + '">' + teamInner(t, mem, acts, o) + '</div>';
  }
  function teamInner(t, mem, acts, o) {
    o = o || {};
    var act = activeMembers(mem), gone = (mem || []).filter(function (m) { return m.removed_at; });
    var lead = act.find(function (m) { return m.member_role === 'lead'; });
    var files = (acts || []).filter(function (a) { return a.kind === 'file' && a.file_url; });
    var notes = (acts || []).filter(function (a) { return a.kind !== 'file'; });
    return '<div class="bw-f"><span class="bw-l">Team members · ' + act.length + (lead ? ' · Team lead: ' + esc(lead.employee_name) : '') + '</span><div class="bw-mems">' +
        act.map(function (m) {
          var mine = o.me && lc(m.employee_email) === lc(o.me);
          return '<div class="bw-mem">' + ava(m.employee_id, m.employee_name, m.department) + '<div class="bw-mem-t"><b>' + esc(m.employee_name || m.employee_email) + (mine ? ' <em>(you)</em>' : '') + (m.member_role === 'lead' ? ' <i class="bw-lead">LEAD</i>' : '') + '</b>' + depChip(m.department) + '</div>' +
            (mine && o.canContribute ? '<select class="bw-contrib" data-contrib="' + esc(m.id) + '">' + Object.keys(CONTRIB).map(function (k) { return '<option value="' + k + '"' + (m.contribution_status === k ? ' selected' : '') + '>' + CONTRIB[k] + '</option>'; }).join('') + '</select>'
              : '<span class="bw-cs ' + esc(m.contribution_status) + '">' + esc(CONTRIB[m.contribution_status] || '') + '</span>') +
            (o.manage && act.length > 1 ? '<button type="button" class="bw-btn ghost bw-rmm" data-rmm="' + esc(m.id) + '" aria-label="Remove ' + esc(m.employee_name) + '">Remove</button>' : '') + '</div>';
        }).join('') +
        (gone.length ? '<div class="bw-gone">Previously on this team: ' + esc(gone.map(function (m) { return m.employee_name; }).join(', ')) + '</div>' : '') +
        (o.manage ? '<div class="bw-addm" id="bw-addm"><button type="button" class="bw-btn" data-addm>+ Add team member</button></div>' : '') +
      '</div></div>' +
      (files.length ? '<div class="bw-f"><span class="bw-l">Team outputs</span><div class="bw-files">' + files.map(function (f) {
        return '<div class="bw-file">' + (KIND_ICON[kindOf(f.file_name, f.file_url)] || '📎') + '<span><b>' + esc(f.author_name || '') + '</b> – ' + esc(f.file_name || 'File') + '</span><a href="' + esc(f.file_url) + '" target="_blank" rel="noopener">Open</a></div>'; }).join('') + '</div></div>' : '') +
      '<div class="bw-f"><span class="bw-l">Task activity</span><div class="bw-acty">' +
        (notes.length ? notes.map(function (a) { return '<div class="bw-actr"><b>' + esc(a.author_name || a.author_email || '') + '</b><span>' + esc(a.body || '') + '</span><small>' + esc(fmtTs(a.created_at)) + '</small></div>'; }).join('') : '<div class="bw-due" style="color:var(--tx-6, #5b638a)">No activity yet.</div>') +
      '</div>' +
      (o.canPost ? '<div class="bw-post"><textarea id="bw-actin" rows="2" maxlength="600" placeholder="Share an update with the team…"></textarea><div class="bw-post-a"><label class="bw-btn ghost">📎 Share file<input type="file" hidden id="bw-actf"></label><button type="button" class="bw-btn pri" data-post>Post</button></div></div>' : '') +
      '</div>';
  }
  /** Wire contribution / post / share-file controls of teamHTML. The block refreshes itself in
   *  place (realtime or after an action) — the modal stays open and typed text is kept. */
  function wireTeam(ov, db, t, who, reload, o) {
    var blk = ov.querySelector('.bw-teamblk[data-task="' + t.id + '"]');
    if (blk && !blk._refresh) blk._refresh = async function () {
      var mem = (await loadMembers(db, [t.id]))[String(t.id)] || [], acts = await loadActivity(db, t.id);
      var ta = blk.querySelector('#bw-actin'), keep = ta ? ta.value : '';
      blk.innerHTML = teamInner(t, mem, acts, o);
      var ta2 = blk.querySelector('#bw-actin'); if (ta2 && keep) ta2.value = keep;
      wireTeam(ov, db, t, who, reload, o);
      if (o && o.onRefresh) o.onRefresh(mem);
    };
    if (blk && !reload) reload = blk._refresh;
    var sel = ov.querySelector('[data-contrib]');
    if (sel) sel.onchange = async function () {
      var r = await db.from('assignment_members').update({ contribution_status: sel.value }).eq('id', sel.dataset.contrib);
      if (r.error) { toast('error', 'Could not update: ' + r.error.message); return; }
      await db.from('assignment_activity').insert([{ assignment_id: t.id, author_email: who.email, author_name: who.name, kind: 'contribution', body: 'Contribution: ' + CONTRIB[sel.value] }]);
      toast('success', 'Your contribution status is updated for the team.');
      if (reload) reload();
    };
    var post = ov.querySelector('[data-post]');
    if (post) post.onclick = async function () {
      var ta = ov.querySelector('#bw-actin'), body = ta.value.trim(); if (!body) { ta.focus(); return; }
      post.disabled = true;
      var r = await db.from('assignment_activity').insert([{ assignment_id: t.id, author_email: who.email, author_name: who.name, kind: 'comment', body: body }]);
      post.disabled = false;
      if (r.error) { toast('error', 'Could not post: ' + r.error.message); return; }
      ta.value = ''; if (reload) reload();
    };
    var fin = ov.querySelector('#bw-actf');
    if (fin) fin.onchange = async function () {
      var f = (await grabFiles(fin, 50, ' is over 50 MB — share it as a Drive link in a post instead.'))[0]; if (!f) return;
      toast('info', 'Uploading ' + f.name + '…');
      try {
        var up = await uploadFiles(db, [f]);
        var r = await db.from('assignment_activity').insert([{ assignment_id: t.id, author_email: who.email, author_name: who.name, kind: 'file', file_name: up[0].name, file_url: up[0].url, body: 'Shared ' + up[0].name }]);
        if (r.error) throw r.error;
        toast('success', 'Shared with the team.'); if (reload) reload();
      } catch (e) { toast('error', 'Upload failed: ' + (e.message || e)); }
    };
  }

  // Small line icons (stroke = currentColor) for KPI tiles and file rows.
  var _svg = function (d) { return '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; };
  var KPI_IC = {
    active: _svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 9h8M8 13h8M8 17h5"/>'),
    pending: _svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    progress: _svg('<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/>'),
    overdue: _svg('<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>'),
    completed: _svg('<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>')
  };
  var IC_FILE = _svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>');
  var IC_LINK = _svg('<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>');
  var IC_UP = _svg('<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 20h16"/>');

  // ── styles (injected once) ─────────────────────────────────────────────────────────────
  function css() {
    if (document.getElementById('bework-css')) return;
    var s = document.createElement('style'); s.id = 'bework-css';
    s.textContent = [
      '.bw{--bw-b:rgba(var(--ink, 255,255,255), 0.08);--bw-s:rgba(var(--ink, 255,255,255), 0.025);--bw-t:var(--tx-1, #e5e7eb);--bw-m:var(--tx-4, #8b93b8);--bw-d:var(--tx-6, #5b638a);color:var(--bw-t);font-family:inherit;text-align:left}',
      '.bw *{box-sizing:border-box}',
      '.bw-head{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px}',
      '.bw-head h2{margin:0;font-size:20px;font-weight:800;color:var(--tx-0, #fff)}.bw-head p{margin:4px 0 0;font-size:12.5px;color:var(--bw-m)}',
      '.bw-new{display:inline-flex;align-items:center;gap:7px;min-height:40px;padding:0 16px;border:0;border-radius:11px;color:#fff;font-weight:800;font-size:13px;cursor:pointer;background:linear-gradient(135deg,#ff6b06,#f9182f)}',
      '.bw-kpis{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;margin-bottom:14px}',
      '.bw-kpi{display:flex;flex-direction:column;gap:2px;padding:12px 14px;border-radius:14px;border:1px solid var(--bw-b);background:var(--bw-s);cursor:pointer;text-align:left;color:var(--bw-m);font:inherit}',
      '.bw-kpi b{font-size:22px;font-weight:800;color:var(--tx-0, #fff);font-variant-numeric:tabular-nums}.bw-kpi span{font-size:11.5px;font-weight:600}',
      '.bw-kpi.on{border-color:rgba(255,107,6,.6);background:rgba(255,107,6,.08)}',
      '.bw-kpi.warn b{color:var(--fg-rose, #fb7185)}.bw-kpi.good b{color:var(--fg-emerald, #34d399)}.bw-kpi.info b{color:var(--fg-blue, #60a5fa)}.bw-kpi.amber b{color:var(--fg-amber, #fbbf24)}',
      '.bw-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px}',
      '.bw-tabs{display:flex;gap:4px;flex-wrap:wrap;padding:4px;border-radius:12px;background:rgba(var(--well, 0,0,0), calc(0.25 * var(--well-k, 1)));border:1px solid var(--bw-b)}',
      '.bw-tabs button{min-height:32px;padding:0 12px;border-radius:9px;border:1px solid transparent;background:none;color:var(--bw-m);font-size:12.5px;font-weight:700;cursor:pointer;font-family:inherit}',
      '.bw-tabs button.on{color:var(--tx-0, #fff);background:rgba(var(--ink, 255,255,255), 0.07);border-color:rgba(var(--ink, 255,255,255), 0.12)}',
      '.bw-tabs button i{font-style:normal;margin-left:5px;font-size:11px;color:var(--bw-d)}',
      '.bw-sel,.bw-in{min-height:36px!important;padding:0 10px!important;border-radius:10px!important;border:1px solid var(--bw-b)!important;background:rgba(var(--ink, 255,255,255), 0.04)!important;color:var(--tx-0, #fff)!important;font-size:12.5px!important;font-family:inherit!important;max-width:100%}',
      '.bw-sel{padding-right:26px!important}',
      '.bw-search{flex:1;min-width:180px}',
      '.bw-warn{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 14px;border-radius:12px;margin-bottom:12px;font-size:12.5px;color:var(--fg-yellow, #fde68a);background:rgba(245,158,11,.07);border:1px solid rgba(245,158,11,.3)}',
      '.bw-warn b{color:var(--tx-0, #fff)}.bw-warn button{margin-left:auto}',
      '.bw-note{padding:10px 14px;border-radius:12px;margin-bottom:12px;font-size:12.5px;color:var(--fg-blue, #bfdbfe);background:rgba(59,130,246,.07);border:1px solid rgba(96,165,250,.3)}',
      '.bw-list{display:flex;flex-direction:column;border:1px solid var(--bw-b);border-radius:14px;overflow:hidden;background:var(--bw-s)}',
      '.bw-row{display:grid;grid-template-columns:minmax(0,2.2fr) minmax(0,1.4fr) 86px 110px 118px 92px auto;gap:12px;align-items:center;padding:11px 14px;border-top:1px solid rgba(var(--ink, 255,255,255), 0.05);cursor:pointer}',
      '.bw-row:first-child{border-top:0}.bw-row:hover{background:rgba(var(--ink, 255,255,255), 0.025)}',
      '.bw-row.hd{cursor:default;font-size:10.5px;font-weight:800;letter-spacing:.07em;text-transform:uppercase;color:var(--bw-d);background:rgba(var(--well, 0,0,0), calc(0.15 * var(--well-k, 1)))}',
      '.bw-row.hd:hover{background:rgba(var(--well, 0,0,0), calc(0.15 * var(--well-k, 1)))}',
      '.bw-tt{min-width:0}.bw-tt b{display:block;font-size:13.5px;color:var(--tx-0, #fff);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bw-tt span{font-size:11.5px;color:var(--bw-m)}',
      '.bw-who{display:flex;align-items:center;gap:9px;min-width:0}.bw-who div{min-width:0}.bw-who b{display:block;font-size:12.5px;color:var(--tx-0, #fff);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.bw-ava{width:28px;height:28px;flex-shrink:0;border-radius:50%;display:grid;place-items:center;font-size:10.5px;font-weight:800;color:var(--tx-0, #fff);background:linear-gradient(135deg,var(--sf-4, #334155),#475569)}',
      '.bw-dep{display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--bw-m)}.bw-dep i{width:7px;height:7px;border-radius:2px}',
      '.bw-pri{display:inline-flex;font-size:10.5px;font-weight:800;padding:3px 8px;border-radius:999px;white-space:nowrap;color:var(--tx-3, #a5adcf);background:rgba(var(--ink, 255,255,255), 0.06)}',
      '.bw-pri.high{color:var(--fg-orange, #fdba74);background:rgba(251,146,60,.13)}.bw-pri.very_high,.bw-pri.urgent{color:var(--fg-red, #fda4af);background:rgba(244,63,94,.15)}.bw-pri.low{color:var(--fg-blue, #93c5fd);background:rgba(59,130,246,.1)}',
      '.bw-due{font-size:12px;color:var(--tx-2, #cbd5e1)}.bw-due.od{color:var(--fg-rose, #fb7185);font-weight:700}.bw-due small{display:block;font-size:10.5px;color:var(--bw-d)}',
      '.bw-st{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:800;padding:4px 9px;border-radius:999px;white-space:nowrap}',
      '.bw-st i{width:6px;height:6px;border-radius:50%;background:currentColor}',
      '.bw-st.pending{color:var(--tx-2, #cbd5e1);background:rgba(var(--ink, 255,255,255), 0.07)}.bw-st.progress{color:var(--fg-blue, #93c5fd);background:rgba(59,130,246,.13)}.bw-st.rework{color:var(--fg-amber, #fcd34d);background:rgba(245,158,11,.13)}',
      '.bw-st.completed{color:var(--fg-emerald, #6ee7b7);background:rgba(16,185,129,.13)}.bw-st.cancelled,.bw-st.rejected{color:var(--tx-4, #94a3b8);background:rgba(148,163,184,.1)}',
      '.bw-prog{height:5px;border-radius:999px;background:rgba(var(--ink, 255,255,255), 0.07);overflow:hidden}.bw-prog i{display:block;height:100%;border-radius:999px;background:linear-gradient(90deg,#ff6b06,#f9182f)}',
      '.bw-prog-t{font-size:10.5px;color:var(--bw-d);margin-top:3px}',
      '.bw-acts{display:flex;gap:4px;justify-content:flex-end}',
      '.bw-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:32px;padding:0 11px;border-radius:9px;border:1px solid rgba(var(--ink, 255,255,255), 0.12);background:rgba(var(--ink, 255,255,255), 0.04);color:var(--tx-1, #e5e7eb);font-size:12px;font-weight:700;cursor:pointer;font-family:inherit;white-space:nowrap}',
      '.bw-btn:hover{border-color:rgba(var(--ink, 255,255,255), 0.28);color:var(--tx-0, #fff)}.bw-btn.pri{border:0;color:#fff;background:linear-gradient(135deg,#ff6b06,#f9182f)}',
      '.bw-btn.green{color:var(--fg-emerald, #6ee7b7);border-color:rgba(16,185,129,.4);background:rgba(16,185,129,.1)}.bw-btn.ghost{background:none;border-color:transparent;color:var(--bw-m)}',
      '.bw-btn.red{color:var(--fg-red, #fda4af);border-color:rgba(244,63,94,.35);background:rgba(244,63,94,.07)}',
      '.bw-empty{padding:34px 16px;text-align:center;color:var(--bw-m);font-size:13px}.bw-empty b{display:block;color:var(--tx-0, #fff);font-size:14px;margin-bottom:4px}',
      // my tasks cards
      '.bw-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:12px}',
      '.bw-card{position:relative;display:flex;flex-direction:column;gap:10px;padding:14px;border-radius:14px;border:1px solid var(--bw-b);background:var(--bw-s);cursor:pointer;text-align:left;font:inherit;color:inherit}',
      '.bw-card:hover{border-color:rgba(var(--ink, 255,255,255), 0.18)}.bw-card.od{border-color:rgba(244,63,94,.35)}.bw-card.new::after{content:"NEW";position:absolute;top:12px;right:12px;font-size:9.5px;font-weight:800;letter-spacing:.08em;color:#fff;background:#f9182f;border-radius:999px;padding:2px 7px}',
      '.bw-card h4{margin:0;font-size:14.5px;font-weight:800;color:var(--tx-0, #fff);padding-right:40px}.bw-card p{margin:0;font-size:12.5px;color:var(--bw-m);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
      '.bw-card-m{display:flex;gap:6px;flex-wrap:wrap;align-items:center}',
      '.bw-card-f{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;color:var(--bw-d)}',
      // modal
      '.bw-ov{position:fixed;inset:0;z-index:9000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(var(--scrim, 4,6,12), calc(0.72 * var(--scrim-k, 1)));backdrop-filter:blur(4px)}',
      '.bw-modal{width:100%;max-width:620px;max-height:min(92vh,880px);display:flex;flex-direction:column;border-radius:18px;border:1px solid rgba(var(--ink, 255,255,255), 0.1);background:var(--sf-2, #0f1322);box-shadow:0 30px 80px -20px rgba(var(--shade, 0,0,0), calc(0.8 * var(--shade-k, 1)));overflow:hidden}',
      '.bw-mh{display:flex;align-items:flex-start;gap:12px;padding:18px 20px 14px;border-bottom:1px solid rgba(var(--ink, 255,255,255), 0.07)}',
      '.bw-mh h3{margin:0;font-size:17px;font-weight:800;color:var(--tx-0, #fff)}.bw-mh p{margin:3px 0 0;font-size:12.5px;color:var(--bw-m)}',
      '.bw-x{margin-left:auto;width:32px;height:32px;flex-shrink:0;border-radius:9px;border:1px solid rgba(var(--ink, 255,255,255), 0.1);background:rgba(var(--ink, 255,255,255), 0.04);color:var(--tx-3, #a5adcf);cursor:pointer;font-size:14px}',
      '.bw-mb{padding:16px 20px;overflow-y:auto;display:flex;flex-direction:column;gap:14px}',
      '.bw-mf{display:flex;align-items:center;gap:10px;justify-content:flex-end;flex-wrap:wrap;padding:12px 20px;border-top:1px solid rgba(var(--ink, 255,255,255), 0.07);background:rgba(var(--well, 0,0,0), calc(0.2 * var(--well-k, 1)))}',
      '.bw-f{display:flex;flex-direction:column;gap:6px;min-width:0}.bw-l{font-size:12px;font-weight:700;color:var(--tx-3, #a5adcf)}.bw-l b{color:var(--fg-red, #f87171)}.bw-l em{font-style:normal;font-weight:500;color:var(--bw-d)}',
      '.bw-g2{display:grid;grid-template-columns:1fr 1fr;gap:12px}',
      '.bw-modal input:not([type=file]):not([type=range]),.bw-modal select,.bw-modal textarea{width:100%;min-height:42px;padding:9px 12px!important;border-radius:10px!important;border:1px solid rgba(var(--ink, 255,255,255), 0.1)!important;background:rgba(var(--ink, 255,255,255), 0.04)!important;color:var(--tx-0, #fff)!important;font-size:13px!important;font-family:inherit!important;margin:0!important}',
      '.bw-modal textarea{min-height:96px;resize:vertical}',
      '.bw-seg{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;padding:4px;border-radius:12px;background:rgba(var(--well, 0,0,0), calc(0.25 * var(--well-k, 1)));border:1px solid rgba(var(--ink, 255,255,255), 0.08)}',
      '.bw-seg button{min-height:34px;border-radius:9px;border:1px solid transparent;background:none;color:var(--bw-m);font-size:12.5px;font-weight:700;cursor:pointer;font-family:inherit}',
      '.bw-seg button.on{color:var(--tx-0, #fff);background:rgba(var(--ink, 255,255,255), 0.08);border-color:rgba(var(--ink, 255,255,255), 0.14)}',
      '.bw-files{display:flex;flex-direction:column;gap:6px}',
      '.bw-file{display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:9px;border:1px solid rgba(var(--ink, 255,255,255), 0.08);background:rgba(var(--ink, 255,255,255), 0.025);font-size:12.5px}',
      '.bw-file a{color:var(--fg-blue, #93c5fd);font-weight:700;margin-left:auto}.bw-file span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.bw-drop{display:flex;align-items:center;justify-content:center;gap:8px;min-height:44px;border-radius:10px;border:1px dashed rgba(var(--ink, 255,255,255), 0.18);color:var(--bw-m);font-size:12.5px;cursor:pointer}',
      '.bw-drop:hover{border-color:rgba(255,107,6,.5);color:var(--tx-0, #fff)}',
      '.bw-info{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}',
      '.bw-info div{padding:10px 12px;border-radius:11px;background:rgba(var(--ink, 255,255,255), 0.03);border:1px solid rgba(var(--ink, 255,255,255), 0.06)}',
      '.bw-info small{display:block;font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--bw-d)}.bw-info b{font-size:13px;color:var(--tx-0, #fff)}',
      '.bw-desc{white-space:pre-wrap;font-size:13px;line-height:1.55;color:var(--tx-2, #cbd5e1);padding:12px 14px;border-radius:12px;background:rgba(var(--ink, 255,255,255), 0.025);border:1px solid rgba(var(--ink, 255,255,255), 0.06)}',
      '.bw-hist{display:flex;flex-direction:column;gap:0;border-left:2px solid rgba(var(--ink, 255,255,255), 0.08);margin-left:6px;padding-left:14px}',
      '.bw-h{position:relative;padding:6px 0;font-size:12.5px;color:var(--tx-2, #cbd5e1)}.bw-h::before{content:"";position:absolute;left:-20px;top:11px;width:10px;height:10px;border-radius:50%;background:var(--sf-4, #1e2438);border:2px solid #ff6b06}',
      '.bw-h small{display:block;font-size:11px;color:var(--bw-d)}.bw-h q{display:block;margin-top:3px;color:var(--tx-1, #e5e7eb);quotes:none}',
      '.bw-rng{width:100%;accent-color:#ff6b06}',
      // alert card
      '.bw-alert{position:fixed;top:18px;right:18px;z-index:9500;width:min(360px,calc(100vw - 32px));padding:14px 16px;border-radius:14px;background:var(--sf-3, #11162a);border:1px solid rgba(255,107,6,.45);box-shadow:0 20px 50px -12px rgba(var(--shade, 0,0,0), calc(0.8 * var(--shade-k, 1)));color:var(--tx-1, #e5e7eb);transform:translateY(-12px);opacity:0;transition:all .2s}',
      '.bw-alert.on{transform:none;opacity:1}.bw-alert small{display:block;font-size:10.5px;font-weight:800;letter-spacing:.1em;color:var(--fg-orange, #ff8a3c)}',
      '.bw-alert b{display:block;margin:4px 0 2px;font-size:14.5px;color:var(--tx-0, #fff)}.bw-alert span{font-size:12px;color:var(--tx-4, #8b93b8)}',
      '.bw-alert-a{display:flex;gap:8px;margin-top:10px}',
      '.bw-done .bw-row{grid-template-columns:minmax(0,2fr) minmax(0,1.4fr) 110px 82px 96px 110px 110px auto}',
      '.bw-range{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:700;color:var(--bw-m)}.bw-range .bw-in{width:140px}',
      '.bw-outpill{display:inline-flex;font-size:11px;font-weight:800;padding:4px 9px;border-radius:999px;color:var(--fg-blue, #93c5fd);background:rgba(59,130,246,.12);white-space:nowrap}',
      '.bw-out{display:flex;flex-direction:column;gap:12px;padding:14px;border-radius:14px;border:1px solid rgba(52,211,153,.3);background:linear-gradient(180deg,rgba(16,185,129,.07),rgba(var(--ink, 255,255,255), 0.015))}',
      '.bw-out-h{display:flex;align-items:center;justify-content:space-between;gap:8px}.bw-out-h b{font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--fg-emerald, #6ee7b7)}.bw-out-h span{font-size:11px;font-weight:700;color:var(--tx-3, #a5adcf);background:rgba(var(--ink, 255,255,255), 0.06);border-radius:999px;padding:2px 8px}',
      '.bw-out-m{display:flex;gap:18px;flex-wrap:wrap}.bw-out-m small,.bw-out-note small{display:block;font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--bw-d)}.bw-out-m b{font-size:13px;color:var(--tx-0, #fff)}',
      '.bw-out-note{font-size:13px;color:var(--tx-1, #e5e7eb);font-style:italic;padding:10px 12px;border-radius:10px;background:rgba(var(--well, 0,0,0), calc(0.2 * var(--well-k, 1)))}.bw-out-note small{font-style:normal;margin-bottom:3px}',
      '.bw-thumbs{display:flex;gap:8px;flex-wrap:wrap}.bw-thumb{width:120px;height:90px;padding:0;border-radius:10px;overflow:hidden;border:1px solid rgba(var(--ink, 255,255,255), 0.12);background:var(--sf-1, #0b0e18);cursor:zoom-in;display:grid;place-items:center;font-size:22px}',
      '.bw-thumb img{width:100%;height:100%;object-fit:cover}.bw-thumb:hover{border-color:rgba(255,107,6,.6)}',
      '.bw-of{gap:10px!important;padding:9px 10px!important}.bw-fk{font-size:18px}.bw-fn{flex:1;min-width:0;display:flex;flex-direction:column}.bw-fn b{font-size:12.5px;color:var(--tx-0, #fff);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bw-fn small{font-size:10.5px;color:var(--bw-d)}',
      '.bw-fa{display:flex;gap:6px;flex-shrink:0}.bw-fa .bw-btn{min-height:30px;text-decoration:none}',
      '.bw-ver{display:flex;flex-direction:column;gap:3px;margin-top:6px;padding:8px 10px;border-radius:9px;background:rgba(var(--ink, 255,255,255), 0.03);border:1px solid rgba(var(--ink, 255,255,255), 0.06)}',
      '.bw-ver span{font-size:11px;font-weight:700;color:var(--tx-3, #a5adcf)}.bw-ver a{font-size:12px;color:var(--fg-blue, #93c5fd);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bw-ver em{font-size:12px;color:var(--tx-2, #cbd5e1)}',
      '.bw-modal.bw-wide{max-width:1000px}.bw-pv{flex:1;min-height:0;display:grid;place-items:center;padding:12px;background:var(--sf-0, #05070e)}',
      '.bw-pv-media{max-width:100%;max-height:70vh;border-radius:10px;object-fit:contain}.bw-pv-frame{width:100%;height:70vh;border:0;border-radius:10px;background:var(--sf-1, #0b0e18)}',
      '@media(max-width:1100px){.bw-done .bw-row{grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto}.bw-done .bw-row>:nth-child(3),.bw-done .bw-row>:nth-child(4),.bw-done .bw-row>:nth-child(5){display:none}}',
      '@media(max-width:1100px){.bw-row{grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto}.bw-row.hd{display:none}.bw-row>.bw-c-pri,.bw-row>.bw-c-prog{display:none}.bw-kpis{grid-template-columns:repeat(3,minmax(0,1fr))}}',
      '@media(max-width:640px){.bw-row{grid-template-columns:minmax(0,1fr) auto;row-gap:8px}.bw-row>.bw-c-who{grid-column:1/-1}.bw-row>.bw-c-due{grid-column:1}.bw-acts{grid-column:2;grid-row:1}.bw-kpis{grid-template-columns:1fr 1fr}.bw-g2,.bw-info{grid-template-columns:1fr}.bw-seg{grid-template-columns:1fr 1fr}.bw-mf .bw-btn{flex:1}.bw-search{min-width:100%}}',
      // team / collaborative work
      '.bw-team{display:inline-flex;align-items:center;vertical-align:middle;margin-left:6px;padding:2px 8px;border-radius:999px;font-size:9.5px;font-weight:800;letter-spacing:.08em;color:var(--fg-violet, #c4b5fd);background:rgba(167,139,250,.14);border:1px solid rgba(167,139,250,.35);white-space:nowrap}',
      '.bw-tm{font-size:11.5px;color:var(--fg-violet, #c4b5fd);margin:2px 0 6px;overflow-wrap:anywhere}',
      '.bw-avas{display:flex}.bw-avas .bw-ava{margin-left:-8px;border:2px solid var(--sf-2, #0d1120)}.bw-avas .bw-ava:first-child{margin-left:0}',
      '.bw-mems{display:flex;flex-direction:column;gap:6px}',
      '.bw-mem{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px 10px;border:1px solid var(--bw-b);border-radius:12px;background:var(--bw-s)}',
      '.bw-mem-t{flex:1;min-width:140px;display:flex;flex-direction:column;gap:3px}.bw-mem-t b{font-size:13px}.bw-mem-t em{color:var(--bw-m);font-style:normal;font-weight:500}',
      '.bw-lead{font-style:normal;font-size:9px;font-weight:800;letter-spacing:.08em;color:var(--fg-amber, #fbbf24);border:1px solid rgba(251,191,36,.4);border-radius:6px;padding:1px 5px;margin-left:4px}',
      '.bw-cs{font-size:11px;font-weight:700;padding:3px 9px;border-radius:999px;border:1px solid var(--bw-b);color:var(--bw-m);white-space:nowrap}.bw-cs.in_progress{color:var(--fg-blue, #93c5fd);border-color:rgba(147,197,253,.35)}.bw-cs.done{color:var(--fg-emerald, #6ee7b7);border-color:rgba(110,231,183,.35)}',
      '.bw-contrib{min-height:34px;border-radius:9px;border:1px solid var(--bw-b);background:rgba(var(--well, 0,0,0), calc(0.25 * var(--well-k, 1)));color:var(--bw-t);font:inherit;font-size:12px;padding:0 8px}',
      '.bw-gone{font-size:11.5px;color:var(--bw-d);padding:2px 2px 0}',
      '.bw-addm{margin-top:4px}.bw-addm .bw-g2{align-items:center}',
      '.bw-acty{display:flex;flex-direction:column;gap:8px;max-height:260px;overflow:auto;padding-right:2px}',
      '.bw-actr{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 10px;padding:8px 10px;border-radius:10px;background:var(--bw-s);border:1px solid var(--bw-b)}.bw-actr b{font-size:12px}.bw-actr span{grid-column:1/-1;font-size:13px;line-height:1.5;overflow-wrap:anywhere}.bw-actr small{grid-row:1;grid-column:2;font-size:10.5px;color:var(--bw-d)}',
      '.bw-post{display:flex;flex-direction:column;gap:6px;margin-top:8px}.bw-post-a{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap}.bw-post-a label{cursor:pointer}',
      '.bw [hidden]{display:none!important}',
      '.bw-contrib{width:auto!important;flex:0 0 auto;max-width:190px}',
      // assignment type cards
      '.bw-types{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px}',
      '.bw-projb{font-size:9.5px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;padding:2px 7px;border-radius:999px;color:var(--fg-violet, #c4b5fd);background:rgba(167,139,250,.12);border:1px solid rgba(167,139,250,.35);vertical-align:2px}',
      '.bw-noout{position:relative;display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:12px;border:1px solid var(--bw-b);background:var(--bw-s);cursor:pointer}',
      '.bw-noout input{position:absolute;opacity:0;width:1px!important;height:1px!important;min-height:0!important;pointer-events:none}',
      '.bw-sw{position:relative;width:38px;height:22px;border-radius:999px;background:rgba(var(--ink, 255,255,255), 0.12);flex-shrink:0;transition:.18s}.bw-sw::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:.18s}',
      '.bw-noout input:checked+.bw-sw{background:#22c55e}.bw-noout input:checked+.bw-sw::after{left:19px}.bw-noout input:focus-visible+.bw-sw{outline:2px solid rgba(255,107,6,.6);outline-offset:2px}',
      '.bw-noout b{display:block;font-size:13px}.bw-noout small{display:block;font-size:11.5px;color:var(--bw-m);margin-top:2px}.bw-noout:has(input:checked){border-color:rgba(34,197,94,.45);background:rgba(34,197,94,.06)}',
      '.bw-drs{display:flex;flex-direction:column;gap:8px}',
      '.bw-dr{border:1px solid var(--bw-b);border-radius:14px;background:rgba(var(--well, 0,0,0), calc(0.16 * var(--well-k, 1)));padding:10px;display:flex;flex-direction:column;gap:8px}',
      '.bw-dr-top{display:grid;grid-template-columns:minmax(170px,230px) minmax(0,1fr) auto;gap:8px;align-items:center}',
      '.bw-dr-emp{display:flex;align-items:center;gap:8px;min-width:0;height:40px;padding:0 10px;border-radius:11px;border:1px solid var(--bw-b);background:var(--bw-s);color:var(--bw-t);font:inherit;font-size:12.5px;text-align:left;cursor:pointer}',
      '.bw-dr-emp:hover{border-color:rgba(255,107,6,.45)}.bw-dr-emp .bw-ep-t{min-width:0;flex:1}.bw-dr-emp b{display:block;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bw-dr-emp small{display:block;font-size:10.5px;color:var(--bw-m);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.bw-dr-emp.empty{color:var(--bw-m);border-style:dashed}',
      '.bw-dr-x{width:32px;height:32px;border-radius:9px;border:1px solid var(--bw-b);background:none;color:var(--bw-m);cursor:pointer}.bw-dr-x:hover{color:var(--fg-red, #fca5a5);border-color:rgba(248,113,113,.4)}',
      '.bw-dr-meta{display:grid;grid-template-columns:minmax(0,1fr) 150px auto;gap:8px;align-items:center}',
      '.bw-dr-more{display:flex;flex-direction:column;gap:8px}.bw-dr-more[hidden]{display:none}',
      '.bw-dr-tg{height:36px;padding:0 11px;border-radius:10px;border:1px solid var(--bw-b);background:none;color:var(--bw-m);font:inherit;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap}.bw-dr-tg.on{color:var(--fg-orange, #ffb37a);border-color:rgba(255,107,6,.4)}',
      '.bw-addr{align-self:flex-start}',
      '.bw-ep{position:fixed;z-index:10050;width:340px;max-width:calc(100vw - 24px);max-height:380px;display:flex;flex-direction:column;border-radius:14px;border:1px solid rgba(var(--ink, 255,255,255), 0.1);background:var(--sf-3, #11162a);box-shadow:0 24px 60px -16px rgba(var(--shade, 0,0,0), calc(0.85 * var(--shade-k, 1)));overflow:hidden}',
      '.bw-ep .bw-pick-top{border-bottom:1px solid var(--bw-b)}.bw-ep-l{overflow-y:auto;padding:6px}',
      '.bw-ep-o{display:flex;align-items:center;gap:9px;width:100%;padding:7px 8px;border-radius:9px;border:0;background:none;color:var(--bw-t);font:inherit;text-align:left;cursor:pointer}.bw-ep-o:hover,.bw-ep-o.hi{background:rgba(var(--ink, 255,255,255), 0.06)}.bw-ep-o b{display:block;font-size:12.5px}.bw-ep-o small{display:block;font-size:11px;color:var(--bw-m)}.bw-ep-o[disabled]{opacity:.45;cursor:not-allowed}',
      '@media(max-width:640px){.bw-dr-top{grid-template-columns:1fr auto}.bw-dr-top .bw-in[data-del]{grid-column:1/-1;order:3}.bw-dr-meta{grid-template-columns:1fr 1fr}.bw-dr-meta .bw-dr-tg{grid-column:1/-1}.bw-ep{left:12px!important;right:12px;width:auto}}',
      '.bw-types button{display:flex;align-items:center;gap:12px;text-align:left;padding:12px 14px;border-radius:14px;border:1px solid var(--bw-b);background:var(--bw-s);color:var(--bw-t);font-family:inherit;cursor:pointer;transition:border-color .15s,background .15s}',
      '.bw-types button:hover:not(:disabled){border-color:rgba(var(--ink, 255,255,255), 0.18)}',
      '.bw-types button.on{border-color:rgba(255,107,6,.6);background:linear-gradient(135deg,rgba(255,107,6,.12),rgba(249,24,47,.06));box-shadow:0 0 0 3px rgba(255,107,6,.1)}',
      '.bw-types button:disabled{opacity:.45;cursor:not-allowed}',
      '.bw-types b{display:block;font-size:13.5px}.bw-types small{display:block;font-size:11.5px;color:var(--bw-m);margin-top:2px;font-weight:500}',
      '.bw-ty-ic{width:36px;height:36px;border-radius:10px;display:flex;align-items:center;justify-content:center;flex-shrink:0;background:rgba(var(--ink, 255,255,255), 0.05);color:var(--bw-m)}',
      '.bw-types button.on .bw-ty-ic{background:rgba(255,107,6,.16);color:var(--fg-orange, #ff8a3c)}',
      // team picker
      '.bw-tl-h{display:flex;align-items:center;justify-content:space-between;gap:10px}',
      '.bw-tcount{font-size:11px;font-weight:700;color:var(--bw-m);padding:3px 9px;border-radius:999px;background:rgba(var(--ink, 255,255,255), 0.05)}.bw-tcount.ok{color:var(--fg-emerald, #6ee7b7);background:rgba(16,185,129,.12)}',
      '.bw-chips{display:flex;flex-wrap:wrap;gap:6px;min-height:40px;align-items:center;padding:8px;border-radius:12px;border:1px dashed rgba(var(--ink, 255,255,255), 0.12);margin-bottom:8px}',
      '.bw-chips-e{font-size:12px;color:var(--bw-d);padding:0 4px}',
      '.bw-chip{display:inline-flex;align-items:center;gap:6px;padding:3px 4px 3px 4px;border-radius:999px;background:rgba(var(--ink, 255,255,255), 0.06);border:1px solid rgba(var(--ink, 255,255,255), 0.1);font-size:12.5px;font-weight:600;max-width:100%}',
      '.bw-chip em{font-style:normal;font-size:9.5px;font-weight:800;letter-spacing:.06em;color:var(--fg-amber, #fbbf24);text-transform:uppercase}',
      '.bw-chip.lead{border-color:rgba(251,191,36,.45);background:rgba(251,191,36,.08)}',
      '.bw-chip button{width:24px;height:24px;border-radius:50%;border:none;background:none;color:var(--bw-d);cursor:pointer;font-size:12px;line-height:1;display:flex;align-items:center;justify-content:center}',
      '.bw-chip button:hover{background:rgba(var(--ink, 255,255,255), 0.08);color:var(--bw-t)}.bw-chip.lead [data-lead]{color:var(--fg-amber, #fbbf24)}',
      '.bw-chip .bw-pk-ava{width:22px;height:22px;font-size:9px}',
      '.bw-pick-box{border:1px solid var(--bw-b);border-radius:14px;overflow:hidden;background:rgba(var(--well, 0,0,0), calc(0.18 * var(--well-k, 1)))}',
      '.bw-pick-top{display:flex;flex-direction:column;gap:8px;padding:10px;border-bottom:1px solid var(--bw-b)}',
      '.bw-dfil{display:flex;flex-wrap:wrap;gap:6px}',
      '.bw-dfil button{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;padding:5px 11px;min-height:30px;border-radius:999px;border:1px solid var(--bw-b);background:none;color:var(--bw-m);font-family:inherit;font-size:11.5px;font-weight:600;line-height:1;cursor:pointer;outline:none}',
      '.bw-dfil button:hover{color:var(--bw-t);border-color:rgba(var(--ink, 255,255,255), 0.18)}.bw-dfil button:focus-visible{box-shadow:0 0 0 2px rgba(255,107,6,.6)}',
      '.bw-dfil button i{width:7px;height:7px;border-radius:50%}.bw-dfil button.on{color:var(--tx-0, #fff);border-color:rgba(255,107,6,.5);background:rgba(255,107,6,.12)}',
      '.bw-pick{display:flex;flex-direction:column;max-height:248px;overflow:auto;padding:4px}',
      '.bw-pk{display:flex;align-items:center;gap:11px;min-height:46px;padding:6px 10px;border-radius:10px;cursor:pointer;transition:background .12s}',
      '.bw-pk:hover{background:rgba(var(--ink, 255,255,255), 0.04)}',
      '.bw-pk input[type=checkbox]{position:absolute;opacity:0;width:1px!important;height:1px!important;min-height:0!important;pointer-events:none}',
      '.bw-pk:focus-within{outline:2px solid rgba(255,107,6,.6);outline-offset:-2px}',
      '.bw-pk-ava{width:34px;height:34px;border-radius:50%;flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;overflow:hidden;font-size:11px;font-weight:800;color:var(--tx-0, #fff);background:color-mix(in srgb,var(--dc) 30%,var(--sf-3, #151a2b));box-shadow:0 0 0 1.5px color-mix(in srgb,var(--dc) 60%,transparent)}',
      '.bw-pk-ava img{width:100%;height:100%;object-fit:cover;display:block}.bw-pk-ava.sm{width:28px;height:28px;font-size:10px}.bw-avas .bw-pk-ava{margin-left:-8px;box-shadow:0 0 0 2px #0d1120}.bw-avas .bw-pk-ava:first-child{margin-left:0}',
      '.bw-mem .bw-pk-ava{width:38px;height:38px}',
      '.bw,.bw *{scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.14) transparent}',
      '.bw ::-webkit-scrollbar{width:8px;height:8px}.bw ::-webkit-scrollbar-track{background:transparent}',
      '.bw ::-webkit-scrollbar-thumb{background:rgba(var(--ink, 255,255,255), 0.12);border-radius:99px;border:2px solid transparent;background-clip:padding-box}.bw ::-webkit-scrollbar-thumb:hover{background-color:rgba(255,107,6,.45)}',
      '.bw ::-webkit-scrollbar-corner{background:transparent}',
      '.bw-sugg{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.bw-sugg:empty{display:none}',
      '.bw-sugg button{padding:4px 10px;border-radius:999px;border:1px solid var(--bw-b);background:none;color:var(--bw-m);font-family:inherit;font-size:11.5px;font-weight:600;cursor:pointer}',
      '.bw-sugg button:hover,.bw-sugg button.on{color:var(--tx-0, #fff);border-color:rgba(255,107,6,.5);background:rgba(255,107,6,.1)}',
      '.bw-pk-t{display:flex;flex-direction:column;min-width:0;flex:1}.bw-pk-t b{font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bw-pk-t small{font-size:11px;color:var(--bw-m);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.bw-ck{width:20px;height:20px;border-radius:6px;border:1.5px solid rgba(var(--ink, 255,255,255), 0.22);display:flex;align-items:center;justify-content:center;color:transparent;flex-shrink:0;transition:all .12s}',
      '.bw-pk.on{background:rgba(255,107,6,.07)}.bw-pk.on .bw-ck{background:linear-gradient(135deg,#ff6b06,#f9182f);border-color:transparent;color:#fff}',
      '.bw-pk.off{opacity:.4;cursor:not-allowed}',
      '.bw-pick-none{padding:16px;text-align:center;font-size:12px;color:var(--bw-d)}',
      '@media(max-width:640px){.bw-mem{align-items:flex-start}.bw-pick{max-height:46vh}.bw-types{grid-template-columns:1fr}.bw-pk{min-height:52px}}',
      // ── design refresh (2026-10-15): one visual language for board, cards and popups ──
      '.bw-kpi{position:relative;overflow:hidden;flex-direction:row;align-items:center;gap:12px;padding:14px 16px;border-radius:16px;background:linear-gradient(160deg,rgba(var(--ink, 255,255,255), 0.045),rgba(var(--ink, 255,255,255), 0.012));transition:border-color .15s,transform .15s,background .15s}',
      '.bw-kpi:hover{border-color:rgba(var(--ink, 255,255,255), 0.16);transform:translateY(-1px)}',
      '.bw-kpi::before{content:"";position:absolute;left:0;top:14px;bottom:14px;width:3px;border-radius:0 3px 3px 0;background:#ff6b06;opacity:.85}',
      '.bw-kpi.amber::before{background:#fbbf24}.bw-kpi.info::before{background:#60a5fa}.bw-kpi.warn::before{background:#fb7185}.bw-kpi.good::before{background:#34d399}',
      '.bw-kpi-ic{width:38px;height:38px;flex-shrink:0;border-radius:11px;display:grid;place-items:center;color:var(--fg-orange, #ff8a3c);background:rgba(255,107,6,.12)}',
      '.bw-kpi.amber .bw-kpi-ic{color:var(--fg-amber, #fbbf24);background:rgba(251,191,36,.12)}.bw-kpi.info .bw-kpi-ic{color:var(--fg-blue, #60a5fa);background:rgba(96,165,250,.12)}.bw-kpi.warn .bw-kpi-ic{color:var(--fg-rose, #fb7185);background:rgba(251,113,133,.12)}.bw-kpi.good .bw-kpi-ic{color:var(--fg-emerald, #34d399);background:rgba(52,211,153,.12)}',
      '.bw-kpi-t{display:flex;flex-direction:column;min-width:0}.bw-kpi b{font-size:24px;line-height:1.1}.bw-kpi span{color:var(--bw-m);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.bw-kpi.on{background:linear-gradient(160deg,rgba(255,107,6,.14),rgba(249,24,47,.05));border-color:rgba(255,107,6,.55);box-shadow:0 0 0 3px rgba(255,107,6,.08)}',
      '.bw-tabs{background:rgba(var(--well, 0,0,0), calc(0.3 * var(--well-k, 1)))}.bw-tabs button{transition:color .15s,background .15s}.bw-tabs button:hover{color:var(--tx-0, #fff)}',
      '.bw-tabs button.on{background:linear-gradient(135deg,rgba(255,107,6,.2),rgba(249,24,47,.1));border-color:rgba(255,107,6,.4)}.bw-tabs button.on i{color:var(--fg-orange, #ffb27a)}',
      '.bw-sel,.bw-in{min-height:38px!important;border-radius:11px!important;transition:border-color .15s}.bw-sel:hover,.bw-in:hover{border-color:rgba(var(--ink, 255,255,255), 0.2)!important}',
      '.bw-sel:focus,.bw-in:focus,.bw-modal input:focus,.bw-modal textarea:focus,.bw-modal select:focus{outline:none;border-color:rgba(255,107,6,.6)!important;box-shadow:0 0 0 3px rgba(255,107,6,.14)}',
      '.bw-range{padding:0 4px 0 10px;border-radius:12px;border:1px solid var(--bw-b);background:rgba(var(--ink, 255,255,255), 0.02)}.bw-range .bw-in{border-color:transparent!important;background:transparent!important}',
      '.bw-list{border-radius:16px;background:linear-gradient(180deg,rgba(var(--ink, 255,255,255), 0.03),rgba(var(--ink, 255,255,255), 0.01))}',
      '.bw-row{position:relative;padding:13px 16px;transition:background .12s}.bw-row:hover{background:rgba(255,107,6,.04)}',
      '.bw-row.od::before{content:"";position:absolute;left:0;top:10px;bottom:10px;width:3px;border-radius:0 3px 3px 0;background:#fb7185}',
      '.bw-row.hd{padding-top:10px;padding-bottom:10px}',
      '.bw-tt b{font-size:14px}.bw-ava{width:32px;height:32px;font-size:11px}',
      '.bw-btn{border-radius:10px;transition:border-color .15s,background .15s,color .15s}.bw-btn:hover{background:rgba(var(--ink, 255,255,255), 0.08)}',
      '.bw-btn.pri{box-shadow:0 8px 22px -10px rgba(249,24,47,.7)}.bw-btn.pri:hover{filter:brightness(1.08)}',
      '.bw-btn.green{color:var(--fg-emerald, #a7f3d0);border-color:rgba(16,185,129,.5);background:linear-gradient(135deg,rgba(16,185,129,.22),rgba(16,185,129,.1))}.bw-btn.green:hover{background:rgba(16,185,129,.28)}',
      '.bw-new{box-shadow:0 10px 26px -10px rgba(249,24,47,.75)}.bw-new:hover{filter:brightness(1.08)}',
      // my tasks cards
      '.bw-card{padding:16px;gap:12px;border-radius:16px;background:linear-gradient(165deg,rgba(var(--ink, 255,255,255), 0.045),rgba(var(--ink, 255,255,255), 0.01));transition:border-color .15s,transform .15s}',
      '.bw-card:hover{transform:translateY(-2px);border-color:rgba(255,107,6,.35)}',
      '.bw-card::before{content:"";position:absolute;left:16px;right:16px;top:0;height:2px;border-radius:0 0 2px 2px;background:rgba(var(--ink, 255,255,255), 0.12)}',
      '.bw-card.st-progress::before{background:#60a5fa}.bw-card.st-rework::before{background:#fbbf24}.bw-card.st-completed::before{background:#34d399}.bw-card.od::before{background:#fb7185}',
      '.bw-card.od{background:linear-gradient(165deg,rgba(244,63,94,.08),rgba(var(--ink, 255,255,255), 0.01))}',
      '.bw-card-f{padding-top:10px;border-top:1px solid rgba(var(--ink, 255,255,255), 0.06)}',
      // popups
      '.bw-ov{background:rgba(var(--scrim, 3,5,10), calc(0.74 * var(--scrim-k, 1)));backdrop-filter:blur(6px)}',
      '.bw-modal{border-radius:20px;background:linear-gradient(170deg,var(--sf-3, #141a2c) 0%,var(--sf-2, #0d1120) 55%);border-color:rgba(var(--ink, 255,255,255), 0.09);box-shadow:0 40px 100px -24px rgba(var(--shade, 0,0,0), calc(0.85 * var(--shade-k, 1))),inset 0 1px 0 rgba(var(--ink, 255,255,255), 0.04)}',
      '.bw-mh{padding:20px 22px 16px;background:radial-gradient(120% 140% at 0% 0%,rgba(255,107,6,.1),transparent 55%)}',
      '.bw-mh h3{font-size:18px;letter-spacing:-.01em}',
      '.bw-x{display:grid;place-items:center;transition:background .15s,color .15s}.bw-x:hover{background:rgba(var(--ink, 255,255,255), 0.1);color:var(--tx-0, #fff)}',
      '.bw-mb{padding:18px 22px;gap:16px}.bw-mf{padding:14px 22px;background:rgba(var(--sf-0-rgb, 5,7,14), 0.55)}',
      '.bw-l{font-size:11px;letter-spacing:.07em;text-transform:uppercase;color:var(--tx-4, #8b93b8)}.bw-l em{text-transform:none;letter-spacing:0}',
      '.bw-sec{display:flex;align-items:center;gap:10px;font-size:10.5px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--fg-orange, #ff8a3c);margin:4px 0 -4px}.bw-sec::after{content:"";flex:1;height:1px;background:rgba(var(--ink, 255,255,255), 0.07)}',
      '.bw-modal input:not([type=file]):not([type=range]),.bw-modal select,.bw-modal textarea{border-radius:12px!important;background:rgba(var(--ink, 255,255,255), 0.035)!important;transition:border-color .15s,box-shadow .15s}',
      '.bw-seg{border-radius:13px}.bw-seg button{transition:color .15s,background .15s}',
      '.bw-seg button[data-p="low"].on{color:var(--fg-blue, #93c5fd);background:rgba(59,130,246,.16);border-color:rgba(96,165,250,.4)}',
      '.bw-seg button[data-p="medium"].on{color:var(--tx-1, #e2e8f0);background:rgba(148,163,184,.16);border-color:rgba(var(--tx-4-rgb, 148,163,184), 0.4)}',
      '.bw-seg button[data-p="high"].on{color:var(--fg-orange, #fdba74);background:rgba(251,146,60,.16);border-color:rgba(251,146,60,.45)}',
      '.bw-seg button[data-p="urgent"].on,.bw-seg button[data-p="very_high"].on{color:var(--fg-red, #fda4af);background:rgba(244,63,94,.18);border-color:rgba(244,63,94,.5)}',
      '.bw-sugg button{background:rgba(var(--ink, 255,255,255), 0.03)}',
      '.bw-file{gap:10px;padding:9px 12px;border-radius:11px;transition:border-color .15s}.bw-file:hover{border-color:rgba(var(--ink, 255,255,255), 0.16)}',
      '.bw-file .bw-fic{flex:0 0 28px;max-width:28px;overflow:visible}.bw-fic{width:28px;height:28px;flex-shrink:0;border-radius:8px;display:grid;place-items:center;color:var(--fg-blue, #93c5fd);background:rgba(96,165,250,.12)}.bw-fic.ln{color:var(--fg-violet, #c4b5fd);background:rgba(167,139,250,.12)}',
      '.bw-file a{padding:4px 10px;border-radius:8px;background:rgba(96,165,250,.1);text-decoration:none}.bw-file a:hover{background:rgba(96,165,250,.2)}',
      '.bw-drop{min-height:50px;border-radius:12px;background:rgba(var(--ink, 255,255,255), 0.015);transition:border-color .15s,background .15s}.bw-drop:hover{background:rgba(255,107,6,.05)}',
      '.bw-info{gap:8px}.bw-info div{padding:11px 13px;border-radius:13px;background:linear-gradient(160deg,rgba(var(--ink, 255,255,255), 0.04),rgba(var(--ink, 255,255,255), 0.012))}',
      '.bw-info small{margin-bottom:4px}.bw-info div.od{border-color:rgba(244,63,94,.4);background:linear-gradient(160deg,rgba(244,63,94,.12),rgba(244,63,94,.03))}',
      '.bw-desc{border-radius:14px;padding:14px 16px;font-size:13.5px;line-height:1.6;background:rgba(var(--ink, 255,255,255), 0.03);border-left:3px solid rgba(255,107,6,.5)}',
      '.bw-hist{border-left-color:rgba(255,107,6,.25)}.bw-h{padding:8px 0}.bw-h::before{background:var(--sf-2, #0d1120)}.bw-h:first-child::before{background:#ff6b06;box-shadow:0 0 0 4px rgba(255,107,6,.18)}',
      '@media(max-width:1100px){.bw-kpis{grid-template-columns:repeat(3,minmax(0,1fr))}}',
      '@media(max-width:640px){.bw-kpi{padding:12px}.bw-kpi-ic{width:32px;height:32px}.bw-kpi b{font-size:20px}.bw-mh,.bw-mb{padding-left:16px;padding-right:16px}.bw-mf{padding:12px 16px}}',
      '@media (prefers-reduced-motion:reduce){.bw-kpi,.bw-card,.bw-row{transition:none}.bw-kpi:hover,.bw-card:hover{transform:none}}',
      // wide screens: popups use the free space — two columns instead of one long scroll
      '.bw-col-a,.bw-col-b{display:flex;flex-direction:column;gap:16px;min-width:0}',
      '.bw-cols{display:flex;flex-direction:column;gap:16px}',
      '@media(min-width:1100px){.bw-modal:has(.bw-cols){max-width:1040px}.bw-cols{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:18px 22px;align-items:start}.bw-mb.bw-cols{display:grid}.bw-col-b:empty{display:none}.bw-cols:has(.bw-col-b:empty){grid-template-columns:1fr}.bw-col-b .bw-hist{max-height:none}.bw-cols .bw-info{grid-template-columns:repeat(3,minmax(0,1fr))}}'
    ].join('\n');
    document.head.appendChild(s);
  }

  // ── modal helper ───────────────────────────────────────────────────────────────────────
  function modal(html, onMount) {
    css();
    var ov = document.createElement('div'); ov.className = 'bw-ov bw';
    ov.innerHTML = '<div class="bw-modal" role="dialog" aria-modal="true">' + html + '</div>';
    document.body.appendChild(ov);
    var close = function () { ov.remove(); document.removeEventListener('keydown', onKey); };
    // Escape closes an open branded dropdown / calendar first, never the whole popup with it.
    var popOpen = function () { return Array.prototype.some.call(document.querySelectorAll('.be-sel-menu,.be-cal'), function (m) { return m.offsetParent !== null && getComputedStyle(m).display !== 'none' && getComputedStyle(m).visibility !== 'hidden'; }); };
    var onKey = function (e) { if (e.key === 'Escape' && !e.defaultPrevented && !popOpen() && ov === document.querySelector('.bw-ov:last-of-type')) close(); };
    document.addEventListener('keydown', onKey);
    ov.addEventListener('mousedown', function (e) { if (e.target === ov) close(); });
    ov.querySelectorAll('[data-bw-close]').forEach(function (b) { b.onclick = close; });
    if (onMount) onMount(ov, close);
    return close;
  }
  function stPill(t) { var k = state(t);
    if (isOpen(t) && briefQuery(t)) return '<span class="bw-st rework" title="Sent back to the assigner — waiting for their correction"><i></i>Sent back · with assigner</span>';
    return '<span class="bw-st ' + k + '"><i></i>' + STATE_LABEL[k] + '</span>'; }
  function priPill(p) { p = p || 'medium'; return '<span class="bw-pri ' + esc(p) + '">' + esc(PRIO_LABEL[p] || p) + '</span>'; }
  function depChip(d) { d = d || 'production'; return '<span class="bw-dep"><i style="background:' + (DIV_COLOR[d] || '#94a3b8') + '"></i>' + esc(DIV[d] || d) + '</span>'; }

  // Task detail (shared by employee + manager views)
  function detailHTML(t, opts) {
    var refs = parseRefs(t.reference_file), hist = Array.isArray(t.history) ? t.history.slice().reverse() : [];
    var team = isTeam(t), mem = (opts && opts.members) || [];
    var deps = team ? teamDeps(mem) : [t.department];
    return '<div class="bw-mh"><div><h3>' + esc(t.topic || 'Task') + (team ? ' ' + teamBadge() : '') + '</h3><p>' + esc(t.type || 'Task') + ' · ' + deps.map(depChip).join(' ') + '</p></div><button class="bw-x" data-bw-close aria-label="Close">✕</button></div>' +
      // Wide screens: two columns — the task itself on the left, team + history on the right.
      '<div class="bw-mb bw-cols"><div class="bw-col-a">' +
        '<div class="bw-info"><div><small>Status</small>' + stPill(t) + '</div><div><small>Priority</small>' + priPill(t.priority) + '</div><div' + (isOverdue(t) ? ' class="od"' : '') + '><small>Due</small><b class="' + (isOverdue(t) ? 'bw-due od' : '') + '">' + esc(dueText(t)) + '</b></div>' +
          (team ? '<div><small>Team</small><b>' + activeMembers(mem).length + ' members' + (deps.length > 1 ? ' · ' + deps.length + ' departments' : '') + '</b></div>' : '<div><small>Assigned to</small><b>' + esc(t.assigned_to || '—') + '</b></div>') + '<div><small>Assigned by</small><b>' + esc(t.assigned_by || '—') + '</b></div><div><small>Assigned on</small><b>' + esc(fmtD(t.assigned_date)) + '</b></div></div>' +
        (typeof t.progress === 'number' && t.progress > 0 && t.status !== 'Completed' ? '<div class="bw-f"><span class="bw-l">Progress · ' + t.progress + '%</span><div class="bw-prog"><i style="width:' + t.progress + '%"></i></div></div>' : '') +
        '<div class="bw-f"><span class="bw-l">Instructions</span><div class="bw-desc">' + (t.description ? esc(t.description) : '<span style="color:var(--tx-6, #5b638a)">No instructions added.</span>') + '</div></div>' +
        (t.rework_reason && t.status === 'Rework Required' ? '<div class="bw-warn"><b>Rework needed:</b> ' + esc(t.rework_reason) + '</div>' : '') +
        (t.status === 'Rejected' ? '<div class="bw-warn" style="border-color:rgba(248,113,113,.35);background:rgba(248,113,113,.06)"><b style="color:var(--fg-red, #fca5a5)">Rejected</b>' + (t.rejected_by ? ' by ' + esc(t.rejected_by) : '') + (t.rejected_at ? ' · ' + esc(fmtTs(t.rejected_at)) : '') + '<br>' + esc(t.rejection_reason || 'No reason recorded') + '</div>' : '') +
        ((refs.length || t.reference_link) ? '<div class="bw-f"><span class="bw-l">Reference files &amp; links</span><div class="bw-files">' +
          refs.map(function (r) { return '<div class="bw-file"><span class="bw-fic">' + IC_FILE + '</span><span>' + esc(r.name) + '</span><a href="' + esc(r.url) + '" target="_blank" rel="noopener">Open</a></div>'; }).join('') +
          (t.reference_link ? '<div class="bw-file"><span class="bw-fic ln">' + IC_LINK + '</span><span>' + esc(t.reference_link) + '</span><a href="' + esc(t.reference_link) + '" target="_blank" rel="noopener">Open</a></div>' : '') + '</div></div>' : '') +
        outputHTML(t) +
        (opts && opts.extra ? opts.extra : '') +
      '</div><div class="bw-col-b">' +
        (team && opts && opts.teamBlock ? opts.teamBlock : '') +
        (hist.length ? '<div class="bw-f"><span class="bw-l">History</span><div class="bw-hist">' + hist.map(function (h) {
          var o = h.output && parseOutput(h.output.asset_link);
          return '<div class="bw-h">' + esc(histLabel(h)) + '<small>' + esc(h.by || '') + ' · ' + esc(fmtTs(h.at)) + '</small>' + (h.note ? '<q>' + esc(h.note) + '</q>' : '') +
            (o && o.length ? '<div class="bw-ver"><span>' + esc(h.version ? 'Submission version ' + h.version : 'Submission kept') + (h.output.submitted_at ? ' · submitted ' + esc(fmtFull(h.output.submitted_at)) : '') + '</span>' +
              o.map(function (f) { return '<a href="' + esc(f.url) + '" target="_blank" rel="noopener">' + (KIND_ICON[f.kind] || '📎') + ' ' + esc(f.name) + '</a>'; }).join('') + (h.output.note ? '<em>“' + esc(h.output.note) + '”</em>' : '') + '</div>' : '') + '</div>'; }).join('') + '</div></div>' : '') +
      '</div></div>';
  }
  // "No output" — chosen by the employee at completion time (column, or history before 20261107)
  function noOutput(t) { if (t.no_output === true) return true; return (Array.isArray(t.history) ? t.history : []).some(function (h) { return h && h.action === 'submitted' && h.no_output; }) && !parseOutput(t.asset_link).length; }
  function noOutputProof(t) { if (t.completion_proof) return t.completion_proof; var h = (Array.isArray(t.history) ? t.history : []).filter(function (x) { return x && x.no_output; }).pop(); return (h && h.proof) || ''; }
  function outputHTML(t) {
    var files = parseOutput(t.asset_link), done = t.status === 'Completed', note = outputNote(t);
    var when = t.submitted_at || t.completed_at;
    if (!files.length && !done) return '';
    var vers = (Array.isArray(t.history) ? t.history : []).filter(function (h) { return h.output && parseOutput(h.output.asset_link).length; }).length;
    return '<div class="bw-out"><div class="bw-out-h"><b>' + (done ? 'Completed output' : 'Latest submission') + '</b>' + (vers ? '<span>Version ' + (vers + 1) + '</span>' : '') + '</div>' +
      '<div class="bw-out-m"><div><small>' + (isTeam(t) ? 'Final submitted by' : 'Submitted by') + '</small><b>' + esc(t.final_submitted_by || t.assigned_to || '—') + (isTeam(t) ? ' <em style="color:var(--tx-4, #8b93b8);font-style:normal">· credited to the whole team</em>' : '') + '</b></div><div><small>Submitted</small><b>' + esc(when ? fmtFull(when) : '—') + '</b></div>' +
        (t.manager_approved ? '<div><small>Review</small><b style="color:var(--fg-emerald, #6ee7b7)">Approved' + (t.approved_by ? ' · ' + esc(t.approved_by) : '') + '</b></div>' : '') + '</div>' +
      (files.length ? filesHTML(files) : noOutput(t) ? '<div class="bw-note" style="border-color:rgba(34,197,94,.35);background:rgba(34,197,94,.06)"><b style="color:var(--fg-green, #86efac)">No output</b> — completed outside the ERP; nothing to download.' + (parseOutput(noOutputProof(t)).length ? '<div style="margin-top:8px">' + filesHTML(parseOutput(noOutputProof(t))) + '</div>' : '') + '</div>' : '<div class="bw-empty" style="padding:14px">No file or link was attached to this submission.</div>') +
      (note ? '<div class="bw-out-note"><small>Employee note</small>“' + esc(note) + '”</div>' : '') + '</div>';
  }
  function histLabel(h) {
    switch (h.action) {
      case 'created': return (h.team ? 'Team work assigned to ' : 'Assigned to ') + (h.to || '—');
      case 'member_added': return 'Team member added: ' + (h.to || '—');
      case 'member_removed': return 'Team member removed: ' + (h.to || '—');
      case 'reassigned': return 'Reassigned from ' + (h.from || '—') + ' to ' + (h.to || '—');
      case 'edited': return 'Edited' + (h.fields ? ' (' + h.fields.join(', ') + ')' : '');
      case 'status': return 'Status → ' + (h.to || '');
      case 'update': return 'Progress update' + (h.progress != null ? ' · ' + h.progress + '%' : '');
      case 'submitted': return h.team ? 'Final team output submitted' : 'Marked completed';
      case 'rework': return 'Sent back for rework' + (h.output && parseOutput(h.output.asset_link).length ? ' — previous delivery kept' : '');
      case 'rejected': return 'Rejected' + (h.output && parseOutput(h.output.asset_link).length ? ' — submission kept' : '');
      case 'cancelled': return 'Cancelled';
      case 'returned': return 'Sent back to the assigner' + (h.note ? ': ' + h.note : '');
      case 'brief_corrected': return 'Corrected by the assigner' + (h.note ? ': ' + h.note : '');
      default: return h.action || 'Update';
    }
  }

  // ── live alert ─────────────────────────────────────────────────────────────────────────
  function alertNew(t, onView, kind, others) {
    css();
    var team = isTeam(t);
    var head = kind === 'rework' ? (team ? '↩️ TEAM WORK – REWORK REQUIRED' : '↩️ SENT BACK FOR REWORK') : (team ? '👥 NEW TEAM WORK ASSIGNED' : '🔔 NEW WORK ASSIGNED');
    var body = kind === 'rework' ? 'Manager feedback: ' + (t.rework_reason || 'see the task')
      : (team ? 'This is a collaborative task' + (others && others.length ? ' with ' + joinNames(others) : '') + '. ' : '') + dueText(t) + ' · from ' + (t.assigned_by || 'Manager');
    var a = document.createElement('div'); a.className = 'bw-alert bw'; a.setAttribute('role', 'status');
    a.innerHTML = '<small>' + esc(head) + '</small><b>' + esc(t.topic || 'New task') + '</b><span>' + esc(body) + '</span>' +
      '<div class="bw-alert-a"><button class="bw-btn pri" data-v>View task</button><button class="bw-btn ghost" data-d>Dismiss</button></div>';
    document.body.appendChild(a);
    requestAnimationFrame(function () { a.classList.add('on'); });
    var kill = function () { a.classList.remove('on'); setTimeout(function () { a.remove(); }, 250); };
    a.querySelector('[data-v]').onclick = function () { kill(); if (onView) onView(t); };
    a.querySelector('[data-d]').onclick = kill;
    setTimeout(kill, 15000);
    try { if ('Notification' in window && Notification.permission === 'granted') new Notification(head.replace(/^\W+\s*/, ''), { body: (t.topic || '') + ' · ' + body }); } catch (_) {}
  }

  // ══════════════════════════════════════════════════════════════════════════════════════
  // MY ASSIGNED TASKS
  // ══════════════════════════════════════════════════════════════════════════════════════
  function mountMyTasks(el, o) {
    css();
    var db = o.db, me = lc(o.email), name = o.name || '';
    var S = { rows: [], f: 'open', known: null, loading: true, teamIds: new Set(), mem: {} };
    try { S.known = new Set(JSON.parse(localStorage.getItem('bw_seen_' + me) || '[]')); } catch (_) { S.known = new Set(); }
    el.classList.add('bw');

    async function load() {
      var r = await db.from('assignments').select('*').ilike('employee_email', me).order('id', { ascending: false });
      S.loading = false;
      if (r.error) { el.innerHTML = '<div class="bw-empty"><b>Could not load your tasks</b>' + esc(r.error.message) + '</div>'; return; }
      // Team tasks I'm an active member of (one shared row each — never a copy per person).
      var teamIds = [], extra = [];
      if (await hasTeams(db)) {
        var m = await db.from('assignment_members').select('assignment_id').ilike('employee_email', me).is('removed_at', null);
        teamIds = (m.data || []).map(function (x) { return String(x.assignment_id); });
        var have = new Set((r.data || []).map(function (x) { return String(x.id); }));
        var need = teamIds.filter(function (id) { return !have.has(id); });
        if (need.length) { var r2 = await db.from('assignments').select('*').in('id', need); extra = r2.data || []; }
      }
      S.teamIds = new Set(teamIds);
      // After the first load, any new id is new work — also for someone whose list was empty
      // (the old rows.length check never alerted an employee about their very first task).
      var prev = S.loadedOnce ? new Set(S.rows.map(function (x) { return String(x.id); })) : null;
      S.loadedOnce = true;
      var prevSt = {}; S.rows.forEach(function (x) { prevSt[String(x.id)] = x.status; });
      // A team task where I was removed (and am not the primary) is no longer mine.
      S.rows = (r.data || []).concat(extra).filter(function (t) { return t.status !== 'cancelled' && (!isTeam(t) || S.teamIds.has(String(t.id))); })
        .sort(function (a, b) { return Number(b.id) - Number(a.id); });
      S.mem = await loadMembers(db, S.rows.filter(isTeam).map(function (t) { return t.id; }));
      // brand-new tasks while this page is open → live alert + page bell (each member gets their own)
      if (prev) S.rows.forEach(function (t) {
        var id = String(t.id), others = isTeam(t) ? teamNames(S.mem[id], me) : null;
        if (!prev.has(id) && isOpen(t)) { alertNew(t, openTask, 'new', others); if (o.onNotify) try { o.onNotify(t); } catch (_) {} }
        else if (prev.has(id) && prevSt[id] !== 'Rework Required' && t.status === 'Rework Required') { alertNew(t, openTask, 'rework', others); if (o.onNotify) try { o.onNotify(t); } catch (_) {} }
      });
      if (o.onCount) try { o.onCount(S.rows.filter(function (t) { return isOpen(t) && !briefQuery(t); }).length); } catch (_) {}
      render();
    }
    function counts() {
      var c = { open: 0, pending: 0, progress: 0, rework: 0, overdue: 0, completed: 0, rejected: 0, all: 0 };
      S.rows.forEach(function (t) { var k = state(t); if (isOpen(t)) c.open++; if (c[k] != null) c[k]++; if (isOverdue(t)) c.overdue++; if (k !== 'rejected') c.all++; });
      return c;
    }
    function render() {
      var c = counts();
      var list = S.rows.filter(function (t) {
        var k = state(t);
        // Rejected submissions only ever show under Rejected Works (reference, read-only).
        return (S.f === 'all' && k !== 'rejected') || (S.f === 'open' && isOpen(t)) || (S.f === 'overdue' && isOverdue(t)) || S.f === k;
      }).sort(S.f === 'rejected'
        ? function (a, b) { return String(b.rejected_at || b.id).localeCompare(String(a.rejected_at || a.id)); }
        : function (a, b) { return (isOverdue(b) - isOverdue(a)) || String(a.date || '9').localeCompare(String(b.date || '9')); });
      var tabs = [['open', 'To do'], ['progress', 'In progress'], ['rework', 'Rework'], ['overdue', 'Overdue'], ['completed', 'Completed'], ['all', 'All'], ['rejected', 'Rejected Works']];
      el.innerHTML = '<div class="bw-head"><div><h2>' + esc(o.title || 'My Assigned Tasks') + '</h2><p>Work assigned to you by your manager or department head. Updates appear here instantly.</p></div><span data-archive-host></span></div>' +
        '<div class="bw-bar"><div class="bw-tabs" role="tablist">' + tabs.map(function (x) { return '<button type="button" data-f="' + x[0] + '" class="' + (S.f === x[0] ? 'on' : '') + '">' + x[1] + '<i>' + (c[x[0]] || 0) + '</i></button>'; }).join('') + '</div></div>' +
        (list.length ? '<div class="bw-cards">' + list.map(function (t) {
          var isNew = isOpen(t) && !S.known.has(String(t.id));
          return '<button type="button" class="bw-card st-' + state(t) + (isOverdue(t) ? ' od' : '') + (isNew ? ' new' : '') + '" data-id="' + esc(t.id) + '">' +
            '<h4>' + esc(t.topic || 'Task') + (isTeam(t) ? ' ' + teamBadge() : '') + (briefQuery(t) ? ' <span class="bw-projb" style="background:rgba(251,146,60,.14);color:var(--fg-orange, #fb923c);border-color:rgba(251,146,60,.4)">↩ Sent back</span>' : '') + '</h4>' + (t.deliverable ? '<p style="color:var(--fg-orange, #ffcfa8);font-weight:600">Your part: ' + esc(t.deliverable) + '</p>' : '') + (t.description ? '<p>' + esc(t.description) + '</p>' : '') +
            (isTeam(t) ? '<div class="bw-tm">With ' + esc(joinNames(teamNames(S.mem[String(t.id)], me)) || 'your team') + '</div>' : '') +
            '<div class="bw-card-m">' + stPill(t) + priPill(t.priority) + (t.type ? '<span class="bw-pri">' + esc(t.type) + '</span>' : '') + '</div>' +
            (t.progress > 0 && isOpen(t) ? '<div class="bw-prog"><i style="width:' + t.progress + '%"></i></div>' : '') +
            (state(t) === 'rejected' ? '<p style="color:var(--fg-red, #fca5a5)">' + esc(t.rejection_reason || 'No reason recorded') + '</p>' : '') +
            '<div class="bw-card-f">' + (state(t) === 'rejected'
              ? '<span>Rejected ' + esc(t.rejected_at ? fmtD(fmtIso(t.rejected_at)) : '') + '</span><span>By ' + esc(t.rejected_by || '—') + '</span>'
              : '<span class="' + (isOverdue(t) ? 'bw-due od' : '') + '">' + esc(dueText(t)) + '</span><span>From ' + esc(t.assigned_by || '—') + '</span>') + '</div></button>';
        }).join('') + '</div>'
        : '<div class="bw-empty"><b>' + (S.f === 'open' ? 'Nothing to do right now' : S.f === 'rejected' ? 'No rejected works' : 'No tasks here') + '</b>' + (S.f === 'open' ? 'New work from your manager shows up here instantly.' : S.f === 'rejected' ? 'Nothing you submitted has been rejected.' : '') + '</div>');
      el.querySelectorAll('[data-f]').forEach(function (b) { b.onclick = function () { S.f = b.dataset.f; render(); }; });
      if (window.BEArchive) BEArchive.mount(el.querySelector('[data-archive-host]'));   // My Monthly Work / Monthly Archive
      el.querySelectorAll('.bw-card').forEach(function (b) { b.onclick = function () { openTask(S.rows.find(function (t) { return String(t.id) === b.dataset.id; })); }; });
    }
    window.BEWork.openTask = async function (id) {
      var t = S.rows.find(function (x) { return String(x.id) === String(id); });
      if (!t) { await load(); t = S.rows.find(function (x) { return String(x.id) === String(id); }); }
      if (t) return openTask(t);
      // A review notification (work:<id>) belongs to a Work Assignment board on this page.
      for (var bi = 0; bi < BOARDS.length; bi++) { try { if (await BOARDS[bi].open(id)) return; } catch (_) {} }
      toast('info', 'That work is no longer assigned to you.');
    };
    function markSeen(id) { S.known.add(String(id)); try { localStorage.setItem('bw_seen_' + me, JSON.stringify([].concat(Array.from(S.known)).slice(-400))); } catch (_) {} }
    async function openTask(t) {
      if (!t) return; markSeen(t.id);
      var k = state(t), media = t.scope !== 'org' && t.department === 'production';
      var team = isTeam(t), mem = S.mem[String(t.id)] || [], teamBlock = '';
      var lead = activeMembers(mem).find(function (m) { return m.member_role === 'lead'; });
      // One final submission: the team lead when there is one, otherwise any team member.
      var canSubmit = !team || !lead || lc(lead.employee_email) === me;
      if (team) teamBlock = teamHTML(t, mem, await loadActivity(db, t.id), { me: me, canContribute: isOpen(t), canPost: isOpen(t), db: db });
      var acts = '';
      if (k === 'pending') acts = '<button class="bw-btn pri" data-a="start">Start task</button>';
      else if (k === 'progress' || k === 'rework') acts = '<button class="bw-btn" data-a="update">Add progress update</button>' + (canSubmit ? '<button class="bw-btn green" data-a="submit">' + (team ? 'Submit final team output' : 'Mark completed') + '</button>' : '');
      if (team && !canSubmit && (k === 'progress' || k === 'rework')) teamBlock += '<div class="bw-note">' + esc(lead.employee_name) + ' (team lead) submits the final output for the team.</div>';
      var extra = (k === 'progress' || k === 'rework') ? '<div class="bw-f" id="bw-upd" hidden><span class="bw-l">Progress update</span><input type="range" class="bw-rng" min="0" max="100" step="5" value="' + (t.progress || 0) + '" id="bw-pg"><span class="bw-l" id="bw-pgt">' + (t.progress || 0) + '% done</span><textarea id="bw-note" placeholder="What did you do? Anything blocking you?"></textarea><div style="display:flex;justify-content:flex-end"><button class="bw-btn pri" data-a="saveupd">Save update</button></div></div>' +
        '<div class="bw-f" id="bw-sub" hidden><span class="bw-l">Submit your work</span>' +
          '<label class="bw-noout"><input type="checkbox" id="bw-noout"><span class="bw-sw" aria-hidden="true"></span><span><b>No output</b><small>Nothing to upload or link — the work was done outside the ERP.</small></span></label>' +
          '<div class="bw-files" id="bw-sfl"></div><label class="bw-drop" id="bw-sfl-lbl"><input type="file" multiple hidden id="bw-sf"><span data-sflt>📎 Attach finished files (image, video, PDF, document, ZIP…)</span></label><input id="bw-out" type="url" placeholder="Or a link — Google Drive, Docs, YouTube…"><textarea id="bw-subnote" placeholder="Short note for your manager (optional)"></textarea><div style="display:flex;justify-content:flex-end"><button class="bw-btn green" data-a="dosubmit">Submit as completed</button></div></div>' : '';
      if (media && (k === 'progress' || k === 'rework')) extra += '<div class="bw-note">This is Media work — you can also submit it from the Media Suite as usual.</div>';
      var bq = briefQuery(t);
      if (bq) extra = briefBanner(t, false) + extra;
      else if (isOpen(t)) {
        acts = '<button class="bw-btn ghost" data-a="ret">Send back to assigner</button>' + acts;
        extra += '<div class="bw-f" id="bw-ret" hidden><span class="bw-l">What is wrong in this work? <em>— the assigner is notified</em></span><textarea id="bw-retn" placeholder="e.g. The student name is misspelt; the poster size isn’t given"></textarea><div style="display:flex;justify-content:flex-end"><button class="bw-btn pri" data-a="doret">Send back</button></div></div>';
      }
      modal(detailHTML(t, { extra: extra, members: mem, teamBlock: teamBlock }) + '<div class="bw-mf"><button class="bw-btn ghost" data-bw-close>Close</button>' + acts + '</div>', function (ov, close) {
        var ob = ov.querySelector('.bw-out'); if (ob) wirePreviews(ob, parseOutput(t.asset_link));
        if (team) wireTeam(ov, db, t, { email: me, name: name }, null, { me: me, canContribute: isOpen(t), canPost: isOpen(t) });
        var rng = ov.querySelector('#bw-pg'); if (rng) rng.oninput = function () { ov.querySelector('#bw-pgt').textContent = rng.value + '% done'; };
        var subFiles = [], sf = ov.querySelector('#bw-sf');
        function paintSub() { var box = ov.querySelector('#bw-sfl'); if (!box) return; box.innerHTML = subFiles.map(function (f, i) { return '<div class="bw-file">' + (KIND_ICON[kindOf(f.name, '')] || '📎') + '<span>' + esc(f.name) + '</span><a href="#" data-rms="' + i + '">Remove</a></div>'; }).join('');
          box.querySelectorAll('[data-rms]').forEach(function (a) { a.onclick = function (e) { e.preventDefault(); subFiles.splice(+a.dataset.rms, 1); paintSub(); }; }); }
        var nob = ov.querySelector('#bw-noout');
        if (nob) nob.onchange = function () {
          var on = nob.checked, out = ov.querySelector('#bw-out'), lt = ov.querySelector('[data-sflt]'), nt = ov.querySelector('#bw-subnote'), go = ov.querySelector('[data-a="dosubmit"]');
          if (out) out.hidden = on;
          if (lt) lt.textContent = on ? '📎 Attach proof (optional · screenshot, image, file)' : '📎 Attach finished files (image, video, PDF, document, ZIP…)';
          if (nt) nt.placeholder = on ? 'Completion note (optional) — e.g. Sent to Afzal via WhatsApp' : 'Short note for your manager (optional)';
          if (go) go.textContent = on ? 'Mark completed' : 'Submit as completed';
        };
        if (sf) sf.onchange = async function () { (await grabFiles(sf, 50, ' is over 50 MB — share it as a Drive link instead.')).forEach(function (f) { subFiles.push(f); }); paintSub(); };
        ov.querySelectorAll('[data-a]').forEach(function (b) {
          b.onclick = async function () {
            var a = b.dataset.a;
            if (a === 'ret') { ov.querySelector('#bw-ret').hidden = false; ['#bw-upd', '#bw-sub'].forEach(function (s) { var x = ov.querySelector(s); if (x) x.hidden = true; }); ov.querySelector('#bw-retn').focus(); return; }
            if (a === 'doret') { var rn = ov.querySelector('#bw-retn').value.trim(); if (!rn) { toast('warning', 'Write what is wrong so the assigner can fix it.'); return; }
              b.disabled = true;
              try { var as = await sendBackToAssigner(db, t.id, rn, name); toast('success', 'Sent back to ' + (as.name || 'the assigner') + '.'); close(); load(); }
              catch (err) { toast('error', err.message || String(err)); b.disabled = false; }
              return; }
            if (a === 'update') { ov.querySelector('#bw-upd').hidden = false; ov.querySelector('#bw-sub').hidden = true; ov.querySelector('#bw-note').focus(); return; }
            if (a === 'submit') { ov.querySelector('#bw-sub').hidden = false; ov.querySelector('#bw-upd').hidden = true; ov.querySelector('#bw-out').focus(); return; }
            b.disabled = true;
            var patch, msg;
            if (a === 'start') { patch = { status: 'In Progress', started_at: new Date().toISOString(), history: histAdd(t, name, 'status', { to: 'In Progress' }) }; msg = 'Task started.'; }
            if (a === 'saveupd') { var pg = +ov.querySelector('#bw-pg').value, note = ov.querySelector('#bw-note').value.trim();
              if (!note && pg === (t.progress || 0)) { toast('warning', 'Move the slider or write a short update.'); b.disabled = false; return; }
              patch = { progress: pg, history: histAdd(t, name, 'update', { progress: pg, note: note || undefined }) }; if (t.status === 'Pending') patch.status = 'In Progress'; msg = 'Update saved.'; }
            if (a === 'dosubmit') { var noOut = !!(ov.querySelector('#bw-noout') || {}).checked, out = noOut ? '' : ov.querySelector('#bw-out').value.trim(), sn = ov.querySelector('#bw-subnote').value.trim();
              if (out && !/^https?:\/\//i.test(out)) { toast('warning', 'The work link must start with https://'); b.disabled = false; return; }
              var parts = [];
              if (subFiles.length) { b.textContent = 'Uploading…'; try { (await uploadFiles(db, subFiles, function (p) { b.textContent = 'Uploading ' + p + '%…'; })).forEach(function (u) { parts.push(u.name + '|' + u.url); }); }
                catch (err) { toast('error', 'Upload failed: ' + (err.message || err)); b.disabled = false; b.textContent = 'Submit as completed'; return; } }
              if (out) parts.push('Link|' + out);
              var nowIso = new Date().toISOString(), asset = parts.join(';;');
              patch = { status: 'Completed', progress: 100, completed_at: nowIso, submitted_at: nowIso, explanation: sn || (noOut ? 'Completed — no output' : 'None'),
                history: histAdd(t, name, 'submitted', { note: sn || undefined, team: team || undefined, no_output: noOut || undefined, proof: noOut && asset ? asset : undefined }) };
              if (team) patch.final_submitted_by = name;
              // No output: files attached are PROOF, never the deliverable (nothing lands in Approved Works as downloadable)
              if (noOut) Object.assign(patch, { asset_link: '', no_output: true, completion_note: sn || null, completion_proof: asset || null });
              else if (asset) patch.asset_link = asset;
              msg = team ? 'Final team output submitted — your manager and team have been updated.' : 'Marked completed — your manager has been updated.'; }
            var r = await saveRow(db, t.id, patch);
            if (r.error && /no_output|completion_/i.test(r.error.message || '')) {   // 20261107 not run yet → history + note only
              delete patch.no_output; delete patch.completion_note; delete patch.completion_proof; r = await saveRow(db, t.id, patch); }
            if (r.error) { toast('error', 'Could not save: ' + r.error.message); b.disabled = false; return; }
            toast('success', msg); close(); load();
          };
        });
      });
    }
    el.innerHTML = '<div class="bw-empty">Loading your tasks…</div>';
    liveTeamBlocks();
    load().then(function () { S.rows.forEach(function (t) { if (!isOpen(t)) markSeen(t.id); }); });
    if (window.BELive && me) BELive.on('bework-my', ['assignments', 'assignment_members'], function (evs, info) {
      var mine = info.resync || (evs || []).some(function (e) {
        var n = e.new || {}, p = e.old || {};
        if (e.table === 'assignment_members') return lc(n.employee_email) === me || lc(p.employee_email) === me || S.teamIds.has(String(n.assignment_id || p.assignment_id));
        return lc(n.employee_email) === me || lc(p.employee_email) === me || S.teamIds.has(String(n.id || p.id)) || (!n.employee_email && !p.employee_email);
      });
      if (mine) load();
    }, { debounce: 300 });
    return { reload: load, open: function (id) { openTask(S.rows.find(function (t) { return String(t.id) === String(id); })); } };
  }

  // ══════════════════════════════════════════════════════════════════════════════════════
  // MANAGER / DEPARTMENT-HEAD BOARD
  // ══════════════════════════════════════════════════════════════════════════════════════
  function mountManager(el, o) {
    css();
    var db = o.db, actor = (o.actor && o.actor.name) || 'Manager', deps = o.departments || null;
    if (o.actor && o.actor.email) workApi.email = String(o.actor.email).trim().toLowerCase();   // the page's signed-in account
    var S = { rows: [], emps: [], tab: 'active', dep: '', emp: '', pri: '', month: '', from: '', to: '', q: '', ready: false, cols: true, teams: false, mem: {} };
    el.classList.add('bw');

    function allowedDep(d) { return !deps || deps.indexOf(d || 'production') > -1; }
    // WHO this board may assign to is separate from WHAT it shows: server boards ask the work
    // function (assignableDivisions — heads, Operations Managers, HR admin and leadership may
    // assign to anyone in the organisation). Browser-only boards keep their own departments.
    S.assign = deps;
    function canAssignTo(d) { return !S.assign || S.assign.indexOf(d || 'production') > -1; }
    // Work this person assigned (any department) stays on their board so they can track it.
    // (created_by / assigned_by hold a name: the page's actor name, or the HR name the work function writes)
    function myNames() {
      var em = lc(o.actor && o.actor.email), me = em ? S.emps.find(function (e) { return lc(e.portal_email) === em; }) : null;
      return [actor, me && me.full_name].filter(Boolean).map(lc).filter(function (x, i, a) { return a.indexOf(x) === i; });
    }
    function mine(t) { var n = myNames(); return n.indexOf(lc(t.created_by)) > -1 || n.indexOf(lc(t.assigned_by)) > -1; }
    async function loadEmps() {
      var r = await db.from('hr_employees').select('id,full_name,portal_email,division,designation,employment_status,account_type');
      S.emps = (r.data || []).filter(function (e) { return (e.account_type || '') !== 'system' && e.full_name; });
      hydratePhotos(db, S.emps.filter(function (e) { return (e.employment_status || 'active') === 'active'; }).map(function (e) { return e.id; }));
    }
    async function load() {
      S.cols = await hasCols(db);
      // Server boards: the work function returns only the work this person owns (created by them,
      // or theirs to review; HR = HR's work; leadership = everything) — never a whole department.
      if (o.server) {
        try {
          var lr = await workApi('list', {});
          S.teams = await hasTeams(db);
          S.me = lr.me || null;
          var memBy = {}; (lr.members || []).forEach(function (m) { (memBy[String(m.assignment_id)] = memBy[String(m.assignment_id)] || []).push(m); });
          S.mem = memBy;
          S.rows = (lr.rows || []).map(function (t) { if (!t.department) t.department = 'production'; return t; });
          S.ready = true; render(); return;
        } catch (e) { if (!/created_by_id|reviewer_id|review_route|schema cache|column/i.test(e.message || '')) console.warn('[BEWork] list:', e.message); }
      }
      var q = db.from('assignments').select('*').order('id', { ascending: false });
      if (deps && S.cols) {
        var who = myNames().map(function (n) { return '"' + n.replace(/["\\]/g, '') + '"'; }).join(',');
        q = q.or((deps.length ? 'department.in.(' + deps.join(',') + '),' : '') + 'created_by.ilike(any).{' + who + '},assigned_by.ilike(any).{' + who + '}'); }
      var r = await q;
      if (r.error) { el.innerHTML = '<div class="bw-empty"><b>Could not load tasks</b>' + esc(r.error.message) + '</div>'; return; }
      S.teams = await hasTeams(db);
      var all = (r.data || []).map(function (t) { if (!t.department) t.department = 'production'; return t; });
      S.mem = await loadMembers(db, all.filter(isTeam).map(function (t) { return t.id; }));
      // A department head sees team work that involves anyone from their departments.
      S.rows = all.filter(function (t) { return allowedDep(t.department) || mine(t) || (isTeam(t) && activeMembers(S.mem[String(t.id)]).some(function (m) { return allowedDep(m.department); })); });
      S.ready = true; render();
    }
    function empById(id) { return S.emps.find(function (e) { return String(e.id) === String(id); }); }
    function empForTask(t) { return (t.employee_id && empById(t.employee_id)) || S.emps.find(function (e) { return lc(e.portal_email) && lc(e.portal_email) === lc(t.employee_email); }); }
    function activeTargets(dep) {
      return S.emps.filter(function (e) { return (e.employment_status || 'active') === 'active' && canAssignTo(e.division) && (!dep || e.division === dep); })
        .sort(function (a, b) { return a.full_name.localeCompare(b.full_name); });
    }
    function filtered() {
      var q = lc(S.q);
      return S.rows.filter(function (t) {
        var k = state(t);
        var tabOk = S.tab === 'all' || (S.tab === 'review' && needsReview(t)) || (S.tab === 'active' && isOpen(t)) || (S.tab === 'overdue' && isOverdue(t)) || (S.tab === k) || (S.tab === 'closed' && (k === 'cancelled' || k === 'rejected'));
        if (!tabOk) return false;
        if (S.dep && t.department !== S.dep) return false;
        if (S.emp && lc(t.employee_email) !== lc(S.emp) && !(isTeam(t) && activeMembers(S.mem[String(t.id)]).some(function (m) { return lc(m.employee_email) === lc(S.emp); }))) return false;
        if (S.pri && (t.priority || 'medium') !== S.pri) return false;
        if (S.month && String(t.assigned_date || '').slice(0, 7) !== S.month) return false;
        if (S.from || S.to) { var dk = S.tab === 'completed' ? fmtIso(t.completed_at || t.submitted_at) : String(t.assigned_date || '').slice(0, 10);
          if (!dk || (S.from && dk < S.from) || (S.to && dk > S.to)) return false; }
        if (q && [t.topic, t.assigned_to, DIV[t.department], t.type, t.description, isTeam(t) ? 'team ' + teamNames(S.mem[String(t.id)]).join(' ') : ''].join(' ').toLowerCase().indexOf(q) === -1) return false;
        return true;
      });
    }
    function render() {
      if (!S.ready) return;
      var month = today().slice(0, 7);
      var c = { active: 0, pending: 0, progress: 0, rework: 0, overdue: 0, completed: 0, monthDone: 0, closed: 0, review: 0, all: S.rows.length };
      S.rows.forEach(function (t) { var k = state(t); if (needsReview(t)) c.review++; if (isOpen(t)) c.active++; if (c[k] != null) c[k]++; if (isOverdue(t)) c.overdue++; if (k === 'cancelled' || k === 'rejected') c.closed++;
        if (k === 'completed' && String(t.completed_at || t.submitted_at || t.date || '').slice(0, 7) === month) c.monthDone++; });
      // employees who left / paused with unfinished work
      var stuck = {};
      S.rows.filter(isOpen).forEach(function (t) { var e = empForTask(t); if (e && (e.employment_status || 'active') !== 'active') { (stuck[e.id] = stuck[e.id] || { e: e, n: 0 }).n++; } });
      var stuckList = Object.keys(stuck).map(function (k) { return stuck[k]; });
      var list = filtered();
      var depOpts = Object.keys(DIV).filter(function (d) { return allowedDep(d) || S.rows.some(function (t) { return t.department === d; }); });
      var empOpts = {}; S.rows.forEach(function (t) { if (t.employee_email) empOpts[lc(t.employee_email)] = t.assigned_to || t.employee_email;
        if (isTeam(t)) activeMembers(S.mem[String(t.id)]).forEach(function (m) { empOpts[lc(m.employee_email)] = m.employee_name || m.employee_email; }); });
      var months = {}; S.rows.forEach(function (t) { var m = String(t.assigned_date || '').slice(0, 7); if (/^\d{4}-\d{2}$/.test(m)) months[m] = 1; });
      var tabs = (S.me ? [['review', 'Awaiting review']] : []).concat([['active', 'Active'], ['pending', 'Pending'], ['progress', 'In progress'], ['rework', 'Rework'], ['overdue', 'Overdue'], ['completed', 'Completed'], ['closed', 'Cancelled / Rejected'], ['all', 'All']]);
      el.innerHTML =
        '<div class="bw-head"><div><h2>' + esc(o.title || 'Work Assignment') + '</h2><p>' + esc(deps ? (deps.length ? 'Track work for ' + deps.map(function (d) { return DIV[d]; }).join(', ') + ' and the work you assigned.' : 'Track the work you assigned.') + (S.assign ? '' : ' You can assign work to anyone in the organisation.') : 'Assign and track work for every department — Media, Academics, Sales, HR and Management.') + '</p></div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><span data-archive-host></span><button type="button" class="bw-new" data-new><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>Assign work</button></div></div>' +
        (S.cols ? '' : '<div class="bw-note">Run <b>20261010_work_assignments.sql</b> in Supabase to enable departments, history and progress. Assigning still works.</div>') +
        stuckList.map(function (x) { return '<div class="bw-warn">⚠️ <span><b>' + esc(x.e.full_name) + '</b> is ' + esc(x.e.employment_status) + ' and has ' + x.n + ' active task' + (x.n === 1 ? '' : 's') + '.</span><button class="bw-btn" data-bulk="' + esc(x.e.id) + '">Reassign tasks</button></div>'; }).join('') +
        '<div class="bw-kpis">' +
          [['active', c.active, 'Total active tasks', ''], ['pending', c.pending, 'Pending', 'amber'], ['progress', c.progress, 'In progress', 'info'], ['overdue', c.overdue, 'Overdue', 'warn'], ['completed', c.monthDone, 'Completed this month', 'good']]
            .map(function (k) { return '<button type="button" class="bw-kpi ' + k[3] + (S.tab === k[0] ? ' on' : '') + '" data-tab="' + k[0] + '"><span class="bw-kpi-ic">' + KPI_IC[k[0]] + '</span><span class="bw-kpi-t"><b>' + k[1] + '</b><span>' + k[2] + '</span></span></button>'; }).join('') + '</div>' +
        '<div class="bw-bar"><div class="bw-tabs">' + tabs.map(function (x) { return '<button type="button" data-tab="' + x[0] + '" class="' + (S.tab === x[0] ? 'on' : '') + '">' + x[1] + '<i>' + (x[0] === 'completed' ? c.completed : c[x[0]] || 0) + '</i></button>'; }).join('') + '</div></div>' +
        '<div class="bw-bar">' +
          '<input class="bw-in bw-search" type="search" placeholder="Search task, employee or department…" value="' + esc(S.q) + '" data-q>' +
          (depOpts.length > 1 ? '<select class="bw-sel" data-dep><option value="">All departments</option>' + depOpts.map(function (d) { return '<option value="' + d + '"' + (S.dep === d ? ' selected' : '') + '>' + esc(DIV[d]) + '</option>'; }).join('') + '</select>' : '') +
          '<select class="bw-sel" data-emp><option value="">All employees</option>' + Object.keys(empOpts).sort(function (a, b) { return empOpts[a].localeCompare(empOpts[b]); }).map(function (e) { return '<option value="' + esc(e) + '"' + (lc(S.emp) === e ? ' selected' : '') + '>' + esc(empOpts[e]) + '</option>'; }).join('') + '</select>' +
          '<select class="bw-sel" data-pri><option value="">Any priority</option>' + PRIO.map(function (p) { return '<option value="' + p[0] + '"' + (S.pri === p[0] ? ' selected' : '') + '>' + p[1] + '</option>'; }).join('') + '</select>' +
          '<select class="bw-sel" data-month><option value="">Any month</option>' + Object.keys(months).sort().reverse().map(function (m) { return '<option value="' + m + '"' + (S.month === m ? ' selected' : '') + '>' + new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) + '</option>'; }).join('') + '</select>' +
          '<span class="bw-range"><span>' + (S.tab === 'completed' ? 'Completed' : 'Assigned') + '</span><input type="date" class="bw-in" data-from value="' + esc(S.from) + '" aria-label="From date"><span>–</span><input type="date" class="bw-in" data-to value="' + esc(S.to) + '" aria-label="To date">' + (S.from || S.to ? '<button type="button" class="bw-btn ghost" data-clr>Clear</button>' : '') + '</span>' +
        '</div>' +
        (list.length && S.tab === 'completed' ? '<div class="bw-list bw-done"><div class="bw-row hd"><span>Task</span><span>Assigned to</span><span class="bw-c-by">Assigned by</span><span class="bw-c-pri">Priority</span><span class="bw-c-due2">Due</span><span>Completed</span><span>Output</span><span></span></div>' +
          list.slice(0, 400).map(function (t) {
            var out = outputSummary(t), when = t.completed_at || t.submitted_at;
            var late = when && t.date && String(fmtIso(when)) > String(t.date).slice(0, 10);
            return '<div class="bw-row" data-id="' + esc(t.id) + '" data-be-peek="' + esc(peekText(t)) + '">' +
              '<div class="bw-tt"><b>' + esc(t.topic || 'Task') + (isTeam(t) ? ' ' + teamBadge() : '') + (t.project_id ? ' <span class="bw-projb">Project</span>' : '') + (briefQuery(t) ? ' <span class="bw-projb" style="background:rgba(251,146,60,.14);color:var(--fg-orange, #fb923c);border-color:rgba(251,146,60,.4)">↩ Sent back</span>' : '') + '</b><span>' + (t.deliverable ? esc(t.deliverable) + ' · ' : '') + esc(t.type || 'Task') + (isTeam(t) && t.final_submitted_by ? ' · submitted by ' + esc(t.final_submitted_by) : '') + (t.completed_at && state(t) === 'completed' ? ' · done ' + esc(fmtTs(t.completed_at)) : '') + '</span></div>' +
              whoCell(t) +
              '<div class="bw-c-by bw-due">' + esc(t.assigned_by || '—') + '</div>' +
              '<div class="bw-c-pri">' + priPill(t.priority) + '</div>' +
              '<div class="bw-c-due2 bw-due">' + esc(t.date ? fmtD(t.date) : '—') + '</div>' +
              '<div class="bw-due bw-c-due">' + esc(when ? fmtD(fmtIso(when)) : '—') + (late ? '<small style="color:var(--fg-orange, #fb923c)">after due</small>' : (t.manager_approved ? '<small style="color:var(--fg-emerald, #6ee7b7)">approved</small>' : '<small>awaiting review</small>')) + '</div>' +
              '<div>' + (out ? '<span class="bw-outpill">' + esc(out) + '</span>' : '<span class="bw-due" style="color:var(--tx-6, #5b638a)">No output</span>') + '</div>' +
              '<div class="bw-acts"><button class="bw-btn' + (out ? ' green' : '') + '" data-view="' + esc(t.id) + '">View output</button></div>' +
            '</div>';
          }).join('') + '</div>'
        : list.length ? '<div class="bw-list"><div class="bw-row hd"><span>Task</span><span>Assigned to</span><span class="bw-c-pri">Priority</span><span>Due</span><span>Status</span><span class="bw-c-prog">Progress</span><span></span></div>' +
          list.slice(0, 300).map(function (t) {
            var pg = t.status === 'Completed' ? 100 : (t.progress || (t.status === 'In Progress' ? 10 : 0));
            return '<div class="bw-row' + (isOverdue(t) ? ' od' : '') + '" data-id="' + esc(t.id) + '" data-be-peek="' + esc(peekText(t)) + '">' +
              '<div class="bw-tt"><b>' + esc(t.topic || 'Task') + (isTeam(t) ? ' ' + teamBadge() : '') + (t.project_id ? ' <span class="bw-projb">Project</span>' : '') + (briefQuery(t) ? ' <span class="bw-projb" style="background:rgba(251,146,60,.14);color:var(--fg-orange, #fb923c);border-color:rgba(251,146,60,.4)">↩ Sent back</span>' : '') + '</b><span>' + (t.deliverable ? esc(t.deliverable) + ' · ' : '') + esc(t.type || 'Task') + ' · assigned ' + esc(fmtD(t.assigned_date)) + '</span></div>' +
              whoCell(t) +
              '<div class="bw-c-pri">' + priPill(t.priority) + '</div>' +
              '<div class="bw-due bw-c-due' + (isOverdue(t) ? ' od' : '') + '">' + esc(t.date ? fmtD(t.date) : '—') + '<small>' + esc(isOpen(t) ? dueText(t) : '') + '</small></div>' +
              '<div>' + stPill(t) + '</div>' +
              '<div class="bw-c-prog"><div class="bw-prog"><i style="width:' + pg + '%"></i></div><div class="bw-prog-t">' + pg + '%</div></div>' +
              '<div class="bw-acts">' + (isOpen(t) ? '<button class="bw-btn" data-edit="' + esc(t.id) + '">Edit</button>' + (isTeam(t) ? '<button class="bw-btn" data-view="' + esc(t.id) + '">Team</button>' : '<button class="bw-btn" data-re="' + esc(t.id) + '">Reassign</button>') : '<button class="bw-btn" data-view="' + esc(t.id) + '">View</button>') + '</div>' +
            '</div>';
          }).join('') + '</div>'
          : '<div class="bw-list"><div class="bw-empty"><b>No tasks match</b>Try another tab or filter, or assign new work.</div></div>');
      // wire
      el.querySelector('[data-new]').onclick = function () { openForm(null); };
      if (window.BEArchive) BEArchive.mount(el.querySelector('[data-archive-host]'));   // Monthly Work Archive (scope from the server)
      el.querySelectorAll('[data-tab]').forEach(function (b) { b.onclick = function () { S.tab = b.dataset.tab; render(); }; });
      var qi = el.querySelector('[data-q]'); qi.oninput = function () { S.q = qi.value; var pos = qi.selectionStart; render(); var n = el.querySelector('[data-q]'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (_) {} };
      [['dep', 'dep'], ['emp', 'emp'], ['pri', 'pri'], ['month', 'month'], ['from', 'from'], ['to', 'to']].forEach(function (p) { var s = el.querySelector('[data-' + p[0] + ']'); if (s) s.onchange = function () { S[p[1]] = s.value; render(); }; });
      var clr = el.querySelector('[data-clr]'); if (clr) clr.onclick = function () { S.from = S.to = ''; render(); };
      el.querySelectorAll('.bw-row[data-id]').forEach(function (r) { r.onclick = function (e) { if (e.target.closest('button')) return; view(r.dataset.id); }; });
      el.querySelectorAll('[data-edit]').forEach(function (b) { b.onclick = function () { openForm(b.dataset.edit); }; });
      el.querySelectorAll('[data-re]').forEach(function (b) { b.onclick = function () { reassign([b.dataset.re]); }; });
      el.querySelectorAll('[data-view]').forEach(function (b) { b.onclick = function () { view(b.dataset.view); }; });
      el.querySelectorAll('[data-bulk]').forEach(function (b) { b.onclick = function () { var e = empById(b.dataset.bulk); reassign(S.rows.filter(function (t) { return isOpen(t) && empForTask(t) === e; }).map(function (t) { return String(t.id); }), e); }; });
    }
    // Assigner-owned review (review_route 'assigner'): waiting = submitted, not yet decided, and
    // the server says this person may review it (the assigner, or leadership).
    // Hover / keyboard-focus preview of a task row (be-motion.js [data-be-peek]): the secondary
    // detail that doesn't fit the row. The row still opens the full task on click / Enter.
    function peekText(t) {
      var p = [], cut = function (x, n) { x = String(x || '').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };
      if (t.description && String(t.description).trim()) p.push('Brief: ' + cut(t.description, 320));
      var refs = [t.reference_link ? 'link' : '', t.reference_file ? 'file' : ''].filter(Boolean);
      if (refs.length) p.push('References: ' + refs.join(' + ') + ' attached — open the task to view');
      if (t.status === 'Rework Required' && t.rework_reason) p.push('Rework reason: ' + cut(t.rework_reason, 220));
      if (t.status === 'Rejected' && t.rejection_reason) p.push('Rejection reason: ' + cut(t.rejection_reason, 220));
      if (t.assigned_by || t.created_by) p.push('Assigned by: ' + (t.assigned_by || t.created_by));
      return p.join('\n\n');
    }
    function needsReview(t) { return t.review_route === 'assigner' && !!t.can_review && t.status === 'Completed' && !t.manager_approved; }
    function rowById(id) { return S.rows.find(function (t) { return String(t.id) === String(id); }); }
    function whoCell(t) {
      if (!isTeam(t)) { var ie = empForTask(t); return '<div class="bw-who bw-c-who">' + ava(ie && ie.id, t.assigned_to, t.department, 'sm') + '<div><b>' + esc(t.assigned_to || '—') + '</b>' + depChip(t.department) + '</div></div>'; }
      var mem = activeMembers(S.mem[String(t.id)]), d = teamDeps(mem);
      return '<div class="bw-who bw-c-who"><span class="bw-avas">' + mem.slice(0, 3).map(function (m) { return ava(m.employee_id, m.employee_name, m.department, 'sm'); }).join('') + '</span><div><b>Team · ' + mem.length + ' members</b><span class="bw-due">' + esc(d.map(function (x) { return DIV[x] || x; }).join(' + ')) + '</span></div></div>';
    }
    async function view(id) {
      var t = rowById(id); if (!t) return;
      // A rejected submission can be reopened through the same authorised rework action — the
      // rejected delivery is kept as a version in history and the task returns to Rework Required.
      var rej = t.status === 'Rejected';
      var open = isOpen(t), done = t.status === 'Completed' || rej, team = isTeam(t), mem = S.mem[String(t.id)] || [];
      var actorEmail = lc((o.actor && o.actor.email) || '');
      var teamOpts = { manage: open, canPost: true, me: actorEmail, db: db };
      var teamBlock = team ? teamHTML(t, mem, await loadActivity(db, t.id), teamOpts) : '';
      // Assigner-reviewed work: decisions go through the work function (the DB refuses browser
      // writes to its review fields). Legacy / Media rows keep the existing rework action.
      var srv = t.review_route === 'assigner', waitRv = needsReview(t), canRv = srv && !!t.can_review;
      var bqM = open ? briefQuery(t) : null;
      var acts = (bqM ? '<button class="bw-btn green" data-a="fixed">Corrected — resend</button>' : '') + (open ? '<button class="bw-btn red" data-a="cancel">Cancel task</button>' + (team ? '' : '<button class="bw-btn" data-a="re">Reassign</button>') + '<button class="bw-btn pri" data-a="edit">Edit</button>' : '') +
        (srv ? (waitRv ? '<button class="bw-btn red" data-a="reject">Reject</button><button class="bw-btn" data-a="rework">Send back for rework</button><button class="bw-btn green" data-a="approve">Approve</button>'
                       : (rej && canRv ? '<button class="bw-btn" data-a="rework">Reopen for rework</button>' : ''))
             : (done ? '<button class="bw-btn" data-a="rework">' + (rej ? 'Reopen for rework' : 'Send back for rework') + '</button>' : ''));
      var rvInfo = srv ? '<div class="bw-note">Assigned by <b>' + esc(t.assigned_by || t.created_by || '—') + '</b> — reviewed by the assigner' + (t.manager_approved ? ' · approved by <b>' + esc(t.approved_by || '—') + '</b>' : '') + '.</div>' : '';
      modal(detailHTML(t, { members: mem, teamBlock: teamBlock, extra: (bqM ? briefBanner(t, true) + '<div class="bw-f" id="bw-fix" hidden><span class="bw-l">Note to the employee <em>optional</em></span><textarea id="bw-fixn" placeholder="e.g. Fixed the name; size is 1080×1350"></textarea><div style="display:flex;justify-content:flex-end"><button class="bw-btn pri" data-a="dofix">Send corrected work</button></div></div>' : '') + (done ? '<div class="bw-f" id="bw-rw" hidden><span class="bw-l">What needs to change?' + (team ? ' <em>— every team member is notified</em>' : '') + '</span><textarea id="bw-rwn" placeholder="Explain what to fix"></textarea><div style="display:flex;justify-content:flex-end"><button class="bw-btn pri" data-a="dorework">Send back</button></div></div>' + rvInfo : rvInfo) }) +
        '<div class="bw-mf"><button class="bw-btn ghost" data-bw-close>Close</button>' + acts + '</div>', function (ov, close) {
        var ob = ov.querySelector('.bw-out'); if (ob) wirePreviews(ob, parseOutput(t.asset_link));
        if (team) { wireTeam(ov, db, t, { email: actorEmail, name: actor }, null, teamOpts); wireManage(ov, t); }
        ov.querySelectorAll('[data-a]').forEach(function (b) {
          b.onclick = async function () {
            var a = b.dataset.a;
            if (a === 'edit') { close(); openForm(t.id); return; }
            if (a === 'fixed') { ov.querySelector('#bw-fix').hidden = false; ov.querySelector('#bw-fixn').focus(); return; }
            if (a === 'dofix') { b.disabled = true;
              try { await markBriefCorrected(db, t.id, ov.querySelector('#bw-fixn').value.trim(), actor); toast('success', 'Marked corrected — ' + (t.assigned_to || 'the employee') + ' has been notified.'); close(); load(); }
              catch (err) { toast('error', err.message || String(err)); b.disabled = false; }
              return; }
            if (a === 're') { close(); reassign([t.id]); return; }
            if (a === 'rework' || a === 'reject') { var rw = ov.querySelector('#bw-rw'); rw.hidden = false; rw.dataset.mode = a;
              rw.querySelector('.bw-l').firstChild.textContent = a === 'reject' ? 'Why is it rejected? ' : 'What needs to change? ';
              rw.querySelector('[data-a="dorework"]').textContent = a === 'reject' ? 'Reject work' : 'Send back'; ov.querySelector('#bw-rwn').focus(); return; }
            if (srv && (a === 'approve' || a === 'dorework')) {
              var mode = a === 'approve' ? 'approve' : (ov.querySelector('#bw-rw').dataset.mode === 'reject' ? 'reject' : 'rework');
              var why = mode === 'approve' ? '' : ov.querySelector('#bw-rwn').value.trim();
              if (mode !== 'approve' && !why) { toast('warning', mode === 'reject' ? 'Add the reason for rejecting.' : 'Explain what needs to change.'); return; }
              b.disabled = true;
              try { await workApi('review', { id: t.id, decision: mode, reason: why });
                toast('success', mode === 'approve' ? 'Work approved — ' + (t.assigned_to || 'the employee') + ' has been notified.' : mode === 'reject' ? 'Work rejected.' : 'Sent back for rework.');
                close(); load(); }
              catch (err) { b.disabled = false; toast('error', err.message || String(err)); load(); }
              return; }
            if (a === 'dorework') { var n = ov.querySelector('#bw-rwn').value.trim(); if (!n) { toast('warning', 'Explain what needs to change.'); return; }
              var vno = (Array.isArray(t.history) ? t.history : []).filter(function (h) { return h.output && parseOutput(h.output.asset_link).length; }).length + 1;
              var r = await saveRow(db, t.id, { status: 'Rework Required', rework_reason: n, reviewed_by: actor, reviewed_at: new Date().toISOString(), completed_at: null, manager_approved: false,
                history: histAdd(t, actor, 'rework', { note: n, version: vno, output: { asset_link: t.asset_link || '', output_count: t.output_count || null, submitted_at: t.submitted_at || t.completed_at || null, note: outputNote(t) } }) });
              if (r.error) { toast('error', 'Could not save: ' + r.error.message); return; } toast('success', 'Sent back for rework.'); close(); load(); return; }
            if (a === 'cancel') { if (!(await confirmBox('"' + (t.topic || 'This task') + '" will be cancelled. It stays in history.', 'Cancel this task?', 'Cancel task'))) return;
              var r2 = await saveRow(db, t.id, { status: 'cancelled', cancelled_at: new Date().toISOString(), cancelled_by: actor, history: histAdd(t, actor, 'cancelled') });
              if (r2.error) { toast('error', 'Could not cancel: ' + r2.error.message); return; } toast('success', 'Task cancelled.'); close(); load(); }
          };
        });
      });
    }
    // Add / remove team members after assignment (soft removal keeps history, comments, files).
    function wireManage(ov, t) {
      if (ov._manage) return; ov._manage = true;
      ov.addEventListener('click', async function (e) {
        var rm = e.target.closest('[data-rmm]'), add = e.target.closest('[data-addm]'), go = e.target.closest('[data-addgo]');
        var blk = ov.querySelector('.bw-teamblk');
        var cur = function () { return S.mem[String(t.id)] || []; };
        if (rm) {
          var m = cur().find(function (x) { return String(x.id) === rm.dataset.rmm; }); if (!m) return;
          if (!(await confirmBox(m.employee_name + ' will be removed from this team task. Their earlier comments and files stay in the task history.', 'Remove team member?', 'Remove'))) return;
          var nowIso = new Date().toISOString();
          var r = await db.from('assignment_members').update({ removed_at: nowIso, removed_by: actor }).eq('id', m.id);
          if (r.error) { toast('error', 'Could not remove: ' + r.error.message); return; }
          var rest = activeMembers(cur()).filter(function (x) { return x.id !== m.id; });
          var lead = rest.find(function (x) { return x.member_role === 'lead'; }), primary = lead || rest[0];
          var patch = { history: histAdd(t, actor, 'member_removed', { to: m.employee_name }) };
          if (m.member_role === 'lead') patch.team_lead_id = null;
          if (primary && lc(t.employee_email) === lc(m.employee_email)) Object.assign(patch, { assigned_to: primary.employee_name, employee_email: lc(primary.employee_email), employee_id: primary.employee_id, department: primary.department || t.department });
          await saveRow(db, t.id, patch);
          toast('success', m.employee_name + ' removed from the team.');
          await load(); t = rowById(t.id) || t; if (blk && blk._refresh) blk._refresh();
          return;
        }
        if (add) {
          var box = ov.querySelector('#bw-addm'), inTeam = new Set(activeMembers(cur()).map(function (x) { return lc(x.employee_email); }));
          var opts = activeTargets('').filter(function (x) { return x.portal_email && !inTeam.has(lc(x.portal_email)); });
          box.innerHTML = '<div class="bw-g2"><select id="bw-addsel"><option value="">Choose employee</option>' + opts.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.full_name) + ' · ' + esc(DIV[x.division] || x.division || '') + '</option>'; }).join('') + '</select><button type="button" class="bw-btn pri" data-addgo>Add to team</button></div>';
          return;
        }
        if (go) {
          var emp = empById((ov.querySelector('#bw-addsel') || {}).value); if (!emp) { toast('warning', 'Choose an employee.'); return; }
          go.disabled = true;
          var r2 = await db.from('assignment_members').insert([{ assignment_id: t.id, employee_id: emp.id, employee_email: lc(emp.portal_email), employee_name: emp.full_name, department: emp.division || 'other', member_role: 'member', added_by: actor }]);
          if (r2.error) { toast('error', 'Could not add: ' + r2.error.message); go.disabled = false; return; }
          await saveRow(db, t.id, { history: histAdd(t, actor, 'member_added', { to: emp.full_name }) });
          toast('success', emp.full_name + ' added — they have been notified.');
          await load(); t = rowById(t.id) || t; if (blk && blk._refresh) blk._refresh();
        }
      });
    }
    function empOptions(dep, selId) {
      var list = activeTargets(dep);
      return '<option value="">Select employee</option>' + list.map(function (e) {
        var ok = !!e.portal_email;
        return '<option value="' + esc(e.id) + '"' + (String(selId) === String(e.id) ? ' selected' : '') + (ok ? '' : ' disabled') + '>' + esc(e.full_name) + (e.designation ? ' — ' + esc(e.designation) : '') + (ok ? '' : ' (no login)') + (dep ? '' : ' · ' + esc(DIV[e.division] || e.division || '')) + '</option>'; }).join('');
    }
    function openForm(id) {
      // Server boards: the departments this person may assign to come from the work function.
      // Never build the form on the page's own default (that showed only the page's department
      // when Assign was clicked before the scope arrived).
      if (o.server && !S.scopeReady) { (S.scopeP || Promise.resolve()).then(function () { openForm(id); }); return; }
      if (o.server && S.scopeErr && !S._scopeRetried) { S._scopeRetried = true; S.scopeReady = false; loadScope(true).then(function () { openForm(id); S._scopeRetried = false; }); return; }
      var t = id ? rowById(id) : null, files = [];
      var e0 = t ? empForTask(t) : null;
      var dep0 = t ? (t.department || (e0 && e0.division) || '') : (deps && deps.length === 1 ? deps[0] : '');
      var depOpts = Object.keys(DIV).filter(canAssignTo);
      // Category suggestions belong to the chosen department: Media types only for Media work,
      // otherwise everyday categories + what this department has used before (repainted on change).
      var GEN_TYPES = ['Report', 'Document', 'Data entry', 'Follow-up', 'Meeting', 'Event', 'Research'];
      function catsFor(d) {
        var m = {}; (d === 'production' ? MEDIA_TYPES : GEN_TYPES).concat(S.rows.filter(function (x) { return !d || x.department === d; }).map(function (x) { return x.type; }))
          .forEach(function (c) { if (c && (d === 'production' || MEDIA_TYPES.indexOf(c) === -1)) m[c] = 1; });
        return Object.keys(m).slice(0, 8);
      }
      var cats = {}; catsFor(dep0).forEach(function (c) { cats[c] = 1; });
      var pr = (t && t.priority) || 'medium';
      modal('<div class="bw-mh"><div><h3>' + (t ? 'Edit task' : 'Assign work') + '</h3><p>' + (t ? 'Changes are saved to the same task and recorded in its history.' : 'The employee is notified instantly in their own portal.') + '</p></div><button class="bw-x" data-bw-close aria-label="Close">✕</button></div>' +
        '<div class="bw-mb">' +
          '<div class="bw-cols"><div class="bw-col-a">' +
          '<div class="bw-sec">1 · Who</div>' +
          (t ? (isTeam(t) ? '<div class="bw-f"><span class="bw-l">Team ' + teamBadge() + '</span><div class="bw-file"><span>' + esc(teamNames(S.mem[String(t.id)]).join(', ')) + '</span><a href="#" data-team-in>Manage team</a></div></div>'
              : '<div class="bw-f"><span class="bw-l">Assigned to</span><div class="bw-file"><span>' + esc(t.assigned_to || '—') + ' · ' + esc(DIV[t.department] || '') + '</span><a href="#" data-re-in>Reassign</a></div></div>')
            : '<div class="bw-f"><span class="bw-l">Assignment type</span><div class="bw-types" role="radiogroup" id="bw-type">' +
                '<button type="button" role="radio" aria-checked="true" data-ty="individual" class="on"><span class="bw-ty-ic"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg></span><span><b>Individual</b><small>One employee owns the task</small></span></button>' +
                '<button type="button" role="radio" aria-checked="false" data-ty="team"' + (S.teams ? '' : ' disabled title="Run 20261013_work_teams.sql to enable team work"') + '><span class="bw-ty-ic"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><circle cx="17" cy="9" r="2.8"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M15 14.5a5 5 0 0 1 6.5 5.5"/></svg></span><span><b>Team work</b><small>' + (S.teams ? '2+ people, one shared task' : 'Needs 20261013_work_teams.sql') + '</small></span></button>' +
                (o.server ? '<button type="button" role="radio" aria-checked="false" data-ty="project"><span class="bw-ty-ic"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16"/></svg></span><span><b>Project</b><small>Several people, own deliverable each</small></span></button>' : '') +
              '</div></div>' +
              (o.server ? '<div class="bw-f" id="bw-projf" hidden><div class="bw-l bw-tl-h"><span>People &amp; deliverables <b>*</b></span><span class="bw-tcount" id="bw-pcount">Add at least 1</span></div><div class="bw-drs" id="bw-drs"></div><button type="button" class="bw-btn ghost bw-addr" id="bw-addr">+ Add person</button></div>' : '') +
              '<div class="bw-f" id="bw-teamf" hidden><div class="bw-l bw-tl-h"><span>Team members <b>*</b></span><span class="bw-tcount" id="bw-tcount">Choose at least 2</span></div>' +
                '<div class="bw-chips" id="bw-chips"><span class="bw-chips-e">Pick people below — tap ★ on a person to make them team lead (optional).</span></div>' +
                '<div class="bw-pick-box"><div class="bw-pick-top"><input class="bw-in" id="bw-tsearch" type="search" placeholder="Search by name, role or department…" autocomplete="off" aria-label="Search employees">' +
                  '<div class="bw-dfil" role="group" aria-label="Filter by department"><button type="button" data-dfil="" class="on">All</button>' + Object.keys(DIV).filter(function (d) { return activeTargets(d).length; }).map(function (d) { return '<button type="button" data-dfil="' + d + '"><i style="background:' + (DIV_COLOR[d] || '#94a3b8') + '"></i>' + esc(DIV[d]) + '</button>'; }).join('') + '</div></div>' +
                  '<div class="bw-pick" id="bw-pick">' + activeTargets('').map(function (x) { var ok = !!x.portal_email; return '<label class="bw-pk' + (ok ? '' : ' off') + '" data-dep="' + esc(x.division || '') + '" data-name="' + esc(lc(x.full_name + ' ' + (x.designation || '') + ' ' + (DIV[x.division] || ''))) + '"><input type="checkbox" value="' + esc(x.id) + '"' + (ok ? '' : ' disabled') + '>' + ava(x.id, x.full_name, x.division) + '<span class="bw-pk-t"><b>' + esc(x.full_name) + '</b><small>' + esc((x.designation ? x.designation + ' · ' : '') + (DIV[x.division] || x.division || '')) + (ok ? '' : ' · no login') + '</small></span><span class="bw-ck" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span></label>'; }).join('') + '<div class="bw-pick-none" hidden>No employees match.</div></div></div>' +
                '<input type="hidden" id="bw-lead" value=""></div>' +
              '<div class="bw-g2" id="bw-indf"><div class="bw-f"><label class="bw-l" for="bw-dep">Department</label><select id="bw-dep">' + (depOpts.length > 1 ? '<option value="">All departments</option>' : '') + depOpts.map(function (d) { return '<option value="' + d + '"' + (dep0 === d ? ' selected' : '') + '>' + esc(DIV[d]) + '</option>'; }).join('') + '</select></div>' +
              '<div class="bw-f"><label class="bw-l" for="bw-emp">Employee <b>*</b></label><select id="bw-emp">' + empOptions(dep0, '') + '</select></div></div>') +
          '<div class="bw-sec">2 · What</div>' +
          '<div class="bw-f"><label class="bw-l" for="bw-title">Task / work title <b>*</b></label><input id="bw-title" maxlength="140" placeholder="e.g. Prepare October Academic Report" value="' + esc(t ? t.topic : '') + '"></div>' +
          '<div class="bw-g2"><div class="bw-f"><label class="bw-l" for="bw-cat">Category <em>optional</em></label><input id="bw-cat" autocomplete="off" placeholder="e.g. Report, Poster Design" value="' + esc(t ? (t.type || '') : '') + '"><div class="bw-sugg" id="bw-catsug">' + Object.keys(cats).slice(0, 8).map(function (c) { return '<button type="button" data-cat="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div></div>' +
            '<div class="bw-f"><span class="bw-l">Priority</span><div class="bw-seg" role="radiogroup">' + PRIO.map(function (p) { return '<button type="button" data-p="' + p[0] + '" class="' + (pr === p[0] ? 'on' : '') + '">' + p[1] + '</button>'; }).join('') + '</div></div></div>' +
          '<div class="bw-f"><label class="bw-l" for="bw-desc">Description / instructions</label><textarea id="bw-desc" placeholder="What should be done, what “done” looks like, anything they need to know">' + esc(t ? (t.description || '') : '') + '</textarea></div>' +
          '</div><div class="bw-col-b">' +
          '<div class="bw-sec">3 · When</div>' +
          '<div class="bw-g2"><div class="bw-f"><label class="bw-l" for="bw-ad">Assigned date</label><input id="bw-ad" type="date" value="' + esc(t ? String(t.assigned_date || '').slice(0, 10) : today()) + '"></div>' +
            '<div class="bw-f"><label class="bw-l" for="bw-due">Due date <b>*</b></label><input id="bw-due" type="date" min="' + (t ? '' : today()) + '" value="' + esc(t ? String(t.date || '').slice(0, 10) : '') + '"></div></div>' +
          '<div class="bw-sugg" id="bw-duesug" aria-label="Quick due dates">' + [['Today', 0], ['Tomorrow', 1], ['In 3 days', 3], ['In a week', 7]].map(function (q) { return '<button type="button" data-due="' + q[1] + '">' + q[0] + '</button>'; }).join('') + '</div>' +
          '<div class="bw-sec">Files &amp; link</div>' +
          '<div class="bw-f"><span class="bw-l">Reference files <em>optional</em></span><div class="bw-files" id="bw-flist">' + (t ? parseRefs(t.reference_file).map(function (r) { return '<div class="bw-file"><span class="bw-fic">' + IC_FILE + '</span><span>' + esc(r.name) + '</span><a href="' + esc(r.url) + '" target="_blank" rel="noopener">Open</a></div>'; }).join('') : '') + '</div>' +
            '<label class="bw-drop"><input type="file" multiple hidden id="bw-file">' + IC_UP + ' Add files</label></div>' +
          '<div class="bw-f"><label class="bw-l" for="bw-link">Link <em>optional</em></label><input id="bw-link" type="url" placeholder="https://…" value="' + esc(t ? (t.reference_link || '') : '') + '"></div>' +
          '</div></div>' +
        '</div>' +
        '<div class="bw-mf"><button class="bw-btn ghost" data-bw-close>Cancel</button><button class="bw-btn pri" data-save>' + (t ? 'Save changes' : 'Assign work') + '</button></div>', function (ov, close) {
        var pri = pr;
        ov.querySelectorAll('[data-p]').forEach(function (b) { b.onclick = function () { pri = b.dataset.p; ov.querySelectorAll('[data-p]').forEach(function (x) { x.classList.toggle('on', x === b); }); }; });
        var dep = ov.querySelector('#bw-dep'), emp = ov.querySelector('#bw-emp');
        function paintCats(d) { var box = ov.querySelector('#bw-catsug'); if (!box) return;
          box.innerHTML = catsFor(d).map(function (c) { return '<button type="button" data-cat="' + esc(c) + '">' + esc(c) + '</button>'; }).join('');
          box.querySelectorAll('[data-cat]').forEach(function (b) { b.onclick = function () { ov.querySelector('#bw-cat').value = b.dataset.cat; box.querySelectorAll('[data-cat]').forEach(function (x) { x.classList.toggle('on', x === b); }); }; }); }
        if (dep) dep.onchange = function () { emp.innerHTML = empOptions(dep.value, emp.value); paintCats(dep.value); };
        if (emp) emp.addEventListener('change', function () { var x = empById(emp.value); if (x && (!dep || !dep.value)) paintCats(x.division || ''); });
        ov.querySelectorAll('[data-due]').forEach(function (b) { b.onclick = function () {
          var d = new Date(); d.setDate(d.getDate() + (+b.dataset.due));
          var du = ov.querySelector('#bw-due'); du.value = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); du.dispatchEvent(new Event('input', { bubbles: true })); du.dispatchEvent(new Event('change', { bubbles: true }));
          ov.querySelectorAll('[data-due]').forEach(function (x) { x.classList.toggle('on', x === b); }); }; });
        var reIn = ov.querySelector('[data-re-in]'); if (reIn) reIn.onclick = function (e) { e.preventDefault(); close(); reassign([t.id]); };
        ov.querySelectorAll('[data-cat]').forEach(function (b) { b.onclick = function () { var ci = ov.querySelector('#bw-cat'); ci.value = b.dataset.cat; ov.querySelectorAll('[data-cat]').forEach(function (x) { x.classList.toggle('on', x === b); }); }; });
        var tmIn = ov.querySelector('[data-team-in]'); if (tmIn) tmIn.onclick = function (e) { e.preventDefault(); close(); view(t.id); };
        // assignment type + team picker
        var type = 'individual';
        ov.querySelectorAll('[data-ty]').forEach(function (b) { b.onclick = function () { if (b.disabled) return; type = b.dataset.ty;
          ov.querySelectorAll('[data-ty]').forEach(function (x) { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
          ov.querySelector('#bw-teamf').hidden = type !== 'team'; ov.querySelector('#bw-indf').hidden = type !== 'individual';
          var pf = ov.querySelector('#bw-projf'); if (pf) { pf.hidden = type !== 'project'; if (type === 'project' && !rowsEl().children.length) addRow(); }
          var lab = function (sel, txt) { var l = ov.querySelector(sel); if (l) l.firstChild.textContent = txt; };
          lab('label[for="bw-title"]', type === 'project' ? 'Project / campaign title ' : 'Task / work title ');
          lab('label[for="bw-desc"]', type === 'project' ? 'Shared brief' : 'Description / instructions');
          var catf = ov.querySelector('#bw-cat'); if (catf) catf.closest('.bw-f').hidden = type === 'project';
          var duef = ov.querySelector('label[for="bw-due"]'); if (duef) duef.firstChild.textContent = type === 'project' ? 'Default due date ' : 'Due date ';
          var sv = ov.querySelector('[data-save]'); if (sv) sv.textContent = type === 'team' ? 'Assign team work' : type === 'project' ? 'Assign project' : 'Assign work';
          var sub = ov.querySelector('.bw-mh p'); if (sub) sub.textContent = type === 'individual' ? 'The employee is notified instantly in their own portal.' : type === 'team' ? 'Every team member is notified instantly in their own portal.' : 'One shared project — each person gets their own deliverable and is notified in their own portal.'; }; });
        // ── Project: one row per person (own deliverable, type, due date, instructions, files) ──
        var rowsEl = function () { return ov.querySelector('#bw-drs') || document.createElement('div'); };
        var rowFiles = {}, rowSeq = 0;
        function pcount() { var n = rowsEl().querySelectorAll('.bw-dr').length, c = ov.querySelector('#bw-pcount'); if (c) { c.textContent = n + (n === 1 ? ' person' : ' people'); c.classList.toggle('ok', n > 0); } }
        function addRow() {
          var k = 'r' + (++rowSeq); rowFiles[k] = [];
          var d = document.createElement('div'); d.className = 'bw-dr'; d.dataset.k = k;
          d.innerHTML = '<div class="bw-dr-top"><button type="button" class="bw-dr-emp empty" data-pick-emp><span class="bw-ep-t"><b>Choose employee</b><small>Any department</small></span>▾</button>' +
            '<input class="bw-in" data-del maxlength="300" placeholder="Deliverable — e.g. Edit the introduction video"><button type="button" class="bw-dr-x" data-rm-row aria-label="Remove person">✕</button></div>' +
            '<div class="bw-dr-meta"><input class="bw-in" data-rtype maxlength="60" placeholder="Type — e.g. Video Editing, Report, Poster"><input class="bw-in" type="date" data-rdue value="' + esc((ov.querySelector('#bw-due') || {}).value || '') + '" min="' + today() + '"><button type="button" class="bw-dr-tg" data-more>Instructions &amp; files</button></div>' +
            '<div class="bw-dr-more" hidden><textarea class="bw-in" data-ins rows="2" placeholder="Instructions just for this person (optional)"></textarea><div class="bw-files" data-rfl></div><label class="bw-drop"><input type="file" multiple hidden data-rfile>' + IC_UP + ' Add files for this person</label></div>';
          rowsEl().appendChild(d); pcount();
          d.querySelector('[data-rm-row]').onclick = function () { delete rowFiles[k]; d.remove(); pcount(); };
          d.querySelector('[data-more]').onclick = function () { var m = d.querySelector('.bw-dr-more'); m.hidden = !m.hidden; this.classList.toggle('on', !m.hidden); };
          d.querySelector('[data-pick-emp]').onclick = function () { empPop(this, function (x) { d.dataset.emp = x.id; var b = d.querySelector('[data-pick-emp]'); b.classList.remove('empty'); b.innerHTML = ava(x.id, x.full_name, x.division) + '<span class="bw-ep-t"><b>' + esc(x.full_name) + '</b><small>' + esc([x.designation, DIV[x.division] || x.division].filter(Boolean).join(' · ')) + '</small></span>▾'; }); };
          var rf = d.querySelector('[data-rfile]'); rf.onchange = async function () { var sb = ov.querySelector('[data-save]'), lbl = sb && sb.textContent; if (sb) { sb.disabled = true; sb.textContent = 'Reading file…'; } var got = []; try { got = await grabFiles(rf, 50); } finally { if (sb) { sb.disabled = false; sb.textContent = lbl; } } (got).forEach(function (f) { if (rowFiles[k]) rowFiles[k].push(f); }); if (rowFiles[k]) paintRow(d, k); };
          return d;
        }
        function paintRow(d, k) { var box = d.querySelector('[data-rfl]'); box.innerHTML = rowFiles[k].map(function (f, i) { return '<div class="bw-file new">📎<span>' + esc(f.name) + '</span><a href="#" data-rrm="' + i + '">Remove</a></div>'; }).join('');
          box.querySelectorAll('[data-rrm]').forEach(function (a) { a.onclick = function (e) { e.preventDefault(); rowFiles[k].splice(+a.dataset.rrm, 1); paintRow(d, k); }; }); }
        var ab = ov.querySelector('#bw-addr'); if (ab) ab.onclick = function () { var d = addRow(); d.querySelector('[data-pick-emp]').click(); };
        // Employee picker popover: search name / role / department + department chips (no native select)
        function empPop(anchor, onPick) {
          var old = document.querySelector('.bw-ep'); if (old) old.remove();
          var pop = document.createElement('div'); pop.className = 'bw-ep bw';
          var deps0 = Object.keys(DIV).filter(function (d) { return activeTargets(d).length; });
          pop.innerHTML = '<div class="bw-pick-top"><input class="bw-in" type="search" placeholder="Search name, designation, department…" autocomplete="off" aria-label="Search employees"><div class="bw-dfil"><button type="button" data-df="" class="on">All</button>' + deps0.map(function (d) { return '<button type="button" data-df="' + d + '"><i style="background:' + (DIV_COLOR[d] || '#94a3b8') + '"></i>' + esc(DIV[d]) + '</button>'; }).join('') + '</div></div><div class="bw-ep-l" role="listbox"></div>';
          document.body.appendChild(pop);
          var r = anchor.getBoundingClientRect(), top = r.bottom + 6; if (top + 380 > innerHeight) top = Math.max(12, r.top - 386);
          pop.style.left = Math.max(12, Math.min(innerWidth - 352, r.left)) + 'px'; pop.style.top = top + 'px';
          var inp = pop.querySelector('input'), df = '';
          function paint() {
            var q = lc(inp.value), list = activeTargets(df).filter(function (x) { return !q || lc(x.full_name + ' ' + (x.designation || '') + ' ' + (DIV[x.division] || '') + ' ' + (x.department || '')).indexOf(q) > -1; });
            pop.querySelector('.bw-ep-l').innerHTML = list.length ? list.map(function (x) { var ok = !!x.portal_email; return '<button type="button" class="bw-ep-o" data-id="' + esc(x.id) + '"' + (ok ? '' : ' disabled') + '>' + ava(x.id, x.full_name, x.division) + '<span><b>' + esc(x.full_name) + '</b><small>' + esc([x.designation, DIV[x.division] || x.division].filter(Boolean).join(' · ')) + (ok ? '' : ' · no login') + '</small></span></button>'; }).join('') : '<div class="bw-pick-none">No employees match.</div>';
          }
          paint(); setTimeout(function () { inp.focus(); }, 20);
          inp.oninput = paint;
          pop.querySelectorAll('[data-df]').forEach(function (b) { b.onclick = function () { df = b.dataset.df; pop.querySelectorAll('[data-df]').forEach(function (x) { x.classList.toggle('on', x === b); }); paint(); }; });
          pop.addEventListener('click', function (e) { var o2 = e.target.closest('.bw-ep-o'); if (!o2 || o2.disabled) return; var x = empById(o2.dataset.id); if (x) onPick(x); close2(); });
          var close2 = function () { pop.remove(); document.removeEventListener('mousedown', out, true); document.removeEventListener('keydown', key2, true); };
          var out = function (e) { if (!pop.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) close2(); };
          var key2 = function (e) { if (e.key === 'Escape') { e.stopPropagation(); close2(); } };
          setTimeout(function () { document.addEventListener('mousedown', out, true); document.addEventListener('keydown', key2, true); }, 0);
        }
        var picked = function () { return Array.prototype.map.call(ov.querySelectorAll('#bw-pick input:checked'), function (c) { return c.value; }); };
        // Selected people as chips (✕ remove, ★ team lead) — no separate lead dropdown.
        var syncPick = function () {
          var ids = picked(), lead = ov.querySelector('#bw-lead'), chips = ov.querySelector('#bw-chips');
          if (lead && ids.indexOf(lead.value) === -1) lead.value = '';
          var cnt = ov.querySelector('#bw-tcount'); if (cnt) { cnt.textContent = ids.length ? ids.length + ' selected' + (ids.length < 2 ? ' · add 1 more' : '') : 'Choose at least 2'; cnt.classList.toggle('ok', ids.length >= 2); }
          if (chips) chips.innerHTML = ids.length ? ids.map(function (id) { var x = empById(id) || {}, isLead = lead && lead.value === id;
              return '<span class="bw-chip' + (isLead ? ' lead' : '') + '">' + ava(id, x.full_name, x.division) + esc(x.full_name || id) + (isLead ? '<em>Lead</em>' : '') +
                '<button type="button" data-lead="' + esc(id) + '" aria-label="' + (isLead ? 'Remove team lead' : 'Make ' + esc(x.full_name) + ' team lead') + '" title="' + (isLead ? 'Team lead' : 'Make team lead') + '">★</button><button type="button" data-unpick="' + esc(id) + '" aria-label="Remove ' + esc(x.full_name) + '">✕</button></span>'; }).join('')
            : '<span class="bw-chips-e">Pick people below — tap ★ on a person to make them team lead (optional).</span>';
          if (chips) {
            chips.querySelectorAll('[data-lead]').forEach(function (b) { b.onclick = function () { lead.value = lead.value === b.dataset.lead ? '' : b.dataset.lead; syncPick(); }; });
            chips.querySelectorAll('[data-unpick]').forEach(function (b) { b.onclick = function () { var c = ov.querySelector('#bw-pick input[value="' + b.dataset.unpick + '"]'); if (c) { c.checked = false; c.closest('.bw-pk').classList.remove('on'); } syncPick(); }; });
          }
        };
        ov.querySelectorAll('#bw-pick input').forEach(function (c) { c.onchange = function () { c.closest('.bw-pk').classList.toggle('on', c.checked); syncPick(); }; });
        var dfil = '', ts = ov.querySelector('#bw-tsearch');
        var filterPick = function () {
          var q = ts ? lc(ts.value) : '', shown = 0;
          ov.querySelectorAll('#bw-pick .bw-pk').forEach(function (l) { var hide = (!!q && l.dataset.name.indexOf(q) === -1) || (!!dfil && l.dataset.dep !== dfil); l.hidden = hide; if (!hide) shown++; });
          var none = ov.querySelector('.bw-pick-none'); if (none) none.hidden = shown > 0;
        };
        if (ts) ts.oninput = filterPick;
        ov.querySelectorAll('[data-dfil]').forEach(function (b) { b.onclick = function () { dfil = b.dataset.dfil; ov.querySelectorAll('[data-dfil]').forEach(function (x) { x.classList.toggle('on', x === b); }); filterPick(); }; });
        var fi = ov.querySelector('#bw-file');
        function paintFiles() {
          var box = ov.querySelector('#bw-flist'); box.querySelectorAll('.bw-file.new').forEach(function (x) { x.remove(); });
          box.insertAdjacentHTML('beforeend', files.map(function (f, i) { return '<div class="bw-file new">📎<span>' + esc(f.name) + '</span><a href="#" data-rm="' + i + '">Remove</a></div>'; }).join(''));
          box.querySelectorAll('[data-rm]').forEach(function (a) { a.onclick = function (e) { e.preventDefault(); files.splice(+a.dataset.rm, 1); paintFiles(); }; });
        }
        fi.onchange = async function () {
          // keep Assign disabled while the phone hands over the bytes, so a quick tap can't send the task without its files
          var sb = ov.querySelector('[data-save]'), lbl = sb.textContent; sb.disabled = true; sb.textContent = 'Reading file…';
          try { (await grabFiles(fi, 50)).forEach(function (f) { files.push(f); }); } finally { sb.disabled = false; sb.textContent = lbl; }
          paintFiles(); };
        ov.querySelector('[data-save]').onclick = async function () {
          var btn = this, title = ov.querySelector('#bw-title').value.trim(), due = ov.querySelector('#bw-due').value, ad = ov.querySelector('#bw-ad').value || today();
          var link = ov.querySelector('#bw-link').value.trim(), cat = ov.querySelector('#bw-cat').value.trim(), desc = ov.querySelector('#bw-desc').value.trim();
          if (!title) { toast('warning', 'Add a task title.'); ov.querySelector('#bw-title').focus(); return; }
          if (!t && o.server && (type === 'project' || type === 'individual' || (type === 'team' && S.me))) {
            var items = [], leadSel = '';
            if (type === 'team') {
              var tids = picked();
              if (tids.length < 2) { toast('warning', 'Choose at least 2 team members.'); return; }
              if (!due) { toast('warning', 'Set a due date.'); ov.querySelector('#bw-due').focus(); return; }
              leadSel = (ov.querySelector('#bw-lead') || {}).value || '';
              tids.forEach(function (id) { items.push({ employee_id: id, type: cat, due: due, instructions: '' }); });
            } else if (type === 'project') {
              var bad = '';
              rowsEl().querySelectorAll('.bw-dr').forEach(function (d) { if (bad) return;
                var x = empById(d.dataset.emp), del = d.querySelector('[data-del]').value.trim(), rdue = d.querySelector('[data-rdue]').value || due;
                if (!x) { bad = 'Choose the employee for every row.'; return; } if (!del) { bad = 'Add ' + x.full_name + '’s deliverable.'; return; } if (!rdue) { bad = 'Set a due date for ' + x.full_name + '.'; return; }
                items.push({ employee_id: x.id, deliverable: del, type: d.querySelector('[data-rtype]').value.trim(), due: rdue, instructions: d.querySelector('[data-ins]').value.trim(), _k: d.dataset.k }); });
              if (bad) { toast('warning', bad); return; }
              if (!items.length) { toast('warning', 'Add at least one person.'); return; }
            } else {
              var ie = empById(emp.value); if (!ie) { toast('warning', 'Choose the employee.'); emp.focus(); return; }
              if (!due) { toast('warning', 'Set a due date.'); ov.querySelector('#bw-due').focus(); return; }
              items.push({ employee_id: ie.id, type: cat, due: due, instructions: '' });
            }
            if (link && !/^https?:\/\//i.test(link)) { toast('warning', 'The link must start with https://'); return; }
            btn.disabled = true; btn.textContent = 'Uploading…';
            try {
              var sharedUp = files.length ? await uploadFiles(db, files, function (pc) { btn.textContent = 'Uploading shared files ' + pc + '%…'; }) : [];
              for (var ii = 0; ii < items.length; ii++) { var fk = items[ii]._k, ff = fk ? (rowFiles[fk] || []) : []; items[ii].files = ff.length ? await uploadFiles(db, ff, function (pc) { btn.textContent = 'Uploading files ' + pc + '%…'; }) : []; delete items[ii]._k; }
              btn.textContent = 'Assigning…';
              var res = await workApi('create', { title: title, brief: desc, priority: pri, assigned_date: ad, link: link || null, project: type === 'project', team: type === 'team', lead_id: leadSel || null, shared_files: sharedUp, items: items });
              toast('success', type === 'team' ? 'Team work assigned to ' + items.length + ' people — each of them has been notified.' : type === 'project' ? '“' + title + '” assigned to ' + res.assignments.length + (res.assignments.length === 1 ? ' person' : ' people') + ' — each has been notified.' : 'Work assigned to ' + res.assignments[0].employee + ' — they have been notified.');
              close(); load();
            } catch (err) { toast('error', err.message || String(err)); btn.disabled = false; btn.textContent = type === 'project' ? 'Assign project' : 'Assign work'; }
            return;
          }
          var teamIds = !t && type === 'team' ? picked() : null;
          var teamEmps = teamIds ? teamIds.map(empById).filter(Boolean) : null;
          var leadId = teamIds ? (ov.querySelector('#bw-lead') || {}).value || '' : '';
          if (teamEmps && teamEmps.length < 2) { toast('warning', 'Choose at least 2 team members.'); ov.querySelector('#bw-tsearch').focus(); return; }
          var e = t ? null : (teamEmps ? (empById(leadId) || teamEmps[0]) : empById(emp.value));
          if (!t && !e) { toast('warning', 'Choose the employee.'); emp.focus(); return; }
          if (!due) { toast('warning', 'Set a due date.'); ov.querySelector('#bw-due').focus(); return; }
          if (!t && !teamEmps && !S.cols && e.division !== 'production') { toast('warning', 'Run 20261010_work_assignments.sql in Supabase first — until then only Media work can be assigned.'); return; }
          if (link && !/^https?:\/\//i.test(link)) { toast('warning', 'The link must start with https://'); return; }
          btn.disabled = true; btn.textContent = files.length ? 'Uploading…' : 'Saving…';
          var refStr = t ? (t.reference_file || '') : '';
          if (files.length) { try { var up = await uploadFiles(db, files, function (p) { btn.textContent = 'Uploading ' + p + '%…'; });
            refStr = [refStr].concat(up.map(function (u) { return u.name + '|' + u.url; })).filter(Boolean).join(';;'); }
            catch (err) { toast('error', 'File upload failed: ' + (err.message || err)); btn.disabled = false; btn.textContent = t ? 'Save changes' : 'Assign work'; return; } }
          var r;
          if (t) {
            var patch = { topic: title, type: cat || t.type || 'Task', priority: pri, assigned_date: ad, date: due, description: desc, reference_file: refStr, reference_link: link || null };
            var changed = Object.keys(patch).filter(function (k) { return String(patch[k] == null ? '' : patch[k]) !== String(t[k] == null ? '' : t[k]); });
            if (!changed.length) { close(); return; }
            patch.history = histAdd(t, actor, 'edited', { fields: changed.map(function (k) { return { topic: 'title', type: 'category', date: 'due date', assigned_date: 'assigned date', reference_file: 'files', reference_link: 'link' }[k] || k; }) });
            r = await saveRow(db, t.id, patch);
          } else {
            var media = !teamEmps && e.division === 'production', newId = Date.now();
            var row = {
              id: newId, topic: title, type: cat || (media ? 'Video Editing' : 'Task'), description: desc,
              assigned_to: e.full_name, employee_email: lc(e.portal_email), employee_id: e.id, department: e.division || 'other',
              scope: media ? 'media' : 'org', assigned_date: ad, date: due, status: 'Pending', explanation: 'None', asset_link: '',
              reference_file: refStr, reference_link: link || null, assigned_by: actor, created_by: actor, priority: pri, assign_approved: true, progress: 0,
              history: [{ at: new Date().toISOString(), by: actor, action: 'created', to: teamEmps ? teamEmps.map(function (x) { return x.full_name; }).join(', ') : e.full_name, team: teamEmps ? true : undefined }]
            };
            // Team: ONE shared task (team tasks stay out of the Media pipeline screens) + one member row each.
            if (teamEmps) Object.assign(row, { assignment_type: 'team', team_lead_id: leadId || null, scope: 'org' });
            r = await saveRow(db, null, row);
            if (!r.error && teamEmps) {
              var mr = await db.from('assignment_members').insert(teamEmps.map(function (x) { return { assignment_id: newId, employee_id: x.id, employee_email: lc(x.portal_email), employee_name: x.full_name, department: x.division || 'other', member_role: String(x.id) === String(leadId) ? 'lead' : 'member', added_by: actor }; }));
              if (mr.error) r = mr;
            }
          }
          if (r.error) { toast('error', 'Could not save: ' + r.error.message); btn.disabled = false; btn.textContent = t ? 'Save changes' : 'Assign work'; return; }
          if (!t) notifyNew(db, teamEmps ? teamEmps.map(function (x) { return { id: newId, topic: title, date: due, employee_email: x.portal_email, employee_id: x.id, member: true }; }) : [{ id: newId, topic: title, date: due, employee_email: e.portal_email, employee_id: e.id }], actor);
          toast('success', t ? 'Task updated.' : teamEmps ? 'Team work assigned to ' + teamEmps.length + ' people — each of them has been notified.' : 'Work assigned to ' + e.full_name + ' — they have been notified.');
          close(); load();
        };
      });
    }
    function reassign(ids, fromEmp) {
      var tasks = ids.map(rowById).filter(Boolean); if (!tasks.length) return;
      var dep0 = fromEmp ? fromEmp.division : (tasks[0].department || '');
      var depOpts = Object.keys(DIV).filter(canAssignTo);
      modal('<div class="bw-mh"><div><h3>Reassign ' + (tasks.length === 1 ? 'task' : tasks.length + ' tasks') + '</h3><p>' + esc(tasks.length === 1 ? tasks[0].topic : 'All active tasks of ' + (fromEmp ? fromEmp.full_name : 'this employee')) + '</p></div><button class="bw-x" data-bw-close aria-label="Close">✕</button></div>' +
        '<div class="bw-mb"><div class="bw-g2"><div class="bw-f"><label class="bw-l" for="bw-rdep">Department</label><select id="bw-rdep">' + (depOpts.length > 1 ? '<option value="">All departments</option>' : '') + depOpts.map(function (d) { return '<option value="' + d + '"' + (dep0 === d ? ' selected' : '') + '>' + esc(DIV[d]) + '</option>'; }).join('') + '</select></div>' +
        '<div class="bw-f"><label class="bw-l" for="bw-remp">New employee <b>*</b></label><select id="bw-remp">' + empOptions(dep0, '') + '</select></div></div>' +
        '<div class="bw-f"><label class="bw-l" for="bw-rn">Reason <em>optional</em></label><input id="bw-rn" placeholder="e.g. On leave this week"></div>' +
        '<div class="bw-note">The new employee is notified and starts from Pending. The previous assignee no longer sees it as active. History is kept.</div></div>' +
        '<div class="bw-mf"><button class="bw-btn ghost" data-bw-close>Cancel</button><button class="bw-btn pri" data-go>Reassign</button></div>', function (ov, close) {
        var dep = ov.querySelector('#bw-rdep'), emp = ov.querySelector('#bw-remp');
        dep.onchange = function () { emp.innerHTML = empOptions(dep.value, emp.value); };
        ov.querySelector('[data-go]').onclick = async function () {
          var e = empById(emp.value); if (!e) { toast('warning', 'Choose the new employee.'); return; }
          if (!S.cols && e.division !== 'production') { toast('warning', 'Run 20261010_work_assignments.sql in Supabase first — until then only Media work can be reassigned.'); return; }
          var note = ov.querySelector('#bw-rn').value.trim(), btn = this; btn.disabled = true;
          for (var t of tasks) {
            if (lc(t.employee_email) === lc(e.portal_email)) continue;
            var media = e.division === 'production';
            var r = await saveRow(db, t.id, { assigned_to: e.full_name, employee_email: lc(e.portal_email), employee_id: e.id, department: e.division || 'other', scope: media ? 'media' : 'org',
              status: 'Pending', progress: 0, started_at: null, history: histAdd(t, actor, 'reassigned', { from: t.assigned_to, to: e.full_name, note: note || undefined }) });
            if (r.error) { toast('error', 'Could not reassign: ' + r.error.message); btn.disabled = false; return; }
          }
          toast('success', (tasks.length === 1 ? 'Task' : tasks.length + ' tasks') + ' reassigned to ' + e.full_name + '.');
          close(); load();
        };
      });
    }
    el.innerHTML = '<div class="bw-empty">Loading work assignments…</div>';
    loadEmps().then(load).then(render);
    // Which departments this person may assign to (server). Retried when Assign is opened if it
    // failed (e.g. the sign-in token wasn't ready yet) — never stuck on the page's own department.
    function loadScope(loud) {
      S.scopeP = workApi('scope').then(function (j) { S.assign = j.assign_departments === '*' ? null : (j.assign_departments || []); S.scopeErr = null; S.scopeReady = true; render(); },
        function (e) { S.scopeReady = true; S.scopeErr = (e && e.message) || String(e);
          if (loud) toast('warning', 'Only your own department is available: ' + S.scopeErr + ' Sign out and sign in again on the main login page to assign to other departments.'); });
      return S.scopeP;
    }
    if (o.server) loadScope(false);
    liveTeamBlocks();
    if (window.BELive) BELive.on('bework-mgr' + (deps ? '-' + deps.join('_') : ''), ['assignments', 'hr_employees', 'assignment_members'], function (evs, info) {
      if (info.resync || (evs || []).some(function (e) { return e.table === 'hr_employees'; })) loadEmps().then(load); else load();
    }, { debounce: 400 });
    var api = { reload: load, assign: function () { openForm(null); },
      // Deep link (Notification Center → "Review Work"): open the exact record in this board.
      open: async function (id) { if (!rowById(id)) await load(); if (rowById(id)) view(id); return !!rowById(id); } };
    BOARDS.push(api);
    return api;
  }

  var BOARDS = [];
  window.BEWork = { mountMyTasks: mountMyTasks, mountManager: mountManager, DIV: DIV, isOpen: isOpen, isOverdue: isOverdue,
    briefQuery: briefQuery, sendBackToAssigner: sendBackToAssigner, markBriefCorrected: markBriefCorrected };
  // Pages with a board but no My Tasks list (e.g. the Media Head's "Work for other departments"):
  // a work:<id> notification opens the task in the board. mountMyTasks replaces this.
  window.BEWork.openTask = async function (id) {
    for (var bi = 0; bi < BOARDS.length; bi++) { try { if (await BOARDS[bi].open(id)) return; } catch (_) {} }
    if (typeof window.switchTab === 'function') { try { window.switchTab('pipeline'); } catch (_) {} }
  };
})();
