// Computer control on the Account tab (internal/computeruse): run after
// app.js and boxai.js, whose helpers it shares (el, api, status,
// replaceKeeping), and before start.js. Its Vietnamese is in boxai-i18n.js.
if (window.bootPrefs?.boxaiOnly) {
// Computer control: Ebox agents use this computer's Connect browser (and the
// desktop when allowed), with the person answering every step that commits
// something here, in the native window, never in a browser tab.
window.boxaiComputer = (() => {
  const section = el("section", "computer-use");
  section.id = "computerUse";
  const ask = el("dialog", "computer-ask");
  document.body.append(ask);
  const reasons = {
    marked: "Ebox marked this step as one that commits something",
    desktop: "It controls your whole screen, not only the Connect browser",
    submit: "It submits a form",
    file: "It chooses a file to upload",
    download: "It downloads a file",
    system: "Ebox reads this system through this computer until you take it back here",
    system_cert: "Ebox reads this system through this computer until you take it back here. No known authority signed its certificate, so Connect remembers this one and refuses any other",
  };
  let state = null, shownPrompt = "", drawn = "", busy = false, timer;
  const native = mode === "window" && !web;
  const pairForm = el("div", "boxai-actions computer-pair");
  const pairInput = el("input");
  pairInput.value = params.get("pair") || "";
  pairInput.maxLength = 12;
  pairInput.autocomplete = "off";
  pairInput.spellcheck = false;
  const pairButton = el("button", "text");
  pairButton.onclick = () => {
    const code = pairInput.value.trim();
    if (!code || busy) return;
    call("pair", { code }).then(() => {
      if (!state?.paired) return;
      pairInput.value = "";
      status(t("This computer is paired with Ebox"), "ok");
    });
  };
  pairInput.onkeydown = (event) => { if (event.key === "Enter") pairButton.click(); };
  pairForm.append(pairInput, pairButton);

  function row(list, label, value, cls = "") {
    const r = el("div", "row pref");
    const who = el("div", "who");
    who.append(el("div", "name", t(label)));
    r.append(who, el("span", "boxai-value " + cls, value));
    list.append(r);
    return r;
  }

  async function call(path, body) {
    busy = true;
    try {
      state = await api("computer/" + path, body);
      render();
    } catch (error) {
      status(error.message, "err");
    } finally {
      busy = false;
    }
  }

  function render() {
    if (!state) return;
    const head = el("h2", "label", t("Computer control"));
    if (!state.paired) {
      const intro = el("p", "note", t("Let Ebox agents use this computer's browser while you watch. In Ebox, open Settings › Computers › Connect this computer, then enter the code here."));
      pairInput.placeholder = t("Pairing code");
      pairButton.textContent = t("Pair this computer");
      const nodes = [head, intro, pairForm];
      if (state.error) nodes.push(el("p", "note", state.error));
      // The field stays in place while it is typed in.
      replaceKeeping(section, nodes);
      return;
    }
    const list = el("div", "list prefs");
    row(list, "This computer", state.device_name || "—");
    row(list, "Status", t(state.online ? "Online" : "Offline") + (state.error ? " · " + state.error : ""), state.online ? "computer-online" : "");
    row(list, "Browser", t(state.browser ? "Chrome or Edge, with its own Connect profile" : "Install Google Chrome or Microsoft Edge"));
    row(list, "Desktop control", state.permissions?.input || t("Available; asks before the first step of each task"));
    if (/^Mac/.test(navigator.platform)) {
      row(list, "Accessibility", t(state.permissions?.accessibility ? "Allowed" : "Not allowed"));
      row(list, "Screen Recording", t(state.permissions?.screen_recording ? "Allowed" : "Not allowed"));
    }
    if (state.current) row(list, "Now", describe(state.current));
    const actions = el("div", "boxai-actions");
    const stop = el("button", "text danger", t("Stop"));
    stop.title = t("Stops the step running now and everything the agent queued");
    stop.onclick = () => call("stop", {}).then(() => status(t("Stopped"), "ok"));
    actions.append(stop);
    if (/^Mac/.test(navigator.platform) && (!state.permissions?.accessibility || !state.permissions?.screen_recording)) {
      const grant = el("button", "text", t("Ask macOS for permission"));
      grant.onclick = () => call("permissions", {});
      actions.append(grant);
    }
    const unpair = el("button", "text", t("Unpair this computer"));
    unpair.onclick = () => call("unpair", {});
    actions.append(unpair);
    const nodes = [head, list, actions];
    if (state.systems?.length) {
      const systems = el("div", "list prefs computer-systems");
      for (const one of state.systems) {
        const used = one.used ? t("Last read {time}", { time: new Date(one.used).toLocaleTimeString(locale) }) : t("Not read since Connect started");
        const r = row(systems, one.origin, used);
        const remove = el("button", "text", t("Take back"));
        remove.onclick = () => call("forget-system", { origin: one.origin });
        r.append(remove);
      }
      nodes.push(el("h2", "label", t("Company systems Ebox reads through this computer")), systems);
    }
    if (state.log?.length) {
      const steps = el("div", "list prefs computer-log");
      for (const entry of state.log.slice(-10).reverse()) {
        row(steps, new Date(entry.at).toLocaleTimeString(locale), describe(entry) + (entry.ok ? "" : " · " + (entry.error || t("Failed"))), entry.ok ? "" : "computer-failed");
      }
      nodes.push(el("h2", "label", t("Recent steps")), steps);
    }
    replaceKeeping(section, nodes);
  }

  function describe(entry) {
    const args = entry.args || {};
    const detail = args.step || args.url || args.text || args.selector || args.key || "";
    return entry.action + (detail ? ": " + String(detail).slice(0, 120) : "");
  }

  function prompt() {
    const p = state?.prompt;
    if (!native) return;
    if (!p) {
      if (ask.open) ask.close();
      shownPrompt = "";
      return;
    }
    if (shownPrompt === p.id) return;
    shownPrompt = p.id;
    const answer = (decision) => call("answer", { id: p.id, decision }).finally(() => { if (ask.open) ask.close(); });
    const buttons = el("div", "boxai-actions");
    const deny = el("button", "text", t("Deny"));
    deny.onclick = () => answer("deny");
    const once = el("button", "text", t("Allow once"));
    once.onclick = () => answer("once");
    const task = el("button", "text", t("Allow for this task"));
    task.onclick = () => answer("task");
    const system = p.action === "system_allow";
    if (system) task.textContent = t("Allow");
    buttons.append(...(system ? [deny, task] : [deny, once, task]));
    const nodes = [el("h3", "", t(system ? "Ebox wants to read a company system through this computer" : "Ebox wants to take this step on your computer"))];
    if (p.step) nodes.push(el("p", "computer-step", p.step));
    nodes.push(el("code", "computer-summary", p.summary));
    if (reasons[p.reason]) nodes.push(el("p", "note", t(reasons[p.reason])));
    if (p.screenshot) {
      const img = el("img", "computer-shot");
      img.alt = t("The screen the step acts on");
      img.src = "data:image/png;base64," + p.screenshot;
      nodes.push(img);
    }
    nodes.push(el("p", "note", t("Not answering in 2 minutes denies it.")), buttons);
    ask.replaceChildren(...nodes);
    // Escape is a denial, not a dismissal that leaves the agent waiting.
    ask.oncancel = (event) => { event.preventDefault(); answer("deny"); };
    if (!ask.open) ask.showModal();
    deny.focus();
  }

  async function poll() {
    clearTimeout(timer);
    if (boxai.authenticated && !busy) {
      try {
        state = await api("computer/state");
        // Redraw only on a change, so a button is never swapped under a click.
        const now = JSON.stringify({ ...state, prompt: state.prompt?.id });
        if (view === "account" && now !== drawn) { drawn = now; render(); }
        prompt();
      } catch {}
    }
    timer = setTimeout(poll, state?.paired ? 1500 : 5000);
  }

  // The account page is made after sign-in and redraws itself; keep this
  // section at its end.
  let observed = null;
  function mount() {
    const page = $("#view-account");
    if (!page) return;
    if (observed !== page) {
      observed = page;
      new MutationObserver(() => { if (!page.contains(section)) page.append(section); }).observe(page, { childList: true });
    }
    if (!page.contains(section)) page.append(section);
  }
  return {
    poll,
    render: () => { mount(); render(); },
    refresh: () => { mount(); return api("computer/refresh", {}).then((s) => { state = s; render(); }).catch(() => {}); },
  };
})();
window.boxaiComputer.poll();
}
