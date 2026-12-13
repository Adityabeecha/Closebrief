/* Shared, account-free review pages. Submit only to the page's own endpoint. */
(() => {
  const theme = document.querySelector("#shared-theme");
  const root = document.documentElement;
  const labelTheme = () => theme.title = theme.ariaLabel =
    root.dataset.theme === "dark" ? "Switch to light theme" : "Switch to dark theme";
  labelTheme();
  theme.addEventListener("click", () => {
    root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
    try { localStorage.setItem("cb-theme", root.dataset.theme); } catch {}
    labelTheme();
  });

  const who = document.querySelector("#who");
  if (!who) return;
  const nameError = document.querySelector("#who-err");
  function reviewer() {
    const name = who.value.trim();
    nameError.textContent = name ? "" : "Enter your name to continue.";
    who.setAttribute("aria-invalid", String(!name));
    if (!name) who.focus();
    return name;
  }
  who.addEventListener("input", () => {
    if (who.value.trim()) reviewer();
  });
  async function save(path, data) {
    const t = new URLSearchParams(location.search).get("t");
    const response = await fetch(path, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...data, t })
    }).catch(() => { throw new Error("Check your connection and try again."); });
    if (!response.ok) {
      const detail = (await response.json().catch(() => ({}))).detail;
      throw new Error(typeof detail === "string" ? detail : "Could not save. Please try again.");
    }
  }

  const form = document.querySelector("#f");
  form?.addEventListener("submit", async event => {
    event.preventDefault();
    const name = reviewer();
    if (!name || form.ariaBusy === "true") return;
    const body = form.querySelector("#body");
    const status = form.querySelector("#st");
    if (!body.value.trim()) {
      status.className = "error";
      status.textContent = "Enter an explanation before sending.";
      body.focus();
      return;
    }
    form.ariaBusy = "true";
    const data = { name, body: body.value.trim(), ongoing: form.querySelector("#ongoing").checked };
    for (const el of form.elements) el.disabled = true;
    status.className = "";
    status.textContent = "Sending…";
    try {
      await save("/explain", data);
      status.className = "saved";
      status.textContent = "Thank you. Your explanation was saved to the context library.";
      form.replaceChildren(status);
      status.focus();
    } catch (error) {
      status.className = "error";
      status.textContent = error.message;
      for (const el of form.elements) el.disabled = false;
    } finally {
      form.ariaBusy = "false";
    }
  });

  const items = [...document.querySelectorAll("article")];
  function refreshProgress() {
    const n = items.filter(item => item.dataset.status === "approved").length;
    document.querySelector("#prog-pill").textContent = `${n} of ${items.length} approved`;
    document.querySelector("#prog").value = n;
  }
  for (const item of items) {
    const drawer = item.querySelector(".note-drawer");
    if (!drawer) continue;
    const note = drawer.querySelector("textarea");
    const actions = item.querySelector(".act");
    const send = drawer.querySelector("[data-send]");
    const error = item.querySelector(".error");
    const approved = actions.querySelector("[data-action=approved]");
    const request = actions.querySelector("[data-action=changes_requested]");
    let returnTo;
    function reflectStatus() {
      approved.disabled = item.dataset.status === "approved";
      approved.textContent = approved.disabled ? "Approved" : "Approve";
    }
    function closeNote() {
      drawer.hidden = true;
      actions.hidden = false;
      error.textContent = note.value = "";
      returnTo?.focus();
    }
    function ask(btn) {
      if (!reviewer()) return;
      returnTo = btn;
      error.textContent = "";
      actions.hidden = true;
      drawer.hidden = false;
      const override = btn === approved;
      drawer.querySelector("label span").textContent = override ?
        "A number doesn't match the data. Why should this be approved?" : "What should change?";
      send.textContent = override ? "Approve with note" : "Send request";
      note.focus();
    }
    async function decide(btn) {
      const name = reviewer();
      if (!name || item.ariaBusy === "true") return;
      if (!drawer.hidden && !note.value.trim()) {
        error.textContent = "Enter a review note before submitting.";
        note.focus();
        return;
      }
      const action = btn.dataset.action;
      error.textContent = "";
      item.ariaBusy = "true";
      item.querySelectorAll("button,textarea").forEach(el => el.disabled = true);
      try {
        await save("/approve", { name, metric: item.dataset.metric, action,
          report_id: Number(item.dataset.id), note: note.value.trim() || null });
        item.dataset.status = action;
        item.querySelector(".st").textContent = action === "approved" ? "Approved" : "Changes requested";
        refreshProgress();
        if (!drawer.hidden) closeNote();
      } catch (err) {
        error.textContent = err.message;
      } finally {
        item.ariaBusy = "false";
        item.querySelectorAll("button,textarea").forEach(el => el.disabled = false);
        reflectStatus();
        (drawer.hidden ? (approved.disabled ? request : btn) : send).focus({preventScroll:true});
      }
    }
    reflectStatus();
    approved.addEventListener("click", () => item.dataset.failed === "1" ? ask(approved) : decide(approved));
    request.addEventListener("click", () => ask(request));
    drawer.querySelector("[data-cancel]").addEventListener("click", closeNote);
    drawer.addEventListener("keydown", event => {
      if (event.key === "Escape" && !send.disabled) closeNote();
    });
    send.addEventListener("click", () => decide(returnTo));
  }
})();
