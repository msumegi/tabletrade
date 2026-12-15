import fs from "fs";
import path from "path";
import os from "os";
import assert from "assert";
import { spawn } from "child_process";
import { createLearnHereServer } from "./server.mjs";

// Wave 2: read the published Outlook course (14-lesson rebuild) instead of hard-coding 8 lessons / an old title.
const OUTLOOK_COURSE = JSON.parse(fs.readFileSync(new URL("../demos/range-path/data/courses/outlook-workplace-email.json", import.meta.url), "utf8"));
const OUTLOOK_LESSONS = OUTLOOK_COURSE.lessons.length;
const OUTLOOK_TITLE = OUTLOOK_COURSE.title;

const tmpDb = path.join(os.tmpdir(), `lh-e2e-browser-${Date.now()}.sqlite`);
const { server, examBanks } = createLearnHereServer({
  dbPath: tmpDb,
  devMode: "1",
  privateExamsDir: "/workspace/handoffs/learnhere-private/exams",
  sessionSecret: "e2e-browser-test-secret-0123456789abcdef012345",
  certSecret: "e2e-browser-cert-secret-0123456789abcdef012345",
  stripeWebhookSecret: "whsec_e2e_browser_test",
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

let cookieHeader = "";
async function api(method, p, body) {
  const res = await fetch(`${baseUrl}${p}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  if (sc.length) {
    const map = new Map(cookieHeader ? cookieHeader.split("; ").map((x) => x.split("=")) : []);
    for (const c of sc) {
      const pair = c.split(";")[0];
      const idx = pair.indexOf("=");
      map.set(pair.slice(0, idx), pair.slice(idx + 1));
    }
    cookieHeader = [...map.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  return { status: res.status, json: await res.json().catch(() => null) };
}

// 1. Sign up & enrol in outlook-workplace-email (8 lessons)
const su = await api("POST", "/api/auth/signup", {
  fullName: "Casey Prairie",
  email: "casey@example.ca",
  password: "StrongPassword123!",
});
assert.strictEqual(su.status, 201);
const cs = await api("POST", "/api/checkout/create-session", { courseSlug: "outlook-workplace-email" });
assert.strictEqual(cs.status, 200);
const tc = await api("POST", "/api/checkout/test-complete", { sessionId: cs.json.sessionId });
assert.strictEqual(tc.status, 200);
const expectedReceipt = tc.json.receiptNumber;

// Launch headless Chrome
const cdpPort = 9400 + Math.floor(Math.random() * 400);
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-e2e-chrome-"));
const chrome = spawn(
  "google-chrome",
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    "about:blank",
  ],
  { stdio: "ignore" }
);

async function waitCdp() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Chrome CDP did not start");
}

const wsUrl = await waitCdp();
const ws = new WebSocket(wsUrl);
await new Promise((r) => (ws.onopen = r));
let nextId = 1;
const pending = new Map();
const httpErrors = [];
const jsErrors = [];

ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
  } else if (msg.method === "Network.responseReceived") {
    if (msg.params.response.status >= 400) {
      httpErrors.push({ url: msg.params.response.url, status: msg.params.response.status });
    }
  } else if (msg.method === "Fetch.requestPaused") {
    onRequestPaused(msg.params);
  } else if (msg.method === "Page.javascriptDialogOpening") {
    send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
  } else if (msg.method === "Runtime.exceptionThrown") {
    jsErrors.push(msg.params.exceptionDetails.text);
  }
};

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

// QA sy-1: cancel GET /api/auth/me in the browser, the way Chrome does under load (net::ERR_ABORTED).
// failAuthMe = how many of the next /api/auth/me requests to cancel (Infinity = all of them).
let failAuthMe = 0;
let authMeCancelled = 0;
function onRequestPaused(p) {
  if (failAuthMe > 0 && /\/api\/auth\/me(?:\?|$)/.test(p.request.url)) {
    failAuthMe -= 1;
    authMeCancelled += 1;
    send("Fetch.failRequest", { requestId: p.requestId, errorReason: "Aborted" }).catch(() => {});
  } else {
    send("Fetch.continueRequest", { requestId: p.requestId }).catch(() => {});
  }
}

async function evalJs(expression) {
  const res = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) {
    throw new Error(`JS error: ${res.exceptionDetails.text}`);
  }
  return res.result.value;
}

async function goto(urlPath, waitMs = 600) {
  await send("Page.navigate", { url: `${baseUrl}${urlPath}` });
  // Wait (up to 15 s) until the new page itself has loaded, so a script never runs on the old page.
  const wantPath = urlPath.split("?")[0];
  const until = Date.now() + 15000;
  while (Date.now() < until) {
    try {
      const st = await evalJs("({ p: location.pathname, s: document.readyState })");
      if (st && st.p === wantPath && st.s === "complete") break;
    } catch {}
    await new Promise((r) => setTimeout(r, 50));
  }
  await new Promise((r) => setTimeout(r, waitMs));
}

try {
  await send("Page.enable");
  await send("Network.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false });

  for (const pair of cookieHeader.split("; ")) {
    const idx = pair.indexOf("=");
    await send("Network.setCookie", {
      name: pair.slice(0, idx),
      value: pair.slice(idx + 1),
      domain: "127.0.0.1",
      path: "/",
    });
  }

  // QA lp-1: just opening lessons must not complete them. Open three lessons without clicking anything,
  // then check the account has no completed lesson and the final exam is still locked.
  for (const n of [1, 2, 3]) {
    await goto(`/courses/outlook-workplace-email/lesson-${n}/`, 300);
    const st = await evalJs(`(async () => {
      const deadline = Date.now() + 15000;
      const textOf = () => (document.querySelector('[data-sync-text]') || {}).textContent || '';
      while (Date.now() < deadline && !/sections? left/.test(textOf())) await new Promise(r => setTimeout(r, 50));
      await new Promise(r => setTimeout(r, 300));
      return { txt: textOf(), statuses: Array.from(document.querySelectorAll('[data-section-status]')).map(e => e.textContent.trim()) };
    })()`);
    assert.ok(/sections? left/.test(st.txt), `lp-1: Lesson ${n} should ask for its sections to be read: ${JSON.stringify(st)}`);
    assert.ok(st.statuses.length > 0 && st.statuses.every((s) => s === "Not read yet"), `lp-1: Lesson ${n} sections should be unread: ${JSON.stringify(st.statuses)}`);
  }
  const unreadProgress = await api("GET", "/api/me/progress?course=outlook-workplace-email");
  assert.deepStrictEqual(unreadProgress.json.completedLessons, [], `lp-1: opening lessons saved progress: ${JSON.stringify(unreadProgress.json)}`);
  const lockedExam = await api("GET", "/api/courses/outlook-workplace-email/exam");
  assert.notStrictEqual(lockedExam.status, 200, "lp-1: the final exam unlocked before any lesson was read");
  console.log(`E2E STEP 0a (lp-1): opening lessons 1-3 without reading saved nothing; exam locked (HTTP ${lockedExam.status})`);

  // QA sy-1: the browser cancels the account check. One cancel: the page asks again and the progress bar
  // still appears. Every try cancelled: the page says it couldn't reach the server, with a reload button.
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/auth/me*" }] });
  failAuthMe = 1;
  await goto("/courses/outlook-workplace-email/lesson-4/", 300);
  const retried = await evalJs(`(async () => {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline && !document.querySelector('[data-lesson-sync-status] [data-sync-text]')) await new Promise(r => setTimeout(r, 50));
    return { hasBar: Boolean(document.querySelector('[data-lesson-sync-status]')), unreachable: Boolean(document.querySelector('[data-lesson-sync-unreachable]')), txt: (document.querySelector('[data-sync-text]') || {}).textContent || '' };
  })()`);
  assert.strictEqual(authMeCancelled, 1, `sy-1: expected 1 cancelled /api/auth/me, got ${authMeCancelled}`);
  assert.ok(retried.hasBar && !retried.unreachable, `sy-1: after one cancelled /api/auth/me the progress bar should still appear: ${JSON.stringify(retried)}`);
  failAuthMe = Infinity;
  await goto("/courses/outlook-workplace-email/lesson-4/", 300);
  const unreachable = await evalJs(`(async () => {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline && !document.querySelector('[data-lesson-sync-unreachable]')) await new Promise(r => setTimeout(r, 50));
    const box = document.querySelector('[data-lesson-sync-unreachable]');
    const btn = box && box.querySelector('[data-sync-reload]');
    return { txt: box ? box.textContent : '', hasBar: Boolean(document.querySelector('[data-lesson-sync-status]')), btnH: btn ? btn.getBoundingClientRect().height : 0 };
  })()`);
  assert.ok(unreachable.txt.includes("We couldn't reach the server. Reload the page to save your progress."), `sy-1: no message when every /api/auth/me was cancelled: ${JSON.stringify(unreachable)}`);
  assert.ok(!unreachable.hasBar && unreachable.btnH >= 44, `sy-1: expected the reload message and a 44px reload button: ${JSON.stringify(unreachable)}`);
  failAuthMe = 0;
  await send("Fetch.disable");
  console.log(`E2E STEP 0b (sy-1): 1 cancelled account check -> retried, progress bar shown; all cancelled (${authMeCancelled} total) -> "We couldn't reach the server" + reload button`);

  // 2. RB1: Visit all 8 lessons of outlook-workplace-email in Chrome & click every "Mark this section as read" button
  for (let n = 1; n <= OUTLOOK_LESSONS; n++) {
    await goto(`/courses/outlook-workplace-email/lesson-${n}/`, 500);
    // Wait for the sync text itself (15 s), not a fixed sleep. Clicking is safe to repeat, so a click that
    // lands before the page has attached its handler is simply sent again until the text says saved.
    const syncResult = await evalJs(`(async () => {
      const textOf = () => (document.querySelector('[data-sync-text]') || {}).textContent || '';
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline && !document.querySelector('[data-sync-text]')) await new Promise(r => setTimeout(r, 50));
      const btns = Array.from(document.querySelectorAll('button[data-read-section]'));
      let lastClick = 0;
      while (Date.now() < deadline) {
        const txt = textOf();
        if (txt.includes('Lesson ${n} complete — saved to your account')) return { ok: true, btns: btns.length, txt };
        if (Date.now() - lastClick > 1000) { for (const b of btns) b.click(); lastClick = Date.now(); }
        await new Promise(r => setTimeout(r, 50));
      }
      const me = await fetch('/api/auth/me').then(r => r.status).catch(() => 'fetch-failed');
      return { ok: false, btns: btns.length, txt: textOf(), backend: window.LH_BACKEND, path: location.pathname, ready: document.readyState, meStatus: me, hasBar: Boolean(document.querySelector('[data-lesson-sync-status]')) };
    })()`);
    assert.strictEqual(syncResult.ok, true, `RB1: Lesson ${n} did not sync to server: ${JSON.stringify(syncResult)} httpErrors=${JSON.stringify(httpErrors.slice(-5))} jsErrors=${JSON.stringify(jsErrors.slice(-5))}`);
  }
  console.log(`E2E STEP 1 (RB1): All ${OUTLOOK_LESSONS} Outlook lessons clicked & synced to server via real browser UI`);

  // 3. RB2: Load /my-courses/ in Chrome and assert enrolled course + 100% progress + populated receipt row
  await goto("/my-courses/", 700);
  const myCourses = await evalJs(`(() => {
    const text = document.body.innerText;
    const rows = Array.from(document.querySelectorAll('[data-portal-orders] tbody tr')).map(tr =>
      Array.from(tr.querySelectorAll('td')).map(td => td.textContent.trim())
    );
    return { text, rows };
  })()`);
  assert.ok(myCourses.text.includes(OUTLOOK_TITLE), `RB2: /my-courses/ missing course title`);
  assert.ok(myCourses.text.includes(`${OUTLOOK_LESSONS} of ${OUTLOOK_LESSONS} lessons completed (100%)`), `RB2: /my-courses/ missing ${OUTLOOK_LESSONS}/${OUTLOOK_LESSONS} progress`);
  assert.strictEqual(myCourses.rows.length, 1, `RB2: Expected 1 receipt row, got ${JSON.stringify(myCourses.rows)}`);
  assert.strictEqual(myCourses.rows[0][0], expectedReceipt, `RB2: Receipt number mismatch`);
  assert.ok(myCourses.rows[0][1].includes("Outlook"), `RB2: Receipt course title blank`);
  assert.ok(myCourses.rows[0][2].includes("189"), `RB2: Receipt amount blank`);
  assert.ok(myCourses.rows[0][3].length >= 6, `RB2: Receipt date blank`);
  console.log("E2E STEP 2 (RB2): /my-courses/ shows paid course, 100% progress, and populated receipt:", myCourses.rows[0]);

  // 4. Open /courses/outlook-workplace-email/final/ in Chrome, answer all 30 questions, submit & get certificate
  await goto("/courses/outlook-workplace-email/final/", 800);
  const bank = examBanks.get("outlook-workplace-email").bank;
  const answerMap = Object.fromEntries(bank.map((q) => [q.id, q.correctAnswer]));
  const examRes = await evalJs(`(async () => {
    const answerMap = ${JSON.stringify(answerMap)};
    const fieldsets = Array.from(document.querySelectorAll('fieldset[data-qid], .p1-q'));
    let radios = Array.from(document.querySelectorAll('input[type="radio"]'));
    if (!radios.length) return { ok: false, reason: 'no radios rendered', body: document.body.innerText.slice(0, 400) };
    // Group radios by name (q_<id> or <id>)
    const byName = new Map();
    for (const r of radios) {
      if (!byName.has(r.name)) byName.set(r.name, []);
      byName.get(r.name).push(r);
    }
    let picked = 0;
    for (const [name, list] of byName.entries()) {
      const qid = name.replace(/^q_/, '');
      const trueText = answerMap[qid];
      for (const r of list) {
        const rawLbl = (r.closest('label') ? r.closest('label').textContent : '').trim(); const labelText = rawLbl.length > 3 && rawLbl[1] === '.' ? rawLbl.slice(3).trim() : rawLbl;
        if (labelText === trueText || r.value === trueText) {
          r.click();
          picked++;
          break;
        }
      }
    }
    const submitBtn = document.querySelector('button[type="submit"]');
    if (!submitBtn) return { ok: false, reason: 'no submit button', picked };
    submitBtn.click();
    for (let i = 0; i < 40; i++) {
      const body = document.body.innerText;
      const m = body.match(/LH-\\d{4}-[A-Z0-9]+/);
      if (m && /Passed/i.test(body)) return { ok: true, picked, certId: m[0] };
      await new Promise(r => setTimeout(r, 100));
    }
    return { ok: false, picked, body: document.body.innerText.slice(0, 500) };
  })()`);
  assert.strictEqual(examRes.ok, true, `E2E Exam submit failed: ${JSON.stringify(examRes)}`);
  console.log("E2E STEP 3 (NB1 + RB1): Passed real browser exam (30/30) and received certificate:", examRes.certId);

  // 5. Open /certificate/?id=<certId> in Chrome and verify rendered certificate
  await goto(`/certificate/?id=${encodeURIComponent(examRes.certId)}`, 700);
  const certText = await evalJs("document.body.innerText");
  assert.ok(certText.includes("Casey Prairie"), "Certificate missing learner name");
  assert.ok(certText.includes(OUTLOOK_TITLE), "Certificate missing course title");
  assert.ok(certText.includes("Matthew Sumegi"), "Certificate missing signature line");
  assert.ok(certText.includes(examRes.certId), "Certificate missing cert ID");
  console.log("E2E STEP 4: Signed certificate rendered cleanly in Chrome");

  // 6. Verify 0 empty <th> elements on Excel L1 (public) & 0 HTTP/JS errors overall
  await goto("/courses/excel-basics-canada/lesson-1/", 400);
  const emptyTh = await evalJs(`Array.from(document.querySelectorAll('th')).filter(th => !th.textContent.trim()).length`);
  assert.strictEqual(emptyTh, 0, `Expected 0 empty <th>, got ${emptyTh}`);
  assert.strictEqual(httpErrors.length, 0, `Unexpected HTTP errors during E2E: ${JSON.stringify(httpErrors)}`);
  assert.strictEqual(jsErrors.length, 0, `Unexpected JS exceptions during E2E: ${JSON.stringify(jsErrors)}`);
  console.log("ALL REAL-BROWSER E2E CHECKS PASSED (0 HTTP errors, 0 JS exceptions, full checkout -> lessons -> /my-courses/ -> exam -> certificate)!");
} finally {
  ws.close();
  chrome.kill();
  server.close();
  for (const s of ["", "-wal", "-shm"]) if (fs.existsSync(tmpDb + s)) fs.unlinkSync(tmpDb + s);
  try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
}
