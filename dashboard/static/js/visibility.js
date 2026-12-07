/* No remote chart dependency. Render only validated measurements; never score prose. */
(() => {
  'use strict';
  const dataNode = document.getElementById('visibility-chart-data');
  if (!dataNode) return;
  const {records, providers} = JSON.parse(dataNode.textContent);
  if (!records.length) return;
  const colors = {chatgpt:'#187568', gemini:'#5975d8', claude:'#bc7045', muse:'#9361ad'};
  const day = 86400000;
  const dt = s => new Date(`${s}T12:00:00Z`).getTime();
  const iso = n => new Date(n).toISOString().slice(0,10);
  const dateLabel = s => new Date(`${s}T12:00:00Z`).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
  const number = v => v == null ? '—' : new Intl.NumberFormat('en-US',{maximumFractionDigits:1}).format(v);
  const last = records[records.length-1];
  const byId = id => document.getElementById(id);
  let cohort = 'clean';
  function el(tag, cls, text) { const n=document.createElement(tag); if(cls)n.className=cls; if(text != null)n.textContent=text; return n; }
  function svgEl(tag, attrs, text) { const n=document.createElementNS('http://www.w3.org/2000/svg',tag); Object.entries(attrs||{}).forEach(([k,v])=>n.setAttribute(k,v)); if(text != null)n.textContent=text; return n; }
  const total = r => r.geo.reduce((s,g)=>({completed:s.completed+g.completed,planned:s.planned+g.planned}),{completed:0,planned:0});
  const pct = r => r && r.d && r.n != null ? r.n/r.d*100 : null;
  const readings = [];
  // Later report revisions may re-export a period. Only the last observation for
  // an exact engine/metric/period/scope wins; unrelated scopes never combine.
  const observationMap = new Map();
  for (const r of records) for (const m of r.seo) observationMap.set([m.engine,m.metric,m.start,m.end,m.segment].join('|'), {...m,report:r.id,reportWeek:r.week});
  readings.push(...observationMap.values());
  const series = (engine,metric) => {
    const all=readings.filter(m=>m.engine===engine&&m.metric===metric).sort((a,b)=>a.end.localeCompare(b.end)||a.reportWeek.localeCompare(b.reportWeek));
    if(!all.length)return [];
    // Choose the latest exact scope. Historical differing scopes stay in evidence.
    return all.filter(m=>m.segment===all[all.length-1].segment);
  };
  const matched = (a,b) => a && b && a.value!=null && b.value!=null && a.comparable_key && a.comparable_key===b.comparable_key && a.segment===b.segment && dt(b.end)-dt(a.end)===7*day;
  function change(rows, metric) {
    const b=rows[rows.length-1], a=rows[rows.length-2];
    if(!matched(a,b))return {text:'No matched comparison',tone:'neutral'};
    const delta=b.value-a.value, improve=metric==='position'?delta<0:delta>0;
    if(delta===0)return {text:'No change',tone:'neutral'};
    const amount=(metric==='ctr'||metric==='position')?`${number(Math.abs(delta))} ${metric==='ctr'?'pp':'places'}`:a.value===0?`${number(Math.abs(delta))} from zero`:`${number(Math.abs(delta/a.value*100))}%`;
    return {text:`${delta>0?'↑':'↓'} ${amount}`,tone:improve?'positive':'negative'};
  }
  const unit = m => m==='ctr'?'%':m==='position'?'avg. position':m;
  function headline(id,rows,metric) {
    const node=byId(id); if(!node)return; node.replaceChildren();
    const m=rows[rows.length-1], delta=change(rows,metric);
    const main=el('div','vis-chart-number',m?number(m.value):'—');main.append(el('span','',unit(metric)));node.append(main);
    node.append(el('span',`vis-delta ${delta.tone}`,m?delta.text:'Not measured'));
    node.append(el('small','vis-period',m?`${dateLabel(m.start)} – ${dateLabel(m.end)}${m.reportWeek!==last.week?' · last measured':''}`:'No complete seven-day series yet'));
  }
  function kpis() {
    const wrap=byId('vis-kpis');wrap.replaceChildren();
    for(const [engine,metric,title] of [['google','clicks','Google clicks'],['google','impressions','Google impressions'],['bing_ai','citations','Bing AI citations']]){
      const rows=series(engine,metric),m=rows[rows.length-1],delta=change(rows,metric),card=el('article','vis-kpi');
      card.append(el('span','vis-kpi-label',title));const value=el('div','vis-kpi-value',m?number(m.value):'—');value.append(el('span',`vis-delta ${delta.tone}`,m?delta.text:'Not measured'));card.append(value);
      card.append(el('small','',m?`${dateLabel(m.start)} – ${dateLabel(m.end)} · ${m.reportWeek===last.week?'latest audit':'last measured'}`:'Awaiting complete search data'));wrap.append(card);
    }
    const c=total(last),card=el('article','vis-kpi vis-kpi-coverage');card.append(el('span','vis-kpi-label','AI answers captured'));const value=el('div','vis-kpi-value',number(c.completed));value.append(el('span','vis-kpi-denominator',`/ ${c.planned}`));card.append(value);
    const track=el('div','vis-mini-track');const fill=el('span');fill.style.width=`${c.planned?c.completed/c.planned*100:0}%`;track.append(fill);card.append(track,el('small','',`${last.week} · coverage, not a ranking score`));wrap.append(card);
  }
  function chart(containerId,lines,{percentage=false,metric='clicks',endOffset=0}={}) {
    const host=byId(containerId);host.replaceChildren();
    const width=Math.max(300,host.clientWidth||600),height=245, left=44,right=20,top=22,bottom=38;
    const dates=lines.flatMap(l=>l.points.map(p=>dt(p.date)));
    const start=Math.min(dt(records[0].week)+endOffset*day,...dates),end=Math.max(dt(last.week)+endOffset*day,...dates);
    const span=Math.max(7*day,end-start),x=t=>left+(dt(t)-start)/span*(width-left-right);
    const values=lines.flatMap(l=>l.points.map(p=>p.value)).filter(v=>v!=null);
    const max=percentage?100:Math.max(1,...values)*1.15;
    const y=v=>height-bottom-v/max*(height-top-bottom);
    const svg=svgEl('svg',{viewBox:`0 0 ${width} ${height}`,role:'group','aria-label':`${percentage?'AI visibility':metric} over time`});
    for(let i=0;i<=4;i++){
      const v=max*i/4,yy=y(v);svg.append(svgEl('line',{x1:left,x2:width-right,y1:yy,y2:yy,class:'vis-gridline'}));
      svg.append(svgEl('text',{x:left-10,y:yy+4,'text-anchor':'end',class:'vis-axis'},percentage?`${Math.round(v)}%`:number(v>=10?Math.round(v):v)));
    }
    const step=7*Math.max(1,Math.ceil((end-start)/(7*day)/Math.max(2,Math.floor((width-left-right)/85))));
    for(let t=start;t<=end;t+=step*day)svg.append(svgEl('text',{x:x(iso(t)),y:height-10,'text-anchor':'middle',class:'vis-axis'},dateLabel(iso(t))));
    const tooltip=el('div','vis-tooltip');tooltip.hidden=true;tooltip.setAttribute('role','status');
    function describe(p,label){
      tooltip.replaceChildren(el('strong','',`${label} · ${dateLabel(p.date)}`),el('div','',p.ratio?`${number(p.value)}% · ${p.ratio.n}/${p.ratio.d} eligible answers`: `${number(p.value)} ${unit(metric)} · ${dateLabel(p.start)}–${dateLabel(p.end)}`));
      if(p.coverage)tooltip.append(el('div','',`${p.coverage.completed}/${p.coverage.planned} answers captured${p.basis==='legacy'?' · legacy citation method':''}`));
      tooltip.append(el('p','',p.note||''));
      const link=el('a','', 'Open source week ↗');link.href=`/visibility/reports/${p.report}`;tooltip.append(link);tooltip.hidden=false;
    }
    for(const line of lines){
      let previous=null;
      for(const p of line.points){
        if(p.value==null){previous=null;continue;}
        // Missing weeks, method changes, scopes and personalized context break lines.
        if(previous && p.key && p.key===previous.key && dt(p.date)-dt(previous.date)===7*day && p.basis===previous.basis)
          svg.append(svgEl('line',{x1:x(previous.date),y1:y(previous.value),x2:x(p.date),y2:y(p.value),stroke:line.color,'stroke-width':2.5}));
        const dot=svgEl('circle',{cx:x(p.date),cy:y(p.value),r:5.5,fill:p.basis==='legacy'?'white':line.color,stroke:line.color,'stroke-width':2.5,tabindex:0,role:'button','aria-label':`${line.label}, ${p.date}: ${number(p.value)}${percentage?' percent':''}${p.ratio?`, ${p.ratio.n} of ${p.ratio.d}`:''}. View measurement details.`});
        dot.append(svgEl('title',{},`${line.label}: ${number(p.value)}${percentage?'%':''}`));
        dot.addEventListener('mouseenter',()=>describe(p,line.label));dot.addEventListener('focus',()=>describe(p,line.label));dot.addEventListener('click',()=>describe(p,line.label));
        dot.addEventListener('keydown',e=>{if(e.key==='Escape')tooltip.hidden=true;if(e.key==='Enter'||e.key===' '){e.preventDefault();describe(p,line.label);}});
        svg.append(dot);previous=p;
      }
    }
    host.append(svg,tooltip);
    if(!values.length)host.append(el('p','vis-chart-empty','No measured results in this series yet.'));
  }
  function trendPoints(rows){return rows.map(m=>({...m,date:m.end,key:m.comparable_key?`${m.comparable_key}/${m.segment}`:null,basis:'source'}));}
  function renderSearch(){
    const engine=byId('seo-engine').value,metric=byId('seo-metric').value,rows=series(engine,metric);
    headline('seo-value',rows,metric);chart('seo-chart',[{label:engine==='google'?'Google':'Bing',color:'#187568',points:trendPoints(rows)}],{metric,endOffset:-3});
    byId('seo-note').textContent=`${rows.length?rows[rows.length-1].segment+'. ':''}Complete seven-day periods.${metric==='position'?' Lower position is better.':''} Missing data stays blank.`;
    const bing=series('bing_ai','citations');headline('bing-value',bing,'citations');chart('bing-chart',[{label:'Bing AI',color:'#bc7045',points:trendPoints(bing)}],{metric:'citations',endOffset:-3});
  }
  function renderGeo(){
    const audience=byId('geo-audience').value,metric=byId('geo-metric').value,personalized=cohort==='personalized';
    const ids=personalized?['muse']:['chatgpt','gemini','claude'];
    const lines=ids.map(id=>({label:providers[id],color:colors[id],points:records.map(r=>{
      const g=r.geo.find(g=>g.provider===id&&g.audience===audience&&g.personalized===personalized),ratio=g&&g[metric];
      return {date:r.week,value:pct(ratio),ratio,coverage:g,basis:metric==='citations'?g?.citation_basis:'recommendations',key:!personalized?g?.comparable_key:null,report:r.id,note:g?.note};
    })}));
    chart('geo-chart',lines,{percentage:true});
    const latest=byId('geo-latest');latest.replaceChildren(el('span','vis-eyebrow',`LATEST · ${dateLabel(last.week)}`));
    for(const id of ids){
      const g=last.geo.find(g=>g.provider===id&&g.audience===audience&&g.personalized===personalized),ratio=g&&g[metric],v=pct(ratio);
      const row=el('div','vis-score-row');const head=el('div','vis-score-heading');const name=el('strong','',providers[id]);const dot=el('i','vis-series-dot');dot.style.background=colors[id];name.prepend(dot);head.append(name,el('b','',v==null?'—':`${number(v)}%`));
      const track=el('div','vis-score-track'),bar=el('span');bar.style.width=`${v||0}%`;bar.style.background=colors[id];track.append(bar);
      const info=v==null?'Rate not measured':`${ratio.n}/${ratio.d} ${metric==='citations'?'eligible captures':'eligible answers'}${g.citation_basis==='legacy'&&metric==='citations'?' · legacy':''}`;
      row.append(head,track,el('small','',info),el('small','vis-muted',g?`${g.completed}/${g.planned} answers captured`:'No cohort scheduled'));latest.append(row);
    }
    byId('geo-caution').textContent=personalized?'Account memory may influence these answers.':'Temporary / incognito consumer-app chats';
    byId('geo-note').textContent=personalized?'Personalized observations only. Changes are not organic ranking gains.':'Unconnected dots = different test conditions. Missing runs are not zero.';
    if(metric==='citations')byId('geo-note').textContent+=' Hollow dots use the legacy citation method.';
    renderTable(lines,metric);renderCoverage();
  }
  function renderTable(lines,metric){
    const root=byId('chart-table');root.replaceChildren();const table=el('table','vis-table'),head=el('thead'),tr=el('tr');['Week','Provider',metric==='citations'?'Cited our website':'Top-three recommendation','Captured / planned','Method'].forEach(t=>tr.append(el('th','',t)));head.append(tr);table.append(head);const body=el('tbody');
    for(const r of records)for(const line of lines){const p=line.points.find(p=>p.date===r.week),row=el('tr');[r.week,line.label,p.value==null?'Not measured':`${p.ratio.n}/${p.ratio.d} · ${number(p.value)}%`,p.coverage?`${p.coverage.completed}/${p.coverage.planned}`:'Not scheduled',p.basis==='legacy'?'Legacy citations':cohort==='personalized'?'Personalized':'Clean sessions'].forEach(t=>row.append(el('td','',t)));body.append(row);}table.append(body);root.append(table);
  }
  function renderCoverage(){const root=byId('detail-coverage');if(!root)return;root.replaceChildren(el('h3','','Test coverage'));
    for(const audience of ['traveler','owner']){const rows=last.geo.filter(g=>g.audience===audience),done=rows.reduce((n,g)=>n+g.completed,0),plan=rows.reduce((n,g)=>n+g.planned,0);root.append(el('p','',`${audience==='owner'?'Homeowners':'Travelers'} · ${done}/${plan} captured`));const track=el('div','vis-mini-track'),fill=el('span');fill.style.width=`${plan?done/plan*100:0}%`;track.append(fill);root.append(track);}root.append(el('small','vis-muted','Includes personalized Muse. Coverage only; scores remain separate.'));
  }
  function filterEvidence(){const p=byId('evidence-provider'),a=byId('evidence-audience'),s=byId('evidence-status');if(!p)return;let visible=0;
    document.querySelectorAll('.vis-sample').forEach(row=>{const show=(p.value==='all'||row.dataset.provider===p.value)&&(a.value==='all'||row.dataset.audience===a.value)&&(s.value==='all'||row.dataset.result===s.value);row.hidden=!show;if(show)visible++;});byId('evidence-count').textContent=`${visible} samples`;byId('evidence-empty').hidden=visible>0;
  }
  ['seo-engine','seo-metric'].forEach(id=>byId(id).addEventListener('change',renderSearch));
  ['geo-audience','geo-metric'].forEach(id=>byId(id).addEventListener('change',renderGeo));
  document.querySelectorAll('[data-cohort]').forEach(button=>button.addEventListener('click',()=>{cohort=button.dataset.cohort;document.querySelectorAll('[data-cohort]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));renderGeo();}));
  ['evidence-provider','evidence-audience','evidence-status'].forEach(id=>byId(id)?.addEventListener('change',filterEvidence));
  kpis();renderSearch();renderGeo();filterEvidence();
  let previousWidth=0;new ResizeObserver(entries=>{const w=entries[0].contentRect.width;if(Math.abs(w-previousWidth)>2){previousWidth=w;renderSearch();renderGeo();}}).observe(byId('vis-kpis'));
})();
