// Live questions for lecture. Used by index.html (students) and ta.html (Dan and the TAs).

// ---------- Talking to Supabase ----------
function liveApi(cfg) {
  const root = cfg.url.replace(/\/+$/, "");
  // The login is kept in this browser, so a TA signs in once on their own laptop.
  let session = null;
  const recall = () => { try { session = JSON.parse(localStorage.getItem("q_session")); } catch {} };
  recall();
  const keep = s => {
    session = s && { token: s.access_token, refresh: s.refresh_token, until: Date.now() + (s.expires_in - 120) * 1000 };
    try { session ? localStorage.setItem("q_session", JSON.stringify(session)) : localStorage.removeItem("q_session"); } catch {}
  };
  async function post(path, body, token) {
    const headers = { apikey: cfg.key, "Content-Type": "application/json" };
    if (token) headers.Authorization = "Bearer " + token;
    let r;
    try { r = await fetch(root + path, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) }); }
    catch { throw Object.assign(new Error("No connection. Trying again."), { offline: true }); }
    const text = await r.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch {}
    if (!r.ok) throw Object.assign(new Error(data?.message || data?.msg || data?.error_description || "Something went wrong. Try again."), { status: r.status });
    return data;
  }
  let renewing = null;
  // A login lasts about an hour and lecture is longer, so renew it before it runs out.
  const renew = () => renewing ??= post("/auth/v1/token?grant_type=refresh_token", { refresh_token: session.refresh })
    .then(keep).finally(() => { renewing = null; });
  const student = (fn, args) => post("/rest/v1/rpc/" + fn, args);
  async function staff(fn, args = {}) {
    recall();   // another tab may have renewed the login
    if (!session) throw Object.assign(new Error("Sign in first."), { status: 401 });
    if (Date.now() > session.until) await renew().catch(e => { if (!e.offline) { keep(null); e.status = 401; } throw e; });
    return post("/rest/v1/rpc/" + fn, args, session.token);
  }
  return {
    board: d => student("q_board", { p_device: d }),
    ask: (d, body) => student("q_ask", { p_device: d, p_body: body }),
    vote: (d, id, on) => student("q_vote", { p_device: d, p_question: id, p_on: on }),
    signedIn: () => !!session,
    signIn: async (email, password) => keep(await post("/auth/v1/token?grant_type=password", { email, password })),
    signOut: () => keep(null),
    staffBoard: () => staff("q_staff_board"),
    set: (id, status) => staff("q_staff_set", { p_question: id, p_status: status }),
    open: on => staff("q_staff_open", { p_open: on }),
    start: title => staff("q_staff_new", { p_title: title })
  };
}

// ---------- Small helpers ----------
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in n ? (n[k] = v) : n.setAttribute(k, v);
  n.append(...kids.filter(k => k != null));
  return n;
}
function deviceId() {
  try {
    let d = localStorage.getItem("q_device");
    if (!d) localStorage.setItem("q_device", d = crypto.randomUUID());
    return d;
  } catch { return crypto.randomUUID(); }
}
// Calls load() again and again, and stops while the phone is locked or the tab is hidden.
function repeat(load, ms) {
  let timer;
  const go = async () => {
    clearTimeout(timer);
    if (!document.hidden) await load();
    clearTimeout(timer);
    timer = setTimeout(go, ms * (0.85 + Math.random() * 0.3));
  };
  document.addEventListener("visibilitychange", () => { if (!document.hidden) go(); });
  go();
  return go;
}

