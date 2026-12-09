/* locale.js — the EN-US / EN-GB switch.
 *
 * The site is written in American spelling, and that stays the only copy.
 * British spelling is a view: in en-GB mode this script rewrites the visible
 * text in place from the word list in us-gb.json (shared with tools/to_gb.py,
 * which makes the British CV and résumé), and puts the original text back,
 * exactly, when the reader switches to en-US.
 *
 * Include it in <head>, without defer, after locale.css, and put an empty
 * <div data-locale-switch></div> where the control should go:
 *
 *   <link rel="stylesheet" href="assets/locale/locale.css">
 *   <script src="assets/locale/locale.js"></script>
 *
 * What it changes: text nodes, and the title / alt / aria-label / placeholder
 * attributes. Links to the CV and résumé PDFs point to their -GB copies.
 * What it never changes: URLs, code (code, pre, kbd, samp), scripts, styles,
 * form fields, maths, class and id names, anything inside translate="no",
 * and the exceptions in the word list.
 *
 * Content that blog.js and travel.js render later is caught by a
 * MutationObserver, so those scripts need no hook.
 */
(function () {
  'use strict';

  var KEY = 'site-locale';
  var US = 'en-US';
  var GB = 'en-GB';
  var ATTRS = ['title', 'alt', 'aria-label', 'placeholder'];
  var SKIP = 'script,style,noscript,template,code,pre,kbd,samp,var,textarea,input,select,' +
    'math,.katex,[translate="no"],[contenteditable=""],[contenteditable="true"],.lc';
  var CV_LINK = /Sagalpreet-(CV|Resume)\.pdf/;
  var NOT_PROSE = /:\/\/|www\.|@|[A-Za-z0-9]\.[A-Za-z]/;   // URLs, addresses, file names
  var WORD = /[\p{L}\p{N}_]+/gu;
  var ASCII_WORD = /^[A-Za-z]+$/;

  var root = document.documentElement;
  var script = document.currentScript;
  var mapUrl = new URL('us-gb.json', (script && script.src) || location.href).href;

  var state = US;
  var data = null;          // { words, lower, exc }
  var loading = null;       // Promise of data
  var texts = new Map();    // text node -> [original, converted]
  var attrs = new Map();    // element   -> { name: [original, converted] }
  var observer = null;
  var controls = [];

  /* ── Preference ─────────────────────────────────────────────────── */

  function readPref() {
    try { return localStorage.getItem(KEY) === GB ? GB : US; } catch (e) { return US; }
  }
  function writePref(v) {
    try { localStorage.setItem(KEY, v); } catch (e) { /* private mode: not remembered */ }
  }

  /* ── Word list ──────────────────────────────────────────────────── */

  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function load() {
    if (!loading) {
      loading = fetch(mapUrl).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (json) {
        var lower = {};
        (json.lowercase_only || []).forEach(function (w) { lower[w] = true; });
        var exc = (json.exceptions || []).slice().sort(function (a, b) { return b.length - a.length; })
          .map(function (p) { return '\\b' + p.split(/\s+/).map(escapeRe).join('\\s+') + '\\b'; });
        data = {
          words: json.words || {},
          lower: lower,
          exc: exc.length ? new RegExp(exc.join('|'), 'gi') : null
        };
        return data;
      });
      loading.catch(function () { loading = null; });
    }
    return loading;
  }

  /* ── Conversion ─────────────────────────────────────────────────── */

  function convertWord(w) {
    if (!ASCII_WORD.test(w)) return w;
    var lower = w.toLowerCase();
    var gb = data.words[lower];
    if (!gb) return w;
    if (w === lower) return gb;
    if (data.lower[lower]) return w;                       // capitalised: likely a name
    if (w === w.toUpperCase()) return gb.toUpperCase();
    if (w === lower.charAt(0).toUpperCase() + lower.slice(1)) return gb.charAt(0).toUpperCase() + gb.slice(1);
    return w;
  }

  function convertString(s) {
    if (!/[A-Za-z]{3}/.test(s)) return s;
    var kept = [];
    if (data.exc) {
      data.exc.lastIndex = 0;
      var m;
      while ((m = data.exc.exec(s))) kept.push([m.index, m.index + m[0].length]);
    }
    return s.replace(/\S+/g, function (chunk, off) {
      if (NOT_PROSE.test(chunk)) return chunk;
      return chunk.replace(WORD, function (w, o) {
        var a = off + o, b = a + w.length;
        for (var i = 0; i < kept.length; i++) if (a < kept[i][1] && kept[i][0] < b) return w;
        return convertWord(w);
      });
    });
  }

  function skipped(el) { return !!(el && el.closest(SKIP)); }

  function doText(node) {
    var parent = node.parentElement;
    if (skipped(parent)) return;
    var cur = node.nodeValue;
    var rec = texts.get(node);
    if (rec && rec[1] === cur) return;                     // already ours
    var conv = convertString(cur);
    if (conv !== cur) {
      texts.set(node, [cur, conv]);
      node.nodeValue = conv;
    } else if (rec) {
      texts.delete(node);
    }
  }

  function setAttr(el, name, conv) {
    var cur = el.getAttribute(name);
    var recs = attrs.get(el) || {};
    var rec = recs[name];
    if (rec && rec[1] === cur) return;
    if (conv !== cur) {
      recs[name] = [cur, conv];
      attrs.set(el, recs);
      el.setAttribute(name, conv);
    } else if (rec) {
      delete recs[name];
    }
  }

  // Form fields keep their values, but their placeholder and title are prose.
  var FIELD = { INPUT: true, TEXTAREA: true, SELECT: true };

  function doAttrs(el) {
    if (skipped(el.parentElement)) return;
    if (el.matches(SKIP) && !FIELD[el.tagName]) return;
    for (var i = 0; i < ATTRS.length; i++) {
      var v = el.getAttribute(ATTRS[i]);
      if (v) setAttr(el, ATTRS[i], convertString(v));
    }
    if (el.tagName === 'A') {
      var href = el.getAttribute('href');
      if (href && CV_LINK.test(href) && !/-GB\.pdf/.test(href)) {
        setAttr(el, 'href', href.replace(CV_LINK, 'Sagalpreet-$1-GB.pdf'));
      }
    }
  }

  function doTree(node) {
    if (node.nodeType === 3) { doText(node); return; }
    if (node.nodeType !== 1 && node.nodeType !== 9) return;
    var start = node.nodeType === 9 ? node.documentElement : node;
    if (start.nodeType === 1 && skipped(start)) {
      if (FIELD[start.tagName]) doAttrs(start);
      return;
    }
    var walker = document.createTreeWalker(start, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        if (n.nodeType === 1 && n.matches(SKIP)) {
          if (FIELD[n.tagName] && !skipped(n.parentElement)) doAttrs(n);
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var n = walker.currentNode;
    while (n) {
      if (n.nodeType === 3) doText(n); else doAttrs(n);
      n = walker.nextNode();
    }
  }

  function prune() {
    if (texts.size > 4000) texts.forEach(function (_, n) { if (!n.isConnected) texts.delete(n); });
    if (attrs.size > 4000) attrs.forEach(function (_, n) { if (!n.isConnected) attrs.delete(n); });
  }

  /* ── Observing later renders (blog.js, travel.js) ───────────────── */

  var OBSERVE = {
    childList: true, subtree: true, characterData: true,
    attributes: true, attributeFilter: ATTRS.concat(['href'])
  };

  function watch() {
    if (!observer) {
      observer = new MutationObserver(function (records) {
        if (state !== GB || !data) return;
        observer.disconnect();                              // our own writes are not news
        records.forEach(function (r) {
          if (r.type === 'characterData') doText(r.target);
          else if (r.type === 'attributes') doAttrs(r.target);
          else r.addedNodes.forEach(doTree);
        });
        prune();
        observer.observe(root, OBSERVE);
      });
    }
    observer.observe(root, OBSERVE);
  }

  function unwatch() { if (observer) observer.disconnect(); }

  /* ── Applying a locale ──────────────────────────────────────────── */

  function toGB() {
    doTree(document);
    watch();
  }

  function toUS() {
    unwatch();
    texts.forEach(function (rec, node) { if (node.nodeValue === rec[1]) node.nodeValue = rec[0]; });
    attrs.forEach(function (recs, el) {
      Object.keys(recs).forEach(function (name) {
        if (el.getAttribute(name) === recs[name][1]) el.setAttribute(name, recs[name][0]);
      });
    });
    texts.clear();
    attrs.clear();
  }

  function ready() { root.classList.remove('lc-pending'); }

  function apply(v, remember) {
    if (remember) writePref(v);
    if (v === GB) {
      return load().then(function () {
        state = GB;
        root.lang = GB;
        if (document.body) toGB();
        sync();
        ready();
      }, function () {
        state = US;                                         // no word list: stay American
        root.lang = US;
        sync();
        ready();
      });
    }
    state = US;
    root.lang = US;
    toUS();
    sync();
    ready();
    return Promise.resolve();
  }

  /* ── The control ────────────────────────────────────────────────── */

  var OPTIONS = [
    { value: US, code: 'EN-US', name: 'American English', flag: 'us' },
    { value: GB, code: 'EN-GB', name: 'British English', flag: 'gb' }
  ];
  var CHEVRON = '<svg class="lc-chev" viewBox="0 0 10 6" aria-hidden="true" focusable="false">' +
    '<path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var uid = 0;

  function option(v) { return OPTIONS[v === GB ? 1 : 0]; }

  function build(mount) {
    var id = 'lc' + (++uid);
    mount.classList.add('lc');
    mount.setAttribute('translate', 'no');
    mount.innerHTML =
      '<button type="button" class="lc-btn" id="' + id + '-btn" aria-haspopup="listbox" aria-expanded="false"' +
      ' aria-controls="' + id + '-list">' +
      '<span class="lc-flag" aria-hidden="true"></span><span class="lc-code"></span>' + CHEVRON + '</button>' +
      '<ul class="lc-menu" id="' + id + '-list" role="listbox" tabindex="-1" aria-label="Language" hidden>' +
      OPTIONS.map(function (o, i) {
        return '<li class="lc-opt" role="option" id="' + id + '-opt' + i + '" data-value="' + o.value + '">' +
          '<span class="lc-flag lc-flag--' + o.flag + '" aria-hidden="true"></span>' +
          '<span class="lc-code">' + o.code + '</span><span class="lc-name">' + o.name + '</span></li>';
      }).join('') + '</ul>';

    var btn = mount.querySelector('.lc-btn');
    var list = mount.querySelector('.lc-menu');
    var opts = Array.prototype.slice.call(list.querySelectorAll('.lc-opt'));
    var active = 0;

    function setActive(i) {
      active = (i + opts.length) % opts.length;
      opts.forEach(function (o, k) { o.classList.toggle('is-active', k === active); });
      list.setAttribute('aria-activedescendant', opts[active].id);
    }
    function open() {
      list.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      setActive(state === GB ? 1 : 0);
      list.focus();
    }
    function close(focusButton) {
      if (list.hidden) return;
      list.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      if (focusButton) btn.focus();
    }
    function choose(i) {
      close(true);
      var v = opts[i].getAttribute('data-value');
      if (v !== state) apply(v, true);
    }

    btn.addEventListener('click', function () { if (list.hidden) open(); else close(false); });
    btn.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); }
    });
    list.addEventListener('keydown', function (e) {
      switch (e.key) {
        case 'ArrowDown': e.preventDefault(); setActive(active + 1); break;
        case 'ArrowUp': e.preventDefault(); setActive(active - 1); break;
        case 'Home': e.preventDefault(); setActive(0); break;
        case 'End': e.preventDefault(); setActive(opts.length - 1); break;
        case 'Enter': case ' ': e.preventDefault(); choose(active); break;
        case 'Escape': e.preventDefault(); close(true); break;
        case 'Tab': close(false); break;
      }
    });
    list.addEventListener('click', function (e) {
      var li = e.target.closest('.lc-opt');
      if (li) choose(opts.indexOf(li));
    });
    opts.forEach(function (o, k) { o.addEventListener('mousemove', function () { if (k !== active) setActive(k); }); });
    document.addEventListener('click', function (e) { if (!mount.contains(e.target)) close(false); });
    list.addEventListener('focusout', function (e) {
      if (!mount.contains(e.relatedTarget)) close(false);
    });

    controls.push({ btn: btn, opts: opts });
  }

  function sync() {
    var o = option(state);
    controls.forEach(function (c) {
      c.btn.querySelector('.lc-flag').className = 'lc-flag lc-flag--' + o.flag;
      c.btn.querySelector('.lc-code').innerHTML = '<span class="lc-en">EN-</span>' + o.code.slice(3);
      c.btn.setAttribute('aria-label', 'Language: ' + o.code + ' (' + o.name + ')');
      c.btn.title = 'Language: ' + o.name;
      c.opts.forEach(function (li) {
        li.setAttribute('aria-selected', li.getAttribute('data-value') === state ? 'true' : 'false');
      });
    });
  }

  /* ── Start ──────────────────────────────────────────────────────── */

  var wanted = readPref();
  root.lang = US;
  if (wanted === GB) {
    // Hide the page until it is converted, so a British reader never sees the
    // American text flash first. Never for long: the word list is tiny.
    root.classList.add('lc-pending');
    setTimeout(ready, 1500);
    load().catch(function () {});
  }

  function start() {
    var mounts = document.querySelectorAll('[data-locale-switch]');
    Array.prototype.forEach.call(mounts, build);
    sync();
    apply(wanted, false);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();

  // Another tab changed the setting.
  window.addEventListener('storage', function (e) {
    if (e.key === KEY) { var v = readPref(); if (v !== state) apply(v, false); }
  });
})();
