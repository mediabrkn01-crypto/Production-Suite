/* ════════════════════════════════════════════════════════════════════════════
   BEDuration — shared helpers for verified Live Class duration (Academic ERP).

   Used by the Live Classes modal (academic-meet.js: per-class Download Report) and the
   Live Class Duration Report (academics.html → Reports). Read-only: the numbers come from
   academic_live_classes, written by the academic-meet edge function from Google Meet
   participant sessions (migration 20261126_live_class_duration.sql). Nothing here estimates a
   duration from the schedule — a class without verified Meet data is labelled, never 0 min.

   BEDuration.status(row, ended)      → { key, label, tone }
   BEDuration.hm(min) / dec(min)      → "0h 55m" / 0.92
   BEDuration.download(fmt, name, title, sheets)   fmt = 'csv' | 'xlsx' | 'pdf'
        sheets = [{ name, columns: [..], rows: [[..]] , note? }]
   ════════════════════════════════════════════════════════════════════════════ */
(function () {
  if (window.BEDuration) return;

  var STATUS = {
    verified:    { label: 'Verified', tone: 'ok' },
    short:       { label: 'Short Duration', tone: 'bad' },
    live:        { label: 'Live – Duration Updating', tone: 'live' },
    processing:  { label: 'Processing Duration', tone: 'wait' },
    pending:     { label: 'Processing Duration', tone: 'wait' },
    unavailable: { label: 'Data Unavailable', tone: 'muted' },
    sync_failed: { label: 'Sync Failed', tone: 'bad2' },
    excused:     { label: 'Authorised Shorter Session', tone: 'muted' },
    cancelled:   { label: 'Cancelled', tone: 'muted' },
    no_meet:     { label: 'No Google Meet', tone: 'muted' },
    scheduled:   { label: 'Scheduled', tone: 'muted' }
  };

  /** Duration state of one academic_live_classes row. `ended` = the scheduled end has passed. */
  function status(row, ended) {
    var k;
    if (!row) k = 'no_meet';
    else if (row.class_status === 'cancelled') k = 'cancelled';
    else if (row.duration_status && STATUS[row.duration_status]) k = row.duration_status;
    else if (!row.google_meet_url) k = 'no_meet';
    else if (!ended) k = row.live_status === 'live' ? 'live' : 'scheduled';
    else k = 'processing';
    return { key: k, label: STATUS[k].label, tone: STATUS[k].tone };
  }
  /** Statuses whose minutes are VERIFIED Google Meet data (count toward connected totals). */
  function verifiedData(k) { return k === 'verified' || k === 'short' || k === 'excused'; }

  function hm(min) {
    if (min == null || isNaN(min)) return '—';
    var m = Math.round(min), sign = m < 0 ? '-' : ''; m = Math.abs(m);
    return sign + Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm';
  }
  function dec(min) { return min == null || isNaN(min) ? '' : Math.round((min / 60) * 100) / 100; }
  function secMin(s) { return s == null ? null : Math.round(s / 60); }
  function diff(n) { return n == null ? '—' : (n > 0 ? '+' : '') + n + 'm'; }

  // ── exports ──
  var XLSX_URL = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
  var xlsxP = null;
  function loadXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (xlsxP) return xlsxP;
    xlsxP = new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = XLSX_URL; s.async = true;
      s.onload = function () { window.XLSX ? res(window.XLSX) : rej(new Error('Excel library did not load.')); };
      s.onerror = function () { xlsxP = null; rej(new Error('Excel library did not load — check your connection and try again.')); };
      document.head.appendChild(s);
    });
    return xlsxP;
  }
  function save(blob, filename) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  function csvCell(v) {
    var s = v == null ? '' : String(v);
    if (/^[=+\-@]/.test(s) && isNaN(Number(s))) s = "'" + s;          // no spreadsheet formula injection
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function safeName(s) { return String(s || 'report').replace(/[^\w\- ]+/g, '').replace(/\s+/g, '_').slice(0, 80); }

  async function download(fmt, name, title, sheets) {
    sheets = (sheets || []).filter(function (s) { return s && s.columns; });
    var base = safeName(name);
    if (fmt === 'csv') {
      var out = [];
      sheets.forEach(function (s, i) {
        if (sheets.length > 1) { if (i) out.push(''); out.push(csvCell(s.name)); }
        out.push(s.columns.map(csvCell).join(','));
        s.rows.forEach(function (r) { out.push(r.map(csvCell).join(',')); });
        if (s.note) out.push(csvCell(s.note));
      });
      save(new Blob(['﻿' + out.join('\r\n')], { type: 'text/csv;charset=utf-8' }), base + '.csv');
      return;
    }
    if (fmt === 'xlsx') {
      var X = await loadXlsx(), wb = X.utils.book_new();
      sheets.forEach(function (s) {
        var aoa = [s.columns].concat(s.rows); if (s.note) aoa.push([], [s.note]);
        var ws = X.utils.aoa_to_sheet(aoa);
        ws['!cols'] = s.columns.map(function (c, j) { var w = String(c).length; s.rows.forEach(function (r) { w = Math.max(w, String(r[j] == null ? '' : r[j]).length); }); return { wch: Math.min(48, w + 2) }; });
        X.utils.book_append_sheet(wb, ws, String(s.name || 'Sheet').replace(/[\\\/?*\[\]:]/g, '').slice(0, 31));
      });
      X.writeFile(wb, base + '.xlsx');
      return;
    }
    if (fmt === 'pdf') {
      if (!window.jspdf || !window.jspdf.jsPDF) throw new Error('PDF library did not load — check your connection and try again.');
      var doc = new window.jspdf.jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
      if (typeof doc.autoTable !== 'function') throw new Error('PDF table library did not load.');
      var y = 40;
      doc.setFontSize(15); doc.setTextColor(20); doc.text(String(title || name), 40, y);
      doc.setFontSize(8.5); doc.setTextColor(110);
      doc.text('Broken English · Academic · generated ' + new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST · Connected time = Google Meet presence, not teaching/speaking time.', 40, y + 14);
      y += 30;
      sheets.forEach(function (s, i) {
        if (i && y > 470) { doc.addPage(); y = 40; }
        if (sheets.length > 1 || s.name) { doc.setFontSize(11); doc.setTextColor(30); doc.text(String(s.name), 40, y + 8); y += 14; }
        doc.autoTable({ head: [s.columns], body: s.rows.map(function (r) { return r.map(function (c) { return c == null ? '' : String(c); }); }), startY: y,
          styles: { fontSize: 7.5, cellPadding: 3 }, headStyles: { fillColor: [255, 107, 6], textColor: 255 }, margin: { left: 40, right: 40 } });
        y = doc.lastAutoTable.finalY + 12;
        if (s.note) { doc.setFontSize(8); doc.setTextColor(110); doc.text(doc.splitTextToSize(String(s.note), 760), 40, y); y += 18; }
        y += 8;
      });
      doc.save(base + '.pdf');
      return;
    }
    throw new Error('Unknown format');
  }

  window.BEDuration = { STATUS: STATUS, status: status, verifiedData: verifiedData, hm: hm, dec: dec, secMin: secMin, diff: diff, download: download, loadXlsx: loadXlsx, csvCell: csvCell };
})();
