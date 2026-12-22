/* LearnHere Phase 1 client (cookie-session API, cookie-session API only). */
(function () {
  "use strict";

  async function api(method, path, body) {
    var opts = {
      method: method,
      credentials: "same-origin",
      headers: {},
    };
    if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    var res = await fetch(path, opts);
    var data = null;
    try {
      data = await res.json();
    } catch (e) {
      data = null;
    }
    return { ok: res.ok, status: res.status, data: data };
  }

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatDate(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    var months = ["January","February","March","April","May","June","July","August","September","October","November","December"];
    return d.getDate() + " " + months[d.getMonth()] + " " + d.getFullYear();
  }

  function safeNextPath(raw, fallback) {
    var fb = fallback || "../my-courses/";
    if (!raw || typeof raw !== "string") return fb;
    var trimmed = raw.trim();
    if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) return fb;
    if (/[\u0000-\u001F\u007F]/.test(trimmed)) return fb;
    try {
      var u = new URL(trimmed, window.location.origin);
      if (u.origin !== window.location.origin) return fb;
      return u.pathname + u.search + u.hash;
    } catch (e) {
      return fb;
    }
  }

  function formatCad(cents) {
    if (typeof cents !== "number") return "CA$189";
    return "CA$" + (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);
  }

  function setStatus(el, msg, kind) {
    if (!el) return;
    el.hidden = false;
    el.className = "p1-status" + (kind ? " is-" + kind : "");
    el.textContent = msg;
  }

  function siteRoot() {
    var link = document.querySelector('a.brand[href]');
    if (!link) return "/";
    var href = link.getAttribute("href") || "";
    if (!href) return "./";
    return href;
  }

  // QA sy-1: on a slow or busy connection the browser can cancel or fail the account check. Ask again
  // a few times before giving up. A real answer (signed in, or 401 signed out) is used at once; only
  // a request that never answers, or a server error, is retried. If every try fails, authCheckFailed
  // is set so the lesson page can say so instead of silently not saving.
  var authCheckFailed = false;
  var AUTH_RETRY_WAITS = [0, 400, 1200, 2500];
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  async function fetchMe() {
    for (var i = 0; i < AUTH_RETRY_WAITS.length; i++) {
      if (AUTH_RETRY_WAITS[i]) await wait(AUTH_RETRY_WAITS[i]);
      try {
        var res = await api("GET", "/api/auth/me");
        if (res.status < 500) return res;
      } catch (e) {
        // cancelled or offline: try again
      }
    }
    return null;
  }

  async function initNav() {
    var res = await fetchMe();
    if (!res) {
      authCheckFailed = true;
      return null;
    }
    if (!res.ok || !res.data || !res.data.user) return null;
    var user = res.data.user;
    document.querySelectorAll('a[data-nav-account]').forEach(function (a) {
      a.textContent = user.fullName.split(" ")[0] + " (Account)";
    });
    return user;
  }

  function bindEnrolButtons() {
    document.querySelectorAll("[data-enrol-course]").forEach(function (btn) {
      btn.addEventListener("click", async function (ev) {
        ev.preventDefault();
        var slug = btn.getAttribute("data-enrol-course");
        var statusEl = document.querySelector('[data-enrol-status="' + slug + '"]');
        btn.disabled = true;
        try {
          var councilRef = btn.getAttribute("data-council-ref") || "";
          var res = await api("POST", "/api/checkout/create-session", { courseSlug: slug, councilSlug: councilRef || undefined });
          if (res.status === 401) {
            var next = encodeURIComponent(location.pathname);
            location.href = siteRoot() + "account/?next=" + next + "&enrol=" + encodeURIComponent(slug);
            return;
          }
          if (!res.ok) {
            setStatus(statusEl, (res.data && res.data.error) || "Could not start checkout.", "error");
            btn.disabled = false;
            return;
          }
          if (res.data.alreadyEnrolled && res.data.redirectUrl) {
            location.href = res.data.redirectUrl;
            return;
          }
          if (res.data.url) {
            location.href = res.data.url;
          }
        } catch (e) {
          setStatus(statusEl, "Checkout server is not reachable right now.", "error");
          btn.disabled = false;
        }
      });
    });
  }

  async function initAccountPage(currentUser) {
    var rootEl = document.querySelector("[data-phase1-account]");
    if (!rootEl) return;

    var params = new URLSearchParams(location.search);
    var nextUrl = safeNextPath(params.get("next"), "../my-courses/");
    var statusEl = rootEl.querySelector("[data-account-status]");
    var signedInBox = rootEl.querySelector("[data-signed-in-box]");
    var formsBox = rootEl.querySelector("[data-auth-forms]");

    function showSignedIn(user) {
      if (signedInBox) {
        signedInBox.hidden = false;
        signedInBox.querySelector("[data-user-name]").textContent = user.fullName;
        signedInBox.querySelector("[data-user-email]").textContent = user.email;
      }
      if (formsBox) formsBox.hidden = true;
    }

    if (currentUser) showSignedIn(currentUser);

    var loginForm = rootEl.querySelector("#p1-login-form");
    if (loginForm) {
      loginForm.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var email = loginForm.email.value.trim();
        var password = loginForm.password.value;
        var res = await api("POST", "/api/auth/login", { email: email, password: password });
        if (!res.ok) {
          setStatus(statusEl, (res.data && res.data.error) || "Sign in failed.", "error");
          return;
        }
        location.href = nextUrl;
      });
    }

    var signupForm = rootEl.querySelector("#p1-signup-form");
    if (signupForm) {
      signupForm.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var fullName = signupForm.fullName.value.trim();
        var email = signupForm.email.value.trim();
        var password = signupForm.password.value;
        var res = await api("POST", "/api/auth/signup", {
          fullName: fullName,
          email: email,
          password: password,
        });
        if (!res.ok) {
          setStatus(statusEl, (res.data && res.data.error) || "Could not create account.", "error");
          return;
        }
        location.href = nextUrl;
      });
    }

    var resetReqForm = rootEl.querySelector("#p1-reset-request-form");
    if (resetReqForm) {
      resetReqForm.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var res = await api("POST", "/api/auth/reset-request", { email: resetReqForm.email.value.trim() });
        if (!res.ok) {
          setStatus(statusEl, (res.data && res.data.error) || "Reset request failed.", "error");
          return;
        }
        var msg = res.data.message || "Reset instructions prepared.";
        if (res.data.devResetToken) {
          msg += " Local test reset token: " + res.data.devResetToken;
          var tokenInput = rootEl.querySelector('#p1-reset-confirm-form input[name="token"]');
          if (tokenInput) tokenInput.value = res.data.devResetToken;
        }
        setStatus(statusEl, msg, "");
      });
    }

    var resetConfForm = rootEl.querySelector("#p1-reset-confirm-form");
    if (resetConfForm) {
      resetConfForm.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var res = await api("POST", "/api/auth/reset-confirm", {
          token: resetConfForm.token.value.trim(),
          newPassword: resetConfForm.newPassword.value,
        });
        if (!res.ok) {
          setStatus(statusEl, (res.data && res.data.error) || "Reset failed.", "error");
          return;
        }
        setStatus(statusEl, res.data.message || "Password updated. Sign in above.", "");
      });
    }

    var logoutBtn = rootEl.querySelector("[data-logout-btn]");
    if (logoutBtn) {
      logoutBtn.addEventListener("click", async function () {
        await api("POST", "/api/auth/logout");
        location.reload();
      });
    }
  }

  async function initMyCoursesPage() {
    var rootEl = document.querySelector("[data-phase1-my-courses]");
    if (!rootEl) return;

    var statusEl = rootEl.querySelector("[data-portal-status]");
    var coursesEl = rootEl.querySelector("[data-portal-courses]");
    var ordersEl = rootEl.querySelector("[data-portal-orders]");
    var params = new URLSearchParams(location.search);
    if (params.get("checkout") === "success") {
      setStatus(statusEl, "Enrolment confirmed. Your course is ready below.", "");
    }

    var res = await api("GET", "/api/me/courses").catch(function () {
      return { ok: false, status: 0, data: null };
    });
    if (res.status === 401) {
      coursesEl.innerHTML =
        '<div class="p1-panel"><h2>Sign in to view your courses</h2><p>Your enrolled courses, exam results, receipts, and completion certificates live here.</p><a class="btn" href="../account/?next=/my-courses/">Sign in or create account</a></div>';
      return;
    }
    if (!res.ok || !res.data) {
      setStatus(statusEl, "Could not load your courses right now.", "error");
      return;
    }

    var courses = res.data.enrollments || res.data.courses || [];
    if (!courses.length) {
      coursesEl.innerHTML =
        '<div class="p1-panel"><h2>No paid courses yet</h2><p>Every flagship course is CA$189 CAD with Lesson 1 open to preview before you pay.</p><a class="btn" href="../courses/">Browse courses</a></div>';
    } else {
      coursesEl.innerHTML = courses
        .map(function (c) {
          var slug = c.courseSlug || c.slug || "";
          var doneCount = Array.isArray(c.completedLessons)
            ? c.completedLessons.length
            : Number(c.completedLessons || 0);
          var lessonCount = Number(c.lessonCount || 0);
          var pct =
            c.percentComplete != null
              ? Number(c.percentComplete)
              : lessonCount
              ? Math.round((doneCount / lessonCount) * 100)
              : 0;
          var certUrl =
            c.certificate && c.certificate.certificateUrl
              ? ".." + c.certificate.certificateUrl
              : c.certificate
              ? "../certificate/?id=" + encodeURIComponent(c.certificate.certId)
              : "";
          var verifyUrl =
            c.certificate && c.certificate.verifyUrl
              ? ".." + c.certificate.verifyUrl
              : c.certificate
              ? "../verify/?id=" + encodeURIComponent(c.certificate.certId)
              : "";
          var examStatus =
            c.examBestPercent != null
              ? "Best score " + c.examBestPercent + "% (70% needed to pass)"
              : c.attemptsUsed
              ? c.attemptsUsed + " of " + (c.attemptLimit || 2) + " attempts used"
              : doneCount >= lessonCount && lessonCount > 0
              ? "Unlocked — ready to take"
              : "Complete all lessons to unlock";
          var certHtml = c.certificate
            ? '<p><span class="p1-badge">Certificate issued: ' +
              esc(c.certificate.certId) +
              '</span> · <a href="' +
              esc(certUrl) +
              '">Open printable certificate</a> · <a href="' +
              esc(verifyUrl) +
              '">Verify</a></p>'
            : '<p class="meta">Final exam: ' + esc(examStatus) + "</p>";
          return (
            '<article class="p1-panel">' +
            '<h3><a href="../courses/' + esc(slug) + '/">' + esc(c.title || slug) + "</a></h3>" +
            '<p class="meta">' +
            esc(c.hoursLabel || "") +
            (c.hoursLabel ? " · " : "") +
            doneCount +
            " of " +
            lessonCount +
            " lessons completed (" +
            pct +
            "%)</p>" +
            certHtml +
            '<p><a class="btn" href="../courses/' + esc(slug) + '/">Open course</a> ' +
            '<a class="btn btn-secondary" href="../courses/' + esc(slug) + '/final/">' +
            (c.certificate ? "View result and certificate" : "Take final exam") +
            '</a></p>' +
            "</article>"
          );
        })
        .join("");
    }

    var orders = res.data.orders || [];
    if (ordersEl) {
      if (!orders.length) {
        ordersEl.innerHTML = "<p>No payment receipts on file yet.</p>";
      } else {
        ordersEl.innerHTML =
          '<div class="p1-table-wrap" tabindex="0" role="region" aria-label="Payment receipts"><table class="p1-compare"><thead><tr><th>Receipt</th><th>Course</th><th>Amount</th><th>Date</th></tr></thead><tbody>' +
          orders
            .map(function (o) {
              var receipt = o.receiptNumber || o.receipt_number || "";
              var title = o.courseTitle || o.course_title || o.courseSlug || o.course_slug || "";
              var amount = o.amountCents != null ? o.amountCents : o.amount_cents;
              var created = o.createdAt || o.created_at || "";
              var statusTag =
                o.status === "refunded"
                  ? " (Refunded)"
                  : o.status === "partially_refunded"
                  ? " (Partially refunded)"
                  : o.status === "duplicate_needs_refund"
                  ? " (Duplicate — refund pending)"
                  : "";
              return (
                "<tr><td><code>" + esc(receipt) + "</code></td><td>" +
                esc(title + statusTag) + "</td><td>" +
                formatCad(amount) + " " + esc(o.currency || "CAD") + "</td><td>" +
                formatDate(created) + "</td></tr>"
              );
            })
            .join("") +
          "</tbody></table></div>";
      }
    }
  }

  async function initTestCheckoutPage() {
    var rootEl = document.querySelector("[data-phase1-test-checkout]");
    if (!rootEl) return;
    var statusEl = rootEl.querySelector("[data-checkout-status]");
    var detailsEl = rootEl.querySelector("[data-checkout-details]");
    var payBtn = rootEl.querySelector("[data-complete-test-pay]");
    var sessionId = new URLSearchParams(location.search).get("session") || "";
    if (!sessionId) {
      setStatus(statusEl, "Missing checkout session ID.", "error");
      return;
    }
    var res = await api("GET", "/api/checkout/test-session?session=" + encodeURIComponent(sessionId));
    if (!res.ok) {
      setStatus(statusEl, (res.data && res.data.error) || "Could not load test checkout session.", "error");
      return;
    }
    var d = res.data;
    detailsEl.innerHTML =
      "<p><strong>Course:</strong> " + esc(d.courseTitle) + "</p>" +
      "<p><strong>Learner account:</strong> " + esc(d.learnerEmail) + "</p>" +
      (d.councilName ? "<p><strong>Community partner credited:</strong> " + esc(d.councilName) + "</p>" : "") + "<p><strong>Total:</strong> " + formatCad(d.amountCents) + " " + esc(d.currency) + " (local test mode — no real charge)</p>";

    if (payBtn) {
      payBtn.hidden = false;
      payBtn.addEventListener("click", async function () {
        payBtn.disabled = true;
        var comp = await api("POST", "/api/checkout/test-complete", { sessionId: sessionId });
        if (!comp.ok) {
          setStatus(statusEl, (comp.data && comp.data.error) || "Could not complete test enrolment.", "error");
          payBtn.disabled = false;
          return;
        }
        location.href = comp.data.redirectUrl || "../../my-courses/?checkout=success";
      });
    }
  }

  // Exam request timeout: a request that hangs is treated as a network failure.
  var EXAM_LOAD_TIMEOUT_MS = 15000;
  var EXAM_SUBMIT_TIMEOUT_MS = 30000;
  function apiTimed(method, path, body, timeoutMs) {
    if (typeof AbortController !== "function") return api(method, path, body);
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs);
    var opts = { method: method, credentials: "same-origin", headers: {}, signal: ctrl.signal };
    if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    return fetch(path, opts)
      .then(function (res) {
        return res.json().catch(function () { return null; }).then(function (data) {
          return { ok: res.ok, status: res.status, data: data };
        });
      })
      .finally(function () { clearTimeout(timer); });
  }

  function showExamUnavailable(mount, why, slug) {
    mount.innerHTML =
      '<div class="p1-panel" data-exam-unavailable><h2>Final exam unavailable</h2><p>' + esc(why) +
      '</p><p>Try again in a moment. If it keeps happening, contact <a href="mailto:help@learnhere.ca">help@learnhere.ca</a>.</p>' +
      '<p><button type="button" class="btn" data-exam-retry>Try again</button> ' +
      '<a class="btn btn-secondary" href="../">Return to course outline</a></p></div>';
    var retry = mount.querySelector("[data-exam-retry]");
    if (retry) {
      retry.addEventListener("click", function () {
        retry.disabled = true;
        retry.textContent = "Loading…";
        mount.innerHTML = "<p>Loading server-graded final exam…</p>";
        initServerExam();
      });
    }
  }

  async function initServerExam() {
    var mount = document.querySelector("[data-phase1-exam]");
    if (!mount) return;
    var slug = mount.getAttribute("data-phase1-exam");
    var res = await apiTimed("GET", "/api/courses/" + encodeURIComponent(slug) + "/exam", undefined, EXAM_LOAD_TIMEOUT_MS).catch(function () {
      return { ok: false, status: 0, data: null };
    });
    // Status 0: the request failed at the network level (offline, dropped connection, blocked) or
    // timed out. This code only runs when the LearnHere server is serving the site
    // (window.LH_BACKEND === "server"; the static public site makes no /api calls at all and hides
    // this panel), so say what happened instead of leaving "Loading…" on screen.
    if (res.status === 0) {
      showExamUnavailable(
        mount,
        "We could not reach the LearnHere server to load your final exam. Check your internet connection.",
        slug
      );
      return;
    }
    if (res.status === 401) {
      mount.innerHTML =
        '<div class="p1-panel"><h2>Server-graded final exam</h2><p>Sign in to take the official server-graded exam and earn a verifiable completion certificate.</p><a class="btn" href="../../../account/?next=' +
        encodeURIComponent(location.pathname) +
        '">Sign in to take exam</a></div>';
      return;
    }
    if (res.status === 403) {
      var code = res.data && res.data.code;
      if (code === "LESSONS_INCOMPLETE") {
        mount.innerHTML =
          '<div class="p1-panel"><h2>Complete all lessons to unlock the final exam</h2><p>' +
          esc(res.data.error || "Finish every lesson in this course before starting the final exam.") +
          '</p><p><a class="btn" href="../">Return to course outline</a></p></div>';
        return;
      }
      if (code === "ATTEMPT_LIMIT_REACHED") {
        mount.innerHTML =
          '<div class="p1-panel"><h2>Maximum exam attempts reached</h2><p>' +
          esc(res.data.error || "You have used all available attempts for this exam.") +
          '</p>' +
          (/help@learnhere\.ca/.test(String(res.data.error || ""))
            ? ""
            : '<p>Need help? Contact <a href="mailto:help@learnhere.ca">help@learnhere.ca</a>.</p>') +
          '</div>';
        return;
      }
      mount.innerHTML =
        '<div class="p1-panel"><h2>Enrol to unlock the final exam</h2><p>Lesson 1 is open to preview. Enrol in this course (CA$189 CAD) to unlock all lessons, the server-graded final exam, and your verifiable completion certificate.</p><button class="btn" type="button" data-enrol-course="' +
        esc(slug) +
        '">Enrol now — CA$189 CAD</button><div data-enrol-status="' +
        esc(slug) +
        '" hidden></div></div>';
      bindEnrolButtons();
      return;
    }
    // Already passed: the server returns alreadyPassed with the certificate and no questions.
    // Show the result and certificate links instead of leaving "Loading…" on screen.
    if (res.ok && res.data && res.data.alreadyPassed) {
      var cert = res.data.certificate || {};
      var certId = cert.certId ? String(cert.certId) : "";
      var scoreText = typeof cert.scorePercent === "number" ? " Your score: " + esc(cert.scorePercent) + "%." : "";
      mount.innerHTML =
        '<div class="p1-panel" data-exam-passed><h2>You passed this final exam</h2>' +
        "<p>You have already passed the server-graded final exam for this course." + scoreText +
        " Your completion certificate is ready.</p>" +
        (certId
          ? '<p>Certificate ID: <code class="p1-cert-id">' + esc(certId) + "</code></p>" +
            '<p><a class="btn" href="../../../certificate/?id=' + encodeURIComponent(certId) + '">Open printable certificate</a> ' +
            '<a class="btn btn-secondary" href="../../../verify/?id=' + encodeURIComponent(certId) + '">Verify certificate</a></p>'
          : "") +
        '<p><a href="../../../my-courses/">Go to My Courses</a></p></div>';
      return;
    }
    if (!res.ok || !res.data || !res.data.questions || !res.data.questions.length) {
      // Never leave the page on "Loading…": say what happened and what to do next.
      var why = res.data && res.data.error ? res.data.error : "The final exam could not be loaded right now.";
      showExamUnavailable(mount, why, slug);
      return;
    }

    var qHtml = res.data.questions
      .map(function (q, idx) {
        var choices = q.choices
          .map(function (c) {
            return (
              // QA polish: the same option row as the lesson quizzes, so the radio sits beside its answer.
              '<label class="option"><input type="radio" name="q_' + esc(q.id) + '" value="' + esc(c.id) + '"><span>' +
              esc(c.id) + ". " + esc(c.text) + "</span></label>"
            );
          })
          .join("");
        return (
          '<fieldset class="p1-exam-q"><legend>' + (idx + 1) + ". " + esc(q.prompt) + "</legend>" + choices + "</fieldset>"
        );
      })
      .join("");

    mount.innerHTML =
      '<div class="p1-enrol-box"><span class="p1-badge">Server-graded exam · 70% pass mark</span>' +
      "<h2>Official Final Exam</h2><p>Your answers are graded on the LearnHere server. Pass with 70% or higher to receive a permanent, verifiable completion certificate.</p>" +
      '<form id="p1-exam-form">' + qHtml + '<button class="btn" type="submit">Submit final exam</button></form>' +
      '<div data-exam-result hidden></div></div>';

    var form = mount.querySelector("#p1-exam-form");
    var resultEl = mount.querySelector("[data-exam-result]");
    form.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      var submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn && submitBtn.disabled) return;
      var answers = {};
      res.data.questions.forEach(function (q) {
        var picked = form.querySelector('input[name="q_' + q.id + '"]:checked');
        if (picked) answers[q.id] = picked.value;
      });
      var answeredCount = Object.keys(answers).length;
      if (answeredCount < res.data.questions.length) {
        var missing = res.data.questions.length - answeredCount;
        if (!window.confirm("You have " + missing + " unanswered question" + (missing === 1 ? "" : "s") + ". Unanswered questions count as incorrect. Submit anyway?")) {
          return;
        }
      }
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Grading exam...";
      }
      var sub;
      try {
        sub = await api("POST", "/api/courses/" + encodeURIComponent(slug) + "/exam/submit", { answers: answers });
      } catch (e) {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Submit final exam";
        }
        setStatus(resultEl, "Could not reach grading server.", "error");
        return;
      }
      if (!sub.ok) {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Submit final exam";
        }
        setStatus(resultEl, (sub.data && sub.data.error) || "Could not grade exam.", "error");
        return;
      }
      var r = sub.data;
      resultEl.hidden = false;
      resultEl.className = "p1-status" + (r.passed ? "" : " is-warn");
      if (r.passed && r.certificate) {
        resultEl.innerHTML =
          "<strong>Passed: " + r.score + "/" + r.total + " (" + r.percent + "%).</strong> " +
          "Certificate ID: <code>" + esc(r.certificate.certId) + "</code>. " +
          '<a href="../../../certificate/?id=' + encodeURIComponent(r.certificate.certId) + '">Open printable certificate</a> · ' +
          '<a href="../../../verify/?id=' + encodeURIComponent(r.certificate.certId) + '">Verify certificate</a>';
      } else {
        var left = typeof r.attemptsRemaining === "number" ? r.attemptsRemaining : 0;
        resultEl.innerHTML =
          "<strong>Score: " + r.score + "/" + r.total + " (" + r.percent + "%).</strong> " +
          "You need " + r.passMarkPercent + "% to pass. " +
          (left > 0
            ? "You have " + left + " attempt" + (left === 1 ? "" : "s") + " remaining — reload this page when you are ready to try again."
            : "You have used all available attempts for this course. Contact help@learnhere.ca for support.");
      }
    });
  }

  // Optional per-course certificate line from the generated catalogue (certificatePrintNote).
  function coursePrintNote(slug) {
    var list = (window.LEARNHERE && window.LEARNHERE.courses) || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === slug && list[i].certificatePrintNote) return list[i].certificatePrintNote;
    }
    return "";
  }

  async function initCertificatePage() {
    var rootEl = document.querySelector("[data-phase1-cert]");
    if (!rootEl) return;
    var certId = new URLSearchParams(location.search).get("id") || "";
    if (!certId) return;

    var res = await api("GET", "/api/certificates/" + encodeURIComponent(certId)).catch(function () {
      return { ok: false, data: null };
    });
    var frame = rootEl.querySelector("[data-cert-output]");
    if (!frame) return;
    if (!res.ok || !res.data || !res.data.verified) {
      frame.innerHTML =
        '<div class="p1-status is-error">We could not verify certificate ID <code>' + esc(certId) + "</code>.</div>";
      return;
    }
    var c = res.data;
    frame.innerHTML =
      '<section class="p1-cert-frame">' +
          '<div class="p1-cert-crest" aria-hidden="true"><svg viewBox="0 0 32 32" width="44" height="44"><rect width="32" height="32" rx="7" fill="#123c2e"/><path d="M6.5 23.5c4-8 7.2-8.4 10-3.6 2.2 3.8 4.6 3.2 9.2-8.4" fill="none" stroke="#f4efe4" stroke-width="2.4" stroke-linecap="round"/><circle cx="25.2" cy="11.2" r="2.1" fill="#e4c27a"/></svg></div>' +
          '<p class="p1-cert-org">LearnHere · Certificate of Completion</p>' +
          "<h2>" + esc(c.courseTitle) + "</h2>" +
          (coursePrintNote(c.courseSlug) ? '<p class="p1-cert-course-note" data-course="' + esc(c.courseSlug) + '">' + esc(coursePrintNote(c.courseSlug)) + "</p>" : "") +
          "<p>Awarded to</p>" +
          '<p class="p1-cert-name">' + esc(c.learnerName) + "</p>" +
          "<p>for completing all course lessons and passing the server-graded final examination.</p>" +
          '<div class="p1-cert-meta">' +
          "<div><strong>Certificate ID</strong><br><code>" + esc(c.certId) + "</code></div>" +
          "<div><strong>Date issued</strong><br>" + esc(formatDate(c.issuedAt)) + "</div>" +
          "<div><strong>Final exam score</strong><br>" + esc(c.scorePercent) + "%</div>" +
          "<div><strong>Estimated study time</strong><br>" + esc(c.hoursLabel || "Self-paced") + "</div>" +
          "</div>" +
          '<div class="p1-cert-sig-row">' +
          '<div class="p1-cert-sig"><span class="p1-cert-sig-line">Matthew Sumegi</span><span class="p1-cert-sig-role">Founder, Range Road Technologies</span></div>' +
          '<div class="p1-cert-sig"><span class="p1-cert-sig-line">LearnHere (Canada)</span><span class="p1-cert-sig-role">Server-verified credential</span></div>' +
          "</div>" +
          '<p class="p1-cert-note">Non-credit completion certificate · Not accredited · Issued by LearnHere (operated by Range Road Technologies). Verify anytime at <code>learnhere.ca/verify/?id=' + esc(c.certId) + "</code>.</p>" +
          "</section>" +
      '<p class="no-print"><button class="btn" type="button" onclick="window.print()">Print or save PDF</button> ' +
      '<a class="btn btn-secondary" href="../verify/?id=' + encodeURIComponent(c.certId) + '">Verification link</a></p>';
  }

  async function initVerifyPage() {
    var rootEl = document.querySelector("[data-phase1-verify]");
    if (!rootEl) return;
    var form = rootEl.querySelector("#p1-verify-form");
    var input = rootEl.querySelector('input[name="certId"]');
    var out = rootEl.querySelector("[data-verify-result]");

    async function lookup(id) {
      var clean = String(id || "").trim().toUpperCase();
      if (!clean) return;
      if (input) input.value = clean;
      var res = await api("GET", "/api/certificates/" + encodeURIComponent(clean)).catch(function () {
        return { ok: false, data: null };
      });
      if (!res.ok || !res.data || !res.data.verified) {
        out.innerHTML =
          '<div class="p1-status is-error"><strong>Not found.</strong> No valid LearnHere certificate matched ID <code>' +
          esc(clean) + "</code>.</div>";
        return;
      }
      var c = res.data;
      out.innerHTML =
        '<div class="p1-status"><strong>Verified LearnHere certificate.</strong></div>' +
        '<div class="p1-panel">' +
        "<p><strong>Certificate ID:</strong> <code>" + esc(c.certId) + "</code></p>" +
        "<p><strong>Learner:</strong> " + esc(c.learnerName) + "</p>" +
        "<p><strong>Course:</strong> " + esc(c.courseTitle) + "</p>" +
        "<p><strong>Date issued:</strong> " + formatDate(c.issuedAt) + "</p>" +
        "<p><strong>Final exam score:</strong> " + esc(c.scorePercent) + "%</p>" +
        "<p><strong>Credential status:</strong> Non-credit completion certificate (not accredited). Issued by " + esc(c.issuer) + ".</p>" +
        '<p><a class="btn" href="../certificate/?id=' + encodeURIComponent(c.certId) + '">View printable certificate</a></p>' +
        "</div>";
    }

    if (form) {
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        lookup(input.value);
      });
    }
    var initial = new URLSearchParams(location.search).get("id");
    if (initial) lookup(initial);
  }


  function initBundleCheckout() {
    var box = document.querySelector("[data-phase2-bundle]");
    if (!box) return;
    var form = box.querySelector("#p2-bundle-form");
    var statusEl = box.querySelector("[data-bundle-status]");
    if (!form) return;
    form.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      var picked = Array.from(form.querySelectorAll('input[name="bundleCourse"]:checked')).map(function (el) {
        return el.value;
      });
      if (picked.length !== 3) {
        setStatus(statusEl, "Please select exactly 3 flagship courses (currently " + picked.length + " selected).", "warn");
        return;
      }
      var councilRef = box.getAttribute("data-council-ref") || "";
      var res = await api("POST", "/api/checkout/create-bundle-session", {
        courseSlugs: picked,
        councilSlug: councilRef || undefined,
      });
      if (res.status === 401) {
        location.href = siteRoot() + "account/?next=" + encodeURIComponent(location.pathname);
        return;
      }
      if (!res.ok) {
        setStatus(statusEl, (res.data && res.data.error) || "Could not start bundle checkout.", "error");
        return;
      }
      if (res.data && res.data.url) location.href = res.data.url;
    });
  }

  async function initCouncilPortal() {
    var rootEl = document.querySelector("[data-phase2-council-portal]");
    if (!rootEl) return;
    var statusEl = rootEl.querySelector("[data-council-status]");
    var bodyEl = rootEl.querySelector("[data-council-body]");

    var me = await api("GET", "/api/council/my").catch(function () {
      return { ok: false, status: 0, data: null };
    });
    if (me.status === 401) {
      bodyEl.innerHTML =
        '<div class="p1-panel"><h2>Sign in to the Council Partner Portal</h2><p>Council coordinators sign in with their LearnHere partner account to view attributed enrolments, completions, and monthly CAD payouts.</p><a class="btn" href="../account/?next=/council/">Sign in</a></div>';
      return;
    }
    if (!me.ok || !me.data) {
      setStatus(statusEl, "Could not load Council Partner Portal.", "error");
      return;
    }

    var councils = me.data.councils || [];
    if (!councils.length) {
      var devHtml = me.data.devMode
        ? '<div class="p1-status is-warn"><strong>Local QA test mode:</strong> Grant this account read-only preview access to the example council storefront to inspect the portal.</div>' +
          '<p><button type="button" class="btn" data-dev-grant="sample-calp">Preview Example Council Portal</button></p>'
        : "";
      bodyEl.innerHTML =
        '<div class="p1-panel"><h2>No council assigned yet</h2><p>Your account (' + esc(me.data.user.email) + ') does not have partner access to a council yet. Contact <a href="mailto:help@learnhere.ca">help@learnhere.ca</a> to link your council.</p>' + devHtml + "</div>";
      bodyEl.querySelectorAll("[data-dev-grant]").forEach(function (btn) {
        btn.addEventListener("click", async function () {
          await api("POST", "/api/council/dev-grant", { councilSlug: btn.getAttribute("data-dev-grant") });
          location.reload();
        });
      });
      return;
    }

    async function loadDashboard(slug) {
      var res = await api("GET", "/api/council/" + encodeURIComponent(slug) + "/dashboard");
      if (!res.ok || !res.data) {
        setStatus(statusEl, (res.data && res.data.error) || "Could not load council dashboard.", "error");
        return;
      }
      var d = res.data;
      var s = d.summary;
      var c = d.council;
      var switcher = councils.length > 1
        ? '<p><strong>Switch council:</strong> ' + councils.map(function (item) {
            return '<button type="button" class="btn btn-secondary" data-switch-council="' + esc(item.slug) + '">' + esc(item.shortName) + "</button>";
          }).join(" ") + "</p>"
        : "";
      var ledgerRows = d.monthlyLedger.length
        ? d.monthlyLedger.map(function (m) {
            return "<tr><td>" + esc(m.month) + "</td><td>" + m.orderCount + " (" + m.singleOrders + " single, " + m.bundleOrders + " bundle)</td><td>" + formatCad(m.grossCents) + "</td><td><strong>" + formatCad(m.payoutCents) + "</strong></td><td>" + esc(m.status) + "</td></tr>";
          }).join("")
        : '<tr><td colspan="5">No attributed paid sales recorded yet.</td></tr>';
      var enrollRows = d.enrollments.length
        ? d.enrollments.map(function (e) {
            var certCell = e.certId
              ? '<a href="../verify/?id=' + encodeURIComponent(e.certId) + '"><code>' + esc(e.certId) + "</code> (" + esc(e.scorePercent) + "%)</a>"
              : "In progress";
            var prettyCourse = e.courseTitle || e.courseSlug;
            return "<tr><td>" + esc(e.learnerName) + "</td><td>" + esc(prettyCourse) + "</td><td>" + formatDate(e.enrolledAt) + "</td><td>" + certCell + "</td></tr>";
          }).join("")
        : '<tr><td colspan="4">No attributed enrolments yet.</td></tr>';

      bodyEl.innerHTML =
        switcher +
        '<section class="p1-enrol-box">' +
        '<span class="p1-badge">Read-only Partner Dashboard</span>' +
        "<h2>" + esc(c.name) + "</h2>" +
        '<p><strong>Branded storefront &amp; referral link:</strong> <a href="' + esc(c.storefrontPath) + '"><code>' + esc(c.storefrontPath) + '</code></a> · <strong>Configured revenue share:</strong> ' + formatCad(c.singleCutCents) + " per single course / " + formatCad(c.bundleCutCents) + " per 3-course bundle</p>" +
        "</section>" +
        '<div class="p2-kpi-grid">' +
        '<div class="p2-kpi"><span class="p2-kpi-label">Attributed orders</span><span class="p2-kpi-value">' + s.attributedOrders + "</span></div>" +
        '<div class="p2-kpi"><span class="p2-kpi-label">Course enrolments</span><span class="p2-kpi-value">' + s.attributedEnrollments + "</span></div>" +
        '<div class="p2-kpi"><span class="p2-kpi-label">Verified completions</span><span class="p2-kpi-value">' + s.completions + "</span></div>" +
        '<div class="p2-kpi"><span class="p2-kpi-label">Gross CAD sales</span><span class="p2-kpi-value">' + formatCad(s.grossCents) + "</span></div>" +
        '<div class="p2-kpi"><span class="p2-kpi-label">Council payout earned</span><span class="p2-kpi-value">' + formatCad(s.totalPayoutCents) + "</span></div>" +
        "</div>" +
        '<section><h2>Monthly payout ledger</h2>' +
        '<p><a class="btn btn-secondary" href="/api/council/' + encodeURIComponent(c.slug) + '/ledger.csv">Download monthly ledger CSV</a></p>' +
        '<div class="p1-table-wrap" tabindex="0" role="region" aria-label="Data table"><table class="p1-compare"><thead><tr><th>Month</th><th>Orders</th><th>Gross CAD</th><th>Council payout</th><th>Status</th></tr></thead><tbody>' + ledgerRows + "</tbody></table></div></section>" +
        '<section><h2>Attributed enrolments &amp; completions</h2>' +
        '<div class="p1-table-wrap" tabindex="0" role="region" aria-label="Data table"><table class="p1-compare"><thead><tr><th>Learner</th><th>Course</th><th>Enrolled</th><th>Certificate</th></tr></thead><tbody>' + enrollRows + "</tbody></table></div></section>";

      bodyEl.querySelectorAll("[data-switch-council]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          loadDashboard(btn.getAttribute("data-switch-council"));
        });
      });
    }

    loadDashboard(councils[0].slug);
  }

  // RB1: Sync lesson section reads to server POST /api/me/progress and hydrate completion state on load
  // QA sy-1: the account check failed every time, so nothing on this lesson can be saved to the
  // account. Say so in plain words, with a reload button, instead of showing nothing.
  function showSyncUnreachable() {
    if (!document.querySelector("[data-read-section]")) return;
    var mainEl = document.getElementById("main") || document.body;
    var bar = document.createElement("div");
    bar.className = "p1-panel";
    bar.setAttribute("data-lesson-sync-unreachable", "");
    bar.setAttribute("role", "alert");
    bar.innerHTML =
      "<p><strong>Account progress:</strong> <span data-sync-text>We couldn't reach the server. Reload the page to save your progress.</span></p>" +
      '<p class="actions"><button type="button" class="btn" data-sync-reload>Reload the page</button></p>';
    mainEl.appendChild(bar);
    bar.querySelector("[data-sync-reload]").addEventListener("click", function () { location.reload(); });
  }

  async function initLessonProgressSync(user) {
    var m = location.pathname.match(/\/courses\/([a-z0-9-]+)\/lesson-(\d+)(?:\/|$)/i);
    if (m && !user && authCheckFailed) {
      showSyncUnreachable();
      return;
    }
    if (!m || !user) return;
    var courseSlug = m[1].toLowerCase();
    var lessonNumber = Number(m[2]);
    if (!courseSlug || !Number.isInteger(lessonNumber) || lessonNumber < 1) return;

    var readEls = Array.prototype.slice.call(document.querySelectorAll("[data-read-section]"));
    var sectionIds = [];
    readEls.forEach(function (el) {
      var sid = el.getAttribute("data-read-section");
      if (sid && sectionIds.indexOf(sid) === -1) sectionIds.push(sid);
    });
    if (!sectionIds.length) return;

    var mainEl = document.getElementById("main") || document.body;
    var syncBar = document.createElement("div");
    syncBar.className = "p1-panel";
    syncBar.setAttribute("data-lesson-sync-status", courseSlug + ":" + lessonNumber);
    syncBar.setAttribute("role", "status");
    syncBar.setAttribute("aria-live", "polite");
    syncBar.innerHTML =
      "<p><strong>Account progress:</strong> <span data-sync-text>Checking lesson status…</span></p>";
    mainEl.appendChild(syncBar);
    var syncTextEl = syncBar.querySelector("[data-sync-text]");

    var serverComplete = false;
    var posting = false;
    var clickedIds = {};

    // QA lp-1: a section counts only when its status is exactly "Read". "Not read yet" contains the
    // word "read", so a word test marked a lesson complete just by opening it.
    function sectionRead(sid) {
      if (clickedIds[sid]) return true;
      var st = document.querySelector('[data-section-status="' + courseSlug + ":" + lessonNumber + ":" + sid + '"]');
      return Boolean(st && (st.textContent || "").trim() === "Read");
    }
    function allSectionsRead() {
      return sectionIds.every(sectionRead);
    }

    async function syncToServerIfReady() {
      if (serverComplete || posting) return;
      if (!allSectionsRead()) {
        var remaining = sectionIds.filter(function (sid) { return !sectionRead(sid); }).length;
        if (syncTextEl) {
          syncTextEl.textContent =
            remaining + " section" + (remaining === 1 ? "" : "s") + " left — mark each section as read above to save Lesson " + lessonNumber + " as complete.";
        }
        return;
      }
      posting = true;
      if (syncTextEl) syncTextEl.textContent = "Saving Lesson " + lessonNumber + " completion to your account…";
      try {
        var r = await api("POST", "/api/me/progress", {
          courseSlug: courseSlug,
          lessonNumber: lessonNumber,
          completed: true,
        });
        if (r.ok) {
          serverComplete = true;
          if (syncTextEl) {
            syncTextEl.textContent = "Lesson " + lessonNumber + " complete — saved to your account.";
          }
        } else if (syncTextEl) {
          syncTextEl.textContent = (r.data && r.data.error) || "Could not save lesson progress yet.";
        }
      } catch (e) {
        if (syncTextEl) syncTextEl.textContent = "Could not reach server to save progress.";
      } finally {
        posting = false;
      }
    }

    // Hydrate from server on load
    try {
      var res = await api("GET", "/api/me/progress?course=" + encodeURIComponent(courseSlug));
      if (res.ok && res.data && Array.isArray(res.data.completedLessons) && res.data.completedLessons.indexOf(lessonNumber) !== -1) {
        serverComplete = true;
        if (syncTextEl) {
          syncTextEl.textContent = "Lesson " + lessonNumber + " complete — saved to your account.";
        }
      } else {
        await syncToServerIfReady();
      }
    } catch (e) {
      await syncToServerIfReady();
    }

    readEls.forEach(function (el) {
      el.addEventListener("click", function () {
        var sid = el.getAttribute("data-read-section");
        if (sid) clickedIds[sid] = true;
        setTimeout(syncToServerIfReady, 30);
      });
    });
  }

  // Static site (window.LH_BACKEND !== "server", see assets/backend-config.js):
  // make no /api requests at all and show an honest note where a server page would be.
  var STATIC_MSG = "Final exams and certificates open when your council enrols — launching soon.";
  function siteRoot() {
    var s = document.querySelector('script[src$="assets/backend-config.js"]');
    return s ? s.getAttribute("src").replace(/assets\/backend-config\.js$/, "") : "/";
  }
  function initStaticNotice() {
    var root = siteRoot();
    var mounts = [
      "[data-phase1-account]",
      "[data-phase1-my-courses]",
      "[data-phase1-verify]",
      "[data-phase1-cert]",
      "[data-phase2-council-portal]",
      "[data-phase1-test-checkout]"
    ];
    var found = false;
    mounts.forEach(function (sel) {
      var el = document.querySelector(sel);
      if (!el) return;
      found = true;
      el.className = "p1-panel";
      el.innerHTML =
        '<p class="p1-static-note">' + esc(STATIC_MSG) + "</p>" +
        "<p>Accounts, My Courses and certificate checks open at the same time. Every lesson is free to preview now, and your progress is saved on this device.</p>" +
        '<p class="actions"><a class="btn" href="' + esc(root) + 'courses/">Browse courses</a> <a class="btn btn-secondary" href="' + esc(root) + 'pricing/">How council enrolment works</a></p>';
    });
    if (found) {
      document.querySelectorAll("main .p1-status.is-warn, main .lede").forEach(function (el) { el.hidden = true; });
    }
  }

  // Server only: the course-page enrol box is not in the static HTML (B5); render it here.
  function initEnrolMounts() {
    document.querySelectorAll("[data-enrol-mount]").forEach(function (box) {
      var slug = box.getAttribute("data-enrol-mount");
      box.innerHTML =
        '<div class="p1-price-row"><span class="p1-price">CA$189 CAD</span> <span class="p1-price-note">One-time · Full self-paced course · Server-graded exam &amp; verifiable certificate · 14-day refund policy</span></div>' +
        '<p class="actions"><button type="button" class="btn" data-enrol-course="' + esc(slug) + '">Enrol now — CA$189</button> <a class="btn btn-secondary" href="lesson-1/">Preview Lesson 1 free</a></p>' +
        '<div data-enrol-status="' + esc(slug) + '" hidden></div>';
      box.hidden = false;
    });
  }

  document.addEventListener("DOMContentLoaded", async function () {
    if (window.LH_BACKEND !== "server") {
      initStaticNotice();
      return;
    }
    initEnrolMounts();
    var user = await initNav();
    bindEnrolButtons();
    initAccountPage(user);
    initMyCoursesPage();
    initTestCheckoutPage();
    initServerExam();
    initCertificatePage();
    initVerifyPage();
    initBundleCheckout();
    initCouncilPortal();
    initLessonProgressSync(user);
  });
})();
