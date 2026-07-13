/* =========================================================================
   Flava Catering — shared interaction layer
   One script for all pages. Every feature is feature-detected, so a page
   only runs the behaviors whose markup it actually contains.
   ========================================================================= */
(function () {
  "use strict";

  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var $ = function (sel, ctx) { return (ctx || document).querySelector(sel); };
  var $$ = function (sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); };
  var money = function (n) { return "$" + Math.round(n).toLocaleString("en-US"); };

  /* ---------------------------------------------------------------- Nav */
  (function mobileNav() {
    var header = $(".site-header");
    var toggle = $(".nav-toggle");
    var nav = $("#primary-nav");
    if (!header || !toggle || !nav) return;
    toggle.addEventListener("click", function () {
      var open = header.classList.toggle("nav-open");
      toggle.setAttribute("aria-expanded", String(open));
    });
    $$("a", nav).forEach(function (a) {
      a.addEventListener("click", function () {
        header.classList.remove("nav-open");
        toggle.setAttribute("aria-expanded", "false");
      });
    });
  })();

  /* --------------------------------------------------------------- Year */
  var yearEl = document.getElementById("year");
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  /* -------------------------------------------- Scroll progress + header */
  (function scrollChrome() {
    var header = $(".site-header");
    var bar = document.createElement("div");
    bar.className = "scroll-progress";
    document.body.appendChild(bar);
    var ticking = false;
    function update() {
      var doc = document.documentElement;
      var max = doc.scrollHeight - doc.clientHeight;
      var pct = max > 0 ? (doc.scrollTop / max) * 100 : 0;
      bar.style.width = pct + "%";
      if (header) header.classList.toggle("scrolled", doc.scrollTop > 8);
      ticking = false;
    }
    window.addEventListener("scroll", function () {
      if (!ticking) { window.requestAnimationFrame(update); ticking = true; }
    }, { passive: true });
    update();
  })();

  /* ------------------------------------------------------- Back to top */
  (function backToTop() {
    var btn = document.createElement("button");
    btn.className = "to-top";
    btn.type = "button";
    btn.setAttribute("aria-label", "Back to top");
    btn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
    document.body.appendChild(btn);
    btn.addEventListener("click", function () {
      window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
    });
    window.addEventListener("scroll", function () {
      btn.classList.toggle("show", window.scrollY > 600);
    }, { passive: true });
  })();

  /* ------------------------------------------------ Reveal (staggered) */
  (function reveals() {
    var els = $$(".reveal");
    if (!els.length) return;
    // Stagger siblings that share a parent for a smoother cascade.
    var counts = new Map();
    els.forEach(function (el) {
      var p = el.parentElement;
      var i = counts.get(p) || 0;
      counts.set(p, i + 1);
      if (!reduceMotion) el.style.setProperty("--reveal-delay", Math.min(i * 90, 450) + "ms");
    });
    if (reduceMotion || !("IntersectionObserver" in window)) {
      els.forEach(function (el) { el.classList.add("in"); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
      });
    }, { threshold: 0.12 });
    els.forEach(function (el) { io.observe(el); });
  })();

  /* ----------------------------------------------------------- Scrollspy */
  (function scrollspy() {
    var links = $$('.primary-nav a[href^="#"]');
    if (!links.length || !("IntersectionObserver" in window)) return;
    var map = {};
    var targets = [];
    links.forEach(function (a) {
      var id = a.getAttribute("href").slice(1);
      var sec = id && document.getElementById(id);
      if (sec) { map[id] = a; targets.push(sec); }
    });
    if (!targets.length) return;
    var spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) {
          links.forEach(function (l) { l.classList.remove("active"); });
          var a = map[e.target.id];
          if (a) a.classList.add("active");
        }
      });
    }, { rootMargin: "-45% 0px -50% 0px" });
    targets.forEach(function (t) { spy.observe(t); });
  })();

  /* ------------------------------------------------- Count-up statistics */
  (function counters() {
    var nums = $$("[data-count]");
    if (!nums.length) return;
    function run(el) {
      var target = parseFloat(el.getAttribute("data-count"));
      var suffix = el.getAttribute("data-suffix") || "";
      if (reduceMotion) { el.textContent = target + suffix; return; }
      var start = null, dur = 1400;
      function step(ts) {
        if (start === null) start = ts;
        var p = Math.min((ts - start) / dur, 1);
        var eased = 1 - Math.pow(1 - p, 3);
        el.textContent = Math.round(target * eased) + suffix;
        if (p < 1) requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    }
    if (!("IntersectionObserver" in window)) { nums.forEach(run); return; }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { run(e.target); io.unobserve(e.target); }
      });
    }, { threshold: 0.6 });
    nums.forEach(function (el) { io.observe(el); });
  })();

  /* ------------------------------------------------------- Hero video */
  (function heroVideo() {
    var v = $(".hero-video");
    if (!v || !("IntersectionObserver" in window)) return;
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { v.play().catch(function () {}); }
        else { v.pause(); }
      });
    }, { threshold: 0.05 });
    io.observe(v);
  })();

  /* --------------------------------------------------------- Toast util */
  var toastEl;
  function toast(msg) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.className = "toast";
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    requestAnimationFrame(function () { toastEl.classList.add("show"); });
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { toastEl.classList.remove("show"); }, 2200);
  }

  /* ----------------------------------------------------------- Lightbox */
  (function lightbox() {
    // Upgrade Unsplash URLs to a larger size for the full view.
    function hires(url) {
      if (!url) return url;
      return url.replace(/([?&]w=)\d+/, "$11600").replace(/([?&]q=)\d+/, "$185");
    }
    // Collect items: explicit [data-lightbox] wins; otherwise auto-wire
    // menu/gallery imagery so no per-item markup is needed.
    var items = $$("[data-lightbox]");
    $$(".dish-img").forEach(function (img) {
      if (img.closest("[data-lightbox]")) return;
      var fig = img.closest(".dish") || img;
      fig.setAttribute("data-lightbox", "");
      fig.setAttribute("data-full", hires(img.getAttribute("src") || ""));
      var cap = fig.querySelector(".dish-name");
      fig.setAttribute("data-caption", cap ? cap.textContent.trim() : "");
      items.push(fig);
    });
    $$(".gallery-grid figure").forEach(function (fig) {
      if (fig.hasAttribute("data-lightbox")) return;
      var bg = getComputedStyle(fig).backgroundImage;
      var m = bg && bg.match(/url\(["']?(.*?)["']?\)/);
      if (!m) return;
      fig.setAttribute("data-lightbox", "");
      fig.setAttribute("data-full", hires(m[1]));
      var cap = fig.querySelector("figcaption");
      fig.setAttribute("data-caption", cap ? cap.textContent.trim() : "");
      items.push(fig);
    });
    if (!items.length) return;

    var box = document.createElement("div");
    box.className = "lightbox";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.innerHTML =
      '<button class="lb-btn lb-close" aria-label="Close">&times;</button>' +
      '<button class="lb-btn lb-prev" aria-label="Previous">&#8249;</button>' +
      '<button class="lb-btn lb-next" aria-label="Next">&#8250;</button>' +
      '<img alt="" /><figcaption></figcaption>';
    document.body.appendChild(box);
    var img = $("img", box), cap = $("figcaption", box);
    var idx = 0;

    function show(i) {
      idx = (i + items.length) % items.length;
      var el = items[idx];
      img.src = el.getAttribute("data-full") || "";
      var c = el.getAttribute("data-caption") || "";
      cap.textContent = c;
      cap.style.display = c ? "" : "none";
    }
    function open(i) {
      show(i);
      box.classList.add("open");
      document.body.style.overflow = "hidden";
    }
    function close() {
      box.classList.remove("open");
      document.body.style.overflow = "";
    }
    items.forEach(function (el, i) {
      el.setAttribute("tabindex", "0");
      el.setAttribute("role", "button");
      el.addEventListener("click", function (ev) {
        // Don't hijack clicks on builder controls inside a dish.
        if (ev.target.closest(".dish-actions, .cocktail-select")) return;
        open(i);
      });
      el.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); open(i); }
      });
    });
    $(".lb-close", box).addEventListener("click", close);
    $(".lb-next", box).addEventListener("click", function () { show(idx + 1); });
    $(".lb-prev", box).addEventListener("click", function () { show(idx - 1); });
    box.addEventListener("click", function (e) { if (e.target === box) close(); });
    document.addEventListener("keydown", function (e) {
      if (!box.classList.contains("open")) return;
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") show(idx + 1);
      else if (e.key === "ArrowLeft") show(idx - 1);
    });
  })();

  /* ============================================================ ORDER */
  // Shared cart persisted in localStorage so a menu selection can carry
  // over to the contact form on the home page.
  var STORE = "flava_order_v1";
  function loadCart() {
    try { return JSON.parse(localStorage.getItem(STORE)) || []; }
    catch (e) { return []; }
  }
  function saveCart(c) {
    try { localStorage.setItem(STORE, JSON.stringify(c)); } catch (e) {}
  }
  function cartTotal(c) { return c.reduce(function (s, i) { return s + i.price * i.qty; }, 0); }
  function cartCount(c) { return c.reduce(function (s, i) { return s + i.qty; }, 0); }

  /* ------------------------------------------ Menu: filters + builder */
  (function menuBuilder() {
    function parsePrices(el) {
      if (!el) return null;
      var m = el.textContent.match(/\$\s?(\d+)/g);
      if (!m || m.length < 2) return null;
      return { small: parseInt(m[0].replace(/\D/g, ""), 10), large: parseInt(m[1].replace(/\D/g, ""), 10) };
    }
    var sections = $$(".menu-section");
    // Only sections with dishes AND a two-tier price line (small/large pans)
    // are order-buildable — this keeps the tray off the bartending page.
    var addable = sections.filter(function (s) {
      return $(".dish", s) && parsePrices($(".price-line", s));
    });
    if (!addable.length) return;

    var cart = loadCart();
    var categories = [];

    addable.forEach(function (sec) {
      var prices = parsePrices($(".price-line", sec));
      var category = ($("h2", sec) || {}).textContent ? $("h2", sec).textContent.trim() : "Menu";
      sec.dataset.category = category;
      if (categories.indexOf(category) === -1) categories.push(category);
      if (!prices) return;

      $$(".dish", sec).forEach(function (dish) {
        var name = ($(".dish-name", dish) || {}).textContent ? $(".dish-name", dish).textContent.trim() : "Dish";
        var actions = document.createElement("div");
        actions.className = "dish-actions";
        actions.innerHTML =
          '<div class="size-toggle" role="group" aria-label="Pan size for ' + name + '">' +
            '<button type="button" data-size="Small" class="active">Small <span class="price">' + money(prices.small) + '</span></button>' +
            '<button type="button" data-size="Large">Large <span class="price">' + money(prices.large) + '</span></button>' +
          '</div>' +
          '<button type="button" class="add-btn">Add to order</button>';
        dish.appendChild(actions);

        var size = "Small";
        $$(".size-toggle button", actions).forEach(function (b) {
          b.addEventListener("click", function () {
            $$(".size-toggle button", actions).forEach(function (x) { x.classList.remove("active"); });
            b.classList.add("active");
            size = b.getAttribute("data-size");
          });
        });
        var addBtn = $(".add-btn", actions);
        addBtn.addEventListener("click", function () {
          var price = size === "Large" ? prices.large : prices.small;
          var id = category + "|" + name + "|" + size;
          var found = cart.filter(function (x) { return x.id === id; })[0];
          if (found) found.qty += 1;
          else cart.push({ id: id, name: name, category: category, size: size, price: price, qty: 1 });
          saveCart(cart);
          renderTray();
          addBtn.classList.add("added");
          addBtn.textContent = "Added ✓";
          setTimeout(function () { addBtn.classList.remove("added"); addBtn.textContent = "Add to order"; }, 1100);
          openTray(true);
        });
      });
    });

    /* Category nav — everything stays on the page; a chip scrolls you to
       its food section, and the active chip tracks your scroll position. */
    var bar = document.createElement("div");
    bar.className = "filter-bar";
    var header = $(".site-header");
    var chipMap = {};
    addable.forEach(function (sec, i) {
      if (!sec.id) sec.id = "menu-cat-" + i;
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip" + (i === 0 ? " active" : "");
      chip.textContent = sec.dataset.category;
      chip.setAttribute("data-target", sec.id);
      bar.appendChild(chip);
      chipMap[sec.id] = chip;
    });
    var firstSection = addable[0];
    firstSection.classList.add("has-filter");
    firstSection.parentNode.insertBefore(bar, firstSection);

    // Park the sticky nav directly beneath the sticky header.
    function positionBar() {
      var h = header ? Math.round(header.getBoundingClientRect().height) : 0;
      bar.style.top = h + "px";
    }
    positionBar();
    window.addEventListener("resize", positionBar);

    function stickyOffset() {
      var h = header ? header.getBoundingClientRect().height : 0;
      return h + bar.getBoundingClientRect().height + 10;
    }
    $$(".chip", bar).forEach(function (chip) {
      chip.addEventListener("click", function () {
        var sec = document.getElementById(chip.getAttribute("data-target"));
        if (!sec) return;
        var y = window.scrollY + sec.getBoundingClientRect().top - stickyOffset();
        window.scrollTo({ top: Math.max(0, y), behavior: reduceMotion ? "auto" : "smooth" });
      });
    });

    if ("IntersectionObserver" in window) {
      var spy = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (!e.isIntersecting) return;
          $$(".chip", bar).forEach(function (c) { c.classList.remove("active"); });
          var c = chipMap[e.target.id];
          if (c) c.classList.add("active");
        });
      }, { rootMargin: "-42% 0px -52% 0px" });
      addable.forEach(function (sec) { spy.observe(sec); });
    }

    /* Order tray */
    var tray = document.createElement("div");
    tray.className = "tray";
    tray.innerHTML =
      '<div class="tray-head">' +
        '<span class="tray-icon">🧾</span>' +
        '<span class="tray-summary">Your order<small class="tray-sub"></small></span>' +
        '<span class="tray-total"></span>' +
        '<span class="chevron">▲</span>' +
      '</div>' +
      '<div class="tray-body"><ul class="tray-list"></ul>' +
        '<div class="tray-foot">' +
          '<button type="button" class="btn btn-clear">Clear</button>' +
          '<button type="button" class="btn btn-send">Send order</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(tray);
    var trayHead = $(".tray-head", tray);
    var trayList = $(".tray-list", tray);
    trayHead.addEventListener("click", function () { tray.classList.toggle("open"); });

    function openTray(open) {
      tray.classList.add("visible");
      if (open) tray.classList.add("open");
    }
    function renderTray() {
      var count = cartCount(cart);
      $(".tray-sub", tray).textContent = count + (count === 1 ? " item · estimate" : " items · estimate");
      $(".tray-total", tray).textContent = money(cartTotal(cart));
      if (!count) {
        tray.classList.remove("visible", "open");
        trayList.innerHTML = "";
        return;
      }
      tray.classList.add("visible");
      trayList.innerHTML = cart.map(function (i, idx) {
        return '<li class="tray-item">' +
          '<span class="ti-name">' + i.name + '<span>' + i.category + " · " + i.size + " pan</span></span>" +
          '<span class="stepper">' +
            '<button type="button" data-dec="' + idx + '" aria-label="Decrease">&minus;</button>' +
            '<span class="qty">' + i.qty + "</span>" +
            '<button type="button" data-inc="' + idx + '" aria-label="Increase">+</button>' +
          "</span>" +
          '<span class="ti-price">' + money(i.price * i.qty) + "</span>" +
        "</li>";
      }).join("");
    }
    trayList.addEventListener("click", function (e) {
      var inc = e.target.getAttribute("data-inc");
      var dec = e.target.getAttribute("data-dec");
      if (inc !== null && inc !== undefined) { cart[+inc].qty += 1; }
      else if (dec !== null && dec !== undefined) {
        cart[+dec].qty -= 1;
        if (cart[+dec].qty <= 0) cart.splice(+dec, 1);
      } else return;
      saveCart(cart);
      renderTray();
    });
    $(".btn-clear", tray).addEventListener("click", function () {
      cart.length = 0; saveCart(cart); renderTray();
      toast("Order cleared");
    });
    $(".btn-send", tray).addEventListener("click", function () {
      if (!cart.length) return;
      var lines = cart.map(function (i) {
        return "• " + i.qty + "× " + i.name + " (" + i.category + ", " + i.size + " pan) — " + money(i.price * i.qty);
      });
      var body = "Hi Chef Suga Shane,\n\nI'd like to request a quote on this menu selection:\n\n" +
        lines.join("\n") +
        "\n\nEstimated total: " + money(cartTotal(cart)) +
        "\n\nEvent details (date, guest count, venue):\n\n\n— Sent from flavacatering.com";
      var href = "mailto:hello@flavacatering.com?subject=" +
        encodeURIComponent("Menu order request") + "&body=" + encodeURIComponent(body);
      window.location.href = href;
    });

    renderTray();
    if (cartCount(cart)) openTray(false);
  })();

  /* ---------------------------------- Home: prefill form from saved order */
  (function prefillFromOrder() {
    var form = document.getElementById("inquiry-form");
    if (!form) return;
    var cart = loadCart();
    if (!cart.length) return;
    var textarea = form.querySelector('textarea[name="message"]');
    if (textarea && !textarea.value.trim()) {
      var lines = cart.map(function (i) {
        return "• " + i.qty + "× " + i.name + " (" + i.size + " pan)";
      });
      textarea.value = "My menu selection (est. " + money(cartTotal(cart)) + "):\n" +
        lines.join("\n") + "\n\n";
    }
    var note = document.createElement("p");
    note.className = "order-prefill-note";
    note.innerHTML = "🧾 We carried over " + cartCount(cart) +
      " item" + (cartCount(cart) === 1 ? "" : "s") +
      " from your menu selection — edit anything below before sending.";
    form.insertBefore(note, form.firstChild);
  })();

  /* --------------------------------------------- Contact form handling */
  (function contactForm() {
    var form = document.getElementById("inquiry-form");
    var status = document.getElementById("form-status");
    if (!form) return;
    var INBOX = "hello@flavacatering.com";

    // Per-field inline error slots
    $$("label", form).forEach(function (label) {
      var ctrl = label.querySelector("input, select, textarea");
      if (!ctrl || !ctrl.required) return;
      var err = document.createElement("span");
      err.className = "field-error";
      err.textContent = ctrl.type === "email" ? "Enter a valid email address." : "This field is required.";
      label.appendChild(err);
      ctrl.addEventListener("input", function () {
        if (ctrl.checkValidity()) label.classList.remove("invalid");
      });
    });

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (status) { status.classList.remove("error"); status.textContent = ""; }
      var ok = true;
      $$("label", form).forEach(function (label) {
        var ctrl = label.querySelector("input, select, textarea");
        if (!ctrl || !ctrl.required) return;
        if (!ctrl.checkValidity()) { label.classList.add("invalid"); ok = false; }
        else label.classList.remove("invalid");
      });
      if (!ok) {
        var firstBad = form.querySelector("label.invalid input, label.invalid select, label.invalid textarea");
        if (firstBad) firstBad.focus();
        return;
      }

      var data = new FormData(form);
      var labels = { name: "Name", email: "Email", phone: "Phone", date: "Event date", guests: "Guest count", type: "Event type", message: "Message" };
      var lines = [];
      Object.keys(labels).forEach(function (k) {
        var v = (data.get(k) || "").toString().trim();
        if (v) lines.push(labels[k] + ": " + v);
      });
      var subject = "Event inquiry from " + (data.get("name") || "—");
      var body = lines.join("\n") + "\n\n— Sent from flavacatering.com";
      window.location.href = "mailto:" + INBOX + "?subject=" +
        encodeURIComponent(subject) + "&body=" + encodeURIComponent(body);

      // Clear any carried-over order + show confirmation.
      try { localStorage.removeItem(STORE); } catch (er) {}
      var success = document.createElement("div");
      success.className = "form-success";
      success.innerHTML =
        '<div class="check">✓</div><h3>Thanks — your inquiry is on its way.</h3>' +
        "<p>Your email app should have opened with the details filled in. " +
        "Chef Suga Shane will follow up within one business day.</p>";
      form.replaceWith(success);
    });
  })();

  /* ------------------------------------------------ Bartending estimator */
  (function barEstimator() {
    var root = document.getElementById("bar-estimator");
    if (!root) return;
    var RATE = 50; // $/hr per bartender

    var guests = $("#est-guests", root);
    var hours = $("#est-hours", root);
    var gOut = $("#est-guests-val", root);
    var hOut = $("#est-hours-val", root);
    var outStaff = $("#out-staff", root);
    var outHours = $("#out-hours", root);
    var outCost = $("#out-cost", root);
    var selected = [];

    // Cocktail selection toggles (enhancement of existing cards)
    $$("#signature-cocktails .dish").forEach(function (dish) {
      var name = ($(".dish-name", dish) || {}).textContent ? $(".dish-name", dish).textContent.trim() : "";
      if (!name) return;
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cocktail-select";
      btn.textContent = "+ Add to bar";
      dish.appendChild(btn);
      btn.addEventListener("click", function () {
        var i = selected.indexOf(name);
        if (i === -1) { selected.push(name); btn.classList.add("selected"); btn.textContent = "✓ On the bar"; }
        else { selected.splice(i, 1); btn.classList.remove("selected"); btn.textContent = "+ Add to bar"; }
        var n = $("#est-cocktails", root);
        if (n) n.textContent = selected.length ? selected.length + " cocktail" + (selected.length === 1 ? "" : "s") + " selected" : "No cocktails selected yet";
      });
    });

    function fillTrack(el) {
      var pct = ((el.value - el.min) / (el.max - el.min)) * 100;
      el.style.setProperty("--fill", pct + "%");
    }
    function update() {
      var g = parseInt(guests.value, 10);
      var h = parseInt(hours.value, 10);
      var staff = Math.max(1, Math.ceil(g / 75));
      var cost = staff * h * RATE;
      gOut.textContent = g;
      hOut.textContent = h + (h === 1 ? " hr" : " hrs");
      outStaff.textContent = staff;
      outHours.textContent = h;
      outCost.textContent = money(cost);
      fillTrack(guests); fillTrack(hours);
    }
    guests.addEventListener("input", update);
    hours.addEventListener("input", update);
    update();

    var req = $("#est-request", root);
    if (req) req.addEventListener("click", function () {
      var g = parseInt(guests.value, 10), h = parseInt(hours.value, 10);
      var staff = Math.max(1, Math.ceil(g / 75));
      var cost = staff * h * RATE;
      var body = "Hi Chef Suga Shane,\n\nI'd like to book bar service:\n\n" +
        "Guests: " + g + "\nHours: " + h + "\nBartenders: " + staff +
        "\nEstimated cost: " + money(cost) + " (" + money(RATE) + "/hr per bartender)\n" +
        (selected.length ? "Requested cocktails: " + selected.join(", ") + "\n" : "") +
        "\nEvent details (date, venue):\n\n\n— Sent from flavacatering.com";
      window.location.href = "mailto:hello@flavacatering.com?subject=" +
        encodeURIComponent("Bar service request") + "&body=" + encodeURIComponent(body);
    });
  })();
})();
