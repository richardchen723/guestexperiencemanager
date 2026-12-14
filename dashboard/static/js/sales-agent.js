(() => {
  'use strict';
  const $ = selector => document.querySelector('#eh-agent ' + selector);
  const root = document.getElementById('eh-agent');
  const csrf = document.querySelector('meta[name="sales-csrf"]').content;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c]);
  const paths = {
    today:'M14 3h6v6m-8 2 8-8M5 12l4 4 9-9M20 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h6',
    inbox:'M3 13 6 4h12l3 9v7H3zM3 13h5l2 3h4l2-3h5',
    proposals:'M6 3h9l4 4v14H5V3zM14 3v5h5M9 12h6m-6 4h6',
    refresh:'M20 11a8 8 0 1 0-2 7M20 4v7h-7', search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
    arrow:'M4 12h16m-6-6 6 6-6 6', back:'M20 12H4m6-6-6 6 6 6',
    calendar:'M4 5h16v16H4zM8 3v4M16 3v4M4 10h16M12 13v5m-2.5-2.5h5',
    person:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2',
    home:'m3 11 9-8 9 8m-16-2v12h14V9M10 21v-7h4v7',
    file:'M5 3h14v18H5zM9 8h6m-6 4h6m-6 4h3',
    forward:'m9 6 6 6-6 6', external:'M14 4h6v6M11 13l9-9M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5',
    mail:'M3 5h18v14H3zM3 6l9 7 9-7', list:'m3 6 1.5 1.5 3-3M11 6h10M3 12l1.5 1.5 3-3M11 12h10M3 18l1.5 1.5 3-3M11 18h10',
    alert:'m12 3 10 18H2zM12 10v4m0 3v.1',
    agent:'M10 4c0 6-2 8-8 9 6 1 8 3 8 9 1-6 3-8 9-9-6-1-8-3-9-9Zm9-2v6m-3-3h6',
    copy:'M9 9h11v12H9zM5 15H4V3h11v2',
    check:'m4 12 5 5L20 6', clock:'M12 7v5l4 2m5-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0'
  };
  const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
  const money = value => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(value)||0);
  const when = date => new Date(date).toLocaleString('en-US', {timeZone:store.timezone,
    month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
  const user = id => store.users.find(u => u.id === id)?.name || 'Unassigned';
  const age = date => {
    const minutes = Math.floor((Date.parse(store.now) - Date.parse(date)) / 60000);
    return minutes < 1 ? 'Just now' : minutes < 60 ? minutes+'m ago' : minutes < 48*60 ?
      Math.floor(minutes/60)+'h ago' : Math.floor(minutes/1440)+'d ago';
  };
  const btn = (action, label, cls='') => `<button type="button" class="${cls}" data-do="${action}">${label}</button>`;
  const field = (label, name, value, type='text', attrs='') =>
    `<label>${label}<input type="${type}" name="${name}" value="${esc(value)}" ${attrs}></label>`;
  const option = (value, label, selected) => `<option value="${esc(value)}" ${selected?'selected':''}>${esc(label)}</option>`;
  const chip = label => `<span class="chip ${/Overdue|failed|on hold|opt-out/.test(label)?'red':
    /Awaiting|No next|spam|Verify|Unassigned|review|hold/.test(label)?'gold':''}">${esc(label)}</span>`;
  let store, view, selected, search = '', filter = '', busy = false, dirty = false, calcVersion = 0, calcTimer;
  const modal = $('#editor');
  const desk = $('#desk');
  const isSmall = () => root.getBoundingClientRect().width <= 775;
  const lead = () => store.rows.find(r => r.id === selected);
  const current = () => view === 'inbox' ? store.inbox.find(r => r.id === selected) : lead();
  const canEdit = r => store.manager || !r.seller || store.actor === r.seller;
  const route = (v, id) => {
    if (dirty && !confirm('Discard the unsaved changes?')) return;
    dirty = false;
    const target='#'+v+(id?'/'+id:'');
    if(location.hash===target)render();else location.hash=target;
  };
  function status(text, error=false) {
    const target = modal.open ? $('#dialog-error') : $('#notice');
    target.hidden = !text;
    target.textContent = text;
    target.classList.toggle('error', error);
    if (text && error) target.scrollIntoView({block:'nearest'});
  }
  async function request(path='', body=null) {
    const options = body ? {method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},
      body:JSON.stringify(path === '/calculate' ? body : {...body,command_id:crypto.randomUUID()})} : {};
    const res = await fetch('/sales/api/agent'+path,options);
    const data = await res.json();
    if (!res.ok) throw Error(data.error || 'Could not load Sales. Refresh to try again.');
    return data;
  }
  async function load() {
    store = await request();
    $('#refresh').innerHTML = icon('refresh')+'<span>Refresh</span>';
    $('#refresh').title = 'Updated '+when(store.now);
    $('.parent-link').innerHTML = icon('back')+'<span>Owner sales</span>';
    $('#evidence').hidden = !store.has_review;
    $('#evidence').innerHTML = icon('file')+'<span>Evidence &amp; fee review</span>';
    $('#evidence').setAttribute('aria-label','Evidence and fee review');
    if ($('#role')) $('#role').textContent = store.manager ? 'Manager · Switch to sales' : 'Sales · Switch to manager';
    desk.setAttribute('aria-busy','false');
    render();
  }
  function render() {
    ++calcVersion;
    const [tab, id] = location.hash.slice(1).split('/');
    const next = ['today','inbox','proposals'].includes(tab) ? tab : 'today';
    if (next !== view) { filter=''; search=''; }
    if (next==='inbox' && id) filter=store.inbox.find(i=>i.id===Number(id))?.state==='held'?'held':'';
    view = next; selected = Number(id);
    root.classList.remove('show-owner');
    const health = $('#agent-health');
    const waiting = store.inbox.filter(i => i.state === 'pending').length;
    const held = store.inbox.filter(i => i.state === 'held').length;
    const reviews = store.rows.filter(r => r.estimate && !r.estimate.approved).length;
    const scan = store.health;
    const warning = store.scheduled && (!scan || scan.stale || scan.counts.invalid);
    health.hidden = !store.scheduled;
    if (store.scheduled) {
      health.innerHTML = btn('health',icon(warning?'alert':'clock')+
        (warning?'Check website import':'Website check · '+age(scan.at)), warning?'scan-link caution':'scan-link');
    }
    $('#views').innerHTML = [['today','Follow-ups',store.rows.length],['inbox','Inbox',waiting],['proposals','Proposals',reviews]]
      .map(([v,label,count])=>`<button data-do="${v}" ${v===view?'aria-current="page"':''}>${icon(v)}${label}${count?'<span>'+count+'</span>':''}</button>`).join('');
    if (view === 'proposals') { proposalView(); return; }
    const inbox = view === 'inbox';
    const filters = inbox ? [['','Needs review'],['held','On hold']] :
      [['','All owners'],['mine','My leads'],['reply','Needs reply'],['late','Overdue'],['stalled','Stalled'],['none','No next step']];
    const stuck = store.rows.filter(r=>r.flags.includes('Stalled')).length;
    const late = store.rows.flatMap(r=>r.open_tasks).filter(t=>isLate(t.due)).length;
    const replies = store.rows.filter(r=>r.rank===0).length;
    const stats = inbox ? [['',waiting+' to review'],['held',held+' on hold']] : [
      ['reply',replies && plural(replies,'reply needed','replies needed')],
      ['late',late && plural(late,'overdue task')],['stalled',stuck && plural(stuck,'stalled lead')]
    ].filter(([,label])=>label);
    desk.innerHTML = `<div class="agent-infoline">
      <div class="agent-counts">${stats.map(([k,label])=>`<button type="button" data-do="narrow" data-filter="${k}">${label}</button>`).join('')||'<span>No overdue tasks</span>'}</div>
      <div class="agent-status">${inbox && store.sources.length ? btn('scan',icon('refresh')+'Check sources') : 'Updated '+esc(when(store.now))}</div></div>
      ${inbox && store.sources.length ? `<p class="scan">${esc(store.sources.join(' · '))} · ${store.scan?'Checked '+esc(when(store.scan)):'Ready to check'}</p>`:''}
      ${inbox && store.failures.length ? `<p class="error">${store.failures.length} failed CRM imports. ${store.manager?'<a href="/sales/api/failures">Inspect failure records</a>':'Ask management to review them.'}</p>`:''}
      <div class="agent-book">
        <section class="agent-queue" aria-label="${inbox?'Inquiries':'Homeowners'}">
          <div class="agent-filters"><label class="agent-search">${icon('search')}<input aria-label="Search owners" type="search" id="search" placeholder="${inbox?'Find inquiry':'Find owner'}" value="${esc(search)}"></label>
            <select aria-label="Filter list" id="filter">${filters.map(([k,l])=>option(k,l,k===filter)).join('')}</select></div>
          <div id="list"></div>
        </section>
        <section id="detail" aria-label="${inbox?'Inquiry details':'Owner details'}"></section></div>`;
    list(Boolean(id));
  }
  const plural = (n,s,p=s+'s') => n+' '+(n===1?s:p);
  const isLate = date => Date.parse(date)<Date.parse(store.now);
  const day = value => new Date(value).toLocaleDateString('en-US',{timeZone:store.timezone,month:'short',day:'numeric',
    ...(new Date(value).getUTCFullYear()!==new Date(store.now).getUTCFullYear()?{year:'numeric'}:{})});
  function dateKey(value){
    const parts = new Intl.DateTimeFormat('en-US',{timeZone:store.timezone,year:'numeric',month:'numeric',day:'numeric'})
      .formatToParts(new Date(value));
    const d = Object.fromEntries(parts.map(p=>[p.type,p.value]));
    return Date.UTC(+d.year,+d.month-1,+d.day);
  }
  function deadline(due) {
    const days = (dateKey(store.now)-dateKey(due))/86400000;
    if (isLate(due)) return days>0 ? days+'d overdue' : 'Overdue';
    return days===0 ? 'Due today' : days===-1 ? 'Tomorrow' : 'Due '+day(due);
  }
  const property = r => (r.homes || [r.home]).filter(h=>h && !/^(n\/?a|unknown|none|-)$/i.test(h.trim())).join(' / ');
  const initials = name => (name||'').trim().split(/\s+/).filter(Boolean).map(n=>Array.from(n)[0])
    .filter((_,i,a)=>i===0||i===a.length-1).join('').toUpperCase();
  function queueRow(r, inbox) {
    const active = selected===r.id;
    const place = property(r);
    const urgent = !inbox && r.rank!==7 && r.due && isLate(r.due);
    const time = inbox ? age(r.received) : r.rank===7 ? 'On hold' : r.due ? deadline(r.due) : '';
    const state = inbox ? r.flags[0] || (r.matches.length?'Possible match':'New inquiry') :
      r.rank===0?'Needs reply':r.rank===7?'Check permissions':r.flags.includes('Stalled')?'Stalled':
      r.flags.find(f=>!['Overdue','Upcoming','Due today'].includes(f)) || (r.open_tasks.length?plural(r.open_tasks.length,'open task'):r.stage);
    const meta = inbox ? r.channels.join(' + ') : r.seller ? 'Rep · '+user(r.seller) : 'No salesperson';
    return `<button class="owner-item" aria-pressed="${active}" data-do="select" data-id="${r.id}">
      <span class="owner-monogram" aria-hidden="true">${esc(initials(r.name))||icon('person')}</span>
      <span class="owner-data">
        <span class="owner-line"><strong>${esc(r.name || 'Unnamed inquiry')}</strong>
          ${time?`<span class="owner-time ${urgent?'late':''}">${esc(time)}</span>`:''}</span>
        <span class="owner-address" title="${esc(place)}">${esc(place || 'Address unconfirmed')}</span>
        <span class="owner-meta"><span>${esc(state)}</span><span>${esc(meta)}</span></span>
      </span></button>`;
  }
  function list(explicit) {
    const inbox = view === 'inbox';
    const rows = (inbox ? store.inbox : store.rows).filter(r=>{
      if (inbox && r.state !== (filter||'pending')) return false;
      if (!inbox && ((filter==='mine' && r.seller!==store.actor) || (filter==='reply' && r.rank!==0) ||
          (filter==='late' && !r.open_tasks.some(t=>isLate(t.due))) || (filter==='stalled' && !r.flags.includes('Stalled')) || (filter==='none' && r.task))) return false;
      return [r.name,r.home,r.homes,r.email,r.source,r.channels,user(r.seller)].join(' ').toLowerCase().includes(search.trim().toLowerCase());
    });
    const direct = explicit && rows.some(r=>r.id===selected);
    if (!direct) selected = rows[0]?.id;
    if (explicit && !direct && location.hash.includes('/')) {
      selected = undefined;
      desk.innerHTML='<p class="empty">This record is no longer in the current list. '+btn(view,'Back to list')+'</p>';
      return;
    }
    $('.agent-book').classList.toggle('focused',direct);
    root.classList.toggle('show-owner',direct);
    for(const b of root.querySelectorAll('[data-do="narrow"]')){
      b.setAttribute('aria-pressed',String(filter===b.dataset.filter));
    }
    const hasQuery = search || (!inbox && filter);
    const message = hasQuery ? 'No matches found' : inbox ? (filter?'No inquiries on hold':'Inbox clear') : 'No open leads';
    const hint = hasQuery ? 'Try another name or filter.' : inbox ?
        'Only confirmed inquiries become leads. Check email, calls and messages separately.' : 'Review new inquiries in the inbox.';
    const countHeld = store.inbox.filter(i=>i.state==='held').length;
    const emptyAction = hasQuery ? btn('clear','Clear search and filters') : inbox && !filter && countHeld ?
      '<button data-do="narrow" data-filter="held">Review '+countHeld+' on hold</button>' :
      !inbox?btn('inbox','Open inbox'):'';
    $('.agent-book').classList.toggle('is-empty',!rows.length);
    $('#list').innerHTML = rows.map(r=>queueRow(r,inbox)).join('') ||
      `<div class="agent-empty">${icon(hasQuery?'search':inbox?'inbox':'person')}<h3>${message}</h3><p>${hint}</p>${emptyAction}</div>`;
    $('#detail').innerHTML = current() ? detail(current()) : '';
  }
  function correspondence(r, inbox) {
    const type = inbox || r.direction==='inbound' ? 'Owner message' : r.direction==='outbound' ? 'Last team reply' :
      r.direction==='reviewed' ? 'Reviewed correspondence' : 'CRM note';
    const occurred = r.received || r.occurred;
    return `<div class="agent-history"><div class="agent-section-heading"><h3>${icon('mail')}${type}</h3>
      ${occurred?'<small>'+esc(when(occurred))+'</small>':''}</div>
      <p>${esc((inbox ? r.message : r.latest) || 'No conversation recorded.')}</p></div>`;
  }
  function detail(r) {
    const inbox = view==='inbox';
    const flags = r.flags.filter(f=>!['Overdue','Upcoming','Due today'].includes(f));
    if (inbox && r.matches.length) flags.push('Possible match');
    const info = inbox ? [...r.channels,r.reference.slice(r.reference.indexOf('/')+1)] : [r.stage,user(r.seller),r.source];
    const draft = r.draft && (inbox || canEdit(r)) ? btn('draft',icon('mail')+'Review draft'):'';
    return `${btn('back',icon('back')+(inbox?'Inquiries':'All owners'),'owner-back')}
      <div class="owner-heading">
        <div class="owner-heading-top"><h2 id="owner-name" tabindex="-1">${esc(r.name||'Unnamed inquiry')}</h2>
          ${inbox?'':`<a href="/sales/leads/${r.id}">Open lead ${icon('external')}</a>`}</div>
        <p class="owner-home">${esc(property(r) || 'Address unconfirmed')}</p>
        <div class="owner-facts">${info.map((s,i)=>`<span>${!inbox&&i===1?icon('person')+'Salesperson <b>'+esc(s)+'</b>':esc(s)}</span>`).join('')}</div>
        ${inbox?`<p>${esc([r.email,r.phone].filter(Boolean).join(' · '))}</p>`:''}
      </div>
      ${inbox ? `<div class="agent-inquiry">${flags.map(chip).join(' ')}${correspondence(r,true)}
        ${r.issue?`<p class="late">${esc(r.issue)}</p>`:''}${triage(r,draft)}</div>` :
        plan(r,flags,draft)+taskList(r)+correspondence(r,false)}`;
  }
  function plan(r,flags,draft) {
    const blocked = r.rank===7;
    const earliest = r.open_tasks[0];
    const pending = r.estimate && !r.estimate.approved;
    const proposal = blocked ? '' : btn('proposal',icon('proposals')+(r.estimate?'Review proposal':'Build proposal'),pending && store.manager?'primary':'secondary');
    const schedule = canEdit(r)?btn('schedule',icon('calendar')+(r.primary?'Update follow-up':'Plan follow-up'),pending && store.manager?'secondary':'primary'):'';
    return `<div class="owner-plan ${blocked?'restricted':''}">
      <div class="agent-section-heading"><h3>${icon(blocked?'alert':'agent')}${blocked?'Contact on hold':'Recommended next step'}</h3>
        ${flags.length && !blocked?'<span class="agent-flags">'+flags.map(esc).join(' · ')+'</span>':''}</div>
      <p>${esc(r.step)}</p>
      ${earliest ? `<div class="agent-next-due">${icon('clock')}<span>Next task · ${esc(user(earliest.seller))}</span>
        <time datetime="${esc(earliest.due)}" class="${isLate(earliest.due)?'late':''}">${isLate(earliest.due)?'Overdue · ':'Due '}${esc(day(earliest.due))}</time></div>`:''}
      <div class="agent-actions">${pending && store.manager?proposal+schedule:schedule+draft+proposal}${pending && store.manager?draft:''}
        ${r.rank===0 && canEdit(r)?btn('reply','Log a reply','text-action'):''}</div>
      ${!canEdit(r)?`<small>${esc(user(r.seller))} or management can edit this record.</small>`:''}</div>
      <div class="owner-decision"><h3>${blocked?'Restriction':'What’s blocking progress'}</h3><p>${esc(r.reason)}</p>
        ${r.issue?`<div class="agent-warning">${icon('alert')}<span>${esc(r.issue)}</span></div>`:''}</div>`;
  }
  function taskList(r) {
    const tasks = r.open_tasks;
    if (!tasks.length) return '';
    return `<div class="agent-tasks"><div class="agent-section-heading"><h3>${icon('list')}Open tasks <span>${tasks.length}</span></h3>
      <small>Assignee and due date</small></div>
      ${tasks.map(t=>`<div class="agent-task">
        <strong>${esc(t.title)}</strong><span>${icon('person')}${esc(user(t.seller))}</span>
        <time class="${isLate(t.due)?'late':''}" title="${esc(when(t.due))}" datetime="${esc(t.due)}">
          ${esc(day(t.due))}${isLate(t.due)?' · Overdue':''}<span>${esc(new Date(t.due).toLocaleTimeString('en-US',{timeZone:store.timezone,hour:'numeric',minute:'2-digit',timeZoneName:'short'}))}</span></time></div>`).join('')}</div>`;
  }
  function triage(r,draft) {
    if (r.state==='held') return btn('restore','Restore to inbox');
    const candidates = r.matches.map(m=>`<div class="match"><a href="/sales/leads/${m.id}">${esc(m.title)} #${m.id} ↗</a> · ${esc(user(m.seller))}
      ${m.open && canEdit(m) ? `<button data-do="link" data-id="${m.id}">Link inquiry</button>` : m.open?'Assigned seller must review':'Closed'}</div>`).join('');
    return `<div class="recommend"><h3>Review before adding</h3>
      <p>${r.matches.length?'Email or phone matches a CRM contact. Confirm the property and identity. Linking keeps the assigned salesperson.':
        r.flags.includes('Possible spam')?'This looks like a test or automated submission. Hold it for review.':
        r.flags.includes('Check opt-out')?'Check this request and record any contact restrictions before proceeding.':
        !r.email && !r.phone ? 'Clarify the request in the original channel before opening a sales conversation.':
        'No matching email or phone in Sales. Check the owner and assign a first follow-up.'}</p>${candidates}</div>
      <div class="actions">${!r.matches.length?btn('create','Create lead',r.flags.includes('Possible spam')?'':'primary'):''}
      ${btn('hold','Put on hold')}${draft}</div>`;
  }

  function logReply(r) {
    $('#modal-inner').innerHTML = `<form id="receipt" data-mobile-enhancements="off">
      <div class="line"><h2 id="dialog-title">Log a reply</h2>${btn('cancel','Cancel','quiet')}</div>
      <p>Confirm you already replied to ${esc(r.name)} about their latest message. This clears the reply flag and keeps any scheduled task.</p>
      <label>Replied via<select name="channel">${['Email','Phone','Messenger','Instagram','SMS','WhatsApp'].map(c=>option(c,c,false)).join('')}</select></label>
      <label>What did you discuss? Include the date or a message reference.<textarea required name="evidence" rows="4" maxlength="2000"></textarea></label>
      <p id="dialog-error" role="alert" hidden></p>
      <button class="primary" type="submit">Confirm existing reply</button>
    </form>`;
    modal.showModal();
  }
  function openEditor(r, isNew) {
    const due = new Date(Date.parse(store.now) + 86400000);
    const local = Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:store.timezone,year:'numeric',
      month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(due).map(x=>[x.type,x.value]));
    const time = local.year+'-'+local.month+'-'+local.day+'T09:00';
    $('#modal-inner').innerHTML = `<form id="edit" data-mobile-enhancements="off">
      <div class="line"><h2 id="dialog-title">${isNew?'Create lead':'Plan follow-up'}</h2>${btn('cancel','Cancel','quiet')}</div>
      <p>${esc(r.name)}${!isNew && r.primary?' · Replaces the primary follow-up':''}</p>
      <label>Salesperson<select name="seller" required>${store.users.filter(u=>store.manager || u.id===store.actor)
        .map(u=>option(u.id,u.name,u.id===(r.seller||store.actor))).join('')}</select></label>
      ${isNew?'':'<label>Decision blocker<textarea name="blocker" rows="3" required maxlength="500">'+esc(r.reason)+'</textarea></label>'}
      <label>Next action<textarea name="title" rows="3" required maxlength="500">${isNew?'Confirm owner goals and the best time to talk':esc(r.step)}</textarea></label>
      ${field('Due · '+esc(store.timezone),'due_local',time,'datetime-local','required')}
      <p id="dialog-error" role="alert" hidden></p>
      <button class="primary" type="submit">${isNew?'Create lead and task':'Save follow-up'}</button></form>`;
    modal.showModal();
  }
  function proposalView() {
    const rows = store.rows.filter(r=>r.rank!==7 && r.seller);
    if (selected && !rows.some(r=>r.id===selected)) {
      desk.innerHTML='<p class="empty">Assign this open lead and check contact restrictions before building a proposal. <a href="/sales/?view=leads">View leads</a></p>';
      return;
    }
    const row = rows.find(r=>r.id===selected) || rows.find(r=>r.estimate && !r.estimate.approved) || rows[0];
    if (!row) {desk.innerHTML='<p class="empty">Assign an active owner to a salesperson first.</p>';return;}
    selected=row.id;
    const saved = row.estimate;
    const a = saved?.packet.inputs || {home:property({homes:row.homes.slice(0,1)}),plan:'Luxe',basis:'net_receipts',fee_percent:20,supplies:0};
    const numeric = (title,name,integer=false) => field(title,name,a[name],'number',
        'required min="0" step="'+(integer?'1':'0.01')+'" '+(integer?'max="365"':''));
    desk.innerHTML=`<div class="intro"><div><h2>Proposal review</h2><p>One home · 365 nights · USD</p></div>
      <select id="owner" aria-label="Choose owner">${rows.map(r=>option(r.id,r.name+(r.estimate&&!r.estimate.approved?' · Review':''),r.id===selected)).join('')}</select></div>
      <div class="split proposal"><section class="inputs"><h3>Annual assumptions</h3>
      <form id="quote" data-mobile-enhancements="off">
        <fieldset ${canEdit(row)?'':'disabled'}>
        ${field('Property','home',a.home,'text','required maxlength="500"')}
        <div class="pair"><label>Plan<select name="plan">${['Luxe','Essential'].map(k=>option(k,k,k===a.plan)).join('')}</select></label>
        ${numeric('Management %','fee_percent')}</div>
        <label>Fee basis<select name="basis">${option('net_receipts','After platform fees, incl. cleaning',a.basis==='net_receipts')}
        ${option('lodging','Lodging only · exception',a.basis==='lodging')}</select></label>
        <div class="pair">${numeric('Owner nights','owner_nights',true)}${numeric('Booked nights','booked',true)}
        ${numeric('Avg. nightly rate','adr')}${numeric('Platform fees','platform_fees')}
        ${numeric('Cleaning collected','cleaning_collected')}${numeric('Cleaning paid','cleaning_paid')}
        ${numeric('Owner supplies','supplies')}${numeric('Other costs','other')}</div>
        <small id="scope"></small>
        <label>Forecast source and assumptions<textarea name="evidence" required maxlength="2000" rows="3">${esc(a.evidence)}</textarea></label>
        <label id="exception">Pricing exception for management<textarea name="exception" rows="2" maxlength="2000">${esc(a.exception)}</textarea></label>
        </fieldset>
        <p id="validation" role="alert" hidden></p>
        ${canEdit(row)?'<button type="submit" class="primary" id="prepare" disabled>Save for management review</button>':'<small>Only the assigned seller or management can make changes.</small>'}
      </form></section><section id="packet" aria-live="polite"></section></div>`;
    syncPlan();
    if (saved) output(saved.packet,true);
    else $('#packet').innerHTML='<p class="empty">Enter the expected nights, rates, costs and source to see an estimate. Include zero for a confirmed zero cost.</p>';
  }
  function syncPlan() {
    const f=$('#quote').elements, luxe=f.plan.value==='Luxe';
    f.supplies.readOnly=luxe;
    if (luxe) f.supplies.value='0';
    $('#scope').textContent=luxe?'Luxe covers guest supplies and restocking.':'Include the owner’s cost of guest supplies.';
    const exception=f.basis.value!=='net_receipts' || +f.fee_percent.value!==(luxe?20:10);
    $('#exception').hidden=!exception && !f.exception.value;
    f.exception.required=exception;
  }
  function output(p, saved) {
    const a=p.inputs, r=lead(), est=r.estimate;
    const heading = !saved?'Unsaved scenario':est.approved?'Approved · v'+est.number:'Needs approval · v'+est.number;
    const line = (label,value,cls='')=>`<div class="line ${cls}"><span>${label}</span><b>${money(value)}</b></div>`;
    const basis = a.basis==='net_receipts'?'Lodging + cleaning collected − platform fees':'Lodging only';
    $('#packet').innerHTML=`<div class="line"><h3>Annual estimate</h3>${chip(heading)}</div>
      <div class="total"><div class="eyebrow">Estimated owner balance</div><strong>${money(p.net)}</strong>
      <p>Before mortgage and income taxes</p></div>
      <div class="ledger">${line('Lodging · '+a.booked+' nights',p.lodging)}${line('Cleaning collected',a.cleaning_collected)}
      ${line('Platform fees',-a.platform_fees)}${line('Management · '+Number(a.fee_percent)+'%',-p.fee)}
      ${line('Cleaning paid',-a.cleaning_paid)}${line('Owner supplies',-a.supplies)}${line('Other costs',-a.other)}</div>
      <div class="proof"><strong>${Number(a.fee_percent)}% × ${money(p.basis_amount)} = ${money(p.fee)}</strong><br>${basis}</div>
      ${a.exception?`<p class="error">Exception for review · ${esc(a.exception)}</p>`:''}
      <details open><summary>Owner proposal</summary><p>${esc(p.proposal)}</p></details>
      <details><summary>Management terms</summary><p>${esc(p.terms)}</p><small>Commercial terms only. Review the full agreement separately.</small></details>
      <p class="approval">${!saved?'Save this version for a fresh review.':est.approved?
        'Approved by '+esc(est.approved)+' · '+esc(when(est.approved_at)):'Prepared by '+esc(est.prepared)+' · Management approval required.'}</p>
      ${saved && canEdit(r)?`<a class="sheet" href="/sales/agent/owners/${r.id}/proposal/${est.number}" target="_blank" rel="noopener">Preview owner copy ↗</a>`:''}
      ${saved&&!est.approved && store.manager ? btn('approve','Approve pricing and terms','primary'):''}`;
  }
  function changed(event) {
    dirty = true;
    const form=$('#quote');
    if (event.target.name==='plan') {
      form.elements.fee_percent.value=form.elements.plan.value==='Luxe'?'20':'10';
      if (form.elements.plan.value==='Essential') form.elements.supplies.value='';
    }
    syncPlan();
    const seq=++calcVersion;
    clearTimeout(calcTimer);
    $('#prepare').disabled=true;
    $('#validation').hidden=true;
    $('#packet').innerHTML='<p class="empty">Complete all required fields to recalculate the proposal.</p>';
    if (!form.checkValidity()) return;
    const inputs=quoteInputs();
    calcTimer=setTimeout(async()=>{
      try {
        const result=await request('/calculate',inputs);
        if (seq!==calcVersion) return;
        const saved=JSON.stringify(result)===JSON.stringify(lead().estimate?.packet);
        dirty=!saved;
        output(result,saved);
        $('#prepare').disabled=saved;
      } catch (e) {
        if (seq!==calcVersion) return;
        $('#validation').textContent=e.message;
        $('#validation').hidden=false;
        $('#packet').innerHTML='<p class="error">'+esc(e.message)+'</p>';
      }
    },250);
  }
  function quoteInputs() {
    const input=Object.fromEntries(new FormData($('#quote')));
    for (const k of ['booked','owner_nights']) input[k]=Number(input[k]);
    return input;
  }
  async function save(path,data,message,go) {
    if (busy) return;
    busy=true;
    try {
      const result=await request(path,data);
      dirty=false;
      if (modal.open) modal.close();
      if (go) history.replaceState(null,'','#'+go+(result.deal_id ? '/'+result.deal_id : ''));
      await load();
      status(typeof message==='function'?message(result):message);
    } catch(e) { status(e.message,true); }
    finally { busy=false; }
  }
  root.addEventListener('click',async e=>{
    const b=e.target.closest('[data-do]');
    if(!b || busy) return;
    const act=b.dataset.do, id=Number(b.dataset.id);
    const r=current();
    if(['today','inbox','proposals'].includes(act)){route(act);return;}
    if (act==='health' || act==='draft') {
      if (act==='draft' && (!r?.draft || (view!=='inbox' && !canEdit(r)))) return;
      const scan = store.health;
      const details = act==='draft'
        ? '<p class="draft-body">'+esc(r.draft)+'</p><small>Check the latest conversation and contact permission before replying. Nothing is sent here.</small>'+btn('copy',icon('copy')+'Copy draft','primary')
        : '<p>Website inquiries are checked daily at 8 AM Pacific.</p><p>'+
          (scan?'Last run '+esc(when(scan.at))+(scan.stale?' · Overdue':'')+
          (scan.counts.invalid?' · '+scan.counts.invalid+' records need review':''):'Waiting for the first run.')+
          '</p><p>'+store.inbox.filter(i=>i.state==='held').length+' inquiries on hold</p><small>Replies are drafts only. Check other channels manually.</small>';
      $('#modal-inner').innerHTML = '<div class="agent-dialog"><div class="line"><h2 id="dialog-title">'+
        (act==='draft'?'Draft for '+esc(r.name):'Website check')+'</h2>'+btn('cancel','Close','quiet')+
        '</div>'+details+'<p id="dialog-error" role="status" hidden></p></div>';
      modal.showModal();
    }
    if(act==='copy'){
      try{await navigator.clipboard.writeText($('.draft-body').innerText);b.innerHTML=icon('check')+'Copied';}
      catch{status('Select the draft text and copy it manually.',true);}
    }
    if(act==='clear' || act==='narrow'){
      const k=b.dataset.filter||'';
      filter=filter===k && view!=='inbox'?'':k;
      search=''; $('#search').value=''; $('#filter').value=filter;
      list(false);
      if (location.hash.includes('/')) history.replaceState(null,'','#'+view);
      return;
    }
    if(act==='refresh'){
      if(dirty && !confirm('Discard the unsaved changes and refresh?'))return;
      dirty=false;
      try {await load();status('');}catch(e){status(e.message,true);}
    }
    if(act==='scan')save('/check',{},data=>Object.entries(data).map(([key,value])=>key+' · '+value.added+' new · '+value.existing+' already recorded').join(' / '),'inbox');
    if(act==='reply')logReply(r);
    if(act==='select'){
      if(!isSmall()){
        const pos=$('#list').scrollTop;
        history.replaceState(null,'','#'+view+'/'+id);
        selected=id;
        list(true);
        $('#list').scrollTop=pos;
        $('#list [aria-pressed="true"]')?.focus({preventScroll:true});
      } else route(view,id);
    }
    if(act==='back')route(view);
    if(act==='proposal')route('proposals',selected);
    if(act==='create' || act==='schedule')openEditor(r,act==='create');
    if(act==='cancel')modal.close();
    if(act==='approve' && !dirty && confirm('Approve the pricing, any exceptions and terms for '+r.name+' · v'+r.estimate.number+'? Nothing will be sent.')){
      save('/leads/'+r.id+'/approve',{version:r.version,number:r.estimate.number},'Pricing and terms approved. Nothing was sent.');
    }
    if(['hold','restore','link'].includes(act)){
      const data={version:r.version,action:act};
      if(act==='link'){
        const m=r.matches.find(x=>x.id===id);
        if(!confirm('Add this message to '+m.title+' and keep their current salesperson?'))return;
        Object.assign(data,{deal_id:m.id,deal_version:m.version});
      }
      save('/inquiries/'+r.id,data,{hold:'Moved to On hold.',restore:'Returned to Needs review.',link:'Inquiry linked to the owner.'}[act],act==='link'?'today':'inbox');
    }
  });
  root.addEventListener('input',e=>{
    if(e.target.id==='search'){search=e.target.value;applyListFilter();}
    if(e.target.form?.id==='quote')changed(e);
  });
  function applyListFilter(){
    if(location.hash.includes('/'))history.replaceState(null,'','#'+view);
    list(false);
    $('#list').scrollTop=0;
  }
  root.addEventListener('change',e=>{
    if(e.target.id==='filter'){filter=e.target.value;applyListFilter();}
    if(e.target.id==='owner'){
      const id=e.target.value;e.target.value=String(selected);route('proposals',id);
    }
  });
  root.addEventListener('submit',e=>{
    if(!['quote','edit','receipt'].includes(e.target.id))return;
    e.preventDefault();
    const r=current();
    if(e.target.id==='receipt'){
      save('/leads/'+r.id+'/reply',{...Object.fromEntries(new FormData(e.target)),version:r.version,message_id:r.message_id},'Existing reply recorded. No message sent.');
    }else if(e.target.id==='quote'){
      if(!$('#prepare').disabled)save('/leads/'+r.id+'/prepare',{version:r.version,inputs:quoteInputs()},'New version saved for management review.');
    }else{
      const data=Object.fromEntries(new FormData(e.target));
      data.version=r.version;data.seller=Number(data.seller);
      if(view==='inbox')save('/inquiries/'+r.id,{...data,action:'create'},'Assigned the new lead and scheduled a follow-up.','today');
      else save('/leads/'+r.id+'/follow-up',data,'Saved in CRM. Scheduling a task leaves the inquiry unanswered.');
    }
  });
  window.addEventListener('hashchange',()=>{
    if(!store)return;
    dirty=false;status('');render();
    if(isSmall()){
      root.scrollIntoView({block:'start',behavior:'instant'});
      if(root.classList.contains('show-owner')) $('#owner-name')?.focus({preventScroll:true});
    }
  });
  window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
  load().catch(e=>{desk.textContent='';status(e.message,true);});
})();
