/* LearnHere answer codes. Answers ship as short SHA-256 codes, not plain text.
   This is a demo safeguard only: real grading belongs on a server. */
(function () {
  "use strict";
  var K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  function utf8(str) { return Array.prototype.slice.call(new TextEncoder().encode(str)); }
  function sha256(bytes) {
    var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    var l = bytes.length, msg = bytes.slice();
    msg.push(0x80);
    while (msg.length % 64 !== 56) msg.push(0);
    var bits = l * 8;
    for (var s = 7; s >= 0; s--) msg.push(s >= 4 ? 0 : (bits >>> (s * 8)) & 0xff);
    var w = new Array(64);
    for (var o = 0; o < msg.length; o += 64) {
      for (var i = 0; i < 16; i++) w[i] = (msg[o + i * 4] << 24) | (msg[o + i * 4 + 1] << 16) | (msg[o + i * 4 + 2] << 8) | msg[o + i * 4 + 3];
      for (i = 16; i < 64; i++) {
        var a0 = w[i - 15], a1 = w[i - 2];
        var s0 = ((a0 >>> 7) | (a0 << 25)) ^ ((a0 >>> 18) | (a0 << 14)) ^ (a0 >>> 3);
        var s1 = ((a1 >>> 17) | (a1 << 15)) ^ ((a1 >>> 19) | (a1 << 13)) ^ (a1 >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (i = 0; i < 64; i++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    var out = [];
    H.forEach(function (v) { out.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff); });
    return out;
  }
  function hex(bytes) { return bytes.map(function (b) { return (b < 16 ? "0" : "") + b.toString(16); }).join(""); }
  function key(slug, qid, value) { return hex(sha256(utf8(slug + "|" + qid + "|" + value))); }
  function code(slug, qid, value) { return key(slug, qid, value).slice(0, 24); }
  function normChoice(v) { return String(v || "").trim().toUpperCase(); }
  function toFixedNumber(s) {
    if (s !== "" && !isNaN(Number(s))) return (Math.round(Number(s) * 100 + (Number(s) >= 0 ? 1e-9 : -1e-9)) / 100).toFixed(2);
    return s;
  }
  // Classic Word/Excel normalisation. Every Wave 1 hash (Word 95/95, Excel 88/88) was made with
  // exactly this, and it is always tried first. Do not change it.
  function normText(v) {
    var s = String(v || "").trim().toLowerCase().replace(/[\s$,]/g, "").replace(/^ca(?=[-.\d])/, "");
    return toFixedNumber(s);
  }
  // Workplace Writing normalisation (its coursekit hashes): curly quotes folded, trailing end marks
  // dropped unless requireEndMark, commas kept when keepCommas.
  function foldMarks(s) {
    return String(s || "")
      .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
      .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"');
  }
  function normTextOpts(v, opts) {
    opts = opts || {};
    var s = foldMarks(v).trim().toLowerCase();
    if (!opts.requireEndMark) s = s.replace(/[.?!]+$/g, "");
    var strip = opts.keepCommas ? /[\s$]/g : /[\s$,]/g;
    s = s.replace(strip, "").replace(/^ca(?=[-.\d])/, "");
    return toFixedNumber(s);
  }
  // Job Search loose match: curly quotes and trailing .!?;: (also just inside a closing quote).
  function normTextLoose(v) {
    var s = String(v || "").trim().toLowerCase()
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\s$,]/g, "")
      .replace(/^ca(?=[-.\d])/, "")
      .replace(/[.!?;:]+(?=["']?$)/, "")
      .replace(/[.!?;:]+$/, "");
    return toFixedNumber(s);
  }
  function matchesChoice(slug, qid, value, hash) { return code(slug, qid, normChoice(value)) === hash; }
  function hashHits(slug, qid, n, hash, tol) {
    if (code(slug, qid, n) === hash) return true;
    var t = Number(tol || 0);
    if (!t || isNaN(Number(n)) || n === "") return false;
    var base = Math.round(Number(n) * 100);
    var steps = Math.round(t * 100);
    for (var k = -steps; k <= steps; k++) {
      if (code(slug, qid, ((base + k) / 100).toFixed(2)) === hash) return true;
    }
    return false;
  }
  // Every fallback is match-only: the classic normText key is always tried first, so existing
  // Word/Excel typeds keep their current match. Fallbacks merged from the Wave 2 courses:
  // trailing-period/dash and quote variants (Bookkeeping, Outlook, Safety, Grants, Job Search) and
  // Workplace Writing's quote-folded / legacy keys.
  // QA kp-1: a unit after the number is dropped only when it is the answer's own unit, named by the
  // input's data-unit (set by the course kit from the label: "50 km in miles" -> mi). Same unit, any
  // usual spelling: "31.1 miles", "31.1 mi" and "31.1mi." pass; "31.1 km" does not. A "%" is a unit too,
  // so it is dropped only on percent answers. Inputs without data-unit (text, money, counts) drop nothing.
  var UNIT_WORDS = {
    "%": "%|percent|per\\s*cent|pct",
    degF: "\\u00b0\\s*f?|degrees?(?:\\s*(?:fahrenheit|f))?|fahrenheit|f",
    degC: "\\u00b0\\s*c?|degrees?(?:\\s*(?:celsius|centigrade|c))?|celsius|centigrade|c",
    km: "km|kms|kilomet(?:re|er)s?",
    m: "m|met(?:re|er)s?",
    cm: "cm|centimet(?:re|er)s?",
    mm: "mm|millimet(?:re|er)s?",
    mi: "mi|miles?",
    ft: "ft|feet|foot|'",
    kg: "kg|kgs|kilograms?|kilos?",
    lb: "lbs?|pounds?",
    L: "l|lit(?:re|er)s?",
    h: "h|hrs?|hours?",
    min: "mins?|minutes?",
    s: "s|secs?|seconds?",
    day: "days?|workdays?|business\\s*days?"
  };
  function unitTail(unit) {
    if (!unit || !Object.prototype.hasOwnProperty.call(UNIT_WORDS, unit)) return null;
    return new RegExp("^(.*?\\d)\\s*(?:" + UNIT_WORDS[unit] + ")\\s*[.!?]?$", "i");
  }
  // QA dc-1: in a number, a comma is a thousands separator only in groups of exactly 3 digits
  // ("1,000", "12,345.50"; not "0,189"). One comma with 1-2 digits after it is a decimal comma ("2,75" = 2.75,
  // "1,5" = 1.5, never 15). Any other comma in a number ("1,0000", "1,5,0") makes it unreadable.
  // Returns the value to check: unchanged, with the decimal comma turned into a point, or null.
  function commaSafe(value) {
    var v = String(value == null ? "" : value).trim();
    var m = v.match(/^([-\u2212(]?\s*(?:CA)?\s*\$?\s*)([\d,]*\d(?:\.\d+)?)(\s*\)?\s*[^\d]*)$/i);
    if (!m || m[2].indexOf(",") === -1) return v;
    if (/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(m[2])) return v;
    if (/^\d+,\d{1,2}$/.test(m[2])) return m[1] + m[2].replace(",", ".") + m[3];
    return null;
  }
  function textCandidates(value, opts) {
    opts = opts || {};
    // Source answer keys write a numeric answer with its tolerance ("13.333 ± 0.01"). When the
    // learner (or a checker) types the key exactly as written, drop that "± tolerance" tail so the
    // number itself is matched; the input's own data-tol still decides the allowed range.
    // Also allow a currency prefix ("CA$12.50 ± 0.01") and a minus before or after it.
    var pm = String(value || "").match(/^\s*(\(?\s*[-\u2212]?\s*(?:CA)?\s*\$?\s*[-\u2212]?\s*[\d.,]+\s*\)?)\s*(?:±|\+\/-)\s*\d*\.?\d+\s*$/i);
    if (pm) value = pm[1];
    var seen = {};
    var cands = [];
    function add(s) {
      if (s === undefined || s === null) return;
      if (!seen.hasOwnProperty(s)) { seen[s] = 1; cands.push(s); }
    }
    var raw = String(value || "");
    if (opts.keepCommas || opts.requireEndMark) {
      // Strict Writing answers: only Writing's own keys, so a comma or end mark that matters
      // is never stripped by a looser fallback.
      add(normTextOpts(raw, opts));
      if (!opts.keepCommas) {
        add(normText(raw));
        add(normText(foldMarks(raw)));
      } else if (!opts.requireEndMark) {
        var core2 = foldMarks(raw).replace(/[.?!]+$/g, "");
        add(normTextOpts(core2, opts));
        add(normTextOpts(core2 + ".", { keepCommas: opts.keepCommas, requireEndMark: true }));
      }
      return cands;
    }
    add(normText(raw));
    var trimmed = raw.trim();
    // Bookkeeping: a trailing sentence period after an amount ("322.00.").
    if (trimmed.charAt(trimmed.length - 1) === ".") add(normText(trimmed.slice(0, -1)));
    // Outlook: strip trailing punctuation, normalise quotes and dashes.
    var cleaned = trimmed.replace(/[.!?]+$/, "");
    var ascii = cleaned.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"');
    var hyphenated = ascii.replace(/[\u2014\u2013]/g, "-");
    [
      cleaned, ascii, hyphenated,
      hyphenated.replace(/-/g, "\u2014"),
      hyphenated.replace(/-/g, "\u2013"),
      hyphenated.replace(/'/g, "\u2019"),
      hyphenated.replace(/'/g, "\u2018"),
      hyphenated.replace(/"/g, "\u201C"),
      hyphenated.replace(/"/g, "\u201D"),
      hyphenated.replace(/'/g, "\u2019").replace(/-/g, "\u2014"),
      hyphenated.replace(/'/g, "\u2019").replace(/-/g, "\u2013")
    ].forEach(function (v) { add(normText(v)); });
    // Job Search.
    add(normTextLoose(raw));
    // Email & Online Safety.
    var safe = raw.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"');
    add(normText(safe));
    add(normText(safe.replace(/[.:;!?]+\s*$/g, "")));
    // Grant Writing.
    add(normText(raw.replace(/[\u2018\u2019\u201A\u201B]/g, "'").replace(/[\u201C\u201D\u201E\u201F]/g, '"').replace(/[.!?]+$/g, "")));
    // Workplace Writing (default options) and its legacy keys.
    add(normTextOpts(raw, {}));
    add(normText(foldMarks(raw)));
    var core = foldMarks(raw).replace(/[.?!]+$/g, "");
    add(normText(core));
    add(normText(core + "."));
    add(normText(core + "?"));
    add(normText(core + "!"));
    wave3Candidates(raw, add);
    // Money written with "CA$" after the minus sign ("-CA$15.75", "- CA$15.75"), or in accounting
    // brackets ("(CA$15.75)", "($15.75)"), is read as the plain negative number. Match-only, and
    // appended last, so every earlier match is unchanged; the sign itself is never dropped.
    var money = raw.trim().match(/^(?:[-\u2212]\s*CA\s*\$|\(\s*(?:CA\s*)?\$?)\s*(\d[\d,]*(?:\.\d+)?)\s*(\)?)$/i);
    if (money && (/^\(/.test(money[0]) === (money[2] === ")"))) add(toFixedNumber("-" + money[1].replace(/,/g, "")));
    // Number forms beyond the classic key, all match-only and appended last (nothing accepted before changes;
    // the key's own tolerance still applies to the value):
    //  - the answer's own unit after the number ("31.1 miles", "62.86 %", "5 hours") is dropped, and only
    //    that unit (see UNIT_WORDS / data-unit): "31.1 km" on a miles answer and "5 apples" stay wrong.
    //  - a decimal comma ("2,75") when it cannot be a thousands separator: one comma with 1-2 digits after
    //    it and no other commas or dots. "1,000" stays one thousand.
    //  - simple fractions and mixed numbers ("1/4", "2 1/4", "-1/2") read as their decimal value, and
    //    ordinal suffixes on whole numbers ("3rd", "1st", "2nd", "4th").
    var bases = [raw.trim()];
    var ut = unitTail(opts.unit);
    var tail = ut ? bases[0].match(ut) : null;
    if (tail) { bases.push(tail[1]); add(normText(tail[1])); add(normTextLoose(tail[1])); }
    bases.forEach(function (b) {
      var dc = b.match(/^([-\u2212]?)\s*(?:CA)?\s*\$?\s*(\d+),(\d{1,2})$/i);
      if (dc) add(toFixedNumber((dc[1] ? "-" : "") + dc[2] + "." + dc[3]));
      var frac = b.match(/^(-?)\s*(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/);
      if (frac && Number(frac[4]) > 0) {
        var fv = Number(frac[2] || 0) + Number(frac[3]) / Number(frac[4]);
        add(toFixedNumber(String((frac[1] ? -1 : 1) * fv)));
      }
      var ord = b.match(/^(\d+)\s*(?:st|nd|rd|th)$/i);
      if (ord) add(toFixedNumber(ord[1]));
    });
    return cands;
  }
  // Wave 3 fallbacks (Everyday Math, Project Management, SIN/CRA, GST/HST, Computers, Work English).
  // All match-only and appended after the classic keys, so Word/Excel/Wave 2 matches never change.
  function wave3Candidates(raw, add) {
    var trimmed = String(raw || "").trim();
    // Project Management: its primary key stripped trailing ".,;:!?" before the usual normalisation.
    add(normText(trimmed.replace(/[.,;:!?]+$/, "")));
    // GST/HST: drop "CA$", hyphens and trailing .,;: for amounts and codes.
    var gst = trimmed.toLowerCase().replace(/ca\$/g, "").replace(/[\s$,\-]/g, "").replace(/[.,;:]+$/, "").replace(/^ca(?=[-.\d])/, "");
    add(toFixedNumber(gst));
    // Math and Work English: fold typographic quotes/dashes, then re-run normText with and without
    // the trailing .!? so "12.6." reaches toFixed(2) while "4:30 p.m." keeps its hashed period.
    var folded = trimmed
      .replace(/[\u2018\u2019\u201A]/g, "'")
      .replace(/[\u201C\u201D\u201E"]/g, "")
      .replace(/[\u2013\u2014\u2212]/g, "-");
    add(normText(folded));
    var noTrail = folded.replace(/[.!?]+$/, "");
    add(normText(noTrail));
    add(normText(folded.replace(/([.!?])[.!?]+$/, "$1")));
    add(normText(noTrail + "."));
    // Computers and SIN/CRA: strip or add a trailing mark, then map em dash, en dash, "--" and
    // spaced or unspaced hyphen onto each other (raw kept first so date hyphens still match).
    var strippedMarks = trimmed.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[.:;!?]+\s*$/g, "");
    var base = trimmed.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"');
    var punct = [base, strippedMarks, strippedMarks + ".", base + "."];
    var tokens = [" \u2014 ", " \u2013 ", " -- ", " - ", "\u2014", "\u2013", "--", "-"];
    var dashRe = /(?:\s*(?:\u2014|\u2013|--|-)\s*)/;
    var dashReG = /(?:\s*(?:\u2014|\u2013|--|-)\s*)/g;
    punct.forEach(function (v) {
      add(normText(v));
      if (!dashRe.test(v)) return;
      tokens.forEach(function (t) { add(normText(v.replace(dashReG, t))); });
    });
    // Curly apostrophe + trailing period combinations ("I\u2019ll look into that.").
    [strippedMarks, base].forEach(function (v) {
      var curly = v.replace(/'/g, "\u2019");
      add(normText(curly)); add(normText(curly + ".")); add(normText(v + "."));
    });
  }
  function matchesText(slug, qid, value, hash, tol, opts) {
    value = commaSafe(value);
    if (value === null) return false;
    var cands = textCandidates(value, opts);
    var i;
    for (i = 0; i < cands.length; i++) {
      if (code(slug, qid, cands[i]) === hash) return true;
    }
    for (i = 0; i < cands.length; i++) {
      if (hashHits(slug, qid, cands[i], hash, tol)) return true;
    }
    return false;
  }
  function unseal(sealedHex, slug, qid, answer) {
    if (!sealedHex) return "";
    var k = key(slug, qid, normChoice(answer) + "|explain");
    var data = [];
    for (var i = 0; i < sealedHex.length; i += 2) data.push(parseInt(sealedHex.substr(i, 2), 16));
    var stream = [];
    for (var n = 0; stream.length < data.length; n++) stream = stream.concat(sha256(utf8(k + ":" + n)));
    var out = new Uint8Array(data.map(function (b, j) { return b ^ stream[j]; }));
    try { return new TextDecoder("utf-8", { fatal: true }).decode(out); } catch (err) { return ""; }
  }
  window.LHAnswers = { code: code, normText: normText, matchesChoice: matchesChoice, matchesText: matchesText, unseal: unseal };
})();

/* Interactive lesson blocks. Progress goes through LearnHereData. */
(function () {
  "use strict";

  function api() {
    return window.LearnHereData || window.RangePathData || null;
  }

  function courseId() {
    var gate = document.querySelector("[data-course-gate]");
    return gate ? gate.getAttribute("data-course-gate") : "";
  }

  function learnerId() {
    var store = api();
    var user = store && store.getSessionUser ? store.getSessionUser() : null;
    return user ? user.id : "";
  }

  function remember(itemId, kind) {
    var store = api();
    var who = learnerId();
    var course = courseId();
    if (!store || !who || !course) return;
    store.saveProgress({
      learnerId: who,
      courseId: course,
      itemId: itemId,
      kind: kind,
      status: "done",
      at: new Date().toISOString()
    });
    paintBadges();
  }

  function earned(itemId) {
    var store = api();
    var who = learnerId();
    var course = courseId();
    if (!store || !who || !course || !store.listProgress) return false;
    return store.listProgress(who, course).some(function (row) {
      return row.itemId === itemId && row.status === "done";
    });
  }

  function paintBadges() {
    document.querySelectorAll("[data-badge]").forEach(function (badge) {
      var type = badge.getAttribute("data-when");
      var id = badge.getAttribute("data-when-id");
      var on = false;
      if (type === "simulationComplete") on = earned("sim:" + id);
      if (type === "assignmentTried") on = earned("assignment:" + id) || earned("badge:" + badge.getAttribute("data-badge"));
      if (type === "finalPassed") {
        var store = api();
        var view = store && store.getProgress ? store.getProgress(learnerId(), courseId()) : null;
        on = Boolean(view && view.final && view.final.passed);
      }
      badge.setAttribute("data-earned", on ? "true" : "false");
      var label = badge.getAttribute("data-label") || badge.textContent.replace(/^(Earned: |Not yet: )/, "");
      badge.setAttribute("data-label", label);
      badge.textContent = (on ? "Earned: " : "Not yet: ") + label;
    });
  }

  var LISTEN_LABEL = "Listen to this section";
  // Don't tell Chrome or Edge users to "try Chrome or Edge".
  function isChromeOrEdge() {
    var brands = navigator.userAgentData && navigator.userAgentData.brands;
    if (brands && brands.some(function (b) { return /Chrom|Edge/i.test(b.brand); })) return true;
    return /Chrome\/|Edg\//.test(navigator.userAgent || "") && !/OPR\/|SamsungBrowser/.test(navigator.userAgent || "");
  }
  var PHONE_READER = "your phone's own reader: Select to Speak on Android or Speak Screen on iPhone.";
  var LISTEN_HELP = isChromeOrEdge()
    ? "Read-aloud isn't working right now. Check that your sound is on and that your device has a voice installed, then try again. Or use " + PHONE_READER
    : "Read-aloud isn't working in this browser. Try Chrome or Edge, or " + PHONE_READER;

  function listenStatus(button) {
    var note = button.parentNode && button.parentNode.querySelector(".listen-status");
    if (!note) {
      note = document.createElement("span");
      note.className = "listen-status meta";
      note.setAttribute("role", "status");
      button.insertAdjacentElement("afterend", note);
    }
    return note;
  }

  function sectionText(button) {
    var section = button.closest("section");
    if (!section) return "";
    // Read everything a learner can see in the section, except buttons, form controls and scripts.
    var copy = section.cloneNode(true);
    copy.querySelectorAll("button, input, select, textarea, script, style, [hidden], .visually-hidden, svg, .tryit-mark, .listen-status").forEach(function (node) { node.remove(); });
    copy.querySelectorAll("img[alt]").forEach(function (img) {
      img.replaceWith(document.createTextNode(" Picture: " + img.getAttribute("alt") + ". "));
    });
    copy.querySelectorAll("p, li, h2, h3, h4, legend, label, figcaption, td, th, dt, dd, summary").forEach(function (node) {
      node.appendChild(document.createTextNode(". "));
    });
    return copy.textContent.replace(/\s+/g, " ").replace(/(\.\s*){2,}/g, ". ").trim();
  }

  function setupListen() {
    var buttons = Array.prototype.slice.call(document.querySelectorAll("[data-listen]"));
    if (!buttons.length) return;
    var synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance !== "function") {
      // No speech at all: say so where the button would be, instead of leaving a gap.
      buttons.forEach(function (button) {
        button.hidden = true;
        listenStatus(button).textContent = isChromeOrEdge()
          ? "Read-aloud isn't available here. Use " + PHONE_READER
          : "Read-aloud isn't available in this browser. Try Chrome or Edge, or " + PHONE_READER;
      });
      return;
    }
    function voices() {
      try { return synth.getVoices() || []; } catch (err) { return []; }
    }
    function waitForVoices(done) {
      if (voices().length) return done(voices());
      var finished = false;
      function finish() {
        if (finished) return;
        finished = true;
        done(voices());
      }
      try { synth.addEventListener("voiceschanged", finish, { once: true }); } catch (err) { /* old browsers */ }
      setTimeout(finish, 1200);
    }
    var current = null; // the button that is reading now
    function resetButton(button) {
      button.textContent = LISTEN_LABEL;
      button.setAttribute("aria-pressed", "false");
      button.disabled = false;
      if (current === button) current = null;
    }
    function fail(button) {
      try { synth.cancel(); } catch (err) { /* ignore */ }
      resetButton(button);
      listenStatus(button).textContent = LISTEN_HELP;
    }
    buttons.forEach(function (button) {
      button.hidden = false;
      button.textContent = LISTEN_LABEL;
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", function () {
        if (current === button) {
          // "Stop" is only ever shown while the browser has really started speaking.
          try { synth.cancel(); } catch (err) { /* ignore */ }
          resetButton(button);
          listenStatus(button).textContent = "Stopped.";
          return;
        }
        if (current) { try { synth.cancel(); } catch (err) { /* ignore */ } resetButton(current); }
        var note = listenStatus(button);
        note.textContent = "Starting read-aloud…";
        button.disabled = true;
        waitForVoices(function (list) {
          if (!list.length) { fail(button); return; }
          var text = sectionText(button);
          if (!text) { resetButton(button); note.textContent = "There is nothing to read in this section."; return; }
          var utter = new SpeechSynthesisUtterance(text);
          utter.lang = "en-CA";
          var voice = list.filter(function (v) { return /^en-CA/i.test(v.lang); })[0] || list.filter(function (v) { return /^en/i.test(v.lang); })[0];
          if (voice) utter.voice = voice;
          var started = false;
          var stopped = false;
          utter.onstart = function () {
            started = true;
            current = button;
            button.disabled = false;
            button.textContent = "Stop";
            button.setAttribute("aria-pressed", "true");
            note.textContent = "Reading this section aloud.";
          };
          utter.onend = function () {
            if (stopped) return;
            stopped = true;
            resetButton(button);
            if (started) note.textContent = "Finished reading.";
            else fail(button);
          };
          utter.onerror = function (event) {
            if (stopped) return;
            stopped = true;
            var reason = event && event.error;
            if (reason === "interrupted" || reason === "canceled") { resetButton(button); return; }
            fail(button);
          };
          try { synth.cancel(); synth.speak(utter); } catch (err) { stopped = true; fail(button); return; }
          // Some browsers accept the request and then stay silent. Never leave the learner guessing.
          // If onstart has not fired after 2.5 s, give up and say so, even if the engine claims to be speaking.
          setTimeout(function () {
            if (!started && !stopped) { stopped = true; fail(button); }
          }, 2500);
        });
      });
    });
  }

  function setupChecks() {
    document.querySelectorAll("[data-check]").forEach(function (form) {
      var keyNode = form.querySelector(".check-key");
      var key = {};
      try { key = JSON.parse(keyNode.textContent); } catch (err) { key = {}; }
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        var chosen = form.querySelector("input:checked");
        var live = form.querySelector(".feedback");
        if (!chosen) {
          live.hidden = false;
          live.textContent = "Choose an answer, then check it.";
          return;
        }
        var ok;
        var explain = key.explain || "";
        if (key.hash) {
          ok = window.LHAnswers.matchesChoice(key.course || courseId(), key.qid || form.getAttribute("data-check"), chosen.value, key.hash);
          explain = ok ? window.LHAnswers.unseal(key.sealed, key.course || courseId(), key.qid || form.getAttribute("data-check"), chosen.value) : "Have another look at the section above, then try again.";
        } else {
          ok = chosen.value === key.answer;
        }
        live.hidden = false;
        live.className = ok ? "feedback is-good" : "feedback is-bad";
        live.textContent = (ok ? "That's right. " : "Not quite. ") + explain;
        if (ok) remember("check:" + form.getAttribute("data-check"), "check");
      });
    });
  }

  function showExtra(id) {
    document.querySelectorAll('[data-extra-solved="' + id + '"]').forEach(function (n) { n.hidden = false; });
    document.querySelectorAll('[data-extra-status="' + id + '"]').forEach(function (n) { n.textContent = "Finished on this device."; });
  }
  function view() {
    var store = api();
    var v = store && store.getLearnerView ? store.getLearnerView() : null;
    if (!v || typeof v !== "object") return null;
    v.courses = v.courses || {};
    return v;
  }
  function markExtra(slug, id) {
    remember("extra:" + id, "extra");
    showExtra(id);
  }
  function extraDone(slug, id) {
    var v = view();
    return Boolean(v && v.courses[slug] && v.courses[slug].extra && v.courses[slug].extra[id]);
  }
  window.LHExtra = { done: extraDone };

  // "I tried this" on Practice more and projects: shows the answer file (it does not mark the task finished).
  function showExtraFile(id) {
    document.querySelectorAll('[data-extra-solved="' + id + '"]').forEach(function (n) { n.hidden = false; });
  }
  function extraTried(slug, id) {
    var store = api();
    var who = learnerId();
    if (!store || !who || !store.listProgress) return false;
    return store.listProgress(who, slug).some(function (row) { return row.itemId === "extra-tried:" + id; });
  }

  function setupTryIt() {
    document.querySelectorAll("[data-tryit][data-extra]").forEach(function (form) {
      var slug = form.getAttribute("data-course") || courseId();
      var id = form.getAttribute("data-tryit");
      if (extraDone(slug, id)) showExtra(id);
      else if (extraTried(slug, id)) showExtraFile(id);
    });
    document.querySelectorAll("[data-extra-tried]").forEach(function (button) {
      button.addEventListener("click", function () {
        var id = button.getAttribute("data-extra-tried");
        remember("extra-tried:" + id, "extra-tried");
        showExtraFile(id);
        var form = button.closest("form");
        var result = form && form.querySelector("[data-tryit-result]");
        if (result) { result.className = "feedback"; result.textContent = "Good. The answer file now shows below. Check your work against it."; }
      });
    });
    document.querySelectorAll("[data-tryit]").forEach(function (form) {
      var slug = form.getAttribute("data-course") || courseId();
      var result = form.querySelector("[data-tryit-result]");
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        var inputs = Array.prototype.slice.call(form.querySelectorAll("[data-tryit-input]"));
        var right = 0, empty = 0, firstWrong = null;
        inputs.forEach(function (input) {
          var mark = form.querySelector('[data-tryit-mark="' + input.getAttribute("data-qid") + '"]');
          var value = input.value.trim();
          if (!value) {
            empty += 1;
            input.removeAttribute("aria-invalid");
            if (mark) { mark.textContent = "Not answered yet"; mark.className = "tryit-mark"; }
            return;
          }
          var typedsOpts = {
            keepCommas: input.getAttribute("data-keep-commas") === "1",
            requireEndMark: input.getAttribute("data-require-end") === "1",
            unit: input.getAttribute("data-unit") || ""
          };
          // data-hash may list several accepted hashes (Safety); data-also-hashes adds more (Writing).
          var typedsHashes = String(input.getAttribute("data-hash") || "").split(",")
            .concat(String(input.getAttribute("data-also-hashes") || "").split(","))
            .map(function (h) { return h.trim(); }).filter(Boolean);
          var ok = typedsHashes.some(function (h) {
            return window.LHAnswers.matchesText(slug, input.getAttribute("data-qid"), value, h, input.getAttribute("data-tol"), typedsOpts);
          });
          if (ok) right += 1; else if (!firstWrong) firstWrong = input;
          input.setAttribute("aria-invalid", ok ? "false" : "true");
          if (mark) { mark.textContent = ok ? "Correct" : "Not yet"; mark.className = "tryit-mark " + (ok ? "is-good" : "is-bad"); }
        });
        if (right === inputs.length && form.hasAttribute("data-extra")) {
          result.className = "feedback is-good";
          result.textContent = "All " + right + " answers are right. Well done. The answer file now shows below.";
          markExtra(slug, form.getAttribute("data-tryit"));
        } else if (right === inputs.length) {
          result.className = "feedback is-good";
          result.textContent = "All " + right + " answers are right. Well done. The answer file now shows in Practice files.";
          var done = form.querySelector("[data-assignment-done]");
          if (done) done.click();
          remember("tryit:" + form.getAttribute("data-tryit"), "tryit");
        } else {
          result.className = "feedback is-bad";
          // Outlook gate: when a course marks its answers with data-money, only money answers get the
          // "$" hint. Courses without the attribute (Word, Excel, ...) keep the hint as before.
          var moneyTagged = inputs.some(function (input) { return input.hasAttribute("data-money"); });
          // Live QA m3: untagged courses only get the hint when the task has a number answer.
          var money = moneyTagged
            ? inputs.some(function (input) { return input.getAttribute("data-money") === "1"; })
            : inputs.some(function (input) { return input.getAttribute("data-numeric") === "1"; });
          result.textContent = right + " of " + inputs.length + " right" + (empty ? ", " + empty + " still empty" : "") + ". Check the steps again." + (money ? " Type numbers without the $ sign if you like." : "");
          if (firstWrong) firstWrong.focus();
        }
      });
    });
  }

  function paintRich(root, id) {
    var app = root.querySelector("[data-app]");
    var appName = app ? app.getAttribute("data-app") : "";
    function field(name, text) {
      var el = root.querySelector('[data-field="' + name + '"]');
      if (el) el.textContent = text;
    }
    function slot(name) {
      var el = root.querySelector('[data-slot="' + name + '"]');
      if (el) el.hidden = false;
      return el;
    }
    var sim = root.getAttribute("data-sim") || "";
    var lines = {
      "outlook-new-email": {
        to: "Jordan Lee",
        subject: "Saturday hall setup — can you confirm by Thursday?",
        body: "I can help set up tables this Saturday from 9:00 a.m. to 10:00 a.m. Please let me know if the plan changes."
      },
      "jobsearch-cover-email": {
        to: "jobs@sampletown.example",
        subject: "Weekend Attendant application — Sam Lee",
        body: "I can greet visitors and set up tables on weekends. Resume attached."
      }
    };
    var mine = lines[sim] || {};
    function retitle(text) {
      var el = root.querySelector("[data-app-title]");
      if (el) el.textContent = text;
    }
    function openApp(name) {
      var launch = root.querySelector('[data-slot="launcher"]');
      if (launch) launch.hidden = true;
      slot("doc");
      slot("app");
      var docName = root.querySelector("[data-doc-name]");
      if (docName && name) docName.textContent = name;
    }
    if (id === "start") slot("startmenu");
    if (id === "word") {
      openApp("Document1");
      retitle("Word");
    }
    if (id === "outlook") {
      openApp("");
      retitle("Outlook");
    }
    if (id === "search") slot("results");
    if (id === "title" && appName === "job") field("title", "Weekend Attendant");
    if (id === "title" && appName === "word") {
      var line = slot("title");
      if (line) line.classList.add("is-selected");
    }
    if (id === "place") field("place", "Sampletown");
    if (id === "hours") {
      var other = root.querySelector('[data-job="other"]');
      if (other) other.hidden = true;
    }
    if (id === "sent1") {
      var sentence = slot("sent1");
      if (sentence) sentence.classList.add("is-selected");
    }
    if (id === "bold") {
      var bold = slot("title");
      if (bold) bold.classList.add("is-bold");
    }
    if (id === "bullets") slot("list");
    if (id === "h1") {
      var heading = slot("title");
      if (heading) heading.classList.add("is-heading");
    }
    if (id === "header") slot("header");
    if (id === "pnum" || id === "current") slot("pagenum");
    if (id === "en-ca" || id === "setlang" || id === "review") {
      var proof = slot("proof");
      if (proof && id === "en-ca") proof.textContent = "Proofing: English (Canada)";
    }
    if (id === "table" || id === "grid") slot("table");
    if (id === "headerrow") {
      var table = slot("table");
      if (table) table.classList.add("has-header");
    }
    if (id === "print" || id === "previewok" || id === "file") slot("preview");
    if (id === "pdf" || id === "savecopy") {
      var name = root.querySelector("[data-doc-name]");
      if (name) name.textContent = "notice-practice.pdf";
    }
    if ((id === "save" || id === "savebtn" || id === "docs") && appName === "word") {
      var saved = root.querySelector("[data-doc-name]");
      if (saved) saved.textContent = "hall-booking-practice.docx";
    }
    if (id === "to" && mine.to) field("to", mine.to);
    if ((id === "subject" || id === "subj") && mine.subject) field("subject", mine.subject);
    if (id === "body" && mine.body) field("body", mine.body);
    if (id === "newemail" || id === "reply") slot("compose");
    if (id === "send") {
      var sent = slot("sent");
      if (sent) sent.textContent = "Sent";
    }
    if (id === "mail") {
      slot("mail");
      if (sim === "outlook-open-nav") {
        var calNote = root.querySelector('[data-slot="calendar"]');
        if (calNote) calNote.hidden = true;
      }
    }
    if (id === "calendar") {
      slot("calendar");
      if (sim === "outlook-open-nav") {
        var mailNote = root.querySelector('[data-slot="mail"]');
        if (mailNote) mailNote.hidden = true;
      }
    }
    if (id === "attach" || id === "insert") slot("attached");
    if (id === "flag") {
      var msg = slot("msg");
      if (msg) msg.classList.add("is-flagged");
    }
    if (id === "newfolder" || id === "move") slot("folder");
    if (id === "people" || id === "newcontact" || id === "name") slot("contact");
    if (id === "newappt" || id === "reminder" || id === "title") slot("appt");
  }

  function setupSims() {
    document.querySelectorAll("[data-sim]").forEach(function (root) {
      var keyNode = root.querySelector(".sim-key");
      var config = { steps: [], values: {} };
      try { config = JSON.parse(keyNode.textContent); } catch (err) { config = { steps: [], values: {} }; }
      config.values = config.values || {};
      var index = 0;
      var seqAt = 0;
      var held = "";
      var formula = "";
      var selected = config.start || "A1";
      var committed = false;
      var prompt = root.querySelector("[data-sim-prompt]");
      var live = root.querySelector("[data-sim-feedback]");
      var status = root.querySelector("[data-sim-status]");
      function step() { return config.steps[index]; }
      function sequenceOf(current) {
        if (current.sequence && current.sequence.length) return current.sequence;
        return current.correct || [];
      }
      function move(ref, down, right) {
        var match = /^([A-Z]+)(\d+)$/.exec(ref || "");
        if (!match) return ref;
        var col = match[1].charCodeAt(0) + right;
        var row = Number(match[2]) + down;
        if (col < 65) col = 65;
        if (row < 1) row = 1;
        return String.fromCharCode(col) + row;
      }
      function paint() {
        var box = root.querySelector("[data-name-box]");
        var bar = root.querySelector("[data-formula-input]");
        if (box) box.textContent = selected;
        if (bar) bar.textContent = formula;
        root.querySelectorAll("[data-cell]").forEach(function (cell) {
          var ref = cell.getAttribute("data-cell");
          cell.classList.toggle("is-selected", ref === selected);
          var label = cell.querySelector("[data-cell-value]");
          if (label && Object.prototype.hasOwnProperty.call(config.values, ref)) label.textContent = config.values[ref];
        });
        if (status) status.textContent = held || "";
      }
      function finishSheet() {
        if (!config.finish) return;
        config.values[config.finish.cell] = config.finish.value;
        formula = config.finish.formula;
        selected = config.finish.cell;
        committed = true;
        paint();
      }
      function applyTap(id) {
        if (/^[A-Z]+\d+$/.test(id)) {
          selected = id;
          if (!committed && formula.charAt(0) === "=") formula += id;
        } else if (id === "equals") {
          formula = "=";
          committed = false;
        } else if (id === "plus") {
          formula += "+";
        } else if (id === "autosum") {
          formula = config.finish ? config.finish.formula : "=SUM(B2:B8)";
          committed = false;
        } else if (id === "enter" || id === "tab") {
          var typed = formula.replace(/\s+/g, "");
          if (config.finish && typed === config.finish.formula) finishSheet();
          else if (id === "enter") selected = move(selected, 1, 0);
          else selected = move(selected, 0, 1);
        }
        paint();
      }
      function show() {
        var current = step();
        root.querySelectorAll("[data-hotspot]").forEach(function (button) { button.classList.remove("is-target"); });
        live.textContent = held;
        live.className = held ? "feedback is-good" : "feedback";
        paint();
        if (!current) {
          finishSheet();
          prompt.textContent = "You finished this practice screen.";
          var showMe = root.querySelector("[data-sim-show]");
          if (showMe) showMe.hidden = true;
          var menu = root.querySelector("[data-sim-menu]");
          var empty = root.querySelector("[data-empty-grid]");
          if (config.revealGrid && empty) {
            empty.hidden = false;
            if (menu) menu.hidden = true;
            var first = empty.querySelector("[data-cell='A1']");
            if (first) first.classList.add("is-selected");
          }
          remember("sim:" + root.getAttribute("data-sim"), "simulation");
          return;
        }
        prompt.textContent = (held ? "Next: " : "") + (current.prompt || "");
      }
      function choose(id) {
        var current = step();
        if (!current) return;
        var seq = sequenceOf(current);
        var needed = seq[seqAt];
        if (id !== needed) {
          live.className = "feedback is-bad";
          live.textContent = current.fail || "Not quite. Try the next part of this step.";
          return;
        }
        applyTap(id);
        paintRich(root, id);
        seqAt += 1;
        if (seqAt < seq.length) {
          live.className = "feedback is-good";
          live.textContent = "Kept. Continue this step.";
          return;
        }
        held = current.pass || "That's right.";
        seqAt = 0;
        index += 1;
        show();
      }
      root.querySelectorAll("[data-hotspot]").forEach(function (button) {
        button.addEventListener("click", function () { choose(button.getAttribute("data-hotspot")); });
      });
      var showMe = root.querySelector("[data-sim-show]");
      if (showMe) {
        showMe.addEventListener("click", function () {
          var current = step();
          if (!current) return;
          var seq = sequenceOf(current);
          var needed = seq[seqAt];
          root.querySelectorAll("[data-hotspot]").forEach(function (button) {
            button.classList.toggle("is-target", button.getAttribute("data-hotspot") === needed);
          });
        });
      }
      show();
    });
  }

  function setupOrder() {
    document.querySelectorAll("[data-order]").forEach(function (root) {
      var list = root.querySelector("[data-order-list]");
      var picked = null;
      list.addEventListener("click", function (event) {
        if (event.target.closest("button")) return;
        var item = event.target.closest("[data-order-item]");
        if (!item) return;
        if (!picked) {
          picked = item;
          item.classList.add("is-picked");
          return;
        }
        if (picked === item) {
          picked.classList.remove("is-picked");
          picked = null;
          return;
        }
        list.insertBefore(picked, item);
        picked.classList.remove("is-picked");
        picked = null;
      });
      var keyNode = root.querySelector(".order-key");
      var key = { correct: [], pass: "" };
      try { key = JSON.parse(keyNode.textContent); } catch (err) { key = { correct: [], pass: "" }; }
      var first = list.firstElementChild;
      if (first) list.appendChild(first);
      root.querySelectorAll("[data-move]").forEach(function (button) {
        button.addEventListener("click", function () {
          var item = button.closest("[data-order-item]");
          if (!item) return;
          if (button.getAttribute("data-move") === "up" && item.previousElementSibling) {
            list.insertBefore(item, item.previousElementSibling);
          }
          if (button.getAttribute("data-move") === "down" && item.nextElementSibling) {
            list.insertBefore(item.nextElementSibling, item);
          }
        });
      });
      var check = root.querySelector("[data-order-check]");
      if (!check) return;
      check.addEventListener("click", function () {
        var got = Array.prototype.map.call(list.children, function (item) {
          return item.getAttribute("data-order-item");
        });
        var correct = key.correct || [];
        var ok = got.join(",") === correct.join(",");
        var live = root.querySelector(".feedback");
        live.hidden = false;
        live.className = ok ? "feedback is-good" : "feedback is-bad";
        if (ok) live.textContent = key.pass || "That's right.";
        else {
          var at = 0;
          while (at < correct.length && got[at] === correct[at]) at += 1;
          var should = "";
          Array.prototype.forEach.call(list.children, function (item) {
            if (item.getAttribute("data-order-item") === correct[at]) should = item.querySelector("span").textContent;
          });
          live.textContent = "Not quite. " + (should || "A step") + " still needs to move up.";
        }
        if (ok) remember("order:" + root.getAttribute("data-order"), "order");
      });
    });
  }

  function setupBranch() {
    document.querySelectorAll("[data-branch]").forEach(function (root) {
      var stack = [];
      function show(id) {
        root.querySelectorAll("[data-branch-node]").forEach(function (node) {
          node.hidden = node.getAttribute("data-branch-node") !== id;
        });
      }
      show(root.getAttribute("data-start"));
      root.querySelectorAll("[data-next]").forEach(function (button) {
        button.addEventListener("click", function () {
          var current = root.querySelector("[data-branch-node]:not([hidden])");
          if (current) stack.push(current.getAttribute("data-branch-node"));
          var next = button.getAttribute("data-next");
          show(next);
          syncBack();
          var node = root.querySelector('[data-branch-node="' + next + '"]');
          if (node && !node.querySelector("[data-next]")) remember("branch:" + root.getAttribute("data-branch"), "branch");
        });
      });
      var back = root.querySelector("[data-branch-back]");
      function syncBack() {
        if (!back) return;
        var start = root.getAttribute("data-start");
        var current = root.querySelector("[data-branch-node]:not([hidden])");
        back.hidden = !current || current.getAttribute("data-branch-node") === start;
      }
      syncBack();
      if (back) {
        back.addEventListener("click", function () {
          var prev = stack.pop();
          if (prev) show(prev);
          syncBack();
        });
      }
    });
  }

  function setupCheatPrint() {
    document.querySelectorAll("[data-print-cheat]").forEach(function (button) {
      button.addEventListener("click", function () {
        document.body.classList.add("printing-cheat");
        window.print();
        document.body.classList.remove("printing-cheat");
      });
    });
  }

  setupListen();
  setupChecks();
  setupTryIt();
  setupSims();
  setupOrder();
  setupBranch();
  setupCheatPrint();
  paintBadges();
})();
