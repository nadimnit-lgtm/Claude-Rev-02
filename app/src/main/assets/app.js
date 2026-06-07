/* ==========================================================================
   Azkar TV Display — Revision 02
   Reading engine, navigation, settings, Android TV controls and compact prayer ribbon.
   Offline-first. All assets served from the bundled origin.
   ========================================================================== */
(function () {
  "use strict";

  var LS = "azkartv.v01.settings";
  var LS_POS = "azkartv.v01.pos";

  var THEMES = [
    { id: "dark-ambient",  name: "Dark Ambient",  a: "#0e1413", b: "#c9a85a" },
    { id: "gold-navy",     name: "Gold & Navy",   a: "#0a1428", b: "#e6c168" },
    { id: "haram-light",   name: "Haram Light",   a: "#f4efe6", b: "#b08828" },
    { id: "green-classic", name: "Green Classic", a: "#0c1b14", b: "#57b489" },
    { id: "high-contrast", name: "High Contrast", a: "#000000", b: "#ffe14d" }
  ];

  var CITY_LABEL = {
    auto: "Auto", riyadh: "Riyadh", jeddah: "Jeddah",
    makkah: "Makkah", madinah: "Madinah", dammam: "Dammam"
  };
  // Offline approximate prayer windows (local clock, KSA) — clearly labelled approx.
  var APPROX = {
    riyadh:  { Fajr:"04:30", Dhuhr:"11:55", Asr:"15:20", Maghrib:"18:35", Isha:"20:05" },
    jeddah:  { Fajr:"04:45", Dhuhr:"12:10", Asr:"15:35", Maghrib:"18:50", Isha:"20:20" },
    makkah:  { Fajr:"04:42", Dhuhr:"12:08", Asr:"15:33", Maghrib:"18:48", Isha:"20:18" },
    madinah: { Fajr:"04:38", Dhuhr:"12:05", Asr:"15:28", Maghrib:"18:45", Isha:"20:15" },
    dammam:  { Fajr:"04:18", Dhuhr:"11:45", Asr:"15:10", Maghrib:"18:25", Isha:"19:55" }
  };

  var FLOW_ORDER = ["Azkar", "Dua", "Kalima"];

  var DEFAULTS = {
    theme: "dark-ambient",
    arScale: 1.0, tlScale: 1.0, trScale: 1.0,
    showTranslit: true, showTranslation: true, showSource: true,
    showRibbon: true, tajweed: false, easyView: false, showCopyActions: false,
    autoRotate: false, interval: 25,
    city: "riyadh", deviceMode: "auto",
    flowMode: "mixed",
    mainCategory: "Azkar",
    section: "quranic_duas"
  };

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var state = {
    content: null, sections: null, items: [], buckets: { Azkar: [], Dua: [], Kalima: [] },
    settings: load(), draft: null,
    index: 0, flowStep: 0, autoTimer: null
  };

  function load() {
    try {
      var raw = JSON.parse(localStorage.getItem(LS) || "{}");
      var s = {}; for (var k in DEFAULTS) s[k] = (k in raw) ? raw[k] : DEFAULTS[k];
      return s;
    } catch (e) { return Object.assign({}, DEFAULTS); }
  }
  function save() { try { localStorage.setItem(LS, JSON.stringify(state.settings)); } catch (e) {} }
  function savePos() {
    try {
      localStorage.setItem(LS_POS, JSON.stringify({
        flowMode: state.settings.flowMode,
        mainCategory: state.settings.mainCategory,
        section: state.settings.section,
        index: state.index,
        flowStep: state.flowStep
      }));
    } catch (e) {}
  }

  /* ---- boot -------------------------------------------------------------- */
  function boot() {
    Promise.all([
      fetch("content/content.json").then(function (r) { return r.json(); }),
      fetch("content/sections.json").then(function (r) { return r.json(); })
    ]).then(function (res) {
      state.content = res[0];
      state.sections = res[1];
      applyTheme(state.settings.theme);
      applyDeviceMode();
      document.body.classList.toggle("easy-view", !!state.settings.easyView);
      buildBuckets();
      if (!hasVerifiedTajweed()) state.settings.tajweed = false;
      buildSectionList();
      buildSettings();
      bindGlobal();
      restorePosition();
      applyContentMode(true);
      setupPrayer();
      setTimeout(function () { var s = $("#splash"); s.classList.add("gone"); setTimeout(function(){ s.remove(); }, 500); }, 550);
    }).catch(function (err) {
      var s = $("#splash"); if (s) s.innerHTML = '<div style="color:var(--muted);font-size:14px;padding:24px;text-align:center">Unable to load content.<br>' + (err && err.message || "") + '</div>';
    });
  }

  /* ---- theme ------------------------------------------------------------- */
  function applyTheme(id) { document.body.setAttribute("data-theme", id); }

  function applyDeviceMode() {
    var mode = (state.settings && state.settings.deviceMode) || "auto";
    document.body.classList.remove("device-mobile", "device-tablet", "device-tv");
    var w = window.innerWidth || 0, h = window.innerHeight || 0;
    var detected = "device-mobile";
    if (mode === "tablet") detected = "device-tablet";
    else if (mode === "tv") detected = "device-tv";
    else if (mode === "mobile") detected = "device-mobile";
    else if (Math.max(w, h) >= 1280 && Math.min(w, h) >= 650) detected = "device-tv";
    else if (Math.min(w, h) >= 680 || Math.max(w, h) >= 960) detected = "device-tablet";
    document.body.classList.add(detected);
  }

  function hasVerifiedTajweed() {
    return !!(state.content && state.content.items || []).some(function (it) {
      return it && it.tajweed_html && String(it.tajweed_html).trim();
    });
  }

  /* ---- content flow and category selection ------------------------------- */
  function mainCategoryOf(item) {
    var raw = item && item.main_category;
    if (FLOW_ORDER.indexOf(raw) >= 0) return raw;
    var typ = String((item && item.type) || "").toLowerCase();
    var cat = String((item && item.category) || "").toLowerCase();
    var sec = String((item && item.section) || "").toLowerCase();
    if (typ === "kalima" || cat === "kalima" || sec === "kalima") return "Kalima";
    if (typ === "dua" || cat.indexOf("dua") >= 0 || sec.indexOf("dua") >= 0) return "Dua";
    return "Azkar";
  }

  function buildBuckets() {
    state.buckets = { Azkar: [], Dua: [], Kalima: [] };
    (state.content.items || []).forEach(function (it) {
      var mc = mainCategoryOf(it);
      it.main_category = mc;
      state.buckets[mc].push(it);
    });
  }

  function buildSectionList() {
    var wrap = $("#secList"); wrap.innerHTML = "";
    addFlowButton(wrap, "mixed", "Mixed Flow", "Azkar → Dua → Kalima", totalMainCount());
    FLOW_ORDER.forEach(function (cat) {
      addFlowButton(wrap, "single", cat, "Single Category", (state.buckets[cat] || []).length, cat);
    });
    markFlowButtons();
  }

  function addFlowButton(wrap, mode, label, sub, count, cat) {
    if (!count) return;
    var b = document.createElement("button");
    b.className = "sec-item";
    b.setAttribute("data-mode", mode);
    if (cat) b.setAttribute("data-category", cat);
    b.innerHTML = '<span class="sec-name">' + esc(label) + '<small>' + esc(sub) + '</small></span><span class="sec-count">' + count + '</span>';
    b.addEventListener("click", function () {
      state.settings.flowMode = mode;
      if (cat) state.settings.mainCategory = cat;
      if (mode === "mixed") state.flowStep = 0;
      else state.index = 0;
      applyContentMode(false);
      closeSheets();
    });
    wrap.appendChild(b);
  }

  function totalMainCount() {
    return FLOW_ORDER.reduce(function (sum, cat) { return sum + (state.buckets[cat] || []).length; }, 0);
  }

  function mixedFlowLength() {
    var max = 0;
    FLOW_ORDER.forEach(function (cat) { max = Math.max(max, (state.buckets[cat] || []).length); });
    return max * FLOW_ORDER.length;
  }

  function activeMainCategory() {
    if (state.settings.flowMode === "mixed") return FLOW_ORDER[state.flowStep % FLOW_ORDER.length];
    return state.settings.mainCategory || "Azkar";
  }

  function currentItem() {
    if (state.settings.flowMode === "mixed") {
      var cat = activeMainCategory();
      var bucket = state.buckets[cat] || [];
      if (!bucket.length) return null;
      var itemIndex = Math.floor(state.flowStep / FLOW_ORDER.length) % bucket.length;
      return bucket[itemIndex];
    }
    return state.items[state.index] || null;
  }

  function activeCount() {
    return state.settings.flowMode === "mixed" ? mixedFlowLength() : state.items.length;
  }

  function activePosition() {
    return state.settings.flowMode === "mixed" ? state.flowStep + 1 : state.index + 1;
  }

  function applyContentMode(keepIndex) {
    var mode = state.settings.flowMode === "single" ? "single" : "mixed";
    state.settings.flowMode = mode;
    if (mode === "mixed") {
      state.items = [];
      if (!keepIndex || state.flowStep >= mixedFlowLength()) state.flowStep = 0;
      $("#curSection").textContent = "Mixed Flow";
    } else {
      var cat = FLOW_ORDER.indexOf(state.settings.mainCategory) >= 0 ? state.settings.mainCategory : "Azkar";
      state.settings.mainCategory = cat;
      state.items = (state.buckets[cat] || []).slice();
      if (!keepIndex || state.index >= state.items.length) state.index = 0;
      $("#curSection").textContent = cat;
    }
    markFlowButtons();
    render();
    save();
  }

  function markFlowButtons() {
    $$(".sec-item").forEach(function (el) {
      var mode = el.getAttribute("data-mode");
      var cat = el.getAttribute("data-category");
      var active = state.settings.flowMode === mode && (mode === "mixed" || cat === state.settings.mainCategory);
      el.classList.toggle("active", active);
    });
  }

  /* ---- rendering --------------------------------------------------------- */
  function normalizeSizeMode(mode) {
    mode = String(mode || "normal").toLowerCase();
    if (mode === "medium") return "normal";
    return ({ short: true, normal: true, long: true, very_long: true })[mode] ? mode : "normal";
  }

  function contentSizeMode(it) {
    var declared = normalizeSizeMode(it && it.size_mode);
    var arabicLen = String((it && it.arabic) || "").length;
    var latinLen = String((it && it.transliteration) || "").length + String((it && it.translation) || "").length;
    if (arabicLen > 420 || latinLen > 900) return "very_long";
    if (arabicLen > 250 || latinLen > 560) return declared === "very_long" ? declared : "long";
    if (arabicLen > 135 || latinLen > 320) return (declared === "short") ? "normal" : declared;
    return declared;
  }

  function autoSize(mode, scale) {
    // Base Arabic px per length mode; scaled by user multiplier; bounded.
    mode = normalizeSizeMode(mode);
    var base = { short: 52, normal: 40, long: 32, very_long: 27 }[mode] || 38;
    var w = window.innerWidth, h = window.innerHeight;
    var minDim = Math.min(w, h);
    if (minDim >= 1080) base += 10;
    else if (minDim >= 820) base += 7;
    else if (minDim >= 680) base += 4;
    if (h < 460) base = Math.round(base * 0.72);
    else if (h < 560) base = Math.round(base * 0.85);
    if (state.settings && state.settings.easyView) base = Math.round(base * 1.16);
    return Math.round(base * scale);
  }

  function render() {
    var it = currentItem();
    if (!it) return;
    var s = state.settings;
    var reader = $("#reader");
    var sizeMode = contentSizeMode(it);
    reader.setAttribute("data-size", sizeMode);
    document.body.classList.toggle("easy-view", !!s.easyView);

    // text + scale vars
    var ar = autoSize(sizeMode, s.arScale);
    reader.style.setProperty("--ar-size", ar + "px");
    reader.style.setProperty("--ar-fit-size", ar + "px");
    reader.style.setProperty("--tl-size", Math.round((sizeMode === "short" ? 18 : 16) * s.tlScale * (s.easyView ? 1.08 : 1)) + "px");
    reader.style.setProperty("--tr-size", Math.round((sizeMode === "short" ? 19 : 17) * s.trScale * (s.easyView ? 1.08 : 1)) + "px");

    // Tajweed: only when verified markup exists AND toggle on. None bundled -> plain.
    var arEl = $("#mArabic");
    if (s.tajweed && it.tajweed_html) { arEl.innerHTML = it.tajweed_html; }
    else { arEl.textContent = it.arabic; }

    $("#mCategory").textContent = mainCategoryOf(it);
    $("#mType").textContent = it.category || it.type;
    $("#mTitle").textContent = it.title || "";
    $("#mTitle").classList.toggle("hidden", !it.title);

    setLine("#mTranslit", it.transliteration, s.showTranslit);
    setLine("#mTranslation", it.translation, s.showTranslation);
    $("#mSource").textContent = it.source || "";
    $("#mSource").parentElement.classList.toggle("hidden", !s.showSource || !it.source);
    var copyActions = $("#copyActions");
    if (copyActions) copyActions.classList.toggle("hidden", !s.showCopyActions);

    var rep = $("#mRepeat");
    var r = normalizeRepeat(it.repeat);
    if (r && r > 1) { rep.textContent = "×" + r; rep.classList.remove("hidden"); }
    else rep.classList.add("hidden");

    var v = $("#mVerify");
    v.className = "verify " + it.verification;
    $("#mVerifyText").textContent = ({ authentic: "Authentic", referenced: "Referenced", needs_review: "Needs review" })[it.verification] || "Referenced";

    // progress + counter
    var total = activeCount();
    var pos = activePosition();
    var pct = total > 1 ? ((pos - 1) / (total - 1)) * 100 : 100;
    $("#progressFill").style.width = pct + "%";
    $("#counterText").textContent = pos + " / " + total;

    // Fit visible Arabic text first; long items may still scroll vertically inside the card.
    requestAnimationFrame(function () {
      var sc = $("#readerScroll");
      sc.scrollTop = 0;
      fitReaderText(sizeMode);
      reader.classList.toggle("can-scroll", sc.scrollHeight - sc.clientHeight > 24);
    });
    savePos();
  }

  function fitReaderText(sizeMode) {
    var reader = $("#reader");
    var sc = $("#readerScroll");
    var arEl = $("#mArabic");
    if (!reader || !sc || !arEl) return;
    var start = parseInt(reader.style.getPropertyValue("--ar-size"), 10) || 34;
    var min = { short: 30, normal: 27, long: 23, very_long: 20 }[normalizeSizeMode(sizeMode)] || 26;
    if (state.settings && state.settings.easyView) min = Math.max(min, 24);
    var allowScroll = sizeMode === "long" || sizeMode === "very_long";
    var size = start;
    reader.style.setProperty("--ar-fit-size", size + "px");

    function verticalOverflow() { return sc.scrollHeight > sc.clientHeight + 12; }
    function horizontalOverflow() { return arEl.scrollWidth > arEl.clientWidth + 2; }

    while (size > min && (horizontalOverflow() || (!allowScroll && verticalOverflow()))) {
      size -= 1;
      reader.style.setProperty("--ar-fit-size", size + "px");
    }

    if (allowScroll && horizontalOverflow()) {
      arEl.classList.add("soft-wrap");
    } else {
      arEl.classList.remove("soft-wrap");
    }
  }

  function setLine(sel, text, show) {
    var el = $(sel);
    if (show && text) { el.textContent = text; el.classList.remove("hidden"); }
    else el.classList.add("hidden");
  }

  function normalizeRepeat(value) {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value === "number" && isFinite(value)) {
      var n = Math.floor(value);
      return n > 0 ? n : null;
    }
    if (typeof value === "string") {
      var cleaned = value.trim().toLowerCase();
      if (!cleaned || cleaned === "none" || cleaned === "null" || cleaned === "n/a" || cleaned === "na") return null;
      if (/^\d+$/.test(cleaned)) {
        var parsed = parseInt(cleaned, 10);
        return parsed > 0 ? parsed : null;
      }
    }
    return null;
  }

  function go(delta) {
    var total = activeCount();
    if (!total || total < 2) return;
    var sc = $("#readerScroll");
    var outClass = delta > 0 ? "swap-out-left" : "swap-out-right";
    var inClass = delta > 0 ? "swap-in-left" : "swap-in-right";
    sc.classList.add(outClass);
    setTimeout(function () {
      if (state.settings.flowMode === "mixed") {
        state.flowStep = (state.flowStep + delta + total) % total;
      } else {
        state.index = (state.index + delta + total) % total;
      }
      render();
      sc.classList.remove(outClass);
      sc.classList.add(inClass);
      setTimeout(function () { sc.classList.remove(inClass); }, 280);
    }, 170);
  }

  /* ---- auto rotation ----------------------------------------------------- */
  function setAuto(on) {
    state.settings.autoRotate = on;
    $("#autoFlag").classList.toggle("on", on);
    clearInterval(state.autoTimer);
    if (on) {
      state.autoTimer = setInterval(function () { go(1); }, Math.max(5, state.settings.interval) * 1000);
    }
  }

  /* ---- gestures + keys --------------------------------------------------- */
  function bindGlobal() {
    $("#prevBtn").addEventListener("click", function () { go(-1); pokeAuto(); });
    $("#nextBtn").addEventListener("click", function () { go(1); pokeAuto(); });

    document.addEventListener("keydown", handleKeydown);
    bindSwipeGestures();

    var copyArabic = $("#copyArabic"), copyTranslation = $("#copyTranslation"), copyFull = $("#copyFull");
    if (copyArabic) copyArabic.addEventListener("click", function () { copyCurrent("arabic"); });
    if (copyTranslation) copyTranslation.addEventListener("click", function () { copyCurrent("translation"); });
    if (copyFull) copyFull.addEventListener("click", function () { copyCurrent("full"); });

    // open sheets
    $("#sectionPick").addEventListener("click", function () { openSheet("#sectionSheet"); });
    $("#openSettings").addEventListener("click", openSettings);
    $("#scrim").addEventListener("click", closeSheets);
    $$("[data-close]").forEach(function (b) { b.addEventListener("click", closeSheets); });
    $("#applyBtn").addEventListener("click", applySettings);

    window.addEventListener("resize", function () { applyDeviceMode(); render(); });
    window.addEventListener("orientationchange", function () { setTimeout(function () { applyDeviceMode(); render(); }, 120); });
  }

  function handleKeydown(e) {
    if (anySheetOpen()) {
      if (e.key === "Escape" || e.key === "Backspace") { e.preventDefault(); closeSheets(); }
      return;
    }
    if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); pokeAuto(); }
    else if (e.key === "ArrowRight") { e.preventDefault(); go(1); pokeAuto(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); scrollReader(-1); }
    else if (e.key === "ArrowDown") { e.preventDefault(); scrollReader(1); }
    else if (e.key === "Enter" || e.key === " " || e.key === "Spacebar" || e.key === "MediaPlayPause") {
      e.preventDefault(); toggleAutoFromUser();
    }
  }

  function scrollReader(dir) {
    var sc = $("#readerScroll");
    if (!sc) return;
    sc.scrollBy({ top: dir * Math.max(90, Math.round(sc.clientHeight * 0.38)), behavior: "smooth" });
  }

  function toggleAutoFromUser() {
    setAuto(!state.settings.autoRotate);
    save();
    toast(state.settings.autoRotate ? "Auto-rotation on" : "Auto-rotation paused");
  }

  function bindSwipeGestures() {
    var sx = 0, sy = 0, t0 = 0, longTimer = null, moved = false, activePointer = false;
    var reader = $("#reader");
    if (!reader) return;

    function start(x, y) {
      sx = x; sy = y; t0 = Date.now(); moved = false; activePointer = true;
      clearTimeout(longTimer);
      longTimer = setTimeout(function () { if (!moved) toggleAutoFromUser(); }, 650);
    }
    function move(x, y) {
      if (!activePointer) return;
      if (Math.abs(x - sx) > 8 || Math.abs(y - sy) > 8) { moved = true; clearTimeout(longTimer); }
    }
    function end(x, y) {
      clearTimeout(longTimer); activePointer = false;
      var dx = x - sx, dy = y - sy, dt = Date.now() - t0;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.35 && dt < 850) {
        if (dx < 0) go(1); else go(-1);
        pokeAuto();
      }
    }

    reader.addEventListener("touchstart", function (e) { var t = e.touches[0]; start(t.clientX, t.clientY); }, { passive: true });
    reader.addEventListener("touchmove", function (e) { var t = e.touches[0]; move(t.clientX, t.clientY); }, { passive: true });
    reader.addEventListener("touchend", function (e) { var t = e.changedTouches[0]; end(t.clientX, t.clientY); }, { passive: true });

    if (window.PointerEvent) {
      reader.addEventListener("pointerdown", function (e) {
        if (e.pointerType === "mouse") return;
        start(e.clientX, e.clientY);
      }, { passive: true });
      reader.addEventListener("pointermove", function (e) { move(e.clientX, e.clientY); }, { passive: true });
      reader.addEventListener("pointerup", function (e) { end(e.clientX, e.clientY); }, { passive: true });
      reader.addEventListener("pointercancel", function () { clearTimeout(longTimer); activePointer = false; }, { passive: true });
    }
  }

  function copyCurrent(kind) {
    var it = currentItem(); if (!it) return;
    var text = "";
    if (kind === "arabic") text = it.arabic || "";
    else if (kind === "translation") text = it.translation || "";
    else text = [it.title, it.arabic, it.transliteration, it.translation, it.source].filter(Boolean).join("\n\n");
    copyText(text, kind === "arabic" ? "Arabic copied" : kind === "translation" ? "Translation copied" : "Full item copied");
  }

  function copyText(text, msg) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(msg); }).catch(function () { fallbackCopy(text, msg); });
    } else fallbackCopy(text, msg);
  }

  function fallbackCopy(text, msg) {
    var ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.top = "-1000px";
    document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); toast(msg); } catch (e) { toast("Copy unavailable"); }
    ta.remove();
  }
  function pokeAuto() { if (state.settings.autoRotate) setAuto(true); }

  /* ---- sheets ------------------------------------------------------------ */
  function openSheet(sel) {
    $("#scrim").classList.add("open");
    var sheet = $(sel); sheet.classList.add("open");
    setTimeout(function () {
      var first = sheet.querySelector("button, input, [tabindex]");
      if (first) first.focus({ preventScroll: true });
    }, 60);
  }
  function anySheetOpen() { return $(".sheet.open") != null; }
  function closeSheets() { $("#scrim").classList.remove("open"); $$(".sheet").forEach(function (s) { s.classList.remove("open"); }); }

  function openSettings() {
    state.draft = Object.assign({}, state.settings);
    syncSettingsUI();
    openSheet("#settingsSheet");
  }

  /* ---- settings UI ------------------------------------------------------- */
  function buildSettings() {
    var body = $("#settingsBody");
    body.innerHTML = "";

    // DISPLAY
    var disp = group("Display");
    var tg = document.createElement("div"); tg.className = "theme-grid";
    THEMES.forEach(function (t) {
      var c = document.createElement("button");
      c.className = "theme-card"; c.setAttribute("data-theme-id", t.id);
      c.innerHTML = '<div class="swatch"><div class="a" style="background:' + t.a + '"></div><div class="b" style="background:' + t.b + '"></div></div><div class="tname">' + esc(t.name) + '</div>';
      c.addEventListener("click", function () {
        state.draft.theme = t.id; applyTheme(t.id); markThemes();
      });
      tg.appendChild(c);
    });
    disp.appendChild(rowCustom("Theme", "Dark Ambient is the default. High Contrast is included for low-vision testing.", tg, true));
    disp.appendChild(actionRow("High Contrast Shortcut", "One tap switches the draft theme to High Contrast.", "Use High Contrast", function () {
      state.draft.theme = "high-contrast"; applyTheme("high-contrast"); markThemes();
    }));
    disp.appendChild(toggleRow("Easy View", "Larger Arabic, larger controls, wider spacing, and stronger readability for elderly users.", "easyView", true));
    disp.appendChild(stepperRow("Arabic font", "Hero Arabic text size.", "arScale"));
    disp.appendChild(stepperRow("Translation font", "English translation size.", "trScale"));
    disp.appendChild(stepperRow("Transliteration font", "Latin transliteration size.", "tlScale"));
    body.appendChild(disp);

    // CONTENT
    var cont = group("Content");
    cont.appendChild(segRow("Content flow", "Mixed Flow remains the default: Azkar → Dua → Kalima.", "flowMode",
      [["Mixed", "mixed"], ["Single", "single"]]));
    cont.appendChild(segRow("Single category", "Used only when Content flow is set to Single.", "mainCategory",
      [["Azkar", "Azkar"], ["Dua", "Dua"], ["Kalima", "Kalima"]]));
    cont.appendChild(toggleRow("Show transliteration", "Latin reading aid below Arabic.", "showTranslit"));
    cont.appendChild(toggleRow("Show English translation", "Meaning below the Arabic text.", "showTranslation"));
    cont.appendChild(toggleRow("Show source reference", "Surah, ayah or hadith reference.", "showSource"));
    cont.appendChild(toggleRow("Copy actions", "Optional copy buttons stay hidden unless enabled.", "showCopyActions"));
    if (hasVerifiedTajweed()) {
      cont.appendChild(toggleRow("Tajweed colouring", "Shown only for entries with verified Tajweed markup.", "tajweed"));
    } else {
      cont.appendChild(noteRow("Tajweed colouring", "Hidden in Revision 02 because no verified Tajweed markup is bundled yet."));
    }
    body.appendChild(cont);

    // NAVIGATION
    var nav = group("Navigation");
    nav.appendChild(segRow("Auto-rotation", "Advance items automatically.", "autoRotate",
      [["On", true], ["Off", false]]));
    nav.appendChild(segRow("Rotation interval", "Seconds per item when auto-rotation is on.", "interval",
      [["15s", 15], ["25s", 25], ["40s", 40], ["60s", 60]]));
    nav.appendChild(segRow("Layout", "Force a layout or follow the screen size.", "deviceMode",
      [["Auto", "auto"], ["Mobile", "mobile"], ["Tablet", "tablet"], ["TV", "tv"]]));
    nav.appendChild(noteRow("Remote and swipe", "Left/right changes item. Up/down scrolls long text. Center, Enter, or Space pauses/resumes auto-rotation."));
    body.appendChild(nav);

    // PRAYER TIME
    var pr = group("Prayer");
    pr.appendChild(toggleRow("Compact prayer ribbon", "Slim next-prayer strip under the top bar.", "showRibbon"));
    pr.appendChild(segRow("City", "Manual city for prayer calculation.", "city",
      [["Auto", "auto"], ["Riyadh", "riyadh"], ["Jeddah", "jeddah"], ["Makkah", "makkah"], ["Madinah", "madinah"], ["Dammam", "dammam"]]));
    body.appendChild(pr);

    // ABOUT
    var ab = group("About");
    var about = document.createElement("div"); about.className = "about";
    var meta = state.content || {};
    about.innerHTML =
      '<strong>Azkar TV Display — Revision 02.</strong> A calm offline Islamic reading app for mobile, tablet, and Android TV / Google TV release testing.' +
      '<br><br><strong>Content version:</strong> ' + esc(meta.content_version || "R02.07") +
      '<br><strong>Last updated:</strong> ' + esc(meta.last_updated || "07-Jun-2026") +
      '<br><strong>Total items:</strong> ' + esc(meta.total_items || (state.content.items || []).length) +
      '<br><br>Every entry carries Arabic, transliteration, English translation, source, verification status, category, section, repeat value, and size mode. Content remains marked for scholarly review before public release.' +
      '<br><br>Tajweed colouring remains hidden unless verified Tajweed markup exists in the content data.' +
      '<span class="badge">Revision 02 release-test build</span>';
    ab.appendChild(about);
    body.appendChild(ab);
  }

  function group(title) {
    var g = document.createElement("div"); g.className = "set-group";
    var h = document.createElement("div"); h.className = "grp-title"; h.textContent = title;
    g.appendChild(h); return g;
  }
  function rowCustom(name, desc, control, stacked) {
    var r = document.createElement("div"); r.className = "set-row";
    if (stacked) r.style.flexDirection = "column", r.style.alignItems = "stretch";
    var lab = document.createElement("div"); lab.className = "label";
    lab.innerHTML = '<div class="name">' + esc(name) + '</div>' + (desc ? '<div class="desc">' + esc(desc) + '</div>' : "");
    r.appendChild(lab);
    if (stacked) control.style.marginTop = "12px";
    r.appendChild(control); return r;
  }
  function actionRow(name, desc, label, fn) {
    var b = document.createElement("button"); b.className = "small-action"; b.textContent = label;
    b.addEventListener("click", fn);
    return rowCustom(name, desc, b, false);
  }
  function noteRow(name, desc) {
    var n = document.createElement("div"); n.className = "set-note"; n.textContent = "Verified markup required";
    return rowCustom(name, desc, n, false);
  }
  function toggleRow(name, desc, key, livePreview) {
    var sw = document.createElement("label"); sw.className = "switch";
    var inp = document.createElement("input"); inp.type = "checkbox"; inp.setAttribute("data-key", key);
    var tr = document.createElement("span"); tr.className = "track";
    inp.addEventListener("change", function () {
      state.draft[key] = inp.checked;
      if (livePreview) { applyTheme(state.draft.theme); previewFonts(); document.body.classList.toggle("easy-view", !!state.draft.easyView); }
    });
    sw.appendChild(inp); sw.appendChild(tr);
    return rowCustom(name, desc, sw, false);
  }
  function segRow(name, desc, key, opts) {
    var seg = document.createElement("div"); seg.className = "seg"; seg.setAttribute("data-seg", key);
    opts.forEach(function (o) {
      var b = document.createElement("button"); b.textContent = o[0]; b.setAttribute("data-val", JSON.stringify(o[1]));
      b.addEventListener("click", function () {
        state.draft[key] = o[1];
        $$("button", seg).forEach(function (x) { x.classList.remove("active"); });
        b.classList.add("active");
      });
      seg.appendChild(b);
    });
    return rowCustom(name, desc, seg, false);
  }
  function stepperRow(name, desc, key) {
    var st = document.createElement("div"); st.className = "stepper";
    var minus = document.createElement("button"); minus.textContent = "−"; minus.setAttribute("aria-label", name + " smaller");
    var val = document.createElement("span"); val.className = "val"; val.setAttribute("data-val", key);
    var plus = document.createElement("button"); plus.textContent = "+"; plus.setAttribute("aria-label", name + " larger");
    function clamp(v) { return Math.min(2.0, Math.max(0.7, Math.round(v * 100) / 100)); }
    minus.addEventListener("click", function () { state.draft[key] = clamp(state.draft[key] - 0.1); val.textContent = pct(state.draft[key]); applyTheme(state.draft.theme); previewFonts(); });
    plus.addEventListener("click", function () { state.draft[key] = clamp(state.draft[key] + 0.1); val.textContent = pct(state.draft[key]); applyTheme(state.draft.theme); previewFonts(); });
    st.appendChild(minus); st.appendChild(val); st.appendChild(plus);
    return rowCustom(name, desc, st, false);
  }
  function pct(v) { return Math.round(v * 100) + "%"; }

  // Live preview of font changes while the sheet is open
  function previewFonts() {
    var saved = state.settings; state.settings = state.draft; render(); state.settings = saved;
  }

  function syncSettingsUI() {
    markThemes();
    $$("input[type=checkbox][data-key]").forEach(function (i) { i.checked = !!state.draft[i.getAttribute("data-key")]; });
    $$(".seg[data-seg]").forEach(function (seg) {
      var key = seg.getAttribute("data-seg");
      $$("button", seg).forEach(function (b) {
        b.classList.toggle("active", JSON.stringify(state.draft[key]) === b.getAttribute("data-val"));
      });
    });
    $$(".val[data-val]").forEach(function (v) { v.textContent = pct(state.draft[v.getAttribute("data-val")]); });
  }
  function markThemes() {
    $$(".theme-card").forEach(function (c) { c.classList.toggle("active", c.getAttribute("data-theme-id") === state.draft.theme); });
  }

  function applySettings() {
    state.settings = Object.assign({}, state.draft);
    if (!hasVerifiedTajweed()) state.settings.tajweed = false;
    save();
    applyTheme(state.settings.theme);
    applyDeviceMode();
    document.body.classList.toggle("easy-view", !!state.settings.easyView);
    $("#prayerRibbon").classList.toggle("hide", !state.settings.showRibbon);
    setAuto(state.settings.autoRotate);
    setupPrayer();
    applyContentMode(true);
    closeSheets();
    toast("Settings saved");
  }

  /* ---- prayer ribbon ----------------------------------------------------- */
  function setupPrayer() {
    var s = state.settings;
    $("#prayerRibbon").classList.toggle("hide", !s.showRibbon);
    if (!s.showRibbon) return;
    var city = s.city === "auto" ? "riyadh" : s.city;
    $("#prayerCity").textContent = CITY_LABEL[s.city] || "Riyadh";
    // try online (HTTPS), method 4 = Umm al-Qura
    var online = navigator.onLine;
    if (online) {
      var url = "https://api.aladhan.com/v1/timingsByCity?city=" + encodeURIComponent(CITY_LABEL[city] || "Riyadh") +
                "&country=Saudi%20Arabia&method=4";
      fetch(url).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.data && j.data.timings) { showPrayer(trim5(j.data.timings), false); }
        else showPrayer(APPROX[city], true);
      }).catch(function () { showPrayer(APPROX[city], true); });
    } else {
      showPrayer(APPROX[city], true);
    }
  }
  function trim5(t) { return { Fajr: t.Fajr, Dhuhr: t.Dhuhr, Asr: t.Asr, Maghrib: t.Maghrib, Isha: t.Isha }; }
  function showPrayer(timings, approx) {
    if (!timings) return;
    var order = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"];
    var now = new Date(); var nowMin = now.getHours() * 60 + now.getMinutes();
    var next = null;
    for (var i = 0; i < order.length; i++) {
      var p = timings[order[i]]; if (!p) continue;
      var hm = p.split(":"); var m = parseInt(hm[0], 10) * 60 + parseInt(hm[1], 10);
      if (m >= nowMin) { next = { name: order[i], time: p }; break; }
    }
    if (!next) next = { name: "Fajr", time: timings.Fajr };
    $("#prayerNext").textContent = next.name;
    $("#prayerTime").textContent = next.time;
    $("#prayerApprox").style.display = approx ? "inline-block" : "none";
  }

  /* ---- restore position -------------------------------------------------- */
  function restorePosition() {
    try {
      var p = JSON.parse(localStorage.getItem(LS_POS) || "null");
      if (p) {
        if (p.flowMode === "mixed" || p.flowMode === "single") state.settings.flowMode = p.flowMode;
        if (FLOW_ORDER.indexOf(p.mainCategory) >= 0) state.settings.mainCategory = p.mainCategory;
        if (p.section) state.settings.section = p.section; // retained for older saved settings
        state.index = Math.max(0, p.index || 0);
        state.flowStep = Math.max(0, p.flowStep || 0);
      }
    } catch (e) {}
    $("#prayerRibbon").classList.toggle("hide", !state.settings.showRibbon);
    applyDeviceMode();
    setAuto(state.settings.autoRotate);
  }

  /* ---- utils ------------------------------------------------------------- */
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]; }); }
  var toastTimer = null;
  function toast(msg) {
    var t = $("#toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove("show"); }, 1800);
  }

  // Native back button hook (closes an open sheet before exiting)
  window.onTvBack = function () {
    if (anySheetOpen()) { closeSheets(); return true; }
    return false;
  };

  // Native Android TV center/select hook.
  window.onTvSelect = function () {
    if (anySheetOpen()) return false;
    toggleAutoFromUser();
    return true;
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