// ---------- Student page ----------
function studentPage(box, api, ms = 8000) {
  const me = deviceId();
  let last = "", busy = false;
  const title = el("h1", { textContent: "Ask a question" });
  const sub = el("p", { className: "mut" });
  const text = el("textarea", { id: "q-text", maxLength: 300, placeholder: "Type your question here" });
  const send = el("button", { className: "go", type: "submit", textContent: "Send" });
  const msg = el("span", { className: "msg grow", role: "status" });
  const form = el("form", {}, el("label", { htmlFor: "q-text", textContent: "Your question" }), text, el("div", { className: "bar" }, send, msg),
    el("p", { className: "mut small", textContent: "Your name is not collected. A TA reads each question before the class can see it. For grades or anything personal, email me or your TA." }));
  const net = el("p", { className: "err small", role: "status" });
  const list = el("div");
  box.classList.add("app", "student");
  box.append(title, sub, net, form, list);
  const say = (t, bad) => { msg.textContent = t; msg.className = "msg grow" + (bad ? " err" : ""); };

  async function load() {
    let b;
    try { b = await api.board(me); net.textContent = ""; }
    catch (e) { net.textContent = e.message; return; }
    const now = JSON.stringify(b);
    if (now === last) return;
    last = now;
    sub.textContent = b.title;
    send.disabled = busy || !b.open;
    text.disabled = !b.open;
    text.placeholder = b.open ? "Type your question here" : "Questions are closed right now";
    list.replaceChildren();
    if (b.waiting.length) list.append(el("h2", { textContent: "Sent to the TA" }),
      el("ul", {}, ...b.waiting.map(q => el("li", {}, el("p", { textContent: q.body })))));
    list.append(el("h2", { textContent: "Questions from the class" }));
    if (!b.questions.length) list.append(el("p", { className: "mut", textContent: "No questions yet." }));
    else list.append(el("p", { className: "mut small", textContent: "Tap “Me too” if you have the same question." }),
      el("ul", {}, ...b.questions.map(q => {
        const side = q.asked ? el("span", { className: "mut small", textContent: "Asked" })
          : q.mine ? el("span", { className: "mut small", textContent: "Yours" })
          : el("button", { type: "button", textContent: "Me too", ariaPressed: String(q.voted) });
        if (side.tagName === "BUTTON") side.onclick = async () => {
          side.disabled = true;
          try { await api.vote(me, q.id, !q.voted); } catch (e) { say(e.message, true); }
          last = ""; await load();
        };
        return el("li", {}, el("p", { textContent: q.body }), side);
      })));
  }
  form.onsubmit = async e => {
    e.preventDefault();
    if (busy) return;
    busy = send.disabled = true; say("Sending");
    try { await api.ask(me, text.value); text.value = ""; say("Sent. A TA will read it."); }
    catch (x) { say(x.offline ? "That didn't send. Check your Wi-Fi and press Send again." : x.message, true); }
    busy = false; send.disabled = false; last = "";
    load();
  };
  return repeat(load, ms);
}

