/* Owner Sales CRM. Render all source content as escaped text; decisions stay on the server. */
(() => {
  "use strict";
  const root = document.querySelector("#sales-app");
  if (!root) return;
  const $ = (s, el = root) => el.querySelector(s),
    $$ = (s, el = root) => [...el.querySelectorAll(s)];
  const esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const badge = (v, cls = "") =>
    `<span class="sales-badge ${cls}">${esc(v)}</span>`;
  const money = (v) =>
    v === null || v === undefined
      ? "Not assessed"
      : new Intl.NumberFormat("en-US", {
          style: "currency",
          currency: "USD",
          maximumFractionDigits: 0,
        }).format(v);
  const state = {
    boot: null,
    view: "leads",
    tab: "overview",
    deal: null,
    filters: { sort: "created" },
    reportFilters: {},
    reportPeriod: null,
    noteDrafts: {},
    leadIds: [],
    visitedIds: new Set(),
    calendarStart: null,
    calendarPage: 1,
    calendarUser: "",
    page: 1,
    boardPages: {},
    request: 0,
  };
  let formSave = null,
    formCommand = null,
    formDeal = null,
    returnFocus = null,
    importData = null,
    formDirty = false,
    formSaving = false,
    formInitial = "";
  let importPreview = null;
  const date = (v) =>
    v
      ? new Intl.DateTimeFormat("en-US", {
          timeZone: state.boot?.settings.timezone || "America/Los_Angeles",
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "numeric",
          minute: "2-digit",
          timeZoneName: "short",
        }).format(new Date(v))
      : "—";
  const inputDate = (v) =>
    v
      ? new Intl.DateTimeFormat("sv-SE", {
          timeZone: state.boot.settings.timezone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        })
          .format(new Date(v))
          .replace(" ", "T")
      : "";
  const note = (msg, error = false) => {
    const el = $(error ? "#sales-error" : "#sales-status");
    el.textContent = msg;
    el.hidden = !msg;
    if (msg) { const other = $(error ? "#sales-status" : "#sales-error"); other.textContent = ""; other.hidden = true; }
  };
  async function api(path, options = {}) {
    const res = await fetch("/sales/api/" + path, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": $("meta[name=sales-csrf]", document).content,
        ...options.headers,
      },
    });
    let data;
    try {
      data = await res.json();
    } catch {
      throw Error("Unexpected response. Reload the page or retry.");
    }
    if (!res.ok) {
      const e = Error(data.error || "The request failed.");
      e.status = res.status;
      throw e;
    }
    return data;
  }
  async function mutation(
    path,
    data,
    method = "POST",
    command = formCommand || crypto.randomUUID(),
  ) {
    return api(path, {
      method,
      body: JSON.stringify({ command_id: command, ...data }),
    });
  }
  const query = (extra) =>
    new URLSearchParams({ ...state.filters, ...extra }).toString();
  const btn = (action, label, extra = "", cls = "") =>
    `<button type="button" data-action="${action}" ${extra} class="${cls}">${label}</button>`;
  const pair = (label, value) =>
    `<dl class="sales-pair"><dt>${esc(label)}</dt><dd>${esc(value === "" || value == null ? "—" : value)}</dd></dl>`;
  const link = (url, label) =>
    url
      ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)} <span aria-hidden="true">↗</span></a>`
      : "—";
  const statusOptions = () => ["new","contacted","qualified","closed_lost"].map(key => [key,state.boot.lead_statuses[key]]);
  const statusBadge = d => badge(d.lead_status_label, ({contacted:"blue",qualified:"green",won:"green"})[d.lead_status] || "");
  const personOptions = () => [
    ["", "Unassigned"],
    ...state.boot.users.map((u) => [u.id, u.name]),
  ];
  const channelOptions = [["email","Email"],["phone","Phone"],["sms","SMS"],["whatsapp","WhatsApp"]];
  const leadSourceOptions = ["Manual Entry", "Facebook", "Instagram", "Contact Form", "Email", "Other"];
  const sources = () =>
    state.boot.sources.filter((s) => s.active).map((s) => [s.id, s.name]);
  const options = (items, selected) =>
    items
      .map((v) => {
        const [id, label] = Array.isArray(v) ? v : [v, v];
        return `<option value="${esc(id)}" ${String(selected ?? "") === String(id) ? "selected" : ""}>${esc(label)}</option>`;
      })
      .join("");
  function field(name, label, type = "text", value = "", opts = {}) {
    const {
      required = false,
      wide = false,
      items = [],
      placeholder = "",
      hint = "",
      min,
      step,
      max,
    } = opts;
    const attrs = `name="${name}" ${hint ? `aria-describedby="sales-hint-${name}"` : ""} aria-label="${esc(label)}" ${required ? "required" : ""} ${min !== undefined ? `min="${min}"` : ""} ${max !== undefined ? `max="${max}"` : ""} ${step ? `step="${step}"` : ""}`;
    const blankOption = placeholder
      ? `<option value="" hidden disabled ${value === "" ? "selected" : ""}>${esc(placeholder)}</option>`
      : "";
    const control =
      type === "select"
        ? `<select ${attrs}>${blankOption}${options(items, value)}</select>`
        : type === "textarea"
          ? `<textarea ${attrs}>${esc(value)}</textarea>`
          : `<input type="${type}" value="${esc(value)}" ${attrs} ${type === "url" ? 'placeholder="https://…"' : ""}>`;
    return `<label class="sales-field ${wide ? "wide" : ""}"><span>${esc(label)}${required ? ' <span class="sales-required" aria-hidden="true">*</span>' : ""}</span>${control}${hint ? `<small id="sales-hint-${name}">${esc(hint)}</small>` : ""}</label>`;
  }
  const section = (title) => `<h3 class="sales-divider">${esc(title)}</h3>`;
  const checks = (name, items, selected = []) =>
    !items.length ? "" : `<fieldset><legend>${esc(name === "property_ids" ? "Property scope" : "Signatories")}</legend>${items.map((i) => `<label><input type="checkbox" name="${name}" value="${i.id}" ${selected.includes(i.id) ? "checked" : ""}> ${esc(i.name)}</label>`).join("")}</fieldset>`;
  function actionFields(task) {
    return (
      field("next_title", "Task title", "text", task?.title || "", {
        required: true,
        wide: true,
      }) +
      field(
        "next_user",
        "Salesperson",
        "select",
        task?.assigned_user_id ||
          state.deal?.assigned_user_id ||
          state.boot.current_user_id,
        { required: true, items: personOptions() },
      ) +
      field("next_due", "Due time", "datetime-local", inputDate(task?.due_at), {
        required: true,
        hint: state.boot.settings.timezone,
      }) +
      `<details class="sales-field wide"><summary>Daylight saving time options</summary>` + field("fold", "Repeated hour", "select", "", {
        items: [
          ["", "Choose only if time repeats"],
          ["0", "First occurrence"],
          ["1", "Second occurrence"],
        ],
        wide: true,
      }) + "</details>"
    );
  }
  function actionData(fd) {
    return {
      title: fd.get("next_title"),
      assigned_user_id: Number(fd.get("next_user")),
      due_local: fd.get("next_due"),
      ...(fd.get("fold") !== "" ? { fold: Number(fd.get("fold")) } : {}),
    };
  }
  const formSnapshot = () => JSON.stringify([...new FormData($("#sales-form"))].map(([key,value])=>[key,typeof value === "string" ? value : (value.name ? `${value.name}:${value.size}:${value.lastModified}` : "")]));
  function modal(title, html, save, label = "Save changes") {
    returnFocus = document.activeElement;
    formDirty = false; formSaving = false;
    $("#sales-discard").hidden = true;
    $("#sales-dialog-title").textContent = title;
    $("#sales-form-body").innerHTML = `<div class="sales-fields">${html}</div>`;
    $("#sales-form-error").hidden = true;
    $("#sales-save").textContent = label;
    $("#sales-save").disabled = false;
    $("#sales-cancel").hidden = !save;
    $("#sales-cancel").textContent=label === "Cancel task" ? "Keep task" : "Cancel";
    $("#sales-save").classList.toggle("danger",label === "Cancel task");
    formInitial=formSnapshot();
    formDeal = state.deal;
    formSave = save;
    formCommand = crypto.randomUUID();
    $("#sales-dialog").showModal();
    ($("#sales-form-body input:not([type=file]), #sales-form-body select, #sales-form-body textarea") || $("#sales-dialog-title")).focus();
  }
  function closeModal() {
    if (formSaving) return;
    $("#sales-dialog").close();
    formDeal = null; formCommand = null; formSave = null; formDirty = false; importPreview=null;
    returnFocus?.focus();
  }
  function requestCloseModal() {
    if (formSaving) return;
    if (formDirty) {
      $("#sales-discard").hidden = false;
      $("#sales-keep-editing").focus();
    } else closeModal();
  }
  $("#sales-dialog").addEventListener("cancel", event => { event.preventDefault(); requestCloseModal(); });
  $("#sales-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (formSaving) return;
    if (!formSave) { closeModal(); return; }
    formSaving = true;
    const label = $("#sales-save").textContent;
    $("#sales-save").disabled = true; $("#sales-save").textContent = "Saving…";
    $("#sales-form-error").hidden = true;
    $$("[data-action=close-dialog]", $("#sales-dialog")).forEach(b=>b.disabled=true);
    try {
      const result = await formSave(new FormData(event.target));
      if (result === false) return;
      formSaving = false;
      closeModal();
      if (result?.id) await openDeal(result.id, state.deal?.id !== result.id);
      else { await refreshBootstrap(); await render(); }
      note(result?.message || (result?.count !== undefined ? `${result.count} leads imported.` : "Changes saved."));
    } catch (e) {
      $("#sales-form-error").textContent = e.message;
      $("#sales-form-error").hidden = false;
      $("#sales-form-error").focus();
    } finally {
      formSaving = false;
      $("#sales-save").disabled = false; $("#sales-save").textContent = label;
      $$("[data-action=close-dialog]", $("#sales-dialog")).forEach(b=>b.disabled=false);
    }
  });
  function filterUI() {
    const report = state.view === "reports";
    const f = report ? state.reportFilters : state.filters;
    const active = document.activeElement, focusId = active?.id, cursor = active?.selectionStart;
    const expanded = $("#sales-view-options")?.open || Boolean(f.created_from || f.created_to);
    $("#sales-filters").hidden = !["leads", "reports"].includes(state.view);
    $(".sales-heading").hidden = state.view === "detail";
    root.dataset.screen=state.view;
    if ($("#sales-filters").hidden) return;
    const salesperson = `<label class="sales-field"><span>Salesperson</span><select aria-label="Salesperson" id="sales-filter-person" data-filter="assigned_user_id">${options([["","All salespeople"],["unassigned","Unassigned"],...state.boot.users.map(u=>[u.id,u.name])],f.assigned_user_id)}</select></label>`;
    const dates = `<label class="sales-field"><span>${report ? "Period start" : "Added from"}</span><input aria-label="${report ? "Period start" : "Added from"}" type="date" id="sales-filter-from" data-filter="created_from" value="${esc(f.created_from || "")}"></label><label class="sales-field"><span>${report ? "Period end" : "Added through"}</span><input aria-label="${report ? "Period end" : "Added through"}" type="date" id="sales-filter-to" data-filter="created_to" value="${esc(f.created_to || "")}"></label>`;
    $("#sales-filters").innerHTML = report ?
      `<div class="sales-report-filters ${state.reportPeriod==="custom"?"":"ws-compact-filters"}"><label class="sales-field"><span>Reporting period</span><select aria-label="Reporting period" id="sales-report-period">${options([["month","This month"],["last_month","Last month"],["all","All time"],["custom","Custom dates"]],state.reportPeriod)}</select></label>${state.reportPeriod==="custom"?dates:""}${salesperson}</div>` :
      `${f.outcome==="open"?'<div class="ws-scope">Open pipeline · <button class="link" data-action="clear-filters">Show all leads</button></div>':""}<div class="sales-filterbar"><label class="sales-field sales-search-field"><span>Search leads</span><input aria-label="Search leads" id="sales-search" type="search" placeholder="Name, address, phone or email" value="${esc(f.search || "")}"></label>${salesperson}<label class="sales-field"><span>Lead status</span><select aria-label="Lead status" id="sales-filter-status" data-filter="lead_status">${options([["","All statuses"],...statusOptions(),["won","Won / signed"]],f.lead_status)}</select></label>${btn("clear-filters","Clear filters","","link")}</div><div class="sales-toolbar"><details id="sales-view-options" class="sales-view-options" ${expanded ? "open" : ""}><summary>More filters & saved views${f.created_from || f.created_to ? " · Date filter active" : ""}</summary><div class="sales-filter-options">${dates}<div class="sales-actions">${btn("save-view","Save view")}${btn("load-view","Load saved view")}</div></div></details><div class="sales-actions">${btn("import","Import CSV","","link")}${state.boot.can_export ? btn("export","Export CSV","","link") : ""}</div></div>`;
    if (focusId) { const el = $("#"+focusId); if (el) {el.focus(); if (cursor != null && el.type === "search") el.setSelectionRange(cursor,cursor);} }
  }
  async function refreshBootstrap() {
    state.boot = await api("bootstrap");
    $("#sales-settings-tab").hidden = !state.boot.can_manage;
  }
  async function render() {
    const ticket = ++state.request;
    note("", true);
    note("");
    filterUI();
    $$("[data-view]").forEach((b) =>
      b.setAttribute(
        "aria-current",
        b.dataset.view === (state.view === "detail" ? "leads" : state.view) ? "page" : "false",
      ),
    );
    $("#sales-content").setAttribute("aria-busy", "true");
    try {
      const dates=state.view === "reports" ? state.reportFilters : state.filters;
      if (["leads", "reports"].includes(state.view) && dates.created_from && dates.created_to && dates.created_from > dates.created_to) throw Error("The end date must be on or after the start date.");
      let html;
      if (state.view === "today") {
        const desk=await api("agent/overview");
        if(ticket!==state.request)return;
        state.overview=desk;
        html=showToday(desk);
      } else if (state.view === "leads") {
        const result = await api("leads?" + query({ page: state.page }));
        if (ticket !== state.request) return;
        state.visitedIds.clear();
        state.leadIds = result.deals.map(d => d.id);
        state.listTotal = result.total; state.listSize = result.page_size;
        html = leadList(result);
      } else if (state.view === "pipeline") {
        const result = await api("pipeline?" + query(state.boardPages));
        html = pipeline(result);
      } else if (state.view === "reports") {
        const [simple, legacy] = await Promise.all([api("caller-report?" + new URLSearchParams(state.reportFilters)), api("reports?" + new URLSearchParams(state.reportFilters))]);
        html = overviewReports(simple,legacy);
      } else if (state.view === "tasks") {
        html = await taskAgenda();
      } else if (state.view === "settings") {
        html = settingsView();
      } else {
        html = detailView();
      }
      if (ticket === state.request) $("#sales-content").innerHTML = html;
    } catch (e) {
      if (ticket === state.request) {
        note(e.message, true);
        $("#sales-content").innerHTML =
          `<div class="sales-empty">The workspace could not load. ${btn("reload", "Retry")}</div>`;
      }
    } finally {
      if (ticket === state.request)
        $("#sales-content").setAttribute("aria-busy", "false");
    }
  }
  function pager(page, total, size, extra = "") {
    if (total <= size) return "";
    return `<div class="sales-pages">${btn("page", "←", `data-page="${page - 1}" ${extra} ${page <= 1 ? "disabled" : ""} aria-label="Previous page"`)}<span>Page ${page} of ${Math.max(1, Math.ceil(total / size))}</span>${btn("page", "→", `data-page="${page + 1}" ${extra} ${page * size >= total ? "disabled" : ""} aria-label="Next page"`)}</div>`;
  }
  const contactValues = (d,key) => [...new Set(d.contact_summary.map(c => c[key]).filter(Boolean))].map(esc).join("<br>") || "—";
  function leadCard(d) {
    return `<article class="sales-card"><h3><a href="/sales/leads/${d.id}" data-deal="${d.id}">${esc(d.owner_name)}</a></h3>${pair("Phone number",d.contact_summary.map(c=>c.phone).filter(Boolean).join(" · "))}${pair("Email address",d.contact_summary.map(c=>c.email).filter(Boolean).join(" · "))}${pair("Property address",d.properties.map(p=>p.address).filter(Boolean).join(" · "))}${pair("Salesperson",d.assigned_name)}<dl class="sales-pair"><dt>Lead status</dt><dd>${statusBadge(d)}</dd></dl></article>`;
  }

  const symbols = {
    today:"M4 5h16v16H4z M4 10h16 M8 3v4m8-4v4 M8 14h2v2H8z",
    people:"M14 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2 M12 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M16 3a4 4 0 0 1 0 8m1 3a6 6 0 0 1 5 6",
    tasks:"m2 7 2 2 4-5m-6 12 2 2 4-5M12 7h10M12 16h10",
    report:"M4 20V9m8 11V3m8 17v-7",
    settings:"M3 6h4m4 0h10M3 18h10m4 0h4M11 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0m6 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
    agent:"m9.5 3 2.4 7.1L19 12.5l-7.1 2.4L9.5 22l-2.4-7.1L0 12.5l7.1-2.4zM19 2v6m-3-3h6",
    plus:"M12 4v16M4 12h16", go:"m9 6 6 6-6 6", arrow:"M4 12h16m-6-6 6 6-6 6",
    clock:"M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2",
    inbox:"M3 12 6 4h12l3 8v8H3z M3 12h5l2 3h4l2-3h5",
    file:"M5 2h9l5 5v15H5z M14 2v6h5M9 12h6m-6 4h4",
    reply:"m9 5-7 6 7 6v-4c6 0 10 1 13 6 0-7-4-11-13-11z",
    update:"M20 10a8 8 0 0 0-14-4L3 9m0-5v5h5m-4 5a8 8 0 0 0 14 4l3-3m0 5v-5h-5",
    check:"m4 12 5 5L20 6", user:"M20 21a8 8 0 0 0-16 0 M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
    search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6",
  };
  const glyph = key => `<svg class="ws-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${symbols[key]}"/></svg>`;
  $$("[data-symbol]").forEach(el=>el.outerHTML=glyph(el.dataset.symbol));
  const hasAgent = Boolean($('[data-view=today]'));
  const startView = hasAgent ? "today" : "leads";
  const viewPath = view => view===startView ? "/sales/" : "/sales/?view="+view;
  const pickView = name => ["leads","tasks","reports",...(hasAgent?["today"]:[]),...(state.boot.can_manage?["settings"]:[])].includes(name)?name:startView;
  const rep = id => state.boot.users.find(u=>u.id===id)?.name || (id ? "Former teammate":"Unassigned");
  const clean = s => /^(?:n\/a|null|none|unknown|-+)$/i.test((s||"").trim()) ? "" : s;
  const initials = name => esc(name.trim().split(/\s+/).filter(Boolean).slice(0,2).map(n=>n[0]).join("").toUpperCase());
  const person = (id,full=true) => `<span class="ws-person"><b aria-hidden="true" class="ws-avatar tone-${Number(id||0)%4}">${id?initials(rep(id)):glyph("user")}</b>${full?esc(rep(id)):""}</span>`;
  const briefDate = (stamp, full=false) => new Intl.DateTimeFormat("en-US",{
    timeZone:state.boot.settings.timezone,month:full?"long":"short", day:"numeric",
    ...(full?{weekday:"long"}:{})}).format(new Date(stamp));
  const dueLabel = (value,now) => {
    const day=inputDate(value).slice(0,10), local=inputDate(now).slice(0,10);
    const gap = Math.round((Date.parse(day)-Date.parse(local))/86400000);
    if (Date.parse(value)<Date.parse(now)) return gap<0?`${-gap}d overdue`:"Overdue";
    return gap===0?"Today":gap===1?"Tomorrow":briefDate(value);
  };
  const goAgent=(section,id,label,cls="ws-route")=>`<a class="${cls}" href="/sales/agent#${section}${id?"/"+id:""}">${label} ${glyph("arrow")}</a>`;
  const visitLead=(r,label="Open lead")=>`<a class="ws-route" data-deal="${r.id}" href="/sales/leads/${r.id}">${esc(label)} ${glyph("arrow")}</a>`;
  const quickTask=(r,t)=>`<div class="ws-inline">${btn("quick",glyph("check")+"Complete",`data-lead="${r.id}" data-id="${t.id}" data-version="${t.version}" data-method="complete-task"`)}${btn("quick","Reschedule",`data-lead="${r.id}" data-id="${t.id}" data-version="${t.version}" data-method="reschedule"`)}</div>`;
  const work={filter:"all",person:"",queue:"all",agendaPage:1,days:"list",max:12};
  const workload = overview => {
    const items=[];
    const todayKey=inputDate(overview.now).slice(0,10);
    for (const r of overview.rows) {
      const push=(kind,title,assignee,due,task)=>items.push({r,kind,title,assignee,due,task});
      const held=r.rank===7;
      if(held) push("hold","Check contact restrictions",r.seller,null);
      else {
        if(r.inbound) push("reply",r.name,r.seller,r.inbound);
        if(r.approval) push("price","Review "+r.name+"’s estimate","manager",null);
      }
      for(const task of r.open_tasks) {
        if(task.overdue || inputDate(task.due_at).slice(0,10)===todayKey)
          push(task.overdue?"late":"today",task.title,task.assigned_user_id,task.due_at,task);
      }
      if(!held && !r.seller) push("assign","Assign a salesperson",null,null);
      else if(!held && !r.open_tasks.length && !r.approval && !r.inbound)
        push("plan","Set the next follow-up",r.seller,null);
    }
    // Surface one of each time-sensitive action before a single category fills the screen.
    // Restrictions stay first. The rest retain their order within each category.
    const order=["hold","reply","late","price","today","assign","plan"];
    items.sort((a,b)=>order.indexOf(a.kind)-order.indexOf(b.kind) ||
      (Date.parse(a.due)||0)-(Date.parse(b.due)||0) || a.r.id-b.r.id);
    const seen=new Set(), first=[], remaining=[];
    for (const item of items) {
      if(item.kind==="hold" || (["reply","late","price"].includes(item.kind) && !seen.has(item.kind))){
        first.push(item);
        seen.add(item.kind);
      } else remaining.push(item);
    }
    return first.concat(remaining);
  };
  function workRow(item,now){
    const {r,kind,title,assignee,due,task}=item;
    const label={reply:"Reply needed",price:"Pricing review",late:"Overdue",today:"Today",plan:"No next step",hold:"On hold",assign:"Unassigned"}[kind];
    const owner=assignee==="manager"?"Management":rep(assignee);
    const isTask=Boolean(task);
    const urgency=isTask?dueLabel(due,now):label;
    const context=clean(r.homes[0]) || r.source;
    const quote=r.pricing;
    const elapsed=due?Math.max(0,Math.floor((Date.parse(now)-Date.parse(due))/3600000)):0;
    const waiting="Waiting "+(elapsed<1?"<1h":elapsed>=24?Math.floor(elapsed/24)+"d":elapsed+"h");
    const line=kind==="price" && quote ? [quote.plan, quote.fee!=null?Number(quote.fee)+"% fee":null,
      quote.exception?"Exception requested":"v"+quote.version,context].filter(Boolean).join(" · ") :
      kind==="reply" ? r.reason : isTask ? [r.name, "Due "+briefDate(due)].join(" · "):[r.name,context].filter(Boolean).join(" · ");
    const when=due?briefDate(due)+(kind==="today"?" · "+new Date(due).toLocaleTimeString("en-US",{timeZone:state.boot.settings.timezone,hour:"numeric",minute:"2-digit"}):""):"";
    const agentAction=r.rank===7?"":kind==="price" && r.seller?goAgent("proposals",r.id,"Review proposal"):
      goAgent("today",r.id,kind==="reply"?"Review draft":"Sales agent");
    return `<details class="ws-job" data-kind="${kind}">
      <summary>
        <span class="ws-flag ${kind}">${glyph(({price:"file",reply:"reply",today:"today",assign:"user",plan:"tasks"})[kind]||"clock")}</span>
        <span class="ws-subject"><strong>${esc(title)}</strong><span>${esc(line)}</span></span>
        <span class="ws-due ${kind}" title="${esc(due?date(due):label)}"><b>${esc(kind==="reply"?waiting:urgency)}${kind==="today"?" · "+esc(when.split(" · ").pop()):""}</b><small>${esc(owner)}</small></span>${glyph("go")}
      </summary>
      <div class="ws-unfold">
        <div class="ws-context">${person(r.seller)}<span>Lead salesperson</span></div>
        <p class="ws-last">${esc(context)} · ${esc(r.stage)}</p>
        <p><strong>${r.rank===7?"Restriction":r.step===title?"Decision to clarify":"Next step"}</strong> ${esc(r.step===title?r.reason:r.step)}</p>
        ${r.issue?`<p>${esc(r.issue)}</p>`:""}
        ${r.latest?`<p class="ws-history"><strong>${r.direction==="reviewed"?"Reviewed correspondence":r.direction==="inbound"?"Owner message":r.direction==="outbound"?"Team reply":"CRM context"}${r.occurred?" · "+briefDate(r.occurred):""}</strong> ${esc(r.latest)}</p>`:""}
        ${isTask?`<p>Assigned to <strong>${esc(owner)}</strong> · ${esc(date(due))}</p>`:""}
        <div class="ws-out">${isTask?quickTask(r,task):""}${visitLead(r)}${agentAction}</div>
      </div>
    </details>`;
  }
  function pipelineSummary(data) {
    const rows=data.rows;
    const count=key=>rows.filter(r=>r.status===key).length;
    const stage=(key,label)=>`<button class="ws-stage ${key}" data-action="stage" data-value="${key}">
      <span>${label}</span><b>${count(key)}</b>${glyph("go")}
      <span class="ws-track"><i style="width:${rows.length?count(key)*100/rows.length:0}%"></i></span></button>`;
    const stalled=rows.filter(r=>r.flags.includes("Stalled")).length;
    return `<section class="ws-paper ws-pipeline">
      <div class="ws-head"><h2>Open pipeline</h2>${btn("stage","View leads "+glyph("arrow"),'data-value=""',"link")}</div>
      <div class="ws-active"><strong>${rows.length}</strong> open ${rows.length===1?"lead":"leads"}</div>
      ${[["new","New"],["contacted","Contacted"],["qualified","Qualified"]].map(a=>stage(...a)).join("")}
      ${stalled?`<button data-action="focus-stalled" class="ws-stall">${glyph("clock")}${stalled} stalled for 7+ days ${glyph("go")}</button>`:""}
    </section>`;
  }
  function showToday(data){
    const all=workload(data);
    const responsible=itm=> !work.person || String(itm.assignee??"unassigned")===work.person;
    const items=all.filter(responsible);
    const kinds={all:"All",late:"Overdue",reply:"Replies",price:"Pricing",today:"Due today",stalled:"Stalled"};
    const match=(item,k)=>k==="all" || (k==="stalled"?item.r.flags.includes("Stalled"):k===item.kind);
    const selected=items.filter(i=>match(i,work.filter));
    const teams=state.boot.users.map(u=>[String(u.id),u.name]);
    if(all.some(i=>i.assignee==="manager")) teams.push(["manager","Management"]);
    if(all.some(i=>!i.assignee))teams.push(["unassigned","Unassigned"]);
    const people=[["","Everyone"],...teams];
    const only=(id)=>all.filter(x=>String(x.assignee??"unassigned")===id);
    const buckets=teams.map(([id,name])=>({id,name,total:only(id).length,late:only(id).filter(x=>x.kind==="late").length})).sort((a,b)=>b.total-a.total);
    const filters=Object.entries(kinds).filter(([key])=>key==="all" || key===work.filter || items.some(i=>match(i,key)) && key!=="stalled");
    return `<div class="ws-date"><h2>${briefDate(data.now,true)}</h2><span>${esc(data.timezone==="America/Los_Angeles"?"Pacific time":data.timezone.replaceAll("_"," "))}</span>${btn("reload",glyph("update"),'aria-label="Refresh sales" title="Refresh sales"',"ws-refresh")}</div>
      <div class="ws-layout"><button class="ws-peek" data-action="peek" aria-expanded="false" aria-controls="ws-pipe">${glyph("report")} Pipeline · ${data.rows.length} open ${data.rows.length===1?"lead":"leads"} ${glyph("go")}</button>
        <div class="ws-now">
        ${data.pending?`<a class="ws-incoming" href="/sales/agent#inbox">${glyph("inbox")}<strong>${data.pending} ${data.pending===1?"inquiry":"inquiries"} to review</strong><span>Open inbox</span>${glyph("arrow")}</a>`:""}
        <section class="ws-paper ws-agenda" id="work-list">
          <div class="ws-head"><h2>Needs attention</h2>
            <select aria-label="Filter by responsible person" id="work-person">${options(people,work.person)}</select>
          </div>
          <div class="ws-switch">${filters.map(([key,label])=>btn("work",esc(label)+` <b>${items.filter(i=>match(i,key)).length}</b>`,`aria-pressed="${key===work.filter}" data-value="${key}"`)).join("")}</div>
          ${selected.slice(0,work.max).map(item=>workRow(item,data.now)).join("")||`<div class="ws-clear">${glyph("check")}<h3>${all.length?"No matching actions":"Nothing due right now"}</h3>${all.length?btn("work-reset","Show all actions","","link"):btn("agenda","See upcoming tasks","","link")}</div>`}
          ${selected.length>work.max?btn("work-more","Show more actions","","link ws-more"):""}
        </section>
        </div>
        <aside class="ws-rail" id="ws-pipe">
          ${pipelineSummary(data)}
          <section class="ws-paper ws-team"><div class="ws-head"><h2>Team workload</h2></div>
          <div class="ws-score"><small>Responsible</small><small>Actions</small><small>Late</small></div>
          ${buckets.map(({id,name,total,late})=>`<button class="ws-score" aria-pressed="${work.person===id}" data-action="person" data-value="${id}">
            ${isNaN(Number(id))?`<span class="ws-person"><b class="ws-avatar">${glyph(id==="manager"?"file":"user")}</b>${esc(name)}</span>`:person(Number(id))}<b>${total}</b><b class="${late?"late":""}">${late}</b></button>`).join("")}
          </section>
          <div class="ws-footlinks">${goAgent("inbox",null,"Review inbox")}${data.manager?goAgent("proposals",null,"Pricing review"):""}</div>
        </aside>
      </div>`;
  }


  async function taskAgenda(){
    const toggle=`<div class="ws-heading-row"><h2>Tasks &amp; appointments</h2><div class="ws-switch">${[["list","Agenda"],["week","Week"]].map(([k,l])=>btn("task-mode",l,`data-value="${k}" aria-pressed="${work.days===k}"`)).join("")}</div></div>`;
    if(work.days==="week") return toggle+await calendarView();
    const r=await api("tasks?"+new URLSearchParams({queue:work.queue,page:work.agendaPage,assigned_user_id:state.calendarUser}));
    return toggle+`<section class="ws-paper ws-agenda">
      <div class="ws-head"><div class="ws-switch">${[["all","All open"],["overdue","Overdue"],["today","Due today"]].map(([k,l])=>btn("task-queue",l,`data-value="${k}" aria-pressed="${work.queue===k}"`)).join("")}</div>
      <select aria-label="Task assignee" id="sales-calendar-user">${options([["","Everyone"], ...state.boot.users.map(u=>[u.id,u.name])],state.calendarUser)}</select></div>
      ${r.tasks.map(t=>`<article class="ws-taskrow">
        <div><b class="${t.overdue?"late":""}">${t.overdue?"Overdue":esc(taskKind(t.kind))}</b><small>${esc(date(t.due_at))}</small></div>
        <div><strong>${esc(t.title)}</strong>${visitLead({id:t.deal_id},t.deal_title)}</div>
        ${person(t.assigned_user_id)}${quickTask({id:t.deal_id},t)}
      </article>`).join("")||'<div class="ws-clear"><h3>No open tasks in this view</h3>Open a lead to schedule the next conversation.</div>'}
      <div class="ws-bottom">${r.total} ${r.total===1?"task":"tasks"} · ${esc(state.boot.settings.timezone.replaceAll("_"," "))}
      ${r.total>r.page_size?`<div>${btn("agenda-page","Previous",`data-page="${r.page-1}" ${r.page<=1?"disabled":""}`)}${btn("agenda-page","Next",`data-page="${r.page+1}" ${r.page*r.page_size>=r.total?"disabled":""}`)}</div>`:""}</div>
    </section>`;
  }
  function leadList(r){
    const order=`<select aria-label="Sort leads" data-filter="sort">${options([["created","Newest added"],["updated","Recently updated"],["owner","Owner name (A–Z)"]],state.filters.sort || "created")}</select>`;
    const lead=d=>{
      const t=d.next_task||d.primary_task;
      const next=d.outcome==="open" ? (t?`<span class="ws-next"><strong>${esc(t.title)}</strong><small class="${t.overdue?"late":""}">${t.overdue?"Overdue · ":""}${briefDate(t.due_at)} · ${esc(t.assigned_name)}</small></span>`:`<span class="ws-next"><strong>${d.needs_reply&&(!d.last_outbound_at||Date.parse(d.last_inbound_at)>Date.parse(d.last_outbound_at))?"Reply needed":"Schedule follow-up"}</strong><small>No task scheduled</small></span>`):`<span class="ws-next">${esc(d.outcome_reason||d.lead_status_label)}</span>`;
      return `<a data-deal="${d.id}" href="/sales/leads/${d.id}" class="ws-lead">
        <span><strong>${esc(d.owner_name)}</strong><small>${esc(d.properties.map(p=>clean(p.address)||clean(p.name)).filter(Boolean).join(" · ")||clean(d.source_name)||"Property unconfirmed")}</small></span>
        <span>${statusBadge(d)}</span>${next}${person(d.assigned_user_id)}${glyph("go")}</a>`;
    };
    const filtered=Object.keys(state.filters).some(k=>k!=="sort"&&state.filters[k]);
    return `<div class="ws-paper ws-roster"><div class="ws-head"><h2>${r.total} ${r.total===1?"lead":"leads"}</h2>${order}</div>
      ${r.total?`<div class="ws-lead ws-cols"><span>Owner / property</span><span>Status</span><span>Next action</span><span>Salesperson</span></div>${r.deals.map(lead).join("")}`:`<div class="ws-clear"><h3>${filtered?"No leads match your filters":"No leads yet"}</h3>${filtered?btn("clear-filters","Clear filters"):btn("create","New lead")}</div>`}
      ${pager(r.page,r.total,r.page_size)}</div>`;
  }
  function overviewReports(r,history){
    const total=r.opportunities, status=r.statuses;
    const breakdown=[["new","New"],["contacted","Contacted"],["qualified","Qualified"],["won","Won"],["closed_lost","Closed / lost"]];
    const stat=(k,l)=>`<div class="ws-r-stat"><span>${l}</span><b>${esc(k)}</b></div>`;
    const conversations=[["call","Calls"],["email","Emails"],["meeting","Meetings"],["sms","Texts"],["whatsapp","WhatsApp"],["note","Notes"]];
    const outcome=(status.won||0)+(status.closed_lost||0);
    const won=outcome?Math.round(100*(status.won||0)/outcome)+"%":"—";
    return `<div class="ws-report">
      <section class="ws-paper">
        <div class="ws-head"><h2>Leads added</h2><strong>${total} total</strong></div>
        ${total?breakdown.map(([k,label])=>`<button class="ws-stage ${k}" data-action="report-leads" data-value="${k}">
          <span>${label}</span><b>${status[k]||0}</b>${glyph("go")}<span class="ws-track"><i style="width:${(status[k]||0)*100/total}%"></i></span></button>`).join(""):`<div class="ws-clear"><h3>No leads added in this period</h3>${btn("all-time","See all dates","","link")}</div>`}
        <p>Current status of leads added in the selected period.</p>
      </section>
      <div><section class="ws-paper">
        <div class="ws-head"><h2>Closed decisions</h2></div>
        <div class="ws-results">${stat(won,"Win rate")}${stat(status.won||0,"Won")}${stat(status.closed_lost||0,"Lost")}</div>
        <p>${outcome?"Win rate is the share of closed decisions that led to a signed agreement.":"Win rate appears after the first won or lost decision."}</p>
      </section>
      <section class="ws-paper"><div class="ws-head"><h2>Team activity</h2></div>
        <div class="ws-results">${conversations.map(([k,l])=>stat(r.activity_counts[k]||0,l)).join("")}</div>
        <p>Activity logged in the selected period, including work on older leads.</p></section></div>
     </div>
     <details class="sales-panel"><summary>Revenue, sources &amp; stage history</summary><p>Based on detailed qualification and agreement records. Amounts in USD.</p>${reports(history)}</details>`;
  }
  function ownerBrief(d){
    if(!hasAgent||d.outcome!=="open"||d.is_test) return "";
    const first=d.tasks.filter(t=>t.status==="open").sort((a,b)=>Date.parse(a.due_at)-Date.parse(b.due_at))[0];
    return `<div class="ws-record"><div>${person(d.assigned_user_id)}<small>Lead salesperson</small></div>
        <div><strong>${first?esc(first.title):"No next step scheduled"}</strong><small class="${first?.overdue?"late":""}">${first?`${first.overdue?"Overdue · ":""}${esc(date(first.due_at))} · ${esc(first.assigned_name)}`:"Schedule a task to keep this lead moving."}</small></div>
        <div>${goAgent("today",d.id,"Review follow-up")}${goAgent("proposals",d.id,"Proposal")}</div></div>`;
  }
  function routeTo(view){
    clearTimeout(searchTimer);
    state.view=pickView(view);
    state.page=1;
    if(state.view==="reports" && !state.reportPeriod) setReportPeriod("all");
    history.pushState({view:state.view},"",viewPath(state.view));
    return render().then(()=>root.scrollIntoView({block:"start"}));
  }
  function repaintWork(){
    const active=document.activeElement;
    const prev=active?.id||"", action=active?.dataset.action, val=active?.dataset.value;
    $("#sales-content").innerHTML=showToday(state.overview);
    const match=prev==="work-person"?$("#work-person"):$$("[data-action]").find(b=>b.dataset.action===action && b.dataset.value===val);
    match?.focus({preventScroll:true});
  }

  function pipeline(r) {
    return `<div class="sales-toolbar"><span>8 stages · move an opportunity from its detail page after reviewing requirements</span><span>${Object.entries(
      r.dispositions,
    )
      .map(([k, n]) => `${esc(k)}: ${n}`)
      .join(
        " · ",
      )}</span></div><div class="sales-board" aria-label="Sales pipeline">${r.columns.map((c) => `<section class="sales-column"><h3>${esc(c.label)} ${badge(c.total)}</h3>${c.deals.length ? c.deals.map(leadCard).join("") : '<p class="sales-subtle">No opportunities</p>'}${c.total > 15 ? pager(c.page, c.total, c.page_size, `data-stage="${c.stage}"`) : ""}</section>`).join("")}</div>`;
  }
  async function openDeal(id, push = true) {
    clearTimeout(searchTimer);
    const ticket = ++state.request;
    $("#sales-content").setAttribute("aria-busy","true");
    try {
      const [d, notes] = await Promise.all([api("leads/" + id), api(`leads/${id}/notes`)]);
      d.notes = notes.notes; d.notes_before = notes.next_before;
      if (ticket !== state.request) return;
      if(state.view!=="detail") state.previousView=root.dataset.initialDeal && !state.previousView && !push?"leads":state.view;
      state.deal = d;
      state.visitedIds.add(d.id);
      state.view = "detail";
      if (push) history.pushState({ deal: id }, "", `/sales/leads/${id}`);
      await render();
      if (push) { const heading = $(".sales-detail-header h1"); heading?.focus({preventScroll:true}); root.scrollIntoView({block:"start"}); }
    } catch (e) {
      if (ticket === state.request) { note(e.message, true); $("#sales-content").setAttribute("aria-busy","false"); }
    }
  }
  const contactLine = (c) =>
    `<div class="sales-property"><div class="sales-between"><strong>${esc(c.name)}</strong>${btn("edit-contact", "Edit", `data-id="${c.id}"`)}</div><p>${esc(c.role)} · ${esc(c.email || "No email")} · ${esc(c.phone || "No phone")}</p><div class="sales-actions">${c.permissions.map((p) => badge(`${channelOptions.find(([key])=>key === p.channel)?.[1] || p.channel}: ${readable(p.status)}`, p.status === "allowed" ? "green" : p.status === "opted_out" || p.status === "blocked" ? "danger" : "warn")).join("")}</div>${btn("permission", "Review contact permissions", `data-id="${c.id}"`)}</div>`;
  function detailView() {
    const d = state.deal;
    if (!d) return "";
    const owner = d.contacts[0];
    const sourceName = leadSourceOptions.find((source) => source.toLowerCase() === d.source_name?.toLowerCase())
      ?? d.source_name;

    const statusControl = d.outcome === "won" ? statusBadge(d) :
      `<div class="sales-status-control"><label for="sales-lead-status">Lead status</label><select id="sales-lead-status" aria-describedby="sales-lead-status-help">${options(statusOptions(),d.lead_status)}</select><small id="sales-lead-status-help" role="status" aria-live="polite">Saves automatically.${d.tasks.some(t=>t.status === "open") ? " Closed/Lost cancels open tasks and appointments." : ""}</small></div>`;
    return `<div class="sales-detail-header"><div class="sales-between">${btn("back",glyph("arrow")+({today:"Today",tasks:"Tasks",reports:"Reports",leads:"Leads"}[state.previousView]||"Leads"),"","link")}${btn("next-lead","Next lead "+glyph("arrow"),"","link")}</div><div class="sales-between"><div class="ws-record-title"><h1 tabindex="-1">${esc(d.owner_name)}</h1>${statusControl}</div><div class="sales-actions">${btn("focus-note","Add note")}${d.outcome === "open" ? btn("task","Schedule task","","primary") : ""}</div></div></div>
    ${ownerBrief(d)}
    <div class="sales-owner-grid"><section class="sales-panel"><div class="sales-between"><h2>Owner / contact</h2>${btn("edit-owner","Edit")}</div>${pair("Name",d.owner_name)}${pair("Phone number",owner?.phone)}${pair("Email address",owner?.email)}${pair("Lead source",sourceName)}${pair("Salesperson",d.assigned_name)}${d.source_reference ? link(d.source_reference,"Source evidence") : ""}${owner?.permissions.filter(p=>["blocked","opted_out"].includes(p.status)).map(p=>`<p>${badge(p.channel+": "+p.status.replaceAll("_"," "),"danger")}</p>`).join("") || ""}<details><summary>Contacts & saved details</summary>${d.contacts.map(contactLine).join("")}${btn("add-contact","Add contact")}${btn("link-record","Link existing record")}${pair("Original opportunity title",d.title)}${pair("Owner account",d.account_name)}${pair("Captured",date(d.created_at))}</details></section>
    <section class="sales-panel"><div class="sales-between"><h2>Property</h2>${d.outcome !== "won" ? btn("add-property","Add property") : ""}</div>${d.properties.map(p=>`<article class="sales-property"><div class="sales-between"><strong>${esc(p.address || "Address not entered")}</strong>${btn("edit-property","Edit",`data-id="${p.id}"`)}</div>${pair("Bedrooms",p.bedrooms)}${pair("Bathrooms",p.bathrooms)}${pair("Special features / amenities",p.amenities.join(" · "))}${p.name || p.market || p.property_type || p.rental_status || p.listing_id ? `<details><summary>Additional property details</summary>${pair("Saved property name",p.name)}${pair("Market",p.market)}${pair("Property type",p.property_type)}${pair("Rental status",p.rental_status)}${pair("Operational listing",p.listing_id)}</details>` : ""}</article>`).join("") || '<p class="sales-subtle">No property details yet.</p>'}</section></div>
    <div class="sales-detail-grid"><section class="sales-panel"><h2>Internal notes</h2><form id="sales-note-form" class="sales-note-composer" data-mobile-enhancements="off"><label class="sales-field"><span class="sales-sr-only">New internal note</span><textarea name="body" id="sales-note-body" aria-label="New internal note" placeholder="Add notes from your conversation…" rows="3" required maxlength="10000">${esc(state.noteDrafts[d.id] || "")}</textarea></label><div class="sales-between"><small><span id="sales-note-feedback" role="status" aria-live="polite">Each note is saved with your name, date and time.</span></small><button type="submit" class="primary">Save note</button></div></form>${d.summary ? `<details class="sales-legacy-context" open><summary>Earlier internal notes</summary><p class="sales-plain">${esc(d.summary)}</p></details>` : ""}${d.discovery_notes ? `<details><summary>Earlier discovery notes</summary><p class="sales-plain">${esc(d.discovery_notes)}</p></details>` : ""}<div class="sales-timeline" id="sales-notes">${d.notes.map(activityHTML).join("") || '<p class="sales-subtle">Add notes from your conversations and follow-ups.</p>'}</div>${d.notes_before ? btn("more-notes","Load earlier notes",`data-before="${d.notes_before}"`) : ""}</section><aside>${tasksPanel(d)}</aside></div>
    <details class="sales-panel"><summary>Activity history</summary><div class="sales-timeline" id="sales-timeline">${d.activities.map(activityHTML).join("")}</div>${d.activity_has_more ? btn("more-activity","Load earlier activity",`data-before="${Math.min(...d.activities.map(a=>a.id))}"`) : ""}</details>`;
  }
  function detailBody(d) {
    if (state.tab === "overview")
      return `<section class="sales-panel"><h2>Owner relationship</h2><p class="sales-plain">${esc(d.summary || "Add relationship context, motivation, and the best next step.")}</p>${pair("Priority", d.priority)}${pair("Expected close", d.expected_close_date)}${pair("Discovery notes", d.discovery_notes)}<div class="sales-actions">${btn("add-contact", "＋ Contact")}${btn("add-property", "＋ Property")}${btn("link-record", "Link existing record")}${btn("task", "＋ Task / appointment")}${btn("activity", "Log activity")}</div></section><section class="sales-panel"><h3>Properties · ${d.properties.length}</h3>${d.properties.map((p) => `<article class="sales-property"><div class="sales-between"><strong>${esc(p.name)}</strong>${btn("edit-property", "Edit", `data-id="${p.id}"`)}</div><p>${esc(p.address || "Address to confirm")} · ${esc(p.market || "Market to confirm")}</p>${pair("Property", `${p.bedrooms ?? "?"} beds / ${p.bathrooms ?? "?"} baths · ${p.property_type || "Type to confirm"}`)}${pair("Rental status", p.rental_status?.replaceAll("_", " "))}${pair("Annual rental", money(p.rental_revenue))}${pair("Annual management", money(p.management_revenue))}${badge(p.disposition)}${p.listing_id ? ` · ${link("/insights/" + p.listing_id, "Operational listing #" + p.listing_id)}` : ""}</article>`).join("") || "<p>No properties linked yet.</p>"}</section><section class="sales-panel"><h3>Decision makers & contacts</h3>${d.contacts.map(contactLine).join("") || "<p>No contacts linked yet.</p>"}</section>${tasksPanel(d)}`;
    if (state.tab === "activity")
      return `<section class="sales-panel"><div class="sales-between"><h2>Relationship timeline</h2>${btn("activity", "＋ Log activity", "", "primary")}</div><p>Recorded communication, research, decisions, and changes.</p><div class="sales-timeline" id="sales-timeline">${d.activities.map(activityHTML).join("") || "<p>No activity yet.</p>"}</div>${d.activity_has_more ? btn("more-activity", "Load earlier activity", `data-before="${Math.min(...d.activities.map((a) => a.id))}"`) : ""}</section>`;
    if (state.tab === "qualification") {
      const q = d.qualification,
        a = d.assessment;
      return `<section class="sales-panel"><div class="sales-between"><h2>Qualification</h2>${btn("qualify", "Review qualification")}</div><p>Use evidence and human judgment; no automatic numerical score.</p>${state.boot.settings.qualification_guidance ? `<p class="sales-plain">${esc(state.boot.settings.qualification_guidance)}</p>` : ""}${pair("Fit", q.fit)}${pair("Decision", q.decision)}${pair("Readiness", q.readiness)}${pair("Owner needs", q.owner_needs)}${pair("Operational fit", q.operational_fit)}${pair("Expectations", q.owner_expectations)}${pair("Reviewed", date(q.reviewed_at))}${(q.sources || []).map((u) => link(u, "Evidence")).join(" · ")}</section><section class="sales-panel"><div class="sales-between"><h2>Property assessment</h2>${btn("assess", "Review assessment")}</div>${pair("Assumptions", a.assumptions)}${pair("Service strategy", a.service_strategy)}${pair("Reviewed", date(a.reviewed_at))}<p>Annual rental and management estimates remain separate, in USD.</p></section>`;
    }
    if (state.tab === "commercial")
      return `<section class="sales-panel"><div class="sales-between"><h2>Proposal versions</h2>${d.outcome === "open" ? btn("proposal", "＋ New version", "", "primary") : ""}</div><p>Every version requires management approval. Delivery and signatures are recorded from the linked documents.</p>${state.boot.settings.commercial_guidance ? `<p>${esc(state.boot.settings.commercial_guidance)}</p>` : ""}${d.proposals.map((p, i) => `<article class="sales-property"><h3>Version ${p.number} ${badge(p.status, "purple")} ${i ? " · Superseded" : ""}</h3>${link(p.document_url, "Open proposal document")}${pair("Management fee", p.terms.fee_percent + "% · " + p.terms.fee_basis)}${pair("One-time fee", money(p.terms.one_time_fee))}${pair("Scope", p.terms.properties.map((x) => x.name).join(", "))}${pair("Services", p.terms.services)}${pair("Responsibilities", p.terms.responsibilities)}${pair("Exceptions", p.terms.exceptions)}${pair("Open questions", p.terms.open_questions)}${p.actions.map((a) => `<p class="sales-compact">${esc(a.action)} · ${date(a.occurred_at)} · ${esc(a.note)}</p>`).join("")}${i === 0 && d.outcome === "open" ? `<div class="sales-actions">${state.boot.can_manage && ["draft", "withdrawn"].includes(p.status) ? btn("proposal-action", "Approve", `data-id="${p.id}" data-kind="approved"`) : ""}${p.status === "approved" ? btn("proposal-action", "Record sent", `data-id="${p.id}" data-kind="sent"`) : ""}${["approved", "sent"].includes(p.status) ? btn("proposal-action", "Withdraw", `data-id="${p.id}" data-kind="withdrawn"`) : ""}${p.status === "sent" ? btn("sign", "Record signed agreement", "", "primary") : ""}</div>` : ""}</article>`).join("") || "<p>No proposal versions yet.</p>"}</section>`;
    return `<section class="sales-panel"><h2>Agreement & operations</h2>${d.agreement ? `${link(d.agreement.document_url, "Open signed agreement")}${pair("Signed", date(d.agreement.signed_at))}${pair("Effective", d.agreement.effective_date)}${pair("Signed properties", d.agreement.scope.properties.map((p) => p.name).join(", "))}${pair("Signatories", d.agreement.signatories.map((c) => c.name).join(", "))}${pair("Handoff status", d.handoff.status)}${pair("Operations owner", state.boot.users.find((u) => u.id === d.handoff.assigned_user_id)?.name)}${pair("Target launch", d.handoff.target_date)}${pair("Commitments", d.handoff.commitments)}${d.handoff.checklist.map((c) => `<p>${c.done ? "☑" : "☐"} ${esc(c.title)}</p>`).join("")}${d.handoff.operational_links.map((u) => `<p>${link(u, "Operational task")}</p>`).join("")}<div class="sales-actions">${btn("handoff", "Update handoff")}${d.handoff.status === "pending" ? btn("accept-handoff", "Accept handoff", "", "primary") : ""}${d.handoff.status === "in_progress" ? btn("complete-handoff", "Complete onboarding", "", "primary") : ""}</div>` : "<p>A signed agreement creates a handoff with an operations owner. Signed and onboarding are tracked separately.</p>"}</section>`;
  }
  function activityHTML(a) {
    const display = (key,value) => {
      if (value == null || value === "") return "—";
      if (key.includes("stage") && typeof value === "number") return state.boot.stages[value] || value;
      if (typeof value !== "object") return state.boot.lead_statuses[value] || String(value);
      if (Array.isArray(value)) return value.length ? value.map(v=>display(key,v)).join(", ") : "None";
      return Object.entries(value).map(([k,v])=>`${readable(k)}: ${display(k,v)}`).join("; ");
    };
    const kind=({lead_status:"Status changed",updated:"Lead updated",created:"Lead created",caller_workflow:"Caller workflow",note:"Internal note"})[a.kind] || readable(a.kind);
    const changes=Object.entries(a.changes || {}).map(([key,value])=>pair(readable(key),value && typeof value === "object" && "before" in value && "after" in value ? `${display(key,value.before)} → ${display(key,value.after)}` : display(key,value))).join("");
    return `<article><strong>${esc(kind)}</strong><small>${esc(a.actor_name)} · ${date(a.occurred_at)}</small>${a.body ? `<p>${esc(a.body)}</p>` : ""}${a.outcome ? badge(readable(a.outcome)) : ""}${a.source_url ? link(a.source_url,"Evidence") : ""}${changes ? `<details><summary>View recorded changes</summary>${changes}</details>` : ""}</article>`;
  }
  const readable = value => String(value || "").replaceAll("_"," ").replace(/\b\w/g,c=>c.toUpperCase());
  const taskKind = kind => ({followup:"Follow-up",call:"Call",meeting:"Meeting",research:"Research"}[kind] || readable(kind));
  function tasksPanel(d) {
    const task = t => `<article class="sales-task"><strong>${esc(t.title)}</strong><div class="sales-task-meta">${badge(taskKind(t.kind))}${badge(t.overdue && t.status === "open" ? "Overdue" : readable(t.status),t.overdue && t.status === "open" ? "danger" : "")}</div><small>${date(t.due_at)} · ${esc(t.assigned_name)}</small>${t.status === "open" ? `<div class="sales-actions">${btn("complete-task","Complete",`data-id="${t.id}"`)}${btn("reschedule","Reschedule",`data-id="${t.id}"`)}${btn("cancel-task","Cancel task",`data-id="${t.id}"`,"danger-link")}</div>` : ""}${t.outcome ? `<p>${esc(t.outcome)}</p>` : ""}</article>`;
    const open = d.tasks.filter(t=>t.status === "open").sort((a,b)=>new Date(a.due_at)-new Date(b.due_at));
    const past = d.tasks.filter(t=>t.status !== "open");
    return `<section class="sales-panel"><h2>Tasks & appointments</h2>${open.map(task).join("") || `<p class="sales-subtle">${d.outcome === "open" ? "Nothing scheduled. Use Schedule task to plan a follow-up." : "No open tasks."}</p>`}${past.length ? `<details><summary>Completed & cancelled (${past.length})</summary>${past.map(task).join("")}</details>` : ""}</section>`;
  }
  function taskList(r) {
    return `<div class="sales-toolbar"><span>${r.total} open tasks and appointments · ${esc(state.boot.settings.timezone)}</span></div><section class="sales-panel">${r.tasks.map((t) => `<div class="sales-task"><div class="sales-between"><strong>${esc(t.title)}</strong>${badge(t.kind, t.overdue ? "danger" : "")}</div><p><a href="/sales/leads/${t.deal_id}" data-deal="${t.deal_id}">${esc(t.deal_title)}</a> · ${esc(t.assigned_name)}</p><small>${date(t.due_at)} ${t.overdue ? " · Overdue" : ""} ${t.is_primary ? " · Primary next action" : ""}</small></div>`).join("") || "<p>No open tasks in this view.</p>"}</section><div class="sales-toolbar">${pager(r.page, r.total, r.page_size)}</div>`;
  }
  const shiftDay = (day, amount) => {
    const value = new Date(day + "T12:00:00Z");
    value.setUTCDate(value.getUTCDate() + amount);
    return value.toISOString().slice(0,10);
  };
  const today = () => new Intl.DateTimeFormat("en-CA", {timeZone:state.boot.settings.timezone,year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const weekStart = (day) => shiftDay(day,-((new Date(day+"T12:00:00Z").getUTCDay()+6)%7));
  const dayLabel = (day) => new Intl.DateTimeFormat("en-US",{timeZone:"UTC",weekday:"short",month:"short",day:"numeric"}).format(new Date(day+"T12:00:00Z"));
  async function calendarView() {
    if(!state.calendarStart) state.calendarStart=weekStart(today());
    const start=state.calendarStart,end=shiftDay(start,7);
    const r=await api("calendar?"+new URLSearchParams({start,end,assigned_user_id:state.calendarUser,page:state.calendarPage}));
    const grouped={};
    for(const task of r.tasks) {
      const day=inputDate(task.due_at).slice(0,10);
      (grouped[day] ||= []).push(task);
    }
    return `<div class="sales-toolbar"><div class="sales-actions">${btn("calendar-prev","← Previous week")}${btn("calendar-today","This week")}${btn("calendar-next","Next week →")}</div><label>Salesperson <select aria-label="Salesperson" id="sales-calendar-user">${options([["","All salespeople"],...state.boot.users.map(u=>[u.id,u.name])],state.calendarUser)}</select></label></div><div class="sales-between"><h2>${dayLabel(start)} – ${dayLabel(shiftDay(end,-1))}</h2><span>${r.total} scheduled · ${esc(r.timezone.replaceAll("_"," "))}</span></div><div class="sales-calendar">${Array.from({length:7},(_,i)=>{
      const day=shiftDay(start,i);
      return `<section class="sales-calendar-day ${grouped[day]?.length ? "" : "is-empty"} ${day===today() ? "is-today" : ""}" ${day===today() ? 'aria-current="date"' : ""}><h3>${dayLabel(day)}${day===today() ? ' <span class="sales-today">Today</span>' : ""}</h3>${(grouped[day] || []).map(t=>`<article class="sales-calendar-event"><strong>${new Intl.DateTimeFormat("en-US",{timeZone:r.timezone,hour:"numeric",minute:"2-digit"}).format(new Date(t.due_at))}</strong><p>${esc(t.title)}</p><a href="/sales/leads/${t.deal_id}" data-deal="${t.deal_id}">${esc(t.deal_title)}</a><small>${esc(t.assigned_name)} · ${esc(taskKind(t.kind))}</small>${t.overdue ? badge("Overdue","danger") : ""}</article>`).join("") || '<p class="sales-subtle">No scheduled tasks</p>'}</section>`;
    }).join("")}</div>${r.total === 0 ? '<p class="sales-empty sales-calendar-week-empty">No tasks scheduled for this week.</p>' : ""}${r.total>r.page_size ? `<div class="sales-pages">${btn("calendar-page","Previous entries",`data-page="${r.page-1}" ${r.page<=1 ? "disabled" : ""}`)}<span>Entries ${(r.page-1)*r.page_size+1}–${Math.min(r.page*r.page_size,r.total)} of ${r.total}</span>${btn("calendar-page","More entries",`data-page="${r.page+1}" ${r.page*r.page_size>=r.total ? "disabled" : ""}`)}</div>` : ""}<p class="sales-subtle">Open a lead to schedule, complete or reschedule a task. Calls and meetings use the Sales timezone shown above.</p>`;
  }
  function setReportPeriod(period) {
    state.reportPeriod = period;
    const day=today(), month=day.slice(0,7)+"-01";
    if (period === "month") Object.assign(state.reportFilters,{created_from:month,created_to:day});
    if (period === "last_month") { const last=shiftDay(month,-1); Object.assign(state.reportFilters,{created_from:last.slice(0,7)+"-01",created_to:last}); }
    if (period === "all") { delete state.reportFilters.created_from; delete state.reportFilters.created_to; }
  }
  function reports(r) {
    const metric = (label, value, sub = "") =>
      `<div class="sales-stat"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(sub)}</small></div>`;
    return `<p class="sales-subtle">Created-date cohort · internal tests excluded · all amounts USD</p><div class="sales-stats">${metric("Opportunities", r.opportunities, `${r.accounts} owners · ${r.properties} properties`)}${metric("Qualified", r.qualified, "Human-reviewed qualification")}${metric("Won / signed", r.signed_agreements, `${r.signed_properties} signed properties`)}${metric("Win rate", r.win_rate === null ? "—" : r.win_rate + "%", r.win_rate_denominator)}${metric("Assessed annual management", money(r.assessed_management_revenue), `${r.assessed_properties} assessed property scopes`)}${metric("Won annual management", money(r.won_management_revenue), `${r.unknown_won_properties} unassessed signed properties`)}${metric("Median first human response", r.first_human_response_median_hours === null ? "—" : r.first_human_response_median_hours + "h", `${r.response_sample_size} recorded responses`)}${metric("Needs follow-through", r.overdue_opportunities, `${r.awaiting_launch} agreements awaiting launch`)}</div><div class="sales-metrics"><section class="sales-panel"><h2>Stage progression</h2><p>Distinct opportunities that entered each stage. Duration is the median visit, including current visits.</p>${r.stages.map((s) => `<div class="sales-between"><span>${esc(s.label)}</span><small>${s.ever_entered} · ${s.median_visit_days ?? "—"} days</small></div><div class="sales-progress"><span style="width:${r.opportunities ? (s.ever_entered / r.opportunities) * 100 : 0}%"></span></div>`).join("")}</section><section class="sales-panel"><h2>Acquisition sources</h2>${r.sources.map((s) => `<div class="sales-property"><strong>${esc(s.name)}</strong>${pair("Opportunities / wins", s.leads + " / " + s.won)}${pair("Recorded acquisition cost", money(s.recorded_cost))}${pair("Cost per win", money(s.acquisition_cost_per_win))}<small>${s.cost_records} of ${s.leads} records have cost data.</small></div>`).join("") || "<p>No source data yet.</p>"}</section></div><p class="sales-subtle">Response time: ${esc(r.response_time_basis)}. Estimates and won amounts use different evidence; unassessed amounts are never counted as zero.</p>`;
  }
  function settingsView() {
    const s = state.boot.settings;
    return `<section class="sales-panel"><div class="sales-between"><h2>Sales operating rules</h2>${btn("settings", "Edit settings", "", "primary")}</div><p class="sales-subtle">Scheduling uses the timezone below. Reminder delays are measured from the task’s due time.</p>${pair("Timezone", s.timezone)}${pair("Reminder delay after due", s.reminder_minutes === null ? "Not configured" : s.reminder_minutes + " minutes")}${pair("Escalation delay", s.escalation_minutes === null ? "Not configured" : s.escalation_minutes + " minutes")}${pair("Unassigned delay", s.unassigned_minutes === null ? "Not configured" : s.unassigned_minutes + " minutes")}${pair("Assignment guidance", s.assignment_guidance)}<details><summary>Legacy commercial guidance</summary>${pair("Qualification",s.qualification_guidance)}${pair("Commercial",s.commercial_guidance)}${pair("Onboarding",s.onboarding_guidance)}</details></section><section class="sales-panel"><div class="sales-between"><h2>Acquisition sources</h2>${btn("source", "＋ Add source")}</div>${state.boot.sources.map((s) => `<div class="sales-task"><div class="sales-between"><span>${esc(s.name)} · ${esc(readable(s.kind))} ${badge(s.active ? "Active" : "Retired",s.active ? "green" : "")}</span>${btn("source", "Edit", `data-id="${s.id}"`)}</div></div>`).join("")}</section><section class="sales-panel"><h2>Intake review</h2><p>Failed imports retain their original source material for review and retry.</p>${btn("failures", "Review failed intake")}</section>`;
  }
  function contactFields(c = {}) {
    return (
      field("name", "Contact name", "text", c.name, {
        required: true,
        wide: true,
      }) +
      field("email", "Email", "email", c.email) +
      field("phone", "Phone number", "tel", c.phone) +
      field(
        "preferred_channel",
        "Preferred channel",
        "select",
        c.preferred_channel,
        { items: [["", "Unknown"], ...channelOptions] },
      )
    );
  }
  function propertyFields(p = {}) {
    return field("address","Property address","text",p.address,{wide:true}) +
      field("bedrooms","Bedrooms","number",p.bedrooms,{min:0,max:100,step:1}) +
      field("bathrooms","Bathrooms","number",p.bathrooms,{min:0,max:100,step:0.5}) +
      field("amenities","Special features / amenities (one per line)","textarea",(p.amenities || []).join("\n"),{wide:true});
  }
  const lines = (value) =>
    String(value || "")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
  function contactData(fd) {
    return {
      name: fd.get("name"),
      email: fd.get("email"),
      phone: fd.get("phone"),
      preferred_channel: fd.get("preferred_channel") || null,
    };
  }
  function propertyData(fd) {
    return {address:fd.get("address"), bedrooms:fd.get("bedrooms") === "" ? null : Number(fd.get("bedrooms")),
      bathrooms:fd.get("bathrooms"), amenities:lines(fd.get("amenities"))};
  }
  function dealMutation(path, data, method = "POST") {
    const deal = formDeal || state.deal;
    return mutation(`leads/${deal.id}${path ? "/" + path : ""}`, {version: deal.version, ...data}, method);
  }
  async function saveLeadStatus(control) {
    const deal = state.deal, status = control.value, ticket = state.request;
    if (!deal || control.disabled || status === deal.lead_status) return;
    const feedback = $("#sales-lead-status-help");
    const stillCurrent = () => state.view === "detail" && state.deal === deal && state.request === ticket;
    control.disabled = true;
    control.setAttribute("aria-busy", "true");
    feedback.textContent = "Saving…";
    const noteButton=$("#sales-note-form button"); if (noteButton) noteButton.disabled=true;
    note("", true);
    try {
      const updated = await mutation(`leads/${deal.id}/status`,
        {version: deal.version, lead_status: status}, "POST", crypto.randomUUID());
      if (!stillCurrent()) return;
      state.deal = {...updated, notes: deal.notes, notes_before: deal.notes_before};
      await render();
      $("#sales-lead-status-help").textContent = "Saved." +
        (updated.tasks.some(t=>t.status === "open") ? " Closed/Lost cancels open tasks and appointments." : "");
      $("#sales-lead-status").focus();
    } catch (e) {
      if (!stillCurrent()) return;
      control.value = deal.lead_status;
      feedback.textContent = "Status was not saved.";
      note(e.message, true);
    } finally {
      control.disabled = false;
      control.removeAttribute("aria-busy");
      if (noteButton?.isConnected) noteButton.disabled=false;
    }
  }
  async function handle(action, el) {
    const d = state.deal;
    if(action==="peek"){
      el.setAttribute("aria-expanded",String(el.getAttribute("aria-expanded")!=="true"));return;
    }
    if (action==="quick"){
      const ticket=state.request;
      const record=await api("leads/"+Number(el.dataset.lead));
      if(ticket!==state.request || !el.isConnected || $("#sales-dialog").open) return;
      const task=record.tasks.find(t=>t.id===Number(el.dataset.id) && t.status==="open");
      if(!task || task.version!==Number(el.dataset.version)){
        await render();note("The task changed. Review the latest version.",true);return;
      }
      const prior=state.deal;
      state.deal=record;
      try{
        await handle(el.dataset.method,el);
        const save=formSave;
        formSave=async fd=>{await save(fd);return {message:"Task updated."};};
        $("#sales-form-body").insertAdjacentHTML("afterbegin",`<p><strong>${esc(record.owner_name)}</strong> · ${esc(task.title)}</p>`);
      }finally{state.deal=prior;}
      return;
    }
    if(["work","work-reset","work-more","person","focus-stalled"].includes(action)){
      if(action==="work-more")work.max+=12;
      else {
        work.max=12;
        work.filter=action==="work"?el.dataset.value:action==="focus-stalled"?"stalled":"all";
        if(action==="person")work.person=work.person===el.dataset.value?"":el.dataset.value;
        if(["focus-stalled","work-reset"].includes(action))work.person="";
      }
      repaintWork();
      if(["person","focus-stalled"].includes(action)) $("#work-list").scrollIntoView({block:"nearest"});
      return;
    }
    if (action==="stage" || action==="report-leads"){
      state.filters=action==="stage"?{sort:"created",outcome:"open"}:{sort:"created",...state.reportFilters};
      if(el.dataset.value) state.filters.lead_status=el.dataset.value;
      await routeTo("leads");return;
    }
    if(action==="all-time"){setReportPeriod("all");await render();return;}
    if(action==="agenda"){work.days="list";work.queue="all";await routeTo("tasks");return;}
    if(["agenda-page","task-queue","task-mode"].includes(action)){
      if(action==="task-mode")work.days=el.dataset.value;
      if(action==="task-queue")work.queue=el.dataset.value;
      work.agendaPage=Number(el.dataset.page)||1;
      await render();return;
    }

    if (action === "close-dialog") {
      requestCloseModal();
      return;
    }
    if (action === "keep-editing") { $("#sales-discard").hidden=true; $("#sales-form-body input, #sales-form-body textarea, #sales-form-body select")?.focus(); return; }
    if (action === "discard") { closeModal(); return; }
    if (action === "focus-note") { $("#sales-note-body").focus(); $("#sales-note-form").scrollIntoView({block:"center",behavior:"smooth"}); return; }
    if (action === "reload") {
      if (state.view === "detail") await openDeal(d.id, false);
      else await render();
      return;
    }
    if (action === "back") {
      state.deal = null;
      await routeTo(state.previousView||"leads");
      return;
    }
    if (action === "detail-tab") {
      state.tab = el.dataset.tab;
      await render();
      return;
    }
    if (action === "queue") {
      state.filters.queue = el.dataset.value;
      state.page = 1;
      state.boardPages = {};
      await render();
      return;
    }
    if (action === "clear-filters") {
      clearTimeout(searchTimer);
      state.filters = { sort: "created" };
      state.page = 1;
      await render();
      return;
    }
    if (action === "page") {
      if (el.dataset.stage !== undefined)
        state.boardPages["page_" + el.dataset.stage] = el.dataset.page;
      else state.page = Number(el.dataset.page);
      await render();
      return;
    }
    if (action === "save-view") {
      localStorage.setItem(
        "sales-view:" + state.boot.current_user_id,
        JSON.stringify(state.filters),
      );
      note("This filter view is saved in this browser.");
      return;
    }
    if (action === "load-view") {
      clearTimeout(searchTimer);
      const saved=localStorage.getItem("sales-view:"+state.boot.current_user_id);
      if (!saved) {note("No view saved yet. Choose your filters, then select Save view.");return;}
      try { const filters=JSON.parse(saved); if (!filters || typeof filters !== "object" || Array.isArray(filters)) throw Error(); state.filters=filters; }
      catch {note("The saved view could not be loaded. Save a new view.",true);return;}
      state.filters=Object.fromEntries(Object.entries(state.filters).filter(([k])=>["search","assigned_user_id","lead_status","created_from","created_to","sort"].includes(k)));
      if (state.filters.sort === "title") state.filters.sort = "owner";
      state.page=1; await render(); note("Saved view loaded."); return;
    }
    if (action === "export") {
      window.location.assign("/sales/api/export.csv?" + query({layout:"caller"}));
      return;
    }
    if (action === "create") {
      modal("New lead",
        field("owner_name","Owner's name","text","",{required:true,wide:true,hint:"A first name is enough. All other lead details are optional."}) +
        field("phone","Phone number","tel") + field("email","Email address","email") +
        field("address","Property address","text","",{wide:true}) +
        field("assigned_user_id","Salesperson","select","",{items:personOptions()}) +
        field("lead_status","Lead status","select","new",{items:statusOptions()}) +
        field("source_name","Lead Source","select","",{items:leadSourceOptions,placeholder:"Select a source",wide:true}) +
        field("internal_notes","Internal notes","textarea","",{wide:true}) +
        `<details class="wide"><summary>Source evidence (optional)</summary><div class="sales-fields">` +
        field("source_reference","Source evidence link","url","",{hint:"Leave blank if unknown. Use an HTTPS URL when provided."}) + "</div></details>",
        fd=>mutation("leads",{owner_name:fd.get("owner_name"),phone:fd.get("phone"),email:fd.get("email"),address:fd.get("address"),assigned_user_id:fd.get("assigned_user_id") ? Number(fd.get("assigned_user_id")) : null,lead_status:fd.get("lead_status"),source_name:fd.get("source_name") || null,source_reference:fd.get("source_reference"),internal_notes:fd.get("internal_notes")}),"Create lead");
      return;
    }
    if (action === "edit-owner") {
      const c=d.contacts[0];
      modal("Edit owner / contact",'<p class="sales-subtle wide">Contact details are shared with other leads linked to this owner.</p>' + field("owner_name","Owner's name","text",d.owner_name,{required:true,wide:true}) +
        field("phone","Phone number","tel",c?.phone) + field("email","Email address","email",c?.email) +
        field("assigned_user_id","Salesperson","select",d.assigned_user_id,{items:personOptions()}),
        fd=>dealMutation("owner",{owner_name:fd.get("owner_name"),phone:fd.get("phone"),email:fd.get("email"),assigned_user_id:fd.get("assigned_user_id") ? Number(fd.get("assigned_user_id")) : null,contact_id:c?.id,contact_version:c?.version}));
      return;
    }
    if (action === "note") {
      modal("Add internal note",field("body","Internal notes","textarea","",{required:true,wide:true,hint:"Saved as a separate entry with your name, date and time."}),
        fd=>dealMutation("activities",{kind:"note",direction:"internal",body:fd.get("body")}),"Save note");
      return;
    }
    if (action === "more-notes") {
      el.disabled = true;
      let r;
      try { r = await api(`leads/${d.id}/notes?before=${el.dataset.before}`); }
      finally { el.disabled = false; }
      if (state.deal !== d || !el.isConnected) return;
      d.notes.push(...r.notes);
      d.notes_before = r.next_before;
      $("#sales-notes").insertAdjacentHTML("beforeend",r.notes.map(activityHTML).join(""));
      if(r.next_before) el.dataset.before=r.next_before; else el.remove();
      return;
    }
    if (action === "next-lead") {
      const index=state.leadIds.indexOf(d.id);
      const queued=index>=0 ? state.leadIds.slice(index+1).find(id=>!state.visitedIds.has(id)) : null;
      if(queued) { await openDeal(queued); return; }
      // Re-read the current page: closing a lead can pull the next page's
      // first row into this page. Skipping straight ahead would lose that lead.
      let page=index<0 ? 1 : state.page;
      while(true) {
        const r=await api("leads?"+query({page}));
        const next=r.deals.find(x=>!state.visitedIds.has(x.id));
        if(next) {state.page=page;state.leadIds=r.deals.map(x=>x.id);await openDeal(next.id);return;}
        if(page*r.page_size>=r.total) break;
        page+=1;
      }
      note("No more leads in this view. Return to All leads to choose another view."); return;
    }
    if (["calendar-prev","calendar-next","calendar-today"].includes(action)) {
      state.calendarStart=action === "calendar-today" ? weekStart(today()) : shiftDay(state.calendarStart,action === "calendar-next" ? 7 : -7);
      state.calendarPage=1; await render(); return;
    }
    if(action === "calendar-page") {state.calendarPage=Number(el.dataset.page); await render(); return;}
    if (action === "next-action") {
      modal("Primary next action", actionFields(d.primary_task), (fd) =>
        dealMutation("", { next_action: actionData(fd) }, "PATCH"),
      );
      return;
    }
    if (action === "acknowledge") {
      const result = await dealMutation(
        "",
        { acknowledge_reply: true },
        "PATCH",
      );
      await openDeal(result.id, false);
      return;
    }
    if (action === "task") {
      modal(
        "Schedule task",
        field("kind", "Task type", "select", "followup", {
          items: [
            ["followup", "Follow-up"],
            ["call", "Scheduled call"],
            ["meeting", "Appointment / meeting"],
            ["research", "Research"],
          ],
        }) + actionFields(),
        (fd) => {
          const a = actionData(fd);
          return dealMutation("caller-tasks", {
            action: "create",
            kind: fd.get("kind"),
            title: a.title,
            assigned_user_id: a.assigned_user_id,
            due_local: a.due_local,
            ...(a.fold !== undefined ? { fold: a.fold } : {}),
          });
        },
        "Schedule task",
      );
      return;
    }
    if (["complete-task", "cancel-task", "reschedule"].includes(action)) {
      const t = d.tasks.find((t) => t.id === Number(el.dataset.id));
      if (action === "reschedule") {
        modal(
          "Reschedule task",
          field(
            "due_local",
            "Due time",
            "datetime-local",
            inputDate(t.due_at),
            { required: true, hint: state.boot.settings.timezone, wide: true },
          ) +
            `<details class="sales-field wide"><summary>Daylight saving time options</summary>` + field("fold", "Repeated hour", "select", "", {
              items: [
                ["", "Not repeated"],
                ["0", "First occurrence"],
                ["1", "Second occurrence"],
              ],
            }) + "</details>",
          (fd) =>
            dealMutation("caller-tasks", {
              task_id: t.id,
              action: "reschedule",
              due_local: fd.get("due_local"),
              ...(fd.get("fold") !== ""
                ? { fold: Number(fd.get("fold")) }
                : {}),
            }),
          "Reschedule task",
        );
      } else {
        modal(
          action === "complete-task" ? "Complete task" : "Cancel task",
          field("outcome", "Outcome / reason", "textarea", "", {
            required: true,
            wide: true,
          }),
          (fd) =>
            dealMutation("caller-tasks", {
              task_id: t.id,
              action: action === "complete-task" ? "complete" : "cancel",
              outcome: fd.get("outcome"),
            }),
          action === "complete-task" ? "Complete task" : "Cancel task",
        );
      }
      return;
    }
    if (action === "activity") {
      modal(
        "Log activity",
        field("kind", "Activity type", "select", "note", {
          items: [
            "note",
            "research",
            "call",
            "email",
            "meeting",
            "whatsapp",
            "sms",
          ],
        }) +
          field("direction", "Direction", "select", "internal", {
            items: ["internal", "inbound", "outbound"],
          }) +
          field("contact_id", "Contact", "select", "", {
            items: [
              ["", "No contact"],
              ...d.contacts.map((c) => [c.id, c.name]),
            ],
          }) +
          field("channel", "Channel", "select", "", {
            items: [
              ["", "Infer from activity type"],
              ...["email", "phone", "sms", "whatsapp"],
            ],
          }) +
          field("outcome", "Outcome") +
          field("source_url", "Evidence / thread link", "url") +
          field("body", "Details", "textarea", "", {
            required: true,
            wide: true,
            hint: "Outbound communication requires a reviewed permission for the chosen contact and channel.",
          }),
        (fd) =>
          dealMutation("activities", {
            kind: fd.get("kind"),
            direction: fd.get("direction"),
            contact_id: fd.get("contact_id")
              ? Number(fd.get("contact_id"))
              : null,
            channel: fd.get("channel") || null,
            outcome: fd.get("outcome"),
            source_url: fd.get("source_url"),
            body: fd.get("body"),
          }),
      );
      return;
    }
    if (action === "more-activity") {
      el.disabled = true;
      let r;
      try { r = await api(`leads/${d.id}/activities?before=${el.dataset.before}`); }
      finally { el.disabled = false; }
      if (state.deal !== d || !el.isConnected) return;
      $("#sales-timeline").insertAdjacentHTML(
        "beforeend",
        r.activities.map(activityHTML).join(""),
      );
      if (r.next_before) el.dataset.before = r.next_before;
      else el.remove();
      return;
    }
    if (action === "add-contact" || action === "edit-contact") {
      const c =
        action === "edit-contact"
          ? d.contacts.find((c) => c.id === Number(el.dataset.id))
          : {};
      modal(
        c.id ? "Edit shared contact" : "Add contact",
        contactFields(c) +
          (!c.id
            ? field("role", "Relationship role", "text", "decision-maker") +
              checks("property_ids", d.properties)
            : '<p class="sales-subtle">This shared contact is updated across its linked opportunities.</p>'),
        async (fd) => {
          if (c.id) {
            await mutation(
              "records/contact/" + c.id,
              { version: c.version, ...contactData(fd) },
              "PATCH",
            );
            return { id: d.id };
          }
          return dealMutation("relationships", {
            kind: "contact",
            record: {
              ...contactData(fd),
              role: fd.get("role"),
              property_ids: fd.getAll("property_ids").map(Number),
            },
          });
        },
      );
      return;
    }
    if (action === "add-property" || action === "edit-property") {
      const p =
        action === "edit-property"
          ? d.properties.find((p) => p.id === Number(el.dataset.id))
          : {};
      modal(
        p.id ? "Edit shared property" : "Add property",
        (p.id ? '<p class="sales-subtle wide">Changes apply to other leads linked to this property.</p>' : "") + propertyFields(p),
        async (fd) => {
          if (p.id) {
            await mutation(
              "records/property/" + p.id,
              { version: p.version, ...propertyData(fd) },
              "PATCH",
            );
            return { id: d.id };
          }
          const record=propertyData(fd);
          if (!record.address.trim() && record.bedrooms == null && !record.bathrooms && !record.amenities.length) throw Error("Add an address or at least one property detail.");
          return dealMutation("relationships", {
            kind: "property",
            record,
          });
        },
      );
      return;
    }
    if (action === "link-record") {
      modal(
        "Link an existing record",
        field("kind", "Record type", "select", "contacts", {
          items: [
            ["contacts", "Contact"],
            ["properties", "Property"],
          ],
        }) +
          field("search", "Search by name", "text", "", { wide: true }) +
          `<div class="sales-field wide">${btn("find-records", "Find records")}<div id="sales-record-results"></div></div>` +
          field("record_id", "Selected record", "select", "", {
            required: true,
            items: [["", "Search first"]],
          }),
        (fd) =>
          dealMutation("relationships", {
            kind: fd.get("kind") === "contacts" ? "contact" : "property",
            record: { id: Number(fd.get("record_id")) },
          }),
      );
      return;
    }
    if (action === "find-records") {
      const form = $("#sales-form");
      const fd = new FormData(form);
      const r = await api(
        "directory/" +
          fd.get("kind") +
          "?search=" +
          encodeURIComponent(fd.get("search")),
      );
      form.elements.record_id.innerHTML = options(
        [
          ["", "Choose a record"],
          ...r.records.map((x) => [
            x.id,
            `${x.name} · #${x.id} · ${x.email || x.address || ""}`,
          ]),
        ],
        "",
      );
      $("#sales-record-results").textContent =
        `${r.records.length} records found (up to 50).`;
      return;
    }
    if (action === "permission") {
      const c = d.contacts.find((c) => c.id === Number(el.dataset.id));
      modal(
        "Contact permissions · " + c.name,
        field("channel", "Channel", "select", "email", {
          items: channelOptions,
        }) +
          field("status", "Permission", "select", "needs_review", {
            items: [
              ["needs_review", "Needs review"],
              ["allowed", "Allowed"],
              ["blocked", "Blocked"],
              ["opted_out", "Opted out"],
            ],
          }) +
          field("dnc_result", "Do-not-call review", "select", "", {
            items: [
              ["", "Not reviewed"],
              ["clear", "Clear"],
              ["listed", "Listed"],
              ["unknown", "Unknown"],
              ["not_applicable_reviewed", "Not applicable — reviewed"],
            ],
          }) +
          field("expires_at", "Review expires", "datetime-local", "", {
            hint: state.boot.settings.timezone,
          }) +
          field("source_url", "Evidence link", "url", "", { wide: true }) +
          field("basis", "Permission basis / evidence", "textarea", "", {
            required: true,
            wide: true,
            hint: "Permission applies to this contact across all opportunities. Clearing an opt-out requires management access.",
          }),
        (fd) =>
          dealMutation("permissions", {
            contact_id: c.id,
            channel: fd.get("channel"),
            status: fd.get("status"),
            dnc_result: fd.get("dnc_result") || null,
            source_url: fd.get("source_url"),
            basis: fd.get("basis"),
            ...(fd.get("expires_at")
              ? { expires_local: fd.get("expires_at") }
              : {}),
          }),
      );
      return;
    }
    if (action === "transition") {
      modal(
        "Change stage / outcome",
        field("stage", "Stage", "select", d.stage, {
          items: state.boot.stages.slice(0, 6).map((s, i) => [i, s]),
        }) +
          field(
            "outcome",
            "Outcome",
            "select",
            d.outcome === "won" ? "open" : d.outcome,
            { items: ["open", "nurture", "lost", "disqualified"] },
          ) +
          field("reason", "Reason", "textarea", "", {
            wide: true,
            hint: "Required for closing, reopening, or moving backward.",
          }) +
          field(
            "revisit_local",
            "Nurture revisit",
            "datetime-local",
            inputDate(d.revisit_at),
            { wide: true, hint: state.boot.settings.timezone },
          ) +
          `<p class="sales-subtle">Active stages require an assignee and a primary next action. Outreach needs reviewed qualification and recorded outreach; later stages require discovery, assessment, and a sent proposal. Record wins from the signed agreement.</p>`,
        (fd) =>
          dealMutation("transition", {
            stage: Number(fd.get("stage")),
            outcome: fd.get("outcome"),
            reason: fd.get("reason"),
            ...(fd.get("revisit_local")
              ? { revisit_local: fd.get("revisit_local") }
              : {}),
          }),
      );
      return;
    }
    if (action === "qualify") {
      const q = d.qualification;
      modal(
        "Review qualification",
        field("fit", "Property fit", "select", q.fit || "needs_review", {
          items: ["strong", "needs_review", "poor"],
        }) +
          field(
            "decision",
            "Human review decision",
            "select",
            q.decision || "needs_review",
            { items: ["needs_review", "approved", "rejected"] },
          ) +
          ["readiness", "owner_needs", "operational_fit", "owner_expectations"]
            .map((k) =>
              field(k, k.replaceAll("_", " "), "textarea", q[k], {
                wide: true,
              }),
            )
            .join("") +
          field(
            "sources",
            "Evidence URLs (one per line)",
            "textarea",
            (q.sources || []).join("\n"),
            { wide: true },
          ),
        (fd) =>
          dealMutation("qualification", {
            fit: fd.get("fit"),
            decision: fd.get("decision"),
            ...Object.fromEntries(
              [
                "readiness",
                "owner_needs",
                "operational_fit",
                "owner_expectations",
              ].map((k) => [k, fd.get(k)]),
            ),
            sources: lines(fd.get("sources")),
          }),
      );
      return;
    }
    if (action === "assess") {
      const a = d.assessment;
      modal(
        "Review property assessment",
        field("assumptions", "Revenue assumptions", "textarea", a.assumptions, {
          required: true,
          wide: true,
        }) +
          field(
            "service_strategy",
            "Service strategy",
            "textarea",
            a.service_strategy,
            { required: true, wide: true },
          ) +
          field(
            "sources",
            "Evidence URLs (one per line)",
            "textarea",
            (a.sources || []).join("\n"),
            { wide: true },
          ) +
          d.properties
            .map(
              (p) =>
                section(p.name) +
                field(
                  "rental_" + p.id,
                  "Annual rental revenue · USD",
                  "number",
                  p.rental_revenue,
                  { min: 0, step: 0.01 },
                ) +
                field(
                  "management_" + p.id,
                  "Annual management revenue · USD",
                  "number",
                  p.management_revenue,
                  { min: 0, step: 0.01 },
                ),
            )
            .join(""),
        (fd) =>
          dealMutation("assessment", {
            assumptions: fd.get("assumptions"),
            service_strategy: fd.get("service_strategy"),
            sources: lines(fd.get("sources")),
            properties: d.properties.map((p) => ({
              property_id: p.id,
              rental_revenue: fd.get("rental_" + p.id),
              management_revenue: fd.get("management_" + p.id),
            })),
          }),
      );
      return;
    }
    if (action === "proposal") {
      const p = d.proposals[0]?.terms || {};
      modal(
        "New proposal version",
        field("document_url", "Proposal document URL", "url", "", {
          required: true,
          wide: true,
        }) +
          checks(
            "property_ids",
            d.properties,
            d.properties.map((p) => p.id),
          ) +
          field("fee_percent", "Management fee %", "number", p.fee_percent, {
            required: true,
            min: 0,
            max: 100,
            step: 0.01,
          }) +
          field(
            "one_time_fee",
            "One-time fee · USD",
            "number",
            p.one_time_fee,
            { min: 0, step: 0.01 },
          ) +
          field("fee_basis", "Fee basis", "text", p.fee_basis, {
            required: true,
            wide: true,
          }) +
          field(
            "proposed_start",
            "Proposed start date",
            "date",
            p.proposed_start,
          ) +
          ["services", "responsibilities", "open_questions", "exceptions"]
            .map((k) =>
              field(k, k.replaceAll("_", " "), "textarea", p[k], {
                required: ["services", "responsibilities"].includes(k),
                wide: true,
              }),
            )
            .join("") +
          `<p class="sales-subtle">The selected properties and their current assessment estimates are frozen in this proposal version. Editing the assessment later does not rewrite it.</p>`,
        (fd) =>
          dealMutation("proposals", {
            document_url: fd.get("document_url"),
            terms: {
              currency: "USD",
              fee_percent: fd.get("fee_percent"),
              one_time_fee: fd.get("one_time_fee"),
              fee_basis: fd.get("fee_basis"),
              proposed_start: fd.get("proposed_start"),
              ...Object.fromEntries(
                [
                  "services",
                  "responsibilities",
                  "open_questions",
                  "exceptions",
                ].map((k) => [k, fd.get(k)]),
              ),
              properties: d.properties
                .filter((p) =>
                  fd.getAll("property_ids").map(Number).includes(p.id),
                )
                .map((p) => ({
                  property_id: p.id,
                  rental_revenue: p.rental_revenue,
                  management_revenue: p.management_revenue,
                })),
            },
          }),
      );
      return;
    }
    if (action === "proposal-action") {
      const kind = el.dataset.kind;
      modal(
        kind === "sent"
          ? "Record proposal delivery"
          : kind === "approved"
            ? "Approve proposal version"
            : "Withdraw proposal",
        field("note", "Review / delivery evidence", "textarea", "", {
          required: true,
          wide: true,
        }) +
          (kind === "sent"
            ? field("contact_id", "Recipient", "select", "", {
                required: true,
                items: [
                  ["", "Choose contact"],
                  ...d.contacts.map((c) => [c.id, c.name]),
                ],
              }) +
              field("channel", "Channel", "select", "email", {
                items: channelOptions,
              }) +
              '<p class="sales-subtle">Record delivery after sending the document through your usual channel.</p>'
            : ""),
        (fd) =>
          dealMutation("proposal-actions", {
            proposal_id: Number(el.dataset.id),
            action: kind,
            note: fd.get("note"),
            ...(kind === "sent"
              ? {
                  contact_id: Number(fd.get("contact_id")),
                  channel: fd.get("channel"),
                }
              : {}),
          }),
      );
      return;
    }
    if (action === "sign") {
      const p = d.proposals[0];
      modal(
        "Record signed agreement",
        field("document_url", "Signed document URL", "url", "", {
          required: true,
          wide: true,
        }) +
          field("signed_local", "Signature time", "datetime-local", "", {
            required: true,
            hint: state.boot.settings.timezone,
          }) +
          field("effective_date", "Effective date", "date", "", {
            required: true,
          }) +
          checks(
            "property_ids",
            p.terms.properties.map((p) => ({
              id: p.property_id,
              name: p.name,
            })),
          ) +
          checks("signatory_ids", d.contacts) +
          field("remaining_action", "Unsigned properties", "select", "split", {
            items: [
              ["split", "Create a separate opportunity"],
              ["exclude", "Exclude with a reason"],
            ],
          }) +
          field("remaining_reason", "Unsigned scope reason", "text", "", {
            wide: true,
          }) +
          section("Operations handoff") +
          field("operations_user_id", "Operations owner", "select", "", {
            required: true,
            items: personOptions(),
          }) +
          field("target_date", "Target launch date", "date") +
          field(
            "commitments",
            "Sales commitments / handoff notes",
            "textarea",
            "",
            { required: true, wide: true },
          ),
        (fd) =>
          dealMutation("sign", {
            proposal_id: p.id,
            document_url: fd.get("document_url"),
            signed_local: fd.get("signed_local"),
            effective_date: fd.get("effective_date"),
            property_ids: fd.getAll("property_ids").map(Number),
            signatory_ids: fd.getAll("signatory_ids").map(Number),
            remaining_action: fd.get("remaining_action"),
            remaining_reason: fd.get("remaining_reason"),
            operations_user_id: Number(fd.get("operations_user_id")),
            target_date: fd.get("target_date"),
            commitments: fd.get("commitments"),
          }),
        "Record signature & create handoff",
      );
      return;
    }
    if (action === "handoff") {
      const h = d.handoff;
      modal(
        "Update operations handoff",
        field(
          "assigned_user_id",
          "Operations owner",
          "select",
          h.assigned_user_id,
          { required: true, items: personOptions() },
        ) +
          field("target_date", "Target launch date", "date", h.target_date) +
          field("commitments", "Commitments", "textarea", h.commitments, {
            required: true,
            wide: true,
          }) +
          field(
            "checklist",
            "Checklist (one per line; prefix completed items with [x])",
            "textarea",
            h.checklist
              .map((c) => (c.done ? "[x] " : "[ ] ") + c.title)
              .join("\n"),
            { wide: true },
          ) +
          field(
            "operational_links",
            "Operational task URLs (one per line)",
            "textarea",
            h.operational_links.join("\n"),
            { wide: true },
          ) +
          d.agreement.scope.properties
            .map((p) =>
              field(
                "listing_" + p.property_id,
                p.name + " → operational listing",
                "select",
                d.properties.find((x) => x.id === p.property_id)?.listing_id ||
                  "",
                {
                  wide: true,
                  items: [
                    ["", "Not linked"],
                    ...state.boot.listings.map((l) => [l.id, l.name]),
                  ],
                },
              ),
            )
            .join(""),
        (fd) =>
          dealMutation("onboarding", {
            action: "update",
            ...(state.boot.can_manage
              ? { assigned_user_id: Number(fd.get("assigned_user_id")) }
              : {}),
            target_date: fd.get("target_date"),
            commitments: fd.get("commitments"),
            checklist: lines(fd.get("checklist")).map((s) => ({
              title: s.replace(/^\[[ xX]\]\s*/, ""),
              done: /^\[[xX]\]/.test(s),
            })),
            operational_links: lines(fd.get("operational_links")),
            listing_links: d.agreement.scope.properties
              .filter((p) => fd.get("listing_" + p.property_id))
              .map((p) => ({
                property_id: p.property_id,
                listing_id: Number(fd.get("listing_" + p.property_id)),
              })),
          }),
      );
      return;
    }
    if (action === "accept-handoff" || action === "complete-handoff") {
      modal(
        action === "accept-handoff"
          ? "Accept operations handoff"
          : "Complete onboarding",
        `<p class="sales-plain">${esc(d.handoff.commitments)}</p><p>${action === "accept-handoff" ? "Accept responsibility for the onboarding checklist and target launch." : "All checklist items must be complete before marking onboarding complete."}</p>`,
        () =>
          dealMutation("onboarding", {
            action: action === "accept-handoff" ? "accept" : "complete",
          }),
        action === "accept-handoff" ? "Accept handoff" : "Complete onboarding",
      );
      return;
    }
    if (action === "duplicates") {
      const r = await api(`leads/${d.id}/duplicates`);
      modal(
        "Review possible duplicates",
        `<div class="sales-field wide">${r.candidates.map((c, i) => `<div class="sales-property"><strong>${esc(c.from_name)} → ${esc(c.name)}</strong><p>${esc(c.kind)} #${c.from_id} → #${c.id} · ${esc(c.reason)}</p><p>${esc(c.email || c.address || c.phone || "")}</p>${state.boot.can_manage ? btn("merge-review", "Review merge", `data-index="${i}"`) : ""}</div>`).join("") || "<p>No exact email, phone, address, or owner-name matches found.</p>"}</div>`,
        null,
        "Done",
      );
      root._duplicates = r.candidates;
      return;
    }
    if (action === "merge-review") {
      const c = root._duplicates[Number(el.dataset.index)];
      closeModal();
      modal(
        "Confirm reviewed identity",
        `<p>Merge ${esc(c.kind)} #${c.from_id} (${esc(c.from_name)}) into #${c.id} (${esc(c.name)}). Relationships move to the surviving record; restrictive permissions and history are preserved.</p>` +
          field(
            "reason",
            "Why these records represent the same identity",
            "textarea",
            "",
            { required: true, wide: true },
          ),
        async (fd) => {
          await mutation("merge", {
            kind: c.kind,
            from_id: c.from_id,
            into_id: c.id,
            from_version: c.from_version,
            into_version: c.version,
            reason: fd.get("reason"),
          });
          return { id: d.id };
        },
        "Merge reviewed records",
      );
      return;
    }
    if (action === "settings") {
      const s = state.boot.settings;
      modal(
        "Sales operating rules",
        field("timezone", "Sales timezone", "text", s.timezone, {
          required: true,
          wide: true,
          hint: "For example America/Los_Angeles. Applies to all sales tasks and appointments.",
        }) +
          ["reminder_minutes", "escalation_minutes", "unassigned_minutes"]
            .map((k) =>
              field(k, ({reminder_minutes:"Reminder delay (minutes)",escalation_minutes:"Escalation delay (minutes)",unassigned_minutes:"Unassigned lead delay (minutes)"})[k], "number", s[k], {
                min: 0,
                step: 1,
                hint: "Leave blank to disable.",
              }),
            )
            .join("") +
          [
            "qualification_guidance",
            "assignment_guidance",
            "commercial_guidance",
            "onboarding_guidance",
          ]
            .map((k) =>
              field(k, readable(k), "textarea", s[k], {
                wide: true,
              }),
            )
            .join(""),
        (fd) =>
          mutation(
            "settings",
            {
              version: s.version,
              timezone: fd.get("timezone"),
              ...Object.fromEntries(
                [
                  "reminder_minutes",
                  "escalation_minutes",
                  "unassigned_minutes",
                ].map((k) => [k, fd.get(k) === "" ? null : Number(fd.get(k))]),
              ),
              ...Object.fromEntries(
                [
                  "qualification_guidance",
                  "assignment_guidance",
                  "commercial_guidance",
                  "onboarding_guidance",
                ].map((k) => [k, fd.get(k)]),
              ),
            },
            "PATCH",
          ),
      );
      return;
    }
    if (action === "source") {
      const s =
        state.boot.sources.find((s) => s.id === Number(el.dataset.id)) || {};
      modal(
        s.id ? "Edit acquisition source" : "Add acquisition source",
        field("name", "Source name", "text", s.name, {
          required: true,
          wide: true,
        }) +
          field("kind", "Type", "select", s.kind || "manual", {
            items: [
              ["manual","Manual"], ["website","Website"], ["referral","Referral"],
              ["realtor","Realtor"], ["research","Research"], ["campaign","Campaign"],
            ],
          }) +
          field(
            "active",
            "New intake",
            "select",
            s.active === false ? "false" : "true",
            {
              items: [
                ["true", "Enabled"],
                ["false", "Retired"],
              ],
            },
          ),
        async (fd) => {
          await mutation("sources", {
            ...(s.id ? { id: s.id, version: s.version } : {}),
            name: fd.get("name"),
            kind: fd.get("kind"),
            active: fd.get("active") === "true",
          });
          return {message:"Lead source saved."};
        },
      );
      return;
    }
    if (action === "import") {
      importData = null;
      modal(
        "Import leads",
        `<p class="sales-subtle wide">Up to 200 leads. Only owner_name is required; leave unknown values blank. <a href="/sales/api/import/template.csv" download>Download CSV template</a> · <a href="/sales/import-guide" target="_blank" rel="noopener">Field guide ↗</a></p><label class="sales-field wide">CSV file<input type="file" name="csv_file" id="sales-csv" accept=".csv,text/csv" required></label>` +
          field("source_id", "Fallback lead source (optional)", "select", "", {
            items: [["", "Manual entry"], ...state.boot.sources.filter(x=>x.active && x.name.toLowerCase()!=="manual entry").map(x=>[x.id,x.name])],
          }) +
          `<div class="sales-field wide">${btn("preview-import", "Preview file")}<div id="sales-import-preview" class="sales-import-preview"></div><label class="sales-checkbox" id="sales-import-review" hidden><input type="checkbox" name="duplicates_reviewed" required disabled> I reviewed the rows and possible duplicates.</label></div>`,
        async (fd) => {
          if (!importData) throw Error("Preview the file first.");
          const current = await $("#sales-csv").files[0]?.text();
          if (
            current !== importData.csv ||
            (fd.get("source_id") ? Number(fd.get("source_id")) : null) !== importData.source_id
          )
            throw Error("The file or source changed. Preview it again.");
          return mutation("import/commit", {
            ...importData,
            duplicates_reviewed: fd.get("duplicates_reviewed") === "on",
          });
        },
        "Import reviewed rows",
      );
      $("#sales-save").disabled=true;
      return;
    }
    if (action === "preview-import") {
      const file = $("#sales-csv").files[0];
      if (!file) throw Error("Choose a CSV file.");
      if (file.size > 500000) throw Error("CSV must be under 500 KB.");
      const values = {
        csv: await file.text(),
        source_id: $("#sales-form").elements.source_id.value ? Number($("#sales-form").elements.source_id.value) : null,
      };
      importData=null; $("#sales-save").disabled=true;
      $("#sales-import-review").hidden=true; $("#sales-form").elements.duplicates_reviewed.checked=false;
      el.disabled=true; el.textContent="Checking file…";
      let r; const previewId=crypto.randomUUID(); importPreview=previewId;
      try { r = await api("import/preview", {
        method: "POST",
        body: JSON.stringify(values),
      }); } finally { el.disabled=false; el.textContent="Preview file"; }
      if (importPreview !== previewId || !$("#sales-dialog").open) return;
      if ($("#sales-csv").files[0] !== file || ($("#sales-form").elements.source_id.value ? Number($("#sales-form").elements.source_id.value) : null) !== values.source_id) return;
      $("#sales-import-preview").innerHTML =
        `<p>${r.rows.filter(row=>row.valid).length} of ${r.rows.length} rows ready to import. Each row creates a lead.</p><ol>${r.rows.map((row) => `<li><strong>Row ${row.row} · ${esc(row.title || "Unnamed lead")}</strong> ${row.valid ? badge("Ready","green") : badge("Needs correction","danger")}${row.valid ? "" : `<p>${esc(row.error)}</p>`}${row.matching_file_rows?.length ? `<small>Possible duplicate of CSV ${row.matching_file_rows.length === 1 ? "row" : "rows"} ${row.matching_file_rows.join(", ")}.</small>` : ""}${row.possible_duplicates?.candidates.length ? ` · ${row.possible_duplicates.candidates.length} possible matches: ${row.possible_duplicates.candidates.map((c) => esc(c.name) + " #" + c.id).join(", ")}` : ""}</li>`).join("")}</ol>`;
      importData = r.valid
        ? {
            ...values,
            preview_fingerprint: r.fingerprint,
            preview_token: r.preview_token,
          }
        : null;
      $("#sales-import-review").hidden=!r.valid;
      $("#sales-form").elements.duplicates_reviewed.disabled=!r.valid;
      $("#sales-form").elements.duplicates_reviewed.checked=false;
      $("#sales-save").disabled=true;
      $("#sales-form-error").hidden=true;
      return;
    }
    if (action === "failures") {
      const r = await api("failures");
      root._failures = r.failures;
      modal(
        "Failed intake review",
        `<div class="sales-field wide">${r.failures.map((f, i) => `<article class="sales-property"><strong>Intake #${f.id} · ${esc(f.external_id)}</strong><p>${esc(f.error)}</p><details><summary>Original source material</summary><p class="sales-plain">${esc(f.original.original)}</p></details>${btn("retry-intake", "Review correction", `data-index="${i}"`)}</article>`).join("") || "<p>No failed intake records.</p>"}</div>`,
        null,
        "Done",
      );
      return;
    }
    if (action === "retry-intake") {
      const f = root._failures[Number(el.dataset.index)],
        lead = f.original.lead;
      closeModal();
      modal(
        "Correct failed intake #" + f.id,
        field("title", "Opportunity title", "text", lead.title, {
          required: true,
          wide: true,
        }) +
          field(
            "summary",
            "Context / corrected extraction",
            "textarea",
            lead.summary,
            { wide: true },
          ) +
          field("owner", "Owner name", "text", lead.account?.name) +
          field("contact", "Contact name", "text", lead.contacts?.[0]?.name) +
          field("email", "Email", "email", lead.contacts?.[0]?.email) +
          field("phone", "Phone", "text", lead.contacts?.[0]?.phone) +
          field(
            "property",
            "Property name",
            "text",
            lead.properties?.[0]?.name,
          ) +
          field(
            "address",
            "Property address",
            "text",
            lead.properties?.[0]?.address,
          ) +
          field(
            "source_reference",
            "Source evidence URL (optional)",
            "url",
            lead.source_reference,
            {
              wide: true,
              hint: "Leave blank if you have no link. Otherwise, enter an HTTPS URL.",
            },
          ) +
          '<p class="sales-subtle">This correction creates the initial owner/contact/property. Additional original contacts and properties remain in the intake evidence and can be linked after review.</p>',
        (fd) =>
          mutation(`failures/${f.id}/retry`, {
            lead: {
              title: fd.get("title"),
              summary: fd.get("summary"),
              source_reference: fd.get("source_reference"),
              account: fd.get("owner") ? { name: fd.get("owner") } : null,
              contacts: fd.get("contact")
                ? [
                    {
                      name: fd.get("contact"),
                      email: fd.get("email"),
                      phone: fd.get("phone"),
                    },
                  ]
                : [],
              properties: fd.get("property")
                ? [{ name: fd.get("property"), address: fd.get("address") }]
                : [],
            },
          }),
      );
      return;
    }
  }
  root.addEventListener("click", async (event) => {
    const deal = event.target.closest("[data-deal]"),
      view = event.target.closest("[data-view]"),
      action = event.target.closest("[data-action]");
    try {
      if (deal) {
        event.preventDefault();
        state.tab = "overview";
        await openDeal(Number(deal.dataset.deal));
      } else if (view) {
        await routeTo(view.dataset.view);
      } else if (action) {
        event.preventDefault();
        await handle(action.dataset.action, action);
      }
    } catch (e) {
      if ($("#sales-dialog").open) {
        $("#sales-form-error").textContent = e.message;
        $("#sales-form-error").hidden = false;
      } else note(e.message, true);
    }
  });
  root.addEventListener("change", (event) => {
    if (event.target.closest("#sales-form")) {
      formDirty=formSnapshot() !== formInitial;
      if (event.target.name === "duplicates_reviewed") $("#sales-save").disabled=!importData || !event.target.checked;
      else if (event.target.id === "sales-csv" || (event.target.name === "source_id" && $("#sales-csv"))) {
        importPreview=null; importData=null; $("#sales-save").disabled=true; $("#sales-import-review").hidden=true;
        $("#sales-form").elements.duplicates_reviewed.checked=false; $("#sales-form").elements.duplicates_reviewed.disabled=true;
        $("#sales-import-preview").textContent="Preview the selected file before importing.";
      }
    }
    if(event.target.id==="work-person"){work.person=event.target.value;work.filter="all";work.max=12;repaintWork();return;}
    if (event.target.id === "sales-report-period") { setReportPeriod(event.target.value); render(); return; }
    if (event.target.id === "sales-lead-status") { saveLeadStatus(event.target); return; }
    if(event.target.id === "sales-calendar-user") {state.calendarUser=event.target.value; state.calendarPage=1; work.agendaPage=1; render(); return;}
    if (event.target.matches("[data-filter]")) {
      const k = event.target.dataset.filter, filters=state.view === "reports" ? state.reportFilters : state.filters;
      if (event.target.value) filters[k] = event.target.value;
      else delete filters[k];
      if (state.view === "reports" && k.startsWith("created_")) state.reportPeriod="custom";
      state.page = 1;
      state.boardPages = {};
      render();
    }
  });
  root.addEventListener("submit", async event => {
    if (event.target.id !== "sales-note-form") return;
    event.preventDefault();
    const form=event.target, deal=state.deal, textarea=form.elements.body, button=form.querySelector("button");
    if (button.disabled) return;
    if (!textarea.value.trim()) { textarea.setCustomValidity("Enter a note before saving."); textarea.reportValidity(); return; }
    const statusControl=$("#sales-lead-status"); if (statusControl?.disabled) return;
    if (statusControl) statusControl.disabled=true;
    const body=textarea.value;
    button.disabled=true; button.textContent="Saving…"; textarea.readOnly=true;
    try {
      await mutation(`leads/${deal.id}/activities`,{version:deal.version,kind:"note",direction:"internal",body},"POST",crypto.randomUUID());
      delete state.noteDrafts[deal.id];
      if (state.view === "detail" && state.deal?.id === deal.id) {
        await openDeal(deal.id,false); $("#sales-note-feedback").textContent="Note saved."; $("#sales-note-body")?.focus({preventScroll:true});
      }
    } catch (e) { note(e.message,true); }
    finally { button.disabled=false; button.textContent="Save note"; textarea.readOnly=false; if (statusControl?.isConnected) statusControl.disabled=false; }
  });
  root.addEventListener("invalid",event=>{
    let parent=event.target.parentElement;
    while (parent && parent !== root) { if (parent.tagName === "DETAILS") parent.open=true; parent=parent.parentElement; }
  },true);
  window.addEventListener("beforeunload",event=>{
    if (formDirty || Object.values(state.noteDrafts).some(value=>value.trim())) {event.preventDefault();event.returnValue="";}
  });
  let searchTimer;
  root.addEventListener("input", (event) => {
    if (event.target.closest("#sales-form")) formDirty=formSnapshot() !== formInitial;
    if (event.target.id === "sales-note-body" && state.deal) {event.target.setCustomValidity(""); state.noteDrafts[state.deal.id]=event.target.value;}
    if (event.target.id === "sales-search") {
      clearTimeout(searchTimer);
      state.filters.search = event.target.value;
      state.page = 1;
      searchTimer = setTimeout(() => render(), 450);
    }
  });
  window.addEventListener("popstate", () => {
    const match = location.pathname.match(/^\/sales\/leads\/(\d+)/);
    if (match) openDeal(Number(match[1]), false);
    else {
      const view = new URLSearchParams(location.search).get("view");
      state.view = pickView(view);
      if (state.view === "reports" && state.reportPeriod === null) setReportPeriod("all");
      render();
    }
  });
  (async () => {
    try {
      await refreshBootstrap();
      const view = new URLSearchParams(location.search).get("view");
      state.view = pickView(view);
      if (state.view === "reports") setReportPeriod("all");
      if (root.dataset.initialDeal)
        await openDeal(Number(root.dataset.initialDeal), false);
      else await render();
    } catch (e) {
      note(e.message, true);
      $("#sales-content").innerHTML =
        '<p class="sales-empty">Sales CRM is unavailable. Ask an administrator to verify the database migration and access.</p>';
    }
  })();
})();
