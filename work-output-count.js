/**
 * Work output count — ONE rule for "how much work was delivered" in Media reports.
 *
 * An assigned work item can carry many outputs (one "Poster design" task → 10 posters) and can
 * be delivered several times (each rework round is another delivery). Reports used to count
 * only the assignment. This counts what was actually delivered:
 *
 *   outputs of one delivery = the count the employee entered (output_count), else the number of
 *                             files in it (a Drive folder entry itself is not a file), else 1
 *                             when it has only a link / folder.
 *   deliveries              = every earlier delivery kept in history (sent back for rework /
 *                             rejected — the history keeps that delivery) + the current one.
 *   rework rounds           = how many times the work was sent back for rework.
 *   total outputs           = outputs of all deliveries (rework rounds included).
 *
 *   WorkOutputCount.ofDelivery(assetLink, declared)   → number
 *   WorkOutputCount.ofTask(assignmentRow)             → { outputs, deliveries, reworkRounds, current }
 * Namespace: window.WorkOutputCount. Read-only; never writes.
 */
(function () {
  'use strict';
  if (window.WorkOutputCount) return;

  function entries(s) {
    if (!s) return [];
    var raw = String(s).indexOf(';;') > -1 ? String(s).split(';;') : String(s).split(',');
    return raw.map(function (p) {
      p = (p || '').trim(); if (!p) return null;
      var i = p.indexOf('|'), name = i > -1 ? p.slice(0, i).trim() : '', url = i > -1 ? p.slice(i + 1).trim() : p;
      if (!/^https?:\/\//i.test(url)) return null;
      return { folder: name === '__folder__' || /\/folders\//i.test(url) };
    }).filter(Boolean);
  }
  function ofDelivery(assetLink, declared) {
    var d = Number(declared);
    if (d > 0) return Math.floor(d);
    var e = entries(assetLink);
    if (!e.length) return 0;
    var files = e.filter(function (x) { return !x.folder; }).length;
    return files || 1;
  }
  function ofTask(a) {
    a = a || {};
    var h = Array.isArray(a.history) ? a.history : [];
    var prev = h.filter(function (x) { return x && (x.action === 'rework' || x.action === 'rejected') && x.output && x.output.asset_link; });
    var rounds = h.filter(function (x) { return x && x.action === 'rework'; }).length;
    if (!rounds && a.rework_reason && String(a.rework_reason).trim()) rounds = 1;   // before the history column existed
    var delivered = a.status === 'Completed' || a.manager_approved;
    var current = delivered ? ofDelivery(a.asset_link, a.output_count) : 0;
    var outputs = current + prev.reduce(function (n, x) { return n + ofDelivery(x.output.asset_link, x.output.output_count); }, 0);
    return { outputs: outputs, deliveries: prev.length + (current ? 1 : 0), reworkRounds: rounds, current: current };
  }
  window.WorkOutputCount = { ofDelivery: ofDelivery, ofTask: ofTask };
})();