// ---------- TA page ----------
function staffPage(box, api, ms = 3000) {
  let last = "", board = null;
  box.classList.add("app", "staff");
  const err = el("p", { className: "err", role: "status" });
  const email = el("input", { id: "ta-email", type: "email", autocomplete: "username", required: true });
  const pass = el("input", { id: "ta-pass", type: "password", autocomplete: "current-password", required: true });
  const login = el("form", { className: "login" }, el("h1", { textContent: "Questions: TA page" }),
    el("label", { htmlFor: "ta-email", textContent: "Email" }), email, el("label", { htmlFor: "ta-pass", textContent: "Password" }), pass,
    el("div", { className: "bar" }, el("button", { className: "go", textContent: "Sign in" })));
  const title = el("h1"), state = el("p", { className: "mut" });
  const toggle = el("button", { type: "button" }), fresh = el("button", { type: "button", textContent: "Start a new lecture" });
  const save = el("button", { type: "button", textContent: "Copy all questions" }), out = el("button", { type: "button", textContent: "Sign out" });
  const name = el("input", { id: "lec-name", maxLength: 80, placeholder: "Week 2 lecture" });
  const start = el("form", { hidden: true }, el("label", { htmlFor: "lec-name", textContent: "Name of the lecture" }), name,
    el("p", { className: "mut small", textContent: "Students will see an empty list. The old questions stay in the database." }),
    el("div", { className: "bar" }, el("button", { className: "go", textContent: "Start" }), el("button", { type: "button", textContent: "Cancel", onclick: () => { start.hidden = true; } })));
  const lists = el("div");
  const main = el("div", { hidden: true }, el("div", { className: "top" }, el("div", {}, title, state), el("div", { className: "bar" }, toggle, fresh, save, out)), start, lists);
  box.append(err, login, main);

  const act = async f => { err.textContent = ""; try { await f(); } catch (e) { err.textContent = e.message; } last = ""; await load(); };
  const btn = (label, id, status, cls = "") => el("button", { type: "button", className: cls, textContent: label, onclick: e => { e.target.disabled = true; act(() => api.set(id, status)); } });
  const votes = q => el("span", { className: "votes", textContent: q.votes === 1 ? "1 other student" : q.votes + " other students" });
  const item = (q, ...b) => el("li", {}, el("p", { textContent: q.body }), el("div", { className: "bar" }, ...b));

  async function load() {
    const inside = api.signedIn();
    login.hidden = inside; main.hidden = !inside;
    if (!inside) return;
    try { board = await api.staffBoard(); if (err.dataset.net) { err.textContent = ""; delete err.dataset.net; } }
    catch (e) {
      err.textContent = e.message; err.dataset.net = "1";
      if (e.status === 401 || e.status === 403) { api.signOut(); login.hidden = false; main.hidden = true; last = ""; }
      return;
    }
    const now = JSON.stringify(board);
    if (now === last) return;
    last = now;
    const of = s => board.questions.filter(q => q.status === s);
    title.textContent = board.title || "No lecture yet";
    state.textContent = !board.lecture ? "Press Start a new lecture to begin." : board.open ? "Students can send questions." : "Questions are closed.";
    toggle.textContent = board.open ? "Close questions" : "Open questions"; toggle.disabled = !board.lecture;
    const wait = of("new"), shown = of("shown").sort((a, b) => b.votes - a.votes || a.id - b.id), asked = of("asked"), hid = of("hidden");
    const none = t => el("p", { className: "mut", textContent: t });
    const openNow = [...lists.querySelectorAll("details")].map(d => d.open);
    lists.replaceChildren(el("div", { className: "cols" },
      el("section", {}, el("h2", { textContent: `New (${wait.length})` }), wait.length ? el("ul", {}, ...wait.map(q =>
        item(q, btn("Show to class", q.id, "shown", "go"), btn("Already asked it", q.id, "asked"), btn("Hide", q.id, "hidden")))) : none("Nothing waiting.")),
      el("section", {}, el("h2", { textContent: `Shown to the class (${shown.length})` }), shown.length ? el("ul", {}, ...shown.map(q =>
        item(q, votes(q), btn("Mark as asked", q.id, "asked", "go"), btn("Hide", q.id, "hidden")))) : none("Questions you show will be listed here, with the most votes first."))),
      el("details", { open: !!openNow[0] }, el("summary", { textContent: `Asked (${asked.length})` }), el("ul", {}, ...asked.map(q => item(q, votes(q), btn("Move back", q.id, "shown"))))),
      el("details", { open: !!openNow[1] }, el("summary", { textContent: `Hidden (${hid.length})` }), el("ul", {}, ...hid.map(q => item(q, btn("Move back", q.id, "new"))))));
  }
  login.onsubmit = e => { e.preventDefault(); act(async () => { await api.signIn(email.value.trim(), pass.value); pass.value = ""; }); };
  toggle.onclick = () => act(() => api.open(!board.open));
  fresh.onclick = () => { start.hidden = !start.hidden; if (!start.hidden) name.focus(); };
  start.onsubmit = e => { e.preventDefault(); act(async () => { await api.start(name.value); start.hidden = true; name.value = ""; }); };
  out.onclick = () => { api.signOut(); last = ""; load(); };
  save.onclick = async () => {
    const rows = [["Status", "Votes", "Question"], ...board.questions.map(q => [q.status, q.votes, q.body])];
    try { await navigator.clipboard.writeText(rows.map(r => r.join("\t")).join("\n")); save.textContent = "Copied. Paste into Excel"; }
    catch { save.textContent = "Copying is blocked here"; }
    setTimeout(() => { save.textContent = "Copy all questions"; }, 2500);
  };
  return repeat(load, ms);
}
