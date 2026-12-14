// All data is in the review payload. No background requests or CRM mutations.
(() => {
  'use strict';
  const data = JSON.parse(document.getElementById('review-data').textContent);
  const root = document.getElementById('eh-agent');
  const desk = document.getElementById('desk');
  const e = value => String(value ?? '').replace(/[&<>"']/g, c =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c]);
  const day = value => new Date(value).toLocaleString('en-US',
    {timeZone:'America/Los_Angeles',month:'short',day:'numeric',year:'numeric'});
  const usd = cents => (cents/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
  const external = (url,title) => `<a target="_blank" rel="noreferrer" href="${e(url)}">${e(title)} ↗</a>`;
  const chip = (label,kind='') => `<span class="chip ${kind}">${e(label)}</span>`;
  const button = (key,text,cls='') => `<button class="${cls}" data-route="${e(key)}">${e(text)}</button>`;
  const active = data.rows.filter(r=>!r.closed);
  const stale = active.flatMap(r=>r.tasks).filter(t=>Date.parse(t[1])<Date.parse(data.crmAt)).length;
  const owners = data.inbox.filter(r=>r.category==='owner');
  const tabs = [['today','Today',active.length],['inbox','Inbox',data.inbox.length],
    ['proposals','Proposals',data.packet?1:0],['sources','Sources',null]];
  document.getElementById('asof').textContent='Checked '+day(data.asof)+' · Pacific time';
  const intro = (title,text) => `<div class="intro"><div><h2>${e(title)}</h2><p>${e(text)}</p></div></div>`;

  function detail(r, inbox) {
    const nav=inbox?'inbox':'today';
    const p=data.packet;
    const history=r.history.slice().reverse();
    const late=(r.tasks||[]).filter(t=>Date.parse(t[1])<Date.parse(data.crmAt)).length;
    return `${button(nav,'← Back to list','back')}
      <div class="line start"><div><div class="eyebrow">${e(inbox?r.origin:r.status+' · '+r.seller)}</div>
      <h2>${e(r.name)}</h2><p>${e(r.property||r.label)}</p></div>
      ${r.crm?external(r.crm,'Live record'):''}</div>
      <div class="chips">${chip(r.tag,r.closed?'':'gold')}${late?chip(late+' overdue','red'):''}
      ${!inbox&&r.origin?chip(r.origin):''}</div>
      ${r.quote?`<div class="message"><div class="line"><strong>From the thread · ${day(r.quote.at)}</strong>
      ${external(r.quote.url,'Email')}</div><p>“${e(r.quote.text)}”</p></div>`:''}
      <div class="recommend"><h3>${r.closed?'Outcome':'What needs a decision'}</h3><p>${e(r.focus)}</p>
      <div class="resolve"><h3>${r.closed?'Internal only':'Next step for the team'}</h3><p>${e(r.step)}</p></div>
      ${!inbox && p && p.id===r.id?button('proposals','Review the '+usd(p.alternative.fee-p.current.fee)+' fee difference →','primary'):''}</div>
      ${r.issue?`<p class="issue">${e(r.issue)}</p>`:''}
      ${history.length?`<div class="trail"><h3>Conversation history</h3>
      ${history.map(h=>`<div><time>${day(h.at)}</time><span>${e(h.summary)}</span>${external(h.url,'View')}</div>`).join('')}</div>`:''}
      ${r.tasks?.length?`<div class="trail"><h3>Open CRM tasks</h3><p>Verify the outcome before repeating the work.</p>
      ${r.tasks.map(t=>`<div><time class="late">${day(t[1])}</time><span>${e(t[0])} · ${e(t[2])}</span></div>`).join('')}</div>`:''}`;
  }

  function queue(inbox,id) {
    const group=inbox?'inbox':'today';
    const rows=inbox?data.inbox:data.rows;
    const selected=rows.find(r=>r.id===id)||rows[0];
    const title=inbox?'Outside the CRM':'Follow-ups';
    const description=inbox?`${owners.length} earlier inquiries · ${rows.length-owners.length} referral contact · No leads added`:
      `${active.length} open leads · ${stale} overdue tasks to verify · ${rows.length-active.length} closed`;
    let section='';
    const buttons=rows.map(r=>{
      const sectionName = inbox?(r.category==='partner'?'Partner':'Inquiries'):(r.closed?'Closed':'Active');
      let caption=sectionName===section?'':`<div class="group-label">${sectionName}</div>`;
      section=sectionName;
      return caption+`<button class="row" data-route="${group}/${r.id}" aria-pressed="${r===selected}">
        <span class="line"><strong>${e(r.name)}</strong><small>${e(r.history.length?day(r.history.at(-1).at).split(',')[0]:'')}</small></span>
        <span class="place">${e(r.label)}</span><span class="line">${chip(r.tag,r.closed?'':'gold')}<small>${e(inbox?r.origin:r.seller)}</small></span></button>`;
    }).join('');
    desk.innerHTML=intro(title,description)+`<div class="split ${id && selected?'focused':''}"><section class="roster">
        ${buttons}<div class="footnote">${inbox?button('sources','Review website alerts →','quiet'):
        'Overdue tasks can reflect work already completed. Check the thread first.'}</div>
      </section><section id="detail">${selected?detail(selected,inbox):'No records found.'}</section></div>`;
  }

  function proposal(alternate=false) {
    const p=data.packet;
    if (!p) {desk.innerHTML=intro('Proposals','No matched active forecast.');return;}
    const a=alternate?p.alternative:p.current, totals=p.totals, n=p.nights;
    const lines=[['Lodging',totals[0]],['Cleaning collected',totals[1]],['Platform fees',-totals[2]],
        ['Management fee',-a.fee],['Cleaning paid',-totals[3]],['Other costs',-totals[4]]];
    const cols=['Month',...p.unitNames,'Owner nights','Net proceeds'];
    desk.innerHTML=intro(p.title+' · '+p.plan, 'Main house capped at '+p.capacity+' guests · '+n[1]+' owner nights · USD')+
      `<div class="split proposal"><section><div class="line"><h3>Check the fee basis</h3>${external(p.url,'Sent documents')}</div>
        <div class="switcher">${[['forecast','Forecast · use this'],['sample','Sample agreement']].map(([key,title],i)=>
          `<button data-route="proposals/${key}" aria-pressed="${Boolean(i)===alternate}">${title}</button>`).join('')}</div>
        <div class="proof"><strong>${p.rate}% × ${usd(a.base)} = ${usd(a.fee)}</strong><br>${alternate?'Lodging only, before platform fees':'Lodging + cleaning collected − platform fees'}</div>
        <div class="ledger">${lines.map(([title,val])=>`<div class="line"><span>${title}</span><b>${usd(val)}</b></div>`).join('')}</div>
        <div class="total"><div class="eyebrow">Projected annual proceeds</div><strong>${usd(a.net)}</strong><p>Before debt service, tax and unlisted expenses</p></div>
        <small>Both scenarios use the same bookings. Figures are estimates.</small></section>
        <section>${chip('Check before sending','red')}<h2 class="delta">${usd(p.alternative.fee-p.current.fee)} difference</h2>
        <p>The sample agreement would charge more than the forecast for the same year. No actual overcharge is established.</p>
        <div class="resolve"><h3>Management direction for this home</h3><p>Use ${p.rate}% of lodging and cleaning receipts after platform fees. Exclude taxes. Luxe covers everyday supplies and restocking.</p></div>
        <h3>Still to verify</h3><p>Check the family’s decision, align ${e(p.section)} and confirm exit terms, repairs and local coverage. Keep the two dwellings under one decision.</p>
        <div class="actions">${button('today/'+p.id,'Back to owner')}</div>
        <small>The sent agreement is unchanged. No new approval or message has been issued.</small></section></div>
      <section class="monthly"><h3>Original forecast by month</h3>
        <p>Nights booked × nightly rate. The original forecast stays visible when you compare the sample agreement.</p>
        <div class="scroll"><table><thead><tr>${cols.map(c=>'<th>'+e(c)+'</th>').join('')}</tr></thead><tbody>
        ${p.inventory.map((d,i)=>`<tr><th>${'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[i]}</th>
          ${[2,4,6].map(j=>`<td>${d[j]} × ${usd(d[j+1]*100).slice(0,-3)}</td>`).join('')}
          <td>${d[1]}</td><td>${usd(p.months[i][6])}</td></tr>`).join('')}</tbody></table></div></section>`;
  }

  function sources(){
    const a=data.alerts;
    desk.innerHTML=intro('Source checks','Private review. No background checks, sending or CRM updates.')+
      `<div class="split proposal"><section><h3>Website notifications</h3>
        <div class="ledger">${[['Email copies across two inboxes',a.total],['Test copies excluded',a.tests],
        ['Duplicate copies excluded',a.duplicates],['Distinct references',a.distinct],['Repeated number pattern',a.flagged],
        ['Other submissions to verify',a.review]].map(([title,n])=>`<div class="line"><span>${title}</span><b>${n}</b></div>`).join('')}</div>
        <div class="proof">${a.mirrored} references appeared in both mailboxes. None were promoted to confirmed owners.</div>
        <p>The repeated form entries look automated. A separate older submission also looks unusual. All remain outside the active queue.</p>
        <small>Most recent alert found · ${e(a.last)} UTC</small></section>
        <section><h3>What was checked</h3>
        <div class="recommend"><h3>Cotton Candy</h3><p>${data.rows.length} ${data.live?'leads read from Sales · '+day(data.crmAt)+'. Assignments and open tasks come from the CRM.':'exported leads checked against their CRM pages. Task dates and assignments come from those pages.'}</p>
        <h3>Owner conversations</h3><p>Selected EH email threads, booking-site inquiries, meeting evidence and prior Messenger review. The team’s forwarded messages do not establish a new owner reply.</p>
        <h3>Coverage gaps</h3><p>Mail alerts cannot reveal a form that never delivered. This review may miss email, phone calls and texts. Confirm the latest outcome with the assigned salesperson before reaching out.</p>
        ${data.live?'<h3>Website inquiries and CRM</h3><p><a href="/sales/agent">See the daily check</a> at 8 AM Pacific. This review shows earlier email and Messenger evidence. New mail and calls need manual verification.</p>':'<h3>Daily check · Off</h3><p>A local comparison can skip unchanged exports without an AI call. New mail and CRM activity require fresh source data.</p>'}</div>
        ${button('inbox','Review earlier inquiries →','primary')}</section></div>`;
  }
  function render(){
    let [view,id]=location.hash.slice(1).split('/');
    if(!tabs.some(t=>t[0]===view))view='today';
    document.getElementById('views').innerHTML=tabs.map(([key,label,n])=>
      `<button data-route="${key}" ${key===view?'aria-current="page"':''}>${label}${n===null?'':'<span>'+n+'</span>'}</button>`).join('');
    if(view==='proposals')proposal(id==='sample');
    else if(view==='sources')sources();
    else queue(view==='inbox',Number(id));
  }
  root.addEventListener('click',event=>{
    const b=event.target.closest('[data-route]');
    if(b)location.hash=b.dataset.route;
  });
  window.addEventListener('hashchange',()=>{render();window.scrollTo(0,0);});
  render();
})();
