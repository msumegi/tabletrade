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
    try {
      return new Date(iso).toLocaleDateString("en-CA", {
        year: "numeric",
        month: "long",
        day: "numeric",
      });
    } catch (e) {
      return iso;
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

  async function initNav() {
    var res = await api("GET", "/api/auth/me").catch(function () {
      return { ok: false, data: null };
    });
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
          var res = await api("POST", "/api/checkout/create-session", { courseSlug: slug });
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
    var nextUrl = params.get("next") || "../my-courses/";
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

    var courses = res.data.courses || [];
    if (!courses.length) {
      coursesEl.innerHTML =
        '<div class="p1-panel"><h2>No paid courses yet</h2><p>Every flagship course is CA$189 CAD with Lesson 1 open to preview before you pay.</p><a class="btn" href="../courses/">Browse courses</a></div>';
    } else {
      coursesEl.innerHTML = courses
        .map(function (c) {
          var pct = c.lessonCount ? Math.round((c.completedLessons.length / c.lessonCount) * 100) : 0;
          var certHtml = c.certificate
            ? '<p><span class="p1-badge">Certificate issued: ' +
              esc(c.certificate.certId) +
              '</span> · <a href="..' +
              esc(c.certificate.certificateUrl) +
              '">Open printable certificate</a> · <a href="..' +
              esc(c.certificate.verifyUrl) +
              '">Verify</a></p>'
            : '<p class="meta">Final exam: ' +
              (c.examBestPercent != null ? "Best score " + c.examBestPercent + "% (70% needed to pass)" : "Not attempted yet") +
              "</p>";
          return (
            '<article class="p1-panel">' +
            '<h3><a href="../courses/' + esc(c.slug) + '/">' + esc(c.title) + "</a></h3>" +
            '<p class="meta">' + esc(c.hoursLabel) + " · " + c.completedLessons.length + " of " + c.lessonCount + " lessons completed (" + pct + "%)</p>" +
            certHtml +
            '<p><a class="btn" href="../courses/' + esc(c.slug) + '/">Open course</a> ' +
            '<a class="btn btn-secondary" href="../courses/' + esc(c.slug) + '/final/">Take final exam</a></p>' +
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
          '<table class="p1-compare"><thead><tr><th>Receipt</th><th>Course</th><th>Amount</th><th>Date</th></tr></thead><tbody>' +
          orders
            .map(function (o) {
              return (
                "<tr><td><code>" + esc(o.receipt_number) + "</code></td><td>" +
                esc(o.course_title) + "</td><td>" +
                formatCad(o.amount_cents) + " " + esc(o.currency) + "</td><td>" +
                formatDate(o.created_at) + "</td></tr>"
              );
            })
            .join("") +
          "</tbody></table>";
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
      "<p><strong>Total:</strong> " + formatCad(d.amountCents) + " " + esc(d.currency) + " (local test mode — no real charge)</p>";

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

  async function initServerExam() {
    var mount = document.querySelector("[data-phase1-exam]");
    if (!mount) return;
    var slug = mount.getAttribute("data-phase1-exam");
    var res = await api("GET", "/api/courses/" + encodeURIComponent(slug) + "/exam").catch(function () {
      return { ok: false, status: 0, data: null };
    });
    if (res.status === 0) return; // Static-only open without server
    if (res.status === 401) {
      mount.innerHTML =
        '<div class="p1-panel"><h2>Server-graded final exam</h2><p>Sign in to take the official server-graded exam and earn a verifiable completion certificate.</p><a class="btn" href="../../../account/?next=' +
        encodeURIComponent(location.pathname) +
        '">Sign in to take exam</a></div>';
      return;
    }
    if (res.status === 403) {
      mount.innerHTML =
        '<div class="p1-panel"><h2>Enrol to unlock the final exam</h2><p>Lesson 1 is open to preview. Enrol in this course (CA$189 CAD) to unlock all lessons, the server-graded final exam, and your verifiable completion certificate.</p><button class="btn" type="button" data-enrol-course="' +
        esc(slug) +
        '">Enrol now — CA$189 CAD</button><div data-enrol-status="' +
        esc(slug) +
        '" hidden></div></div>';
      bindEnrolButtons();
      return;
    }
    if (!res.ok || !res.data || !res.data.questions || !res.data.questions.length) return;

    var qHtml = res.data.questions
      .map(function (q, idx) {
        var choices = q.choices
          .map(function (c) {
            return (
              '<label><input type="radio" name="q_' + esc(q.id) + '" value="' + esc(c.id) + '"> ' +
              esc(c.id) + ". " + esc(c.text) + "</label>"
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
      var answers = {};
      res.data.questions.forEach(function (q) {
        var picked = form.querySelector('input[name="q_' + q.id + '"]:checked');
        if (picked) answers[q.id] = picked.value;
      });
      var sub = await api("POST", "/api/courses/" + encodeURIComponent(slug) + "/exam/submit", { answers: answers });
      if (!sub.ok) {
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
        resultEl.innerHTML =
          "<strong>Score: " + r.score + "/" + r.total + " (" + r.percent + "%).</strong> " +
          "You need " + r.passMarkPercent + "% to pass. Review the lessons and try again whenever you are ready.";
      }
    });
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
      '<p class="p1-cert-org">LearnHere · Certificate of Completion</p>' +
      "<h2>" + esc(c.courseTitle) + "</h2>" +
      "<p>Awarded to</p>" +
      '<div class="p1-cert-name">' + esc(c.learnerName) + "</div>" +
      "<p>for completing all course lessons and passing the server-graded final examination.</p>" +
      '<div class="p1-cert-meta">' +
      "<div><strong>Certificate ID</strong><br><code>" + esc(c.certId) + "</code></div>" +
      "<div><strong>Date issued</strong><br>" + formatDate(c.issuedAt) + "</div>" +
      "<div><strong>Final exam score</strong><br>" + esc(c.scorePercent) + "%</div>" +
      "<div><strong>Estimated study time</strong><br>" + esc(c.hoursLabel || "Self-paced") + "</div>" +
      "</div>" +
      '<p class="p1-cert-note">Non-credit completion certificate · Not accredited · Issued by ' + esc(c.issuer) + '. Verify anytime at <code>learnhere.ca/verify/?id=' + esc(c.certId) + "</code>.</p>" +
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

  document.addEventListener("DOMContentLoaded", async function () {
    var user = await initNav();
    bindEnrolButtons();
    initAccountPage(user);
    initMyCoursesPage();
    initTestCheckoutPage();
    initServerExam();
    initCertificatePage();
    initVerifyPage();
  });
})();
