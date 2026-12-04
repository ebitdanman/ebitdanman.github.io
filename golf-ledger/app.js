// Renders the golf ledger from the JSON files in ./data.
// Content lives in data/*.json; this file only turns it into markup.
(function () {
  'use strict';

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fmtDate(iso) { // "2026-11-28" -> "Nov 28, 2026"
    var p = iso.split('-');
    return MONTHS[+p[1] - 1] + ' ' + (+p[2]) + ', ' + p[0];
  }
  function money(cents) {
    return '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }
  function joinMeta(parts) { return parts.filter(Boolean).join(' · '); }
  function tagsHtml(tags) {
    return (tags || []).map(function (t) {
      return '<span class="tag tag-' + esc(t.kind) + '">' + esc(t.label) + '</span>';
    }).join('');
  }
  function stat(n, label, id) {
    return '<div class="stat"><div class="stat-number"' + (id ? ' id="' + id + '"' : '') + '>' + esc(n) +
      '</div><div class="stat-label">' + esc(label) + '</div></div>';
  }
  // One image renders as a single photo; 2+ become a swipeable strip (scroll-snap).
  function photosHtml(images, cls, fallbackAlt) {
    images = (images || []).filter(function (img) { return img && img.src; });
    if (!images.length) return '';
    var n = images.length;
    return '<div class="photos ' + cls + (n > 1 ? ' is-multi' : '') + '">' +
      '<div class="photos-track">' + images.map(function (img, i) {
        var cap = joinMeta([img.caption, img.credit && ('Photo: ' + img.credit)]);
        return '<figure><div class="photo-frame"><img src="' + esc(img.src) + '" alt="' + esc(img.alt || fallbackAlt) + '" loading="lazy">' +
          (n > 1 ? '<span class="photo-count">' + (i + 1) + ' / ' + n + '</span>' : '') + '</div>' +
          (cap ? '<figcaption>' + esc(cap) + '</figcaption>' : '') + '</figure>';
      }).join('') + '</div></div>';
  }

  // ---------- Scores (GHIN + extra_rounds.json) ----------
  function byDateDesc(a, b) { return a.date_played < b.date_played ? 1 : a.date_played > b.date_played ? -1 : 0; }

  // Rounds that never made it into GHIN, reshaped to look like GHIN rounds.
  // They show everywhere scores show, but never feed the index (used = 0, no hi_at_play).
  function normalizeExtras(extras, courses) {
    var byId = {};
    courses.forEach(function (c) { byId[c.id] = c; });
    return (extras || []).filter(function (x) { return byId[x.course]; }).map(function (x) {
      var h = x.holes_played || 18;
      return {
        date_played: x.date_played, course_name: null, _course_id: x.course, _name: byId[x.course].name,
        tee_name: x.tee_name, adjusted_gross_score: x.score, holes_played: h,
        course_rating: x.course_rating, slope_rating: x.slope_rating, pcc: null,
        differential: x.differential, hcp_differential: h === 18 ? x.differential : null,
        used: 0, hi_at_play: null, status: null, _extra: true
      };
    });
  }

  function attachRounds(courses, ghin, extras) {
    var byName = {}, byId = {};
    ((ghin && ghin.rounds) || []).forEach(function (r) { (byName[r.course_name] = byName[r.course_name] || []).push(r); });
    (extras || []).forEach(function (r) { (byId[r._course_id] = byId[r._course_id] || []).push(r); });
    courses.forEach(function (c) {
      var rounds = (byId[c.id] || []).slice();
      (c.ghin_course_names || []).forEach(function (n) { rounds = rounds.concat(byName[n] || []); });
      c._rounds = rounds.sort(byDateDesc);
    });
  }

  function holesOf(r) { return r.holes_played || 18; }

  function scoresHtml(rounds) {
    if (!rounds || !rounds.length) return '';
    // Best/avg compare like with like: 18-hole rounds if there are any, otherwise 9-hole rounds.
    // Partial rounds (e.g. 12 or 17 holes, filled in by GHIN) never count.
    var std = rounds.some(function (r) { return holesOf(r) === 18; }) ? 18 : 9;
    var counted = rounds.filter(function (r) { return holesOf(r) === std && r.adjusted_gross_score != null; });
    var best = counted.length ? Math.min.apply(null, counted.map(function (r) { return r.adjusted_gross_score; })) : null;
    var bestMarked = false;

    var chips = rounds.map(function (r) {
      var h = holesOf(r);
      var isBest = !bestMarked && rounds.length > 1 && h === std && r.adjusted_gross_score === best;
      if (isBest) bestMarked = true;
      var tip = joinMeta([r.tee_name && (r.tee_name + ' tees'), h !== 18 && (h + ' holes'),
        r.differential != null && ('Differential ' + r.differential.toFixed(1))]);
      return '<li class="score' + (isBest ? ' is-best' : '') + (h !== std ? ' is-partial' : '') + '" title="' + esc(tip) + '">' +
        '<span class="score-num">' + esc(r.adjusted_gross_score) + (h !== 18 ? '<span class="score-holes">' + h + 'h</span>' : '') + '</span>' +
        '<span class="score-date">' + fmtDate(r.date_played) + '</span>' +
        (isBest ? '<span class="score-flag">Best</span>' : '') + '</li>';
    }).join('');

    var head;
    if (rounds.length === 1) {
      var r = rounds[0];
      head = '<span class="scores-label">Score</span><span class="scores-summary">' + esc(joinMeta([
        r.tee_name && (r.tee_name + ' tees'), holesOf(r) !== 18 && (holesOf(r) + ' holes'),
        r.differential != null && ('Differential ' + r.differential.toFixed(1))])) + '</span>';
    } else {
      var avg = counted.length ? counted.reduce(function (s, r) { return s + r.adjusted_gross_score; }, 0) / counted.length : null;
      head = '<span class="scores-label">Scores</span><span class="scores-summary">' + esc(joinMeta([
        plural(rounds.length, 'round'), best != null && ('Best ' + best),
        avg != null && counted.length > 1 && ('Avg ' + avg.toFixed(1))])) + '</span>';
    }
    return '<div class="scores' + (rounds.length === 1 ? ' is-single' : '') + '"><div class="scores-head">' + head + '</div>' +
      '<ol class="score-list">' + chips + '</ol></div>';
  }

  // ---------- Played ----------
  function renderPlayed(data, ghin, extras) {
    var tiers = data.tiers;
    var tierIndex = {};
    tiers.forEach(function (t, i) { tierIndex[t.id] = i; });
    // Rank = position after grouping by tier (stable within a tier).
    var courses = data.courses.map(function (c, i) { return { c: c, i: i }; })
      .sort(function (a, b) { return (tierIndex[a.c.tier] - tierIndex[b.c.tier]) || (a.i - b.i); })
      .map(function (x, i) { x.c._rank = i + 1; return x.c; });
    attachRounds(courses, ghin, extras);

    var countries = {}, top100 = 0, majors = 0;
    courses.forEach(function (c) {
      countries[c.country] = 1;
      if (c.current_top100) top100++;
      if ((c.tags || []).some(function (t) { return t.kind === 'major'; })) majors++;
    });

    var html = '<div class="stats">' +
      stat(courses.length, 'Courses Played') + stat(top100, 'Currently Top 100') +
      stat(Object.keys(countries).length, 'Countries') + stat(majors, 'Major Host') + '</div>';

    // Architects, derived from each course's "architects" list.
    var byArch = {}, attributed = 0;
    courses.forEach(function (c) {
      if (c.architects && c.architects.length) attributed++;
      (c.architects || []).forEach(function (a) { (byArch[a] = byArch[a] || []).push(c); });
    });
    var archs = Object.keys(byArch).map(function (a) { return { name: a, courses: byArch[a] }; })
      .sort(function (a, b) { return (b.courses.length - a.courses.length) || (a.courses[0]._rank - b.courses[0]._rank); });
    var multi = archs.filter(function (a) { return a.courses.length > 1; });
    var single = archs.filter(function (a) { return a.courses.length === 1; });
    html += '<section class="architects"><div class="architects-eyebrow">Architects of Record</div>' +
      '<div class="architects-multi">' + multi.map(function (a) {
        return '<div class="arch-row"><div class="arch-count">' + a.courses.length + '</div><div class="arch-info">' +
          '<div class="arch-name">' + esc(a.name) + '</div><div class="arch-courses">' +
          a.courses.map(function (c) { return esc(c.short_name || c.name); }).join(' · ') + '</div></div></div>';
      }).join('') + '</div>' +
      '<div class="architects-single"><div class="single-label">Single Rounds With</div><div class="single-list">' +
      single.map(function (a) { return '<span>' + esc(a.name) + '</span>'; }).join(' · ') + '</div>' +
      '<div class="architects-footnote">' + attributed + ' of ' + courses.length + ' courses with attributed architects · ' +
      (courses.length - attributed) + ' unattributed (mostly munis)</div></div></section>';

    html += '<nav class="tier-nav">' + tiers.map(function (t, i) {
      return '<a href="#' + esc(t.id) + '">' + ROMAN[i] + ' · ' + esc(t.title) + '</a>';
    }).join('') + '</nav>';

    tiers.forEach(function (t, i) {
      var list = courses.filter(function (c) { return c.tier === t.id; });
      html += '<section class="tier" id="' + esc(t.id) + '"><div class="tier-header">' +
        '<div class="tier-mark">Tier ' + ROMAN[i] + '</div><h2 class="tier-title">' + esc(t.title) + '</h2>' +
        '<div class="tier-count">' + plural(list.length, 'course') + '</div></div>' +
        (t.description ? '<p class="tier-desc">' + esc(t.description) + '</p>' : '') +
        '<div class="courses">' + list.map(courseHtml).join('') + '</div></section>';
    });

    document.getElementById('panel-played').innerHTML = html;
    document.querySelector('#tab-played .view-count').textContent = courses.length;
  }

  function courseHtml(c) {
    var price = c.price ? '<div class="course-price"><span class="price-amount">' + esc(c.price.amount) + '</span>' +
      (c.price.note ? ' <span class="price-note">' + esc(c.price.note) + '</span>' : '') + '</div>' : '';
    return '<div class="course"><div class="course-rank">' + c._rank + '</div><div class="course-body">' +
      '<div class="course-name">' + esc(c.name) + (c.current_top100 ? ' <span class="star">★</span>' : '') + '</div>' +
      '<div class="course-meta">' + esc(joinMeta([c.location, c.details])) + '</div>' + price +
      '<div class="course-note">' + esc(c.note) + '</div>' + scoresHtml(c._rounds) + photosHtml(c.images, 'course-photos', c.name) + '</div>' +
      '<div class="course-tags">' + tagsHtml(c.tags) + '</div></div>';
  }

  // ---------- Wish list ----------
  function renderWishlist(list) {
    var countries = {};
    list.forEach(function (w) { if (w.country) countries[w.country] = 1; });
    var html = '<div class="stats stats-2">' + stat(list.length, 'On the List', 'wish-stat-courses') +
      stat(Object.keys(countries).length, 'Countries', 'wish-stat-countries') + '</div>' +
      '<div class="wish-list" id="wish-list">' + list.map(function (w) {
        var facts = (w.facts || []).map(function (f) {
          return '<li><strong>' + esc(f.label) + '</strong><span>' + f.html + '</span></li>'; // html: trusted, may contain links
        });
        if (w.added) facts.push('<li><strong>Added</strong><span>' + fmtDate(w.added) +
          (w.added_via ? ', from ' + esc(w.added_via) : '') + '</span></li>');
        return '<article class="wish-card" data-country="' + esc(w.country) + '">' +
          photosHtml(w.images, 'wish-photos', w.name) +
          '<div class="wish-name">' + esc(w.name) + '</div>' +
          '<div class="wish-meta">' + esc(joinMeta([w.location, w.details])) + '</div>' +
          '<p class="wish-why">' + esc(w.why) + '</p>' +
          '<ul class="wish-facts">' + facts.join('') + '</ul>' +
          '<div class="wish-tags">' + tagsHtml(w.tags) + '</div></article>';
      }).join('') + '</div>';
    document.getElementById('panel-wishlist').innerHTML = html;
    document.getElementById('wish-count').textContent = list.length;
  }

  // ---------- Lessons ----------
  function renderLessons(list) {
    list = list.map(function (l, i) { return { l: l, i: i }; })
      .sort(function (a, b) { return (b.l.date < a.l.date ? -1 : b.l.date > a.l.date ? 1 : a.i - b.i); })
      .map(function (x) { return x.l; });
    var html = '<section class="lessons"><div class="tier-header"><h2 class="tier-title">Golf lessons</h2>' +
      '<div class="tier-count" id="lesson-count">' + plural(list.length, 'lesson') + '</div></div>' +
      '<p class="tier-desc">Newest first.</p><div class="lesson-list">' + list.map(function (l) {
        return '<article class="lesson"><div class="lesson-title">' + esc(l.title) + '</div>' +
          '<p class="lesson-why">' + esc(l.why) + '</p>' +
          '<div class="lesson-source">' + esc(joinMeta([l.where, fmtDate(l.date)])) + '</div></article>';
      }).join('') + '</div></section>';
    document.getElementById('panel-lessons').innerHTML = html;
    document.getElementById('lesson-tab-count').textContent = list.length;
  }

  // ---------- Inventory ----------
  function renderInventory(data) {
    var totalQty = 0, totalCents = 0, groups = '';
    data.categories.forEach(function (cat) {
      var items = data.items.filter(function (it) { return it.category === cat.id; });
      if (!items.length) return;
      var qty = 0, cents = 0, aQty = 0, aCents = 0, hasStatus = false;
      items.forEach(function (it) {
        var q = it.qty || 1, c = Math.round(it.price * 100) * q;
        qty += q; cents += c;
        if (it.status) hasStatus = true;
        if (it.status === 'active') { aQty += q; aCents += c; }
      });
      totalQty += qty; totalCents += cents;
      var count = hasStatus
        ? plural(aQty, 'Active item') + ' (' + money(aCents) + ') | ' + plural(qty, 'total item') + ' (' + money(cents) + ')'
        : plural(qty, 'item') + ' · ' + money(cents);
      groups += '<section class="inv-group"><div class="tier-header"><h2 class="tier-title">' + esc(cat.title) + '</h2>' +
        '<div class="tier-count">' + count + '</div></div><div class="inv-grid">' + items.map(invCard).join('') + '</div></section>';
    });
    document.getElementById('panel-inventory').innerHTML = '<div class="stats stats-2">' +
      stat(totalQty, 'Items', 'inv-stat-units') + stat(money(totalCents), 'Spent, before tax') + '</div>' + groups;
    document.getElementById('inv-tab-count').textContent = totalQty;
  }

  function invCard(it) {
    var img = it.image
      ? '<img src="' + esc(it.image) + '" alt="' + esc(it.name) + '" loading="lazy" width="600" height="600">'
      : '<div class="inv-noimg">No photo</div>';
    var status = it.status ? '<span class="inv-status ' + (it.status === 'active' ? 'on' : 'off') + '">' +
      (it.status === 'active' ? 'Active' : 'Inactive') + '</span>' : '';
    return '<article class="inv-card' + (it.status === 'inactive' ? ' inv-inactive' : '') + '">' +
      '<div class="inv-img">' + img + '</div><div class="inv-body">' +
      '<div class="inv-name">' + esc(it.name) + '</div><div class="inv-detail">' + esc(it.detail) + '</div>' +
      '<div class="inv-meta">' + esc(joinMeta([it.store, fmtDate(it.date)])) + '</div>' +
      '<div class="inv-price">' + money(Math.round(it.price * 100)) + ((it.qty || 1) > 1 ? ' × ' + it.qty : '') + status + '</div>' +
      '</div></article>';
  }

  // ---------- Handicap ----------
  // Everything official comes from GHIN: the index, which rounds count ("used"),
  // and the index on each round's date ("hi_at_play"). We only derive views of it.
  var hcp = null; // { rounds (newest first), profile, nameOf } once rendered

  // 18-hole differential. Extra (non-GHIN) 9-hole rounds have none: their 9-hole number isn't comparable.
  function hcpDiff(r) { return r._extra || r.hcp_differential != null ? r.hcp_differential : r.differential; }
  function fmt1(n) { return n == null ? '–' : (+n).toFixed(1); }
  function signed(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(1); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function bestN(diffs, n) {
    var s = diffs.slice().sort(function (a, b) { return a - b; }).slice(0, n);
    return s.reduce(function (a, b) { return a + b; }, 0) / s.length;
  }

  // What the next round needs: drop the oldest of the last 20, add a new differential d,
  // and find the largest d (to 0.1) whose best-8 average rounds below today's index.
  // Ignores soft/hard caps and ESR, so it's a guide, not a guarantee.
  function nextRoundTarget(rounds, index) {
    var last20 = rounds.slice(0, 20);
    if (last20.length < 20 || index == null) return null;
    var keep = last20.slice(0, 19).map(hcpDiff);
    for (var t = 600; t >= -100; t--) {
      var d = t / 10;
      if (Math.round(bestN(keep.concat([d]), 8) * 10) / 10 < index) return { diff: d, dropping: last20[19] };
    }
    return null;
  }

  // Most-played course + tees among the last 20 rounds, to turn a differential into a score.
  function referenceTees(rounds) {
    var counts = {}, best = null;
    rounds.slice(0, 20).forEach(function (r) {
      if ((r.holes_played || 18) !== 18 || !r.course_rating || !r.slope_rating) return;
      var k = r.course_name + '|' + r.tee_name;
      counts[k] = (counts[k] || 0) + 1;
      if (!best || counts[k] > counts[best.k]) best = { k: k, r: r };
    });
    return best && best.r;
  }
  function scoreForDiff(diff, r) { // highest adjusted gross score whose differential is <= diff
    var s = Math.floor(diff * r.slope_rating / 113 + r.course_rating);
    while ((s + 1 - r.course_rating) * 113 / r.slope_rating <= diff + 1e-9) s++;
    while (s > 0 && Math.round((s - r.course_rating) * 113 / r.slope_rating * 10) / 10 > diff) s--;
    return s;
  }

  function renderHandicap(ghin, courseData, extras) {
    var panel = document.getElementById('panel-handicap');
    if (!ghin || !ghin.profile || !ghin.rounds || !ghin.rounds.length) {
      panel.innerHTML = '<p class="load-error">No GHIN data yet. Run scripts/sync_ghin.py.</p>';
      return;
    }
    // rounds: GHIN only, newest first. Everything index-related reads from this list.
    var rounds = ghin.rounds.slice().sort(byDateDesc);
    rounds.forEach(function (r, i) { r._win = i < 20; r._winEnd = i === 19; });
    var nameOf = {};
    courseData.courses.forEach(function (c) {
      (c.ghin_course_names || []).forEach(function (n) { nameOf[n] = c.name; });
    });
    // all: GHIN + extra rounds, for the table and chart dots.
    var all = rounds.concat(extras || []).sort(byDateDesc);
    hcp = { rounds: rounds, all: all, profile: ghin.profile, nameOf: nameOf, filter: 'all', sort: { key: 'date', dir: -1 } };

    var p = ghin.profile;
    var index = parseFloat(p.handicap_index);
    var low = parseFloat(p.low_hi);
    var full = rounds.filter(function (r) { return (r.holes_played || 18) === 18; });
    var last20full = full.slice(0, 20);
    var avgScore = last20full.reduce(function (s, r) { return s + r.adjusted_gross_score; }, 0) / last20full.length;
    var bestRound = rounds.reduce(function (b, r) { return hcpDiff(r) != null && (!b || hcpDiff(r) < hcpDiff(b)) ? r : b; }, null);
    var year = new Date().getFullYear() + '';
    var firstThisYear = rounds.filter(function (r) { return r.date_played.slice(0, 4) === year && r.hi_at_play != null; }).pop();
    var ytd = firstThisYear && !isNaN(index) ? index - firstThisYear.hi_at_play : null;

    var lowNote = !isNaN(low)
      ? (low === index ? 'Your lowest index yet' : 'Low ' + fmt1(low) + (p.low_hi_date ? ' on ' + fmtDate(p.low_hi_date) : ''))
      : '';
    var html =
      '<section class="hcp-hero">' +
        '<div class="hcp-hero-label">Handicap Index</div>' +
        '<div class="hcp-hero-value">' + esc(p.handicap_index) + '</div>' +
        '<div class="hcp-hero-sub">' + esc(joinMeta([lowNote, 'Official GHIN', p.last_synced_at && ('synced ' + fmtDate(p.last_synced_at.slice(0, 10)))])) + '</div>' +
      '</section>' +
      '<div class="stats">' +
        stat(rounds.length, 'Rounds posted') +
        stat(ytd == null ? '–' : signed(ytd), 'Change in ' + year) +
        stat(isNaN(avgScore) ? '–' : avgScore.toFixed(1), 'Avg score, last 20') +
        stat(bestRound ? fmt1(hcpDiff(bestRound)) : '–', 'Best differential') +
      '</div>';

    var target = nextRoundTarget(rounds, index);
    if (target) {
      var ref = referenceTees(rounds);
      var drop = target.dropping;
      html += '<section class="hcp-next"><div class="hcp-next-label">Next round</div>' +
        '<p class="hcp-next-main">To lower your index, post a differential of <strong>' + fmt1(target.diff) + '</strong> or better' +
        (ref ? ' — about <strong>' + scoreForDiff(target.diff, ref) + '</strong> or lower at ' +
          esc(nameOf[ref.course_name] || ref.course_name) + ' from the ' + esc(ref.tee_name) + ' tees' : '') + '.</p>' +
        '<p class="hcp-next-sub">Drops out of your last 20 next: ' + esc(joinMeta([fmtDate(drop.date_played),
          nameOf[drop.course_name] || drop.course_name, 'differential ' + fmt1(hcpDiff(drop))])) +
        (drop.used ? ' (one of your 8 counting rounds)' : ' (not counting)') + '. Estimate ignores GHIN’s caps.</p></section>';
    }

    html += '<section class="hcp-section"><div class="tier-header"><h2 class="tier-title">Trend</h2>' +
      '<div class="tier-count">Lower is better</div></div>' +
      '<div class="hcp-legend">' +
        '<span class="hcp-key"><span class="key-line"></span>Handicap Index</span>' +
        '<span class="hcp-key"><span class="key-dot is-count"></span>Counting now (8)</span>' +
        '<span class="hcp-key"><span class="key-dot"></span>Other rounds</span>' +
      '</div>' +
      '<div class="hcp-chart" id="hcp-chart" tabindex="0" role="img" aria-label="Handicap Index and round differentials over time. The rounds table below lists every value."></div>' +
      '</section>';

    html += '<section class="hcp-section"><div class="tier-header"><h2 class="tier-title">Rounds</h2>' +
      '<div class="tier-count" id="hcp-count"></div></div>' +
      '<div class="hcp-controls"><label for="hcp-filter">Show</label><select id="hcp-filter">' +
        '<option value="all">All rounds</option><option value="last20">Last 20 (the window)</option>' +
        '<option value="counting">Counting toward index</option><option value="18">18-hole rounds</option>' +
        '<option value="short">9-hole &amp; partial rounds</option></select></div>' +
      '<div class="hcp-table-wrap"><table class="hcp-table"><thead><tr>' +
        th('date', 'Date') + th('course', 'Course') + th('score', 'Score', 'num') + th('diff', 'Differential', 'num') +
        th('rating', 'Rating / Slope', 'num col-opt') + th('pcc', 'PCC', 'num col-opt') + th('hi', 'Index that day', 'num col-opt') +
        '<th scope="col">Counts</th>' +
      '</tr></thead><tbody id="hcp-tbody"></tbody></table></div></section>';

    panel.innerHTML = html;
    document.querySelector('#tab-handicap .view-count').textContent = p.handicap_index;

    document.getElementById('hcp-filter').addEventListener('change', function (e) { hcp.filter = e.target.value; renderRoundsTable(); });
    panel.querySelectorAll('.hcp-table th button').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.dataset.key;
        hcp.sort = { key: k, dir: hcp.sort.key === k ? -hcp.sort.dir : (k === 'course' ? 1 : -1) };
        renderRoundsTable();
      });
    });
    renderRoundsTable();
    if (!document.getElementById('panel-handicap').hidden) drawChart();
  }

  function th(key, label, cls) {
    return '<th scope="col"' + (cls ? ' class="' + cls + '"' : '') + '><button type="button" data-key="' + key + '">' + label +
      '<span class="sort-mark" aria-hidden="true"></span></button></th>';
  }

  function roundName(r) { return r._name || hcp.nameOf[r.course_name] || r.course_name; }

  function renderRoundsTable() {
    var list = hcp.all.map(function (r, i) { return { r: r, i: i }; }).filter(function (x) {
      var h = x.r.holes_played || 18;
      switch (hcp.filter) {
        case 'last20': return !!x.r._win;
        case 'counting': return !!x.r.used;
        case '18': return h === 18;
        case 'short': return h !== 18;
        default: return true;
      }
    });
    var key = hcp.sort.key, dir = hcp.sort.dir;
    var val = {
      date: function (x) { return x.r.date_played + String(1000 - x.i).padStart(4, '0'); },
      course: function (x) { return (roundName(x.r) || '').toLowerCase(); },
      score: function (x) { return x.r.adjusted_gross_score; },
      diff: function (x) { return hcpDiff(x.r); },
      rating: function (x) { return x.r.slope_rating; },
      pcc: function (x) { return x.r.pcc; },
      hi: function (x) { return x.r.hi_at_play; }
    }[key];
    list.sort(function (a, b) {
      var va = val(a), vb = val(b);
      if (va == null) return 1; if (vb == null) return -1;
      return (va < vb ? -1 : va > vb ? 1 : a.i - b.i) * dir;
    });
    var showDivider = key === 'date' && dir === -1 && (hcp.filter === 'all' || hcp.filter === '18');

    var tbody = document.getElementById('hcp-tbody');
    tbody.textContent = '';
    list.forEach(function (x, n) {
      var r = x.r, h = r.holes_played || 18;
      var tr = el('tr');
      if (r.used) tr.className = 'is-counting';
      if (showDivider && x.r._winEnd && n < list.length - 1) tr.className += ' window-end';
      tr.appendChild(el('td', 'col-date', fmtDate(r.date_played)));
      var tdc = el('td', 'col-course');
      tdc.appendChild(el('div', 'rc-name', roundName(r)));
      tdc.appendChild(el('div', 'rc-tees', joinMeta([r.tee_name && (r.tee_name + ' tees'),
        h !== 18 && (h + ' holes'), r.status && r.status !== 'Validated' && 'Under review'])));
      tr.appendChild(tdc);
      tr.appendChild(el('td', 'num', r.adjusted_gross_score));
      var tdd = el('td', 'num', fmt1(hcpDiff(r)));
      if (h !== 18 && r.differential != null) tdd.title = h + '-hole differential ' + fmt1(r.differential) +
        (r._extra ? '' : ', scaled to 18 holes by GHIN');
      tr.appendChild(tdd);
      tr.appendChild(el('td', 'num col-opt', r.course_rating != null ? fmt1(r.course_rating) + ' / ' + r.slope_rating : '–'));
      tr.appendChild(el('td', 'num col-opt', r.pcc == null ? '–' : (r.pcc > 0 ? '+' : '') + r.pcc));
      tr.appendChild(el('td', 'num col-opt', fmt1(r.hi_at_play)));
      var tdk = el('td');
      if (r.used) tdk.appendChild(el('span', 'badge-count', 'Counts'));
      tr.appendChild(tdk);
      tbody.appendChild(tr);
    });
    document.getElementById('hcp-count').textContent = plural(list.length, 'round');
    document.querySelectorAll('.hcp-table th button').forEach(function (b) {
      var on = b.dataset.key === key;
      b.parentNode.setAttribute('aria-sort', on ? (dir === 1 ? 'ascending' : 'descending') : 'none');
      b.querySelector('.sort-mark').textContent = on ? (dir === 1 ? '↑' : '↓') : '';
    });
  }

  // SVG chart: index as a step line, each round's 18-hole differential as a dot.
  var SVGNS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs, parent) {
    var e = document.createElementNS(SVGNS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function dayNum(iso) { var p = iso.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]) / 864e5; }

  function drawChart() {
    var box = document.getElementById('hcp-chart');
    if (!box || !hcp) return;
    var W = box.clientWidth;
    if (!W) return;
    var H = W < 560 ? 240 : 300;
    var m = { t: 14, r: 44, b: 26, l: 34 };
    var pts = hcp.all.slice().reverse().filter(function (r) { return hcpDiff(r) != null; });
    pts.forEach(function (r) { if (r.hi_at_play != null && r.hi_at_play >= 99) r.hi_at_play = null; }); // GHIN "NH"
    var today = new Date().toISOString().slice(0, 10);
    var x0 = dayNum(pts[0].date_played) - 20, x1 = dayNum(today) + 10;
    var vals = pts.map(hcpDiff).concat(pts.map(function (r) { return r.hi_at_play; }).filter(function (v) { return v != null; }));
    var y0 = Math.floor(Math.min.apply(null, vals) / 5) * 5, y1 = Math.ceil(Math.max.apply(null, vals) / 5) * 5;
    var X = function (d) { return m.l + (dayNum(d) - x0) / (x1 - x0) * (W - m.l - m.r); };
    var Y = function (v) { return m.t + (y1 - v) / (y1 - y0) * (H - m.t - m.b); };

    box.textContent = '';
    var s = svg('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, 'aria-hidden': 'true' }, box);
    for (var v = y0; v <= y1; v += 5) {
      svg('line', { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), class: 'grid' }, s);
      svg('text', { x: m.l - 8, y: Y(v) + 4, class: 'tick', 'text-anchor': 'end' }, s).textContent = v;
    }
    var firstYear = +pts[0].date_played.slice(0, 4) + 1, lastYear = +today.slice(0, 4);
    for (var yr = firstYear; yr <= lastYear; yr++) {
      var xx = X(yr + '-01-01');
      svg('line', { x1: xx, x2: xx, y1: H - m.b, y2: H - m.b + 4, class: 'axis' }, s);
      svg('text', { x: xx, y: H - 6, class: 'tick', 'text-anchor': 'middle' }, s).textContent = yr;
    }
    svg('line', { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b, class: 'axis' }, s);

    // Index: step line through each round's "index that day", ending at today's official index.
    var idx = pts.filter(function (r) { return r.hi_at_play != null; });
    var current = parseFloat(hcp.profile.handicap_index);
    var d = '', prevY = null;
    idx.forEach(function (r, i) {
      var px = X(r.date_played), py = Y(r.hi_at_play);
      d += i === 0 ? 'M' + px + ' ' + py : 'H' + px + 'V' + py;
      prevY = py;
    });
    if (!isNaN(current)) d += 'H' + X(today) + 'V' + Y(current);
    svg('path', { d: d, class: 'index-line' }, s);

    var dots = svg('g', {}, s);
    pts.filter(function (r) { return !r.used; }).forEach(function (r) {
      svg('circle', { cx: X(r.date_played), cy: Y(hcpDiff(r)), r: 3.5, class: 'dot' }, dots);
    });
    pts.filter(function (r) { return r.used; }).forEach(function (r) {
      svg('circle', { cx: X(r.date_played), cy: Y(hcpDiff(r)), r: 4.5, class: 'dot is-count' }, dots);
    });
    if (!isNaN(current)) {
      svg('circle', { cx: X(today), cy: Y(current), r: 4.5, class: 'index-end' }, s);
      svg('text', { x: X(today) + 8, y: Y(current) + 4, class: 'end-label' }, s).textContent = current.toFixed(1);
    }

    // Hover / keyboard: crosshair snaps to the nearest round.
    var cross = svg('line', { y1: m.t, y2: H - m.b, class: 'crosshair', visibility: 'hidden' }, s);
    var ring = svg('circle', { r: 7, class: 'focus-ring', visibility: 'hidden' }, s);
    var tip = el('div', 'hcp-tip'); tip.hidden = true; box.appendChild(tip);
    var active = -1;
    function point(i) {
      active = Math.max(0, Math.min(pts.length - 1, i));
      var r = pts[active], px = X(r.date_played), py = Y(hcpDiff(r));
      cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible');
      ring.setAttribute('cx', px); ring.setAttribute('cy', py); ring.setAttribute('visibility', 'visible');
      tip.textContent = '';
      var v = el('div', 'tip-value');
      v.appendChild(el('strong', null, fmt1(hcpDiff(r))));
      v.appendChild(document.createTextNode(' differential' + (r.used ? ' · counts' : '')));
      tip.appendChild(v);
      tip.appendChild(el('div', 'tip-row', fmtDate(r.date_played)));
      tip.appendChild(el('div', 'tip-row', joinMeta([roundName(r), 'shot ' + r.adjusted_gross_score,
        (r.holes_played || 18) !== 18 && (r.holes_played + ' holes')])));
      if (r.hi_at_play != null) {
        var ir = el('div', 'tip-row tip-index');
        ir.appendChild(el('span', 'key-line'));
        ir.appendChild(document.createTextNode('Index that day ' + fmt1(r.hi_at_play)));
        tip.appendChild(ir);
      }
      tip.hidden = false;
      var tw = tip.offsetWidth, left = px + 14;
      if (left + tw > W) left = px - 14 - tw;
      tip.style.left = Math.max(0, left) + 'px';
      tip.style.top = Math.max(0, Math.min(py - 20, H - tip.offsetHeight)) + 'px';
    }
    function hide() { active = -1; cross.setAttribute('visibility', 'hidden'); ring.setAttribute('visibility', 'hidden'); tip.hidden = true; }
    s.addEventListener('pointermove', function (e) {
      var rect = s.getBoundingClientRect(), mx = e.clientX - rect.left, bestI = 0, bestD = Infinity;
      pts.forEach(function (r, i) { var dd = Math.abs(X(r.date_played) - mx); if (dd < bestD) { bestD = dd; bestI = i; } });
      point(bestI);
    });
    s.addEventListener('pointerleave', hide);
    box.onkeydown = function (e) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        point(active < 0 ? pts.length - 1 : active + (e.key === 'ArrowRight' ? 1 : -1));
      } else if (e.key === 'Escape') hide();
    };
    box.onblur = hide;
  }
  var resizeTimer;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { if (!document.getElementById('panel-handicap').hidden) drawChart(); }, 150);
  });

  // ---------- Tabs ----------
  var tabs = document.querySelectorAll('.view-tab');
  var tagline = document.getElementById('tagline');
  var VIEWS = ['played', 'handicap', 'wishlist', 'lessons', 'inventory'];

  function show(view, push) {
    tabs.forEach(function (t) {
      var on = t.dataset.view === view;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    });
    tagline.textContent = tagline.dataset[view];
    if (view === 'handicap') drawChart(); // needs the panel visible to measure its width
    if (push) history.replaceState(null, '', view === 'played' ? location.pathname + location.search : '#' + view);
  }
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () { show(t.dataset.view, true); });
    t.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        var next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
        next.focus(); show(next.dataset.view, true);
      }
    });
  });
  function hashView() { var v = location.hash.slice(1); return VIEWS.indexOf(v) > 0 ? v : null; }
  window.addEventListener('hashchange', function () { show(hashView() || 'played', false); });
  if (hashView()) show(hashView(), false);

  // ---------- Load ----------
  function load(name) {
    return fetch('data/' + name + '.json', { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error(name + '.json: HTTP ' + r.status);
      return r.json();
    });
  }
  // GHIN scores are optional: the ledger still renders if ghin.json is missing.
  var ghin = load('ghin').catch(function () { return null; });
  var extraRounds = load('extra_rounds').catch(function () { return []; });
  Promise.all([load('courses'), load('wishlist'), load('lessons'), load('inventory'), ghin, extraRounds]).then(function (d) {
    var extras = normalizeExtras(d[5], d[0].courses);
    renderPlayed(d[0], d[4], extras);
    renderHandicap(d[4], d[0], extras);
    renderWishlist(d[1]);
    renderLessons(d[2]);
    renderInventory(d[3]);
    // Jump to a tier anchor (e.g. #quality) now that it exists.
    if (location.hash && !hashView()) {
      var el = document.getElementById(location.hash.slice(1));
      if (el) el.scrollIntoView();
    }
  }).catch(function (err) {
    document.querySelectorAll('.view-panel').forEach(function (p) {
      p.innerHTML = '<p class="load-error">Couldn’t load the ledger data (' + esc(err.message) + ').</p>';
    });
  });
})();
