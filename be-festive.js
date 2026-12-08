/* ════════════════════════════════════════════════════════════════════════════
   BEFestive — the WHOLE ERP in a festive mood (Christmas / New Year).

   Built on the ERP's own theme tokens (be-theme.css): a festive skin is a third palette on the
   same --sf / --tx / --ink / --be-* tokens, so every page, panel and modal changes together —
   not a decoration on top. Three layers:

   1. PALETTE   html[data-festive] redefines the surface / text / accent tokens.
                Christmas (dark)  "Santa velvet": deep reds, snow-white text, red + gold accent
                Christmas (light) "Snow": white page, red sidebar, red accents
                New Year          "Midnight gold": midnight blue + champagne gold
   2. RECOLOR   every colour the token system can't reach (orange brand colours and the dark
                neutrals written straight into page CSS or inline styles) is remapped while the
                page runs: stylesheet rules (CSSOM) once, then new inline styles as they appear.
                A reload without the skin restores everything.
   3. DETAILS   typefaces (festive display serif for headings, script greeting), Santa buttons
                (red coat + white fur hem), snow ridge on cards, gold accent on the active
                sidebar item, candy-cane progress bars + scrollbars, Santa hat on the profile
                picture, snowfall / fireworks behind the content.

   PREVIEW ONLY for now: ?festive=christmas | ?festive=newyear (kept for the tab; ?festive=off
   or the "Exit preview" button clears it). Nothing changes for anyone else.
   Honours prefers-reduced-motion (no motion) and pauses when the tab is hidden.
   Namespace: window.BEFestive { mode, set(mode|null) }
   ════════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.BEFestive) return;
  var KEY = 'be_festive_preview', OKEY = 'be_festive_org';
  var SB = 'https://fevqnpllmarhoqdzpatq.supabase.co';
  var ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZldnFucGxsbWFyaG9xZHpwYXRxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE1OTI1MjgsImV4cCI6MjA5NzE2ODUyOH0.23qi1hDcOA19W2psdIiP2ucypkymG7BZzcTrt2Q2ZSA';
  var root = document.documentElement, active = null, pendReload = false;
  // snow-cap artwork lives next to this script (assets/festive/*.webp) — resolve from our own URL
  var SNOW = (function () {
    try { return new URL('assets/festive/', (document.currentScript && document.currentScript.src) || location.href).href; }
    catch (e) { return 'assets/festive/'; }
  })();
  function snow(n) { return 'url("' + SNOW + 'snow-cap-' + n + '.webp")'; }
  function art(n) { return 'url("' + SNOW + n + '.webp")'; }
  // Admin preview (this tab only): ?festive=christmas | newyear | off
  var PREVIEW = null;
  try {
    var q = new URLSearchParams(location.search).get('festive');
    if (q === 'off') sessionStorage.removeItem(KEY);
    else if (q === 'christmas' || q === 'newyear') sessionStorage.setItem(KEY, q);
    PREVIEW = sessionStorage.getItem(KEY);
  } catch (_) { PREVIEW = null; }
  // ERP calendar day (IST) → which look "auto" means today
  function istDay() { try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()); } catch (_) { return new Date().toISOString().slice(0, 10); } }
  function effective(m) {
    if (m === 'christmas' || m === 'newyear') return m;
    if (m !== 'auto') return null;
    var md = istDay().slice(5);
    if (md >= '12-31' || md <= '01-01') return 'newyear';
    if (md >= '12-20' && md <= '12-30') return 'christmas';
    return null;
  }
  var orgMode = 'off';
  try { orgMode = (JSON.parse(localStorage.getItem(OKEY) || '{}').mode) || 'off'; } catch (_) {}
  window.BEFestive = {
    mode: null, preview: !!PREVIEW, effective: effective,
    set: function (m) { try { if (m) sessionStorage.setItem(KEY, m); else sessionStorage.removeItem(KEY); } catch (_) {} location.reload(); },
    mountAdmin: mountAdmin
  };

  // ORG-WIDE: the admin's setting applies to EVERY user on every portal (no personal opt-out).
  // Cached for an instant first paint; refreshed from the server, live (realtime) + every 5 min.
  var want = PREVIEW || effective(orgMode);
  if (want) apply(want);
  function refresh() {
    fetch(SB + '/rest/v1/erp_festive_settings?id=eq.1&select=mode,updated_by,updated_at', { headers: { apikey: ANON, Authorization: 'Bearer ' + ANON } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (rows) {
        if (!rows) return;
        var m = (rows[0] && rows[0].mode) || 'off';
        try { localStorage.setItem(OKEY, JSON.stringify({ mode: m, at: Date.now() })); } catch (_) {}
        orgMode = m; if (window.BEFestive._onOrg) window.BEFestive._onOrg(rows[0] || { mode: m });
        if (PREVIEW) return;
        var w = effective(m);
        if (w === active) return;
        if (w && !active) apply(w);                       // switched ON → applies now
        else if (document.hidden) location.reload();      // switched OFF / changed → clean page
        else pendReload = true;                           // …next time the tab is shown
      }).catch(function () {});
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && pendReload) location.reload(); });
  refresh(); setInterval(refresh, 300000);
  (function hookLive(n) { if (window.BELive && BELive.on) { BELive.on('be-festive', ['erp_festive_settings'], refresh, { debounce: 400 }); return; } if (n < 20) setTimeout(function () { hookLive(n + 1); }, 1000); })(0);

  function apply(mode) {
    var XMAS = mode === 'christmas';
    root.setAttribute('data-festive', mode);
    // one fixed theme while festive (the user's own choice stays saved and returns afterwards)
    var LOCK = XMAS ? 'light' : 'dark';
    root.setAttribute('data-theme', LOCK);
    new MutationObserver(function () { if (root.getAttribute('data-theme') !== LOCK) root.setAttribute('data-theme', LOCK); })
      .observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    window.BEFestive.mode = mode; active = mode;

    function rgbOf(h) { h = h.replace('#', ''); return parseInt(h.slice(0, 2), 16) + ',' + parseInt(h.slice(2, 4), 16) + ',' + parseInt(h.slice(4, 6), 16); }
    function hexA(h, a) { return 'rgba(' + rgbOf(h) + ',' + a + ')'; }

    // ── fonts ───────────────────────────────────────────────────────────────────────
    (function () {
      var l = document.createElement('link'); l.rel = 'stylesheet';
      l.href = XMAS ? 'https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,600;0,700;0,800;1,700&family=Berkshire+Swash&display=swap'
                    : 'https://fonts.googleapis.com/css2?family=Cinzel:wght@500;600;700&family=Cormorant+Garamond:ital,wght@1,600&display=swap';
      (document.head || root).appendChild(l);
    })();

    // ── 1. palette (tokens) + 3. details ─────────────────────────────────────────────
    var C = XMAS
      ? { red: '#e0152a', red2: '#b30d1e', red3: '#7d0a16', gold: '#f2c14e', accText: '#ff6b78', glow: 'rgba(224,21,42,.42)',
          disp: '"Playfair Display", Georgia, serif', script: '"Berkshire Swash", "Playfair Display", serif' }
      : { red: '#d4a843', red2: '#b8892a', red3: '#6b4e12', gold: '#f5d27a', accText: '#f5d27a', glow: 'rgba(245,210,122,.38)',
          disp: '"Cinzel", Georgia, serif', script: '"Cormorant Garamond", Georgia, serif' };

    var DARK = XMAS
      ? '--sf-0:#140304;--sf-0-rgb:20,3,4;--sf-1:#1f0507;--sf-1-rgb:31,5,7;--sf-2:#2a070b;--sf-2-rgb:42,7,11;--sf-3:#360a10;--sf-3-rgb:54,10,16;--sf-4:#461019;--sf-4-rgb:70,16,25;' +
        '--tx-0:#ffffff;--tx-1:#fff6f0;--tx-2:#f7e3dc;--tx-3:#e9c9c2;--tx-4:#d6aaa3;--tx-5:#c4958e;--tx-6:#b0817b;--tx-7:#9c706a;' +
        '--be-bg:#140304;--be-bg-2:#1f0507;--be-nav:rgba(31,5,7,.92);--be-surface:#2a070b;--be-surface-2:#360a10;--be-elevated:#2f080d;--be-heading:#ffffff;--be-text:#fff6f0;--be-text-2:#e9c9c2;--be-muted:#b0817b;--be-faint:#8a5a55;--be-border:rgba(255,235,230,.10);--be-border-strong:rgba(255,235,230,.2);--be-divider:rgba(255,235,230,.07);--be-hover:rgba(255,235,230,.06);'
      : '--sf-0:#05070f;--sf-0-rgb:5,7,15;--sf-1:#090c1a;--sf-1-rgb:9,12,26;--sf-2:#0e1226;--sf-2-rgb:14,18,38;--sf-3:#141a33;--sf-3-rgb:20,26,51;--sf-4:#1c2342;--sf-4-rgb:28,35,66;' +
        '--tx-0:#fffaf0;--tx-1:#fbf3df;--tx-2:#eee2c4;--tx-3:#d9c9a3;--tx-4:#bfae86;--tx-5:#a8976f;--tx-6:#93835d;--tx-7:#7f714f;' +
        '--be-bg:#05070f;--be-bg-2:#090c1a;--be-nav:rgba(9,12,26,.92);--be-surface:#0e1226;--be-surface-2:#141a33;--be-elevated:#11162d;--be-heading:#fffaf0;--be-text:#fbf3df;--be-text-2:#d9c9a3;--be-muted:#93835d;--be-faint:#6b5f44;--be-border:rgba(245,210,122,.12);--be-border-strong:rgba(245,210,122,.24);--be-divider:rgba(245,210,122,.08);--be-hover:rgba(245,210,122,.06);';
    var LIGHT = XMAS
      ? '--sf-0:#fbf2ef;--sf-0-rgb:251,242,239;--sf-1:#fff8f6;--sf-1-rgb:255,248,246;--sf-2:#ffffff;--sf-2-rgb:255,255,255;--sf-3:#fdf0ed;--sf-3-rgb:253,240,237;--sf-4:#f8e1dc;--sf-4-rgb:248,225,220;' +
        '--tx-0:#3a0509;--tx-1:#4a0a10;--tx-2:#5c1219;--tx-3:#6e1d24;--tx-4:#7a2a30;--tx-5:#84363b;--tx-6:#8d4146;--tx-7:#954b50;--ink:110,10,20;'
      : '--sf-0:#f6f1e4;--sf-0-rgb:246,241,228;--sf-1:#fbf7ec;--sf-1-rgb:251,247,236;--sf-2:#fffdf6;--sf-2-rgb:255,253,246;--sf-3:#f4eddb;--sf-3-rgb:244,237,219;--sf-4:#eadfc4;--sf-4-rgb:234,223,196;' +
        '--tx-0:#14122a;--tx-1:#1c1934;--tx-2:#2c2847;--tx-3:#3d3858;--tx-4:#4a4565;--tx-5:#555070;--tx-6:#5e5979;--tx-7:#666180;--ink:40,30,70;';
    var ACC = '--brand-1:' + C.red + ';--brand-2:' + C.red2 + ';--brand-3:' + C.red3 + ';--gk:linear-gradient(135deg,' + C.red + ',' + C.red2 + ' 60%,' + C.red3 + ');' +
      '--be-accent:' + C.red + ';--be-accent-2:' + C.red2 + ';--be-accent-text:' + C.accText + ';--be-selected:' + hexA(C.red, .16) + ';--be-focus:' + hexA(C.red, .55) + ';' +
      '--fg-orange:' + C.accText + ';--fg-orange-rgb:' + rgbOf(C.accText) + ';--fg-amber:' + C.gold + ';--fg-yellow:' + C.gold + ';';

    var HAT = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 68 44"><defs><linearGradient id="r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff3346"/><stop offset="1" stop-color="#b30d1e"/></linearGradient><radialGradient id="w" cx=".45" cy=".4" r=".7"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#e9e4e0"/></radialGradient></defs>' +
      '<path d="M8 32 C14 10 34 2 50 8 C58 11 62 20 60 27 C56 20 48 17 42 21 C46 25 48 30 46 34 Z" fill="url(#r)"/><rect x="2" y="29" width="50" height="12" rx="6" fill="url(#w)"/><circle cx="60" cy="29" r="7" fill="url(#w)"/></svg>';
    var CARDS = '.glass-card,.bes-panel,.bw-card,.pm-card,.mwr-card,.am-card,.acad-stat-card';
    var css = [
      'html[data-festive]:not([data-theme="light"]){' + DARK + ACC + '}',
      'html[data-festive][data-theme="light"]{' + LIGHT + ACC + '}',
      // page colour lives on <html>, <body> is see-through, the ambience canvas sits between them
      'html[data-festive]{background:var(--sf-0)!important}html[data-festive] body{background:transparent!important}',
      // typefaces — display serif for titles, script for the greeting; body font unchanged (legibility)
      'html[data-festive] :is(h1,h2,.dm-head-t h3,.bw-mh h3,.amh h3,.mwr-rh h2){font-family:' + C.disp + '!important;letter-spacing:.01em}',
      'html[data-festive] h1{font-weight:800!important}',
      'html[data-festive] .bef-greet{font-family:' + C.script + '!important;font-size:1.3em!important;color:' + (XMAS ? '#ff5566' : C.gold) + '!important;letter-spacing:.02em;text-transform:none!important}',
      // sidebar — Christmas: clean white, red only on the active item (like the snow-capped buttons).
      // New Year: midnight velvet + gold-edged active item.
      XMAS
        ? 'html[data-festive] :is(#be-sidebar,aside#mobile-sidebar){background:#fff!important;border-right:1px solid rgba(224,21,42,.10)!important;box-shadow:4px 0 24px rgba(120,10,20,.05)}' +
          'html[data-festive] :is(#be-sidebar,aside#mobile-sidebar) .sidebar-link:not(.active):hover{background:rgba(224,21,42,.06)!important;color:' + C.red + '!important}' +
          'html[data-festive] .sidebar-link.active{position:relative;overflow:visible!important;background:linear-gradient(180deg,#ff2d40,' + C.red + ' 45%,' + C.red2 + ')!important;color:#fff!important;box-shadow:0 6px 16px ' + C.glow + ',inset 0 -2px 0 rgba(255,255,255,.9)!important;border-radius:10px!important}' +
          'html[data-festive] .sidebar-link.active *{color:#fff!important}' +
          'html[data-festive] .sidebar-link.active::after{content:"";position:absolute;left:-3px;right:-3px;top:-8px;height:17px;pointer-events:none;z-index:2;background:' + snow('c') + ' no-repeat center top/100% 100%;filter:drop-shadow(0 1px 1px rgba(0,0,0,.18))}' +
          // snowy fir at the foot of the sidebar (sits behind the links, only shows in the free space)
          'html[data-festive] aside#be-sidebar#be-sidebar{background:' + art('tree') + ' no-repeat center bottom 6px/auto 132px,#fff!important}'
        : 'html[data-festive] :is(#be-sidebar,aside#mobile-sidebar){background:linear-gradient(180deg,#121838,#0b0f24 45%,#070a18)!important;border-right:1px solid ' + hexA(C.gold, .18) + '!important}' +
          'html[data-festive] .sidebar-link.active{background:linear-gradient(90deg,' + hexA(C.gold, .28) + ',' + hexA(C.gold, .08) + ')!important;color:#fff!important;box-shadow:inset 3px 0 0 ' + C.gold + ',0 6px 18px ' + C.glow + '!important;border-radius:10px!important}',
      // Christmas (light): every card must read as its own box — nested panels (batch cards, coach
      // cards, KPI tiles…) were white-on-white with a hairline. Outer sections get a faint warm
      // wash, inner cards stay white with a red-tinted edge + soft lift.
      XMAS ? 'html[data-festive][data-theme="light"]{--lg-border:rgba(150,20,35,.11);--lg-border-strong:rgba(150,20,35,.22);--lg-nested:#ffffff}' +
             'html[data-festive][data-theme="light"] :is(.section,.acadx-section){background:linear-gradient(180deg,rgba(255,249,247,.92),rgba(255,244,241,.88))!important}' +
             'html[data-festive][data-theme="light"] :is(.section,.acadx-section,.card,.hcard,.glass-card,.lg-panel) :is(.card,.hcard,.acadx-card,.glass-card,.stat-card,.stat-card-new,.tcard,.mcard,.avx-card,.avx-add,.avx-kpi,.bw-card,.pm-card,.am-card,.lb-card,.lr-card,.sd-card,.wa-card,.rpx-card,.dgx-card),' +
             'html[data-festive][data-theme="light"] .lg-nested{background:#fff!important;border:1px solid rgba(150,20,35,.12)!important;box-shadow:0 1px 2px rgba(120,10,20,.05),0 6px 18px rgba(120,10,20,.07)!important}' +
             'html[data-festive][data-theme="light"] :is(.section,.acadx-section) :is(.card,.avx-card,.tcard):hover{border-color:rgba(224,21,42,.28)!important;box-shadow:0 2px 4px rgba(120,10,20,.06),0 10px 26px rgba(120,10,20,.10)!important}'
           : '',
      // one look while festive: Christmas is light, New Year is dark — the light/dark switch is hidden
      'html[data-festive] :is(.be-tt,[data-be-theme-toggle]),html[data-festive] .bbs-seg:has([data-theme-set]),html[data-festive] .bbs-lbl:has(+ .bbs-seg [data-theme-set]){display:none!important}',
      // hanging ornaments (Christmas): fixed behind content, strings disappear under the header
      '.bef-orn{position:fixed;top:0;z-index:-1;pointer-events:none;transform-origin:50% 0;animation:bef-sway 7s ease-in-out infinite alternate}',
      '@keyframes bef-sway{from{transform:rotate(-2.2deg)}to{transform:rotate(2.2deg)}}',
      '@media (max-width:1023px){.bef-orn{display:none}}',
      '@media (prefers-reduced-motion:reduce){.bef-orn{animation:none}}',
      // buttons: Santa coat (red, white fur hem) / gold foil
      'html[data-festive] :is(.brand-gradient,.dm-primary,.bw-btn.pri,.mwr-go,.am-btn:not(.am-btn-ghost):not(.am-btn-danger):not(.am-btn-meet),.bcp-btn){background:' + (XMAS ? 'linear-gradient(180deg,#ff2d40,' + C.red + ' 45%,' + C.red2 + ')' : 'linear-gradient(135deg,#fff1c4,' + C.gold + ' 35%,' + C.red + ' 70%,#a77a1c)') + '!important;color:' + (XMAS ? '#fff' : '#2a1d00') + '!important;border:0!important;box-shadow:0 8px 22px ' + C.glow + ',inset 0 1px 0 rgba(255,255,255,.35)' + (XMAS ? ',inset 0 -3px 0 rgba(255,255,255,.92)' : '') + '!important}',
      XMAS ? 'html[data-festive] :is(.brand-gradient,.dm-primary,.bw-btn.pri,.mwr-go,.am-btn:not(.am-btn-ghost):not(.am-btn-danger):not(.am-btn-meet),.bcp-btn){position:relative;overflow:visible!important}' +
             'html[data-festive] :is(.brand-gradient,.dm-primary,.bw-btn.pri,.mwr-go,.am-btn:not(.am-btn-ghost):not(.am-btn-danger):not(.am-btn-meet),.bcp-btn)::before{content:"";position:absolute;left:-4px;right:-4px;top:-9px;height:clamp(16px,45%,22px);pointer-events:none;z-index:2;background:' + snow('c') + ' no-repeat center top/100% 100%;filter:drop-shadow(0 1px 1px rgba(0,0,0,.25))}' +
             // small round / icon buttons in the header get a little snow lump
             'html[data-festive] .bes-header .bes-icon{position:relative;overflow:visible!important}' +
             'html[data-festive] .bes-header .bes-icon::before{content:"";position:absolute;left:50%;top:-8px;width:26px;height:20px;transform:translateX(-50%);pointer-events:none;z-index:2;background:' + snow('sm') + ' no-repeat center top/contain;filter:drop-shadow(0 1px 1px rgba(0,0,0,.25))}'
           : '',
      // cards: snow ridge (Christmas) / gilt hairline (New Year)
      'html[data-festive] :is(' + CARDS + ',.ov-tile,.card){border-color:' + hexA(XMAS ? '#ffffff' : C.gold, .14) + '!important}',
      'html[data-festive] :is(' + CARDS + '){position:relative}',
      XMAS
        ? 'html[data-festive] :is(' + CARDS + ')::after{content:"";position:absolute;left:6px;right:6px;top:-15px;height:32px;pointer-events:none;z-index:2;background:' + snow('a') + ' no-repeat center top/100% 100%;filter:drop-shadow(0 2px 2px rgba(0,0,0,.22))}' +
          'html[data-festive] :is(' + CARDS + '):nth-child(3n+2)::after{background-image:' + snow('b') + ';height:24px;top:-11px}' +
          'html[data-festive] :is(' + CARDS + '):nth-child(3n)::after{background-image:' + snow('c') + ';height:22px;top:-10px;right:18%}'
        : 'html[data-festive] :is(' + CARDS + ')::after{content:"";position:absolute;left:12%;right:12%;top:0;height:1px;pointer-events:none;z-index:2;background:linear-gradient(90deg,transparent,' + C.gold + ',transparent)}',
      // HEADER BAR: red & white (Christmas) / midnight & gold (New Year) in BOTH light and dark mode.
    // Painted on a ::before behind the header — the header box itself never changes size. The
    // header-theme night scene (be-season.js) is hidden while the festive look is on.
    'html[data-festive] .bes-header{position:relative;isolation:isolate;border-bottom-color:transparent!important}',
    'html[data-festive] .bes-header::before{content:"";position:absolute;left:-12px;right:-12px;top:-10px;bottom:2px;z-index:-1;border-radius:16px;pointer-events:none;background:' +
      (XMAS ? 'radial-gradient(120% 140% at 15% -40%,rgba(255,255,255,.18),transparent 55%),linear-gradient(135deg,#e0152a,#b30d1e 55%,#8f0a18)' : 'radial-gradient(120% 140% at 50% -60%,rgba(245,210,122,.22),transparent 55%),linear-gradient(135deg,#1c2342,#0e1226 60%,#090c1a)') +
      ';box-shadow:0 10px 30px ' + C.glow + ',inset 0 1px 0 rgba(255,255,255,.18)}',
    XMAS ? 'html[data-festive] .bes-header::after{content:"";position:absolute;left:-14px;right:-14px;top:-16px;height:32px;z-index:3;pointer-events:none;background:' + snow('a') + ' no-repeat left top/52% 100%,' + snow('b') + ' no-repeat right top/50% 100%;filter:drop-shadow(0 2px 2px rgba(0,0,0,.28))}'
         : 'html[data-festive] .bes-header::after{content:"";position:absolute;left:6%;right:6%;bottom:2px;height:1px;z-index:-1;pointer-events:none;background:linear-gradient(90deg,transparent,' + C.gold + ',transparent)}',
    'html[data-festive] .bes-header :is(.bst-bg,.bst-caps,.bst-chip){display:none!important}',
    'html[data-festive] .bes-header :is(.bes-search,.bes-date,.bes-icon,.bes-clockpill,.bes-account){background:rgba(255,255,255,.12)!important;border:1px solid rgba(255,255,255,' + (XMAS ? '.3' : '.18') + ')!important;color:#fff!important;backdrop-filter:blur(6px)}',
    'html[data-festive] .bes-header :is(.bes-search,.bes-date,.bes-icon,.bes-account) :is(span,b,small,em,i,svg,input,kbd,div){color:#fff!important;stroke:currentColor}',
    'html[data-festive] .bes-header .bes-search input::placeholder{color:rgba(255,255,255,.8)!important}',
    'html[data-festive] .bes-header .bes-badge{background:' + (XMAS ? '#fff' : C.gold) + '!important;color:' + (XMAS ? C.red : '#1a1200') + '!important}',
    // LOGO: the Broken English wordmark turns white wherever it sits on red / dark festive
    // surfaces (sidebar, header, mobile bar, login in dark mode) — it disappeared on red.
    'html[data-festive] :is(' + (XMAS ? '' : '#be-sidebar,aside#mobile-sidebar,') + '#mobile-topbar,.bes-header) img[src*="Logo"],html[data-festive]:not([data-theme="light"]) img[src*="Final Logo"]{filter:brightness(0) invert(1)!important;opacity:1!important}',
    // candy-cane / gold progress bars + scrollbars
      'html[data-festive] :is(.dm-prog-bar span,.bw-prog i,.ovd-pa i b){background:' + (XMAS ? 'repeating-linear-gradient(-45deg,' + C.red + ' 0 8px,#fff 8px 16px)' : 'linear-gradient(90deg,' + C.red + ',' + C.gold + ')') + '!important}',
      'html[data-festive] ::-webkit-scrollbar-thumb{background:' + (XMAS ? 'repeating-linear-gradient(-45deg,' + C.red + ' 0 6px,#fff 6px 12px)' : C.red) + '!important;border-radius:8px}',
      'html[data-festive] *{scrollbar-color:' + C.red + ' transparent}',
      'html[data-festive] :is(input,select,textarea):focus{border-color:' + hexA(C.red, .7) + '!important;box-shadow:0 0 0 3px ' + hexA(C.red, .18) + '!important}',
      // profile picture: festive ring + Santa hat
      'html[data-festive] .bes-av{background:linear-gradient(135deg,' + C.red + ',' + C.red2 + ')!important;overflow:visible!important;position:relative;box-shadow:0 0 0 2px ' + (XMAS ? '#fff' : C.gold) + '!important}',
      XMAS ? 'html[data-festive] .bes-av::before{content:"";position:absolute;left:-7px;top:-16px;width:36px;height:23px;z-index:3;pointer-events:none;transform:rotate(-14deg);background:url("data:image/svg+xml,' + encodeURIComponent(HAT) + '") no-repeat center/contain}' : '',
      // ambience + ribbon
      '.bef-amb{position:fixed;inset:0;z-index:-1;pointer-events:none}',
      '.bef-tag{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:99999;display:flex;align-items:center;gap:10px;padding:7px 8px 7px 14px;border-radius:999px;font:600 12px/1 Inter,system-ui,sans-serif;color:#fff;background:' + (XMAS ? 'rgba(60,6,12,.9)' : 'rgba(10,12,28,.9)') + ';border:1px solid ' + hexA(C.gold, .4) + ';backdrop-filter:blur(10px);box-shadow:0 10px 30px rgba(0,0,0,.45)}',
      '.bef-tag b{color:' + C.gold + ';font-family:' + C.script + ';font-size:15px;font-weight:400}.bef-tag button{font:inherit!important;font-weight:700!important;color:#fff!important;background:rgba(255,255,255,.12)!important;border:1px solid rgba(255,255,255,.22)!important;border-radius:999px!important;padding:5px 10px!important;cursor:pointer;box-shadow:none!important}',
      '.bef-tag button:hover{background:rgba(255,255,255,.22)!important}',
      '@media (max-width:767px){.bef-tag{bottom:calc(84px + env(safe-area-inset-bottom,0px))}}'
    ].join('\n');
    var st = document.createElement('style'); st.id = 'be-festive-css'; st.textContent = css;
    (document.head || root).appendChild(st);

    // ── 2. recolor engine: hard-coded brand oranges + dark neutrals → festive ───────────
    var HEX = XMAS
      ? { 'ff6b06': 'e0152a', 'f9182f': 'b30d1e', 'ff0552': 'c8102e', 'ff8a3c': 'ff6b78', 'ff8a3d': 'ff6b78', 'ff9a4d': 'ff7d88', 'ff9a5c': 'ff7d88', 'ffcfa8': 'ffd6da', 'ff7a1a': 'e0152a', 'f97316': 'e0152a', 'ea580c': 'b30d1e', 'fb923c': 'ff6b78', 'ed1f51': 'e0152a',
          '030509': '140304', '05060a': '140304', '0a0e17': '1f0507', '0a0c15': '1f0507', '0a080a': '1f0507', '0d1120': '2a070b', '0d111c': '2a070b', '10131f': '2a070b', '0f1121': '2a070b', '161116': '2a070b', '121628': '360a10', '11162a': '2f080d', '0c0f1a': '1f0507', '0d1119': '2a070b' }
      : { 'ff6b06': 'd4a843', 'f9182f': 'b8892a', 'ff0552': 'c9a23a', 'ff8a3c': 'f5d27a', 'ff8a3d': 'f5d27a', 'ff9a4d': 'f5d27a', 'ff9a5c': 'f5d27a', 'ffcfa8': 'fbe7b5', 'ff7a1a': 'd4a843', 'f97316': 'd4a843', 'ea580c': 'b8892a', 'fb923c': 'f5d27a', 'ed1f51': 'd4a843',
          '030509': '05070f', '05060a': '05070f', '0a0e17': '090c1a', '0a0c15': '090c1a', '0a080a': '090c1a', '0d1120': '0e1226', '0d111c': '0e1226', '10131f': '0e1226', '0f1121': '0e1226', '161116': '0e1226', '121628': '141a33', '11162a': '11162d', '0c0f1a': '090c1a', '0d1119': '0e1226' };
    var RGB = {}; Object.keys(HEX).forEach(function (k) { RGB[rgbOf('#' + k)] = rgbOf('#' + HEX[k]); });
    var reHex = new RegExp('#(' + Object.keys(HEX).join('|') + ')(?![0-9a-f])', 'gi');
    var reRgb = /rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/gi;
    function remap(v) {
      if (!v || (v.indexOf('#') < 0 && v.indexOf('rgb') < 0)) return v;
      return v.replace(reHex, function (_, h) { return '#' + HEX[h.toLowerCase()]; })
              .replace(reRgb, function (m, r, g, b) { var to = RGB[r + ',' + g + ',' + b]; return to ? m.replace(/\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}/, '(' + to) : m; });
    }
    function fixRule(r) {
      if (r.cssRules) { for (var i = 0; i < r.cssRules.length; i++) fixRule(r.cssRules[i]); }
      if (!r.style) return;
      for (var j = 0; j < r.style.length; j++) { var p = r.style[j]; if (p.indexOf('--') === 0 && !/^--(sf|tx|be|brand|gk|tint)/.test(p) && false) continue;
        var v = r.style.getPropertyValue(p), nv = remap(v); if (nv !== v) r.style.setProperty(p, nv, r.style.getPropertyPriority(p)); }
    }
    var done = new WeakSet();
    function fixSheets() {
      for (var i = 0; i < document.styleSheets.length; i++) { var s = document.styleSheets[i]; if (done.has(s) || s.ownerNode === st) continue; var rules; try { rules = s.cssRules; } catch (_) { continue; } done.add(s); for (var k = 0; k < rules.length; k++) fixRule(rules[k]); }
    }
    function fixEl(el) {
      if (!el || el.nodeType !== 1 || el.classList.contains('bef-amb')) return;
      var s = el.getAttribute('style'); if (s) { var n = remap(s); if (n !== s) el.setAttribute('style', n); }
      if (el.namespaceURI === 'http://www.w3.org/2000/svg') ['fill', 'stroke', 'stop-color'].forEach(function (a) { var v = el.getAttribute(a); if (v) { var n2 = remap(v); if (n2 !== v) el.setAttribute(a, n2); } });
    }
    function fixTree(n) { if (!n || n.nodeType !== 1) return; fixEl(n); var all = n.querySelectorAll('[style],[fill],[stroke],[stop-color]'); for (var i = 0; i < all.length; i++) fixEl(all[i]); }

    function boot() {
      fixSheets(); fixTree(document.body);
      var pend = false;
      new MutationObserver(function (ms) {
        for (var i = 0; i < ms.length; i++) { var m = ms[i];
          if (m.type === 'attributes') fixEl(m.target);
          else for (var j = 0; j < m.addedNodes.length; j++) { var a = m.addedNodes[j]; if (a.tagName === 'STYLE' || a.tagName === 'LINK') pend = true; else fixTree(a); } }
        if (pend) { pend = false; setTimeout(fixSheets, 50); }
      }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'fill', 'stroke', 'stop-color'] });
      setTimeout(fixSheets, 1200); setTimeout(fixSheets, 4000);
      greeting(); if (PREVIEW) ribbon(); if (XMAS) ornaments();
      if (!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) ambience();
    }

    // ── greeting ─────────────────────────────────────────────────────────────────────
    function greeting() {
      var line = XMAS ? 'Merry Christmas' : 'Happy New Year';
      var re = /^(Good (Morning|Afternoon|Evening))(,|!)?/;
      function fix() {
        document.querySelectorAll('h1,h2,h3,p,span,div').forEach(function (el) {
          if (el.children.length || el.dataset.befG) return;
          var t = el.textContent; if (!re.test(t) || t.length > 80) return;
          el.dataset.befG = '1'; el.classList.add('bef-greet'); el.textContent = t.replace(re, function (_, a, b, c) { return line + (c || ''); });
        });
      }
      fix(); setTimeout(fix, 1500); setTimeout(fix, 4000);
      try { new MutationObserver(function () { clearTimeout(fix._t); fix._t = setTimeout(fix, 300); }).observe(document.body, { childList: true, subtree: true }); } catch (_) {}
    }

    function ornaments() {
      [['hang-flake', 'right:3.2%', 40, 128, '0s'], ['hang-tree', 'right:7.6%', 38, 88, '-2.4s'], ['hang-flake2', 'right:11.4%', 34, 142, '-4.1s']].forEach(function (o) {
        var im = document.createElement('img'); im.className = 'bef-orn'; im.alt = ''; im.setAttribute('aria-hidden', 'true'); im.decoding = 'async';
        im.src = SNOW + o[0] + '.webp'; im.style.cssText = o[1] + ';width:' + o[2] + 'px;height:' + o[3] + 'px;object-fit:contain;object-position:top;animation-delay:' + o[4];
        document.body.appendChild(im);
      });
    }

    function ribbon() {
      var r = document.createElement('div'); r.className = 'bef-tag';
      r.innerHTML = 'Preview · <b>' + (XMAS ? 'Merry Christmas' : 'Happy New Year') + '</b>' +
        '<button type="button" data-m="' + (XMAS ? 'newyear' : 'christmas') + '">' + (XMAS ? 'Try New Year' : 'Try Christmas') + '</button>' +
        '<button type="button" data-m="">Exit preview</button>';
      r.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) window.BEFestive.set(b.dataset.m || null); });
      document.body.appendChild(r);
    }

    // ── ambience (behind content): snowfall / gold bokeh + fireworks ─────────────────────
    function ambience() {
      var cv = document.createElement('canvas'); cv.className = 'bef-amb'; cv.setAttribute('aria-hidden', 'true');
      document.body.insertBefore(cv, document.body.firstChild);
      var ctx = cv.getContext('2d'), dpr = Math.min(window.devicePixelRatio || 1, 1.5), W = 0, H = 0, run = true;
      function size() { W = innerWidth; H = innerHeight; cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px'; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
      size(); addEventListener('resize', size);
      document.addEventListener('visibilitychange', function () { run = !document.hidden; if (run) requestAnimationFrame(loop); });
      var rnd = function (a, b) { return a + Math.random() * (b - a); };
      function sprite(r, rgb, a) { var c = document.createElement('canvas'), s = Math.ceil(r * 4); c.width = c.height = s; var g = c.getContext('2d'), gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
        gr.addColorStop(0, 'rgba(' + rgb + ',' + a + ')'); gr.addColorStop(.35, 'rgba(' + rgb + ',' + (a * .55) + ')'); gr.addColorStop(1, 'rgba(' + rgb + ',0)'); g.fillStyle = gr; g.fillRect(0, 0, s, s); return c; }
      var area = Math.min(1.4, (innerWidth * innerHeight) / (1440 * 900)), n = function (k) { return Math.max(4, Math.round(k * area)); };
      var parts = [], bursts = [], draw;
      if (XMAS) {
        // Light page → snow needs a soft blue-grey rim to read (pure white vanishes on #fbf2ef).
        var soft = (function () { var c = document.createElement('canvas'), s = 32; c.width = c.height = s; var g = c.getContext('2d'), gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
          gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.38, 'rgba(250,252,255,.95)'); gr.addColorStop(.6, 'rgba(150,178,216,.75)'); gr.addColorStop(1, 'rgba(150,178,216,0)'); g.fillStyle = gr; g.fillRect(0, 0, s, s); return c; })();
        var crystal = (function () { var c = document.createElement('canvas'), s = 64; c.width = c.height = s; var g = c.getContext('2d'); g.translate(32, 32); g.lineCap = 'round';
          function arms(col, w) { g.strokeStyle = col; g.lineWidth = w; for (var a = 0; a < 6; a++) { g.save(); g.rotate(a * Math.PI / 3); g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -26);
            g.moveTo(0, -11); g.lineTo(-7, -18); g.moveTo(0, -11); g.lineTo(7, -18); g.moveTo(0, -19); g.lineTo(-5, -24); g.moveTo(0, -19); g.lineTo(5, -24); g.stroke(); g.restore(); } }
          arms('rgba(150,176,214,.85)', 4.2); arms('rgba(255,255,255,1)', 2); return c; })();
        for (var i = 0; i < n(95); i++) { var z = Math.random(), big = z > .86;
          parts.push({ z: z, x: rnd(0, innerWidth), y: rnd(-innerHeight, innerHeight), r: big ? 7 + z * 7 : 1.6 + z * z * 3.8, v: .10 + z * .30, s: rnd(0, 6.28), sw: rnd(.15, .45),
            a: big ? .9 : .5 + z * .45, big: big, rot: rnd(0, 6.28), vr: rnd(-.004, .004) }); }
        // Santa's sleigh: a faint red silhouette crossing the sky now and then (every ~75 s)
        var sleigh = null, sl = null, slNext = 6000;
        (function () { var im = new Image(); im.onload = function () { var c = document.createElement('canvas'); c.width = im.width; c.height = im.height; var g = c.getContext('2d'); g.drawImage(im, 0, 0);
          g.globalCompositeOperation = 'source-in'; g.fillStyle = '#c8102e'; g.fillRect(0, 0, c.width, c.height); sleigh = c; }; im.src = SNOW + 'sleigh.webp'; })();
        draw = function (t, dt) {
          var k = dt / 16.7; ctx.clearRect(0, 0, W, H);
          if (sleigh) { slNext -= dt; if (!sl && slNext <= 0) sl = { x: -260, y: rnd(H * .16, H * .34), ph: 0 };
            if (sl) { sl.x += .9 * k; sl.ph += .02 * k; var sw = Math.min(240, W * .2), sh = sw * sleigh.height / sleigh.width;
              ctx.globalAlpha = .22; ctx.drawImage(sleigh, sl.x, sl.y + Math.sin(sl.ph) * 6 - sl.x * .03, sw, sh);
              if (sl.x > W + 20) { sl = null; slNext = rnd(60000, 90000); } } }
          for (var i = 0; i < parts.length; i++) { var p = parts[i]; p.y += p.v * k; p.s += (.006 + p.z * .006) * k; p.x += Math.sin(p.s) * p.sw * (.35 + p.z) * k; p.rot += p.vr * k;
            if (p.y > H + 16) { p.y = -16; p.x = rnd(0, W); } if (p.x < -16) p.x = W + 16; if (p.x > W + 16) p.x = -16;
            ctx.globalAlpha = p.a;
            if (p.big) { ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.drawImage(crystal, -p.r, -p.r, p.r * 2, p.r * 2); ctx.restore(); }
            else { var d = p.r * 2; ctx.drawImage(soft, p.x - d, p.y - d, d * 2, d * 2); } }
          ctx.globalAlpha = 1;
        };
      } else {
        var gold = sprite(10, '245,210,122', .55), champ = sprite(10, '255,241,196', .45), spark = sprite(3, '255,236,180', 1);
        for (var j = 0; j < n(40); j++) { var z2 = Math.random(); parts.push({ z: z2, x: rnd(0, innerWidth), y: rnd(0, innerHeight), r: 6 + z2 * 22, vx: rnd(-.08, .08), vy: rnd(-.12, -.02), ph: rnd(0, 6.28), sp: Math.random() < .6 ? gold : champ }); }
        var next = 700;
        draw = function (t, dt) {
          ctx.clearRect(0, 0, W, H);
          for (var i = 0; i < parts.length; i++) { var p = parts[i]; p.x += p.vx; p.y += p.vy; p.ph += .01; if (p.y < -40) { p.y = H + 40; p.x = rnd(0, W); }
            ctx.globalAlpha = (.35 + .35 * Math.sin(p.ph)) * (.4 + p.z * .6); var d = p.r; ctx.drawImage(p.sp, p.x - d, p.y - d, d * 2, d * 2); }
          next -= dt; if (next <= 0) { next = rnd(1800, 3800); var cx = rnd(W * .12, W * .88), cy = rnd(H * .08, H * .38), k = 40 + (Math.random() * 20 | 0), sp = [];
            for (var m = 0; m < k; m++) { var an = m / k * 6.283 + rnd(-.05, .05), vv = rnd(1.2, 2.1); sp.push({ x: cx, y: cy, vx: Math.cos(an) * vv, vy: Math.sin(an) * vv }); } bursts.push({ sp: sp, life: 1 }); }
          for (var b = bursts.length - 1; b >= 0; b--) { var B = bursts[b]; B.life -= .008; if (B.life <= 0) { bursts.splice(b, 1); continue; }
            for (var s = 0; s < B.sp.length; s++) { var qq = B.sp[s]; qq.x += qq.vx; qq.y += qq.vy; qq.vx *= .985; qq.vy = qq.vy * .985 + .018; ctx.globalAlpha = Math.max(0, B.life) * .85; ctx.drawImage(spark, qq.x - 4, qq.y - 4, 8, 8); } }
          ctx.globalAlpha = 1;
        };
      }
      var last = 0;
      function loop(ts) { if (!run) return; ts = ts || performance.now(); var dt = last ? Math.min(64, ts - last) : 16; last = ts; draw(ts, dt); requestAnimationFrame(loop); }
      requestAnimationFrame(loop);
    }


    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  }

  // ── Admin control (HR → Header Themes, top card). Server decides who may change it. ───────
  async function mountAdmin(el) {
    if (!el) return;
    var api = async function (action, extra) {
      var B = window.BESession || {}, tk = B.ensure ? await B.ensure() : (B.token ? B.token() : null);
      if (!tk) throw new Error('Your session has expired. Please sign in again.');
      var r = await fetch(SB + '/functions/v1/festive', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: 'Bearer ' + ANON, 'x-erp-session': tk }, body: JSON.stringify(Object.assign({ action: action }, extra || {})) });
      var j = {}; try { j = await r.json(); } catch (_) {}
      if (!r.ok) throw new Error(j.error || (r.status === 404 ? 'The festive service is not deployed yet.' : 'Could not reach the festive service.'));
      return j;
    };
    var OPTS = [['off', 'Off', 'Normal ERP look'], ['christmas', 'Christmas', 'Red & white, Santa mood'], ['newyear', 'New Year', 'Midnight & gold'], ['auto', 'Auto by date', 'Christmas 20–30 Dec · New Year 31 Dec – 1 Jan']];
    var st = { mode: orgMode, can: false, by: null, at: null, err: null };
    function paint() {
      var eff = effective(st.mode);
      el.innerHTML = '<div style="border:1px solid rgba(var(--ink, 255,255,255), .1);border-radius:16px;padding:16px 18px;margin:0 0 18px;background:rgba(var(--ink, 255,255,255), .025)">' +
        '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start"><div><h3 style="margin:0;font-size:16px;font-weight:800;color:var(--tx-0, #fff)">Festive look — whole ERP</h3>' +
        '<p style="margin:4px 0 0;font-size:12.5px;color:var(--tx-4, #8890b5)">Applies to <b>everyone</b> on every portal (colours, typefaces, buttons, header, sidebar). Employees can’t turn it off. ' + (st.can ? 'Only admins can change it.' : 'Only an admin can change this.') + '</p></div>' +
        '<div style="font-size:12px;color:var(--tx-4, #8890b5);text-align:right">Showing now: <b style="color:var(--tx-0, #fff)">' + (eff === 'christmas' ? 'Christmas' : eff === 'newyear' ? 'New Year' : 'Normal') + '</b>' + (st.by ? '<br>Last changed by ' + String(st.by).replace(/[<>&]/g, '') : '') + '</div></div>' +
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;margin-top:12px">' + OPTS.map(function (o) {
          var on = st.mode === o[0];
          return '<button type="button" data-fm="' + o[0] + '"' + (st.can ? '' : ' disabled') + ' style="text-align:left;padding:10px 12px;border-radius:12px;cursor:' + (st.can ? 'pointer' : 'not-allowed') + ';font:inherit;border:1px solid ' + (on ? 'var(--brand-1, #ff6b06)' : 'rgba(var(--ink, 255,255,255), .1)') + ';background:' + (on ? 'rgba(255,255,255,.06)' : 'transparent') + ';color:var(--tx-1, #e2e8f0);opacity:' + (st.can || on ? 1 : .55) + '"><b style="display:block;font-size:13px">' + (on ? '● ' : '') + o[1] + '</b><small style="font-size:11.5px;color:var(--tx-4, #8890b5)">' + o[2] + '</small></button>';
        }).join('') + '</div>' +
        '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px;font-size:12px"><a href="?festive=christmas" style="color:var(--fg-orange, #ff8a3c)">Preview Christmas (only you)</a><a href="?festive=newyear" style="color:var(--fg-orange, #ff8a3c)">Preview New Year (only you)</a>' + (st.err ? '<span style="color:var(--fg-red, #f87171)">' + String(st.err).replace(/[<>&]/g, '') + '</span>' : '') + '</div></div>';
      el.querySelectorAll('[data-fm]').forEach(function (b) { b.onclick = async function () {
        if (!st.can || b.dataset.fm === st.mode) return;
        b.disabled = true; st.err = null;
        try { var j = await api('set', { mode: b.dataset.fm }); st.mode = j.mode; st.by = j.updated_by; if (window.showToast) showToast('success', 'Festive look set to ' + b.textContent.replace('● ', '').split(/(?=[A-Z][a-z]+ )/)[0] + ' for everyone.'); refresh(); }
        catch (e) { st.err = e.message || String(e); if (window.showToast) showToast('error', st.err); }
        paint(); }; });
    }
    paint();
    try { var j = await api('get'); st.mode = j.mode; st.can = !!j.can_edit; st.by = j.updated_by; } catch (e) { st.err = e.message || String(e); }
    window.BEFestive._onOrg = function (row) { st.mode = row.mode || st.mode; paint(); };
    paint();
  }
})();
