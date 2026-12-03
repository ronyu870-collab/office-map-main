// SessionManager observes window scroll, including reading activity forwarded by our report.
export function notifyResearchActivity() {
  window.dispatchEvent(new Event('scroll'));
}

/** Trusted bundled report only. Audit explicit chapter and view selections. */
export function instrumentResearchHtml(html:string):string {
  const script=`<style>
  @media(min-width:901px) and (min-height:601px) {
    #time .time-viewport {display:flex;flex-direction:column;justify-content:center;align-items:stretch;gap:8px;width:min(100%,1160px);margin:auto;padding-inline:clamp(24px,4vw,64px)}
    #time .time-left,#time .time-right{display:contents}
    #time #time-headline{order:0;font-size:clamp(24px,2.3vw,38px);line-height:1.15;text-align:left;margin:0}
    #time #time-headline br{display:none}
    #time .time-toolbar{order:1;justify-content:flex-start}
    #time #time-plot{order:2;min-height:180px;height:clamp(200px,32vh,420px);flex:none}
    #time #time-readouts{order:3;justify-content:flex-start}
    #time .timeline-control{order:4;align-self:stretch}
    #time #time-legend{order:5;margin:0;text-align:left}
    #time .time-bottom{order:6;justify-content:flex-start;gap:16px}
    #time .time-bottom>span{display:none}
  }
  .quarterly-print-credit{display:none}
  @media print {
    @page{size:landscape;margin:12mm}
    html,body{height:auto!important;overflow:visible!important;background:white!important}
    [data-print-parent]>:not([data-print-parent]):not([data-print-chart]){display:none!important}
    [data-print-parent],[data-print-chart], [data-print-chart] .viewport, [data-print-chart] .time-viewport{position:static!important;transform:none!important;height:auto!important;min-height:0!important;overflow:visible!important}
    [data-print-chart] button,[data-print-chart] select,[data-print-chart] input,[data-print-chart] .text-control{display:none!important}
    .quarterly-print-credit{display:block;font:12pt/1.5 sans-serif;padding:5mm 0}
    svg{print-color-adjust:exact}
  }</style><script>
  (()=>{
    let lastActivity = -Infinity;
    const notifyActivity = event => {
      if (!event.isTrusted || parent === window) return;
      const now = performance.now();
      if (now - lastActivity < 5000) return;
      lastActivity = now;
      parent.postMessage({type:'research-activity'},'*');
    };
    for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
      window.addEventListener(type, notifyActivity, {capture:true, passive:true});
    }
    const publication = document.getElementById('publication');
    if (publication) publication.style.display = 'none';
    const validSection = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
    const selected = {};
    const localButtons = {stockView:'stock-view',leed:'leed',demand:'demand',zone:'project',projectIndex:'project-index',leedArea:'leed-area',rail:'rail'};
    const localInputs = {scope:'supply-grade',supplyCompare:'supply-compare',outlook:'outlook-metric'};
    let ready = false;
    const reportView = () => {
      if (!ready) return;
      const [section,view=''] = location.hash.slice(1).split('?');
      if (!validSection(section)) return;
      const params = new URLSearchParams(view);
      for(const [key,value] of Object.entries(selected)) params.set(key,value);
      parent.postMessage({type:'research-section',section,view:params.toString()},'*');
    };
    for (const method of ['replaceState','pushState']) {
      const original=history[method].bind(history);
      history[method]=(...args)=>{const result=original(...args);reportView();return result};
    }
    function markPrintChart() {
      document.querySelectorAll('[data-print-parent],[data-print-chart]').forEach(n=>{n.removeAttribute('data-print-parent');n.removeAttribute('data-print-chart')});
      document.querySelector('.quarterly-print-credit')?.remove();
      const view=location.hash.slice(1).split('?')[0] || 'cover';
      const id=view.startsWith('t-')?'time':['space','ranking','compare','scatter'].includes(view)?'journey':view;
      const node=document.getElementById(id) || document.querySelector('main');
      if (!node) return;
      node.setAttribute('data-print-chart','');
      for(let p=node.parentElement;p&&p!==document.documentElement;p=p.parentElement)p.setAttribute('data-print-parent','');
      const credit=document.createElement('p');credit.className='quarterly-print-credit';
      const state=window.getResearchState?.()||{};
      credit.textContent=[window.REPORT?.short_title || document.title, '来源：北京写字楼季度研究', state.at,
        ['compare','scatter','ranking','space','t-regions','compare-time'].includes(view) && state.a && state.b ? state.a+' / '+state.b : '',state.dataset==='history'?'历史序列含示意点，见图例':'正式披露数据'].filter(Boolean).join(' · ');
      node.prepend(credit);
    }
    addEventListener('beforeprint',markPrintChart);
    window.addEventListener('message', event => {
      if (event.source !== parent) return;
      if(event.data?.type==='research-print'){markPrintChart();window.print();return;}
      if(event.data?.type!=='research-section'||!validSection(event.data.section))return;
      ready=false;
      const params=new URLSearchParams(event.data.filters || {});
      if(params.size){
        const edition=window.getResearchState?.()?.q;
        if(edition)params.set('q',edition);
        history.replaceState(null,'','#'+event.data.section+'?'+params);
        dispatchEvent(new PopStateEvent('popstate'));
      } else window.researchGo?.(event.data.section, false, true);
      for(const key of Object.keys(selected)) delete selected[key];
      for(const [key,attribute] of Object.entries(localButtons)) {
        if(!params.has(key))continue;
        const value=params.get(key), node=[...document.querySelectorAll('[data-'+attribute+']')].find(el=>el.getAttribute('data-'+attribute)===value);
        if(node){node.click();selected[key]=value;}
      }
      for(const [key,id] of Object.entries(localInputs)){
        const el=document.getElementById(id);if(!el||!params.has(key))continue;
        const value=params.get(key);
        if(el.type==='checkbox')el.checked=value==='1';
        else if([...el.options].some(option=>option.value===value))el.value=value;else continue;
        el.dispatchEvent(new Event('change',{bubbles:true}));selected[key]=value;
      }
      ready=true;reportView();
    });
    window.addEventListener('popstate',reportView);
    document.addEventListener('change',event=>{
      if(!ready)return;
      for(const [key,id] of Object.entries(localInputs))if(event.target.id===id){
        selected[key]=event.target.type==='checkbox'?(event.target.checked?'1':'0'):event.target.value;reportView();
      }
    });
    document.addEventListener('click',event=>{
      if(!ready||!(event.target instanceof Element))return;
      for(const [key,attribute] of Object.entries(localButtons)){
        const node=event.target.closest('[data-'+attribute+']');
        if(node){selected[key]=node.getAttribute('data-'+attribute);reportView();}
      }
    });
    const keys=['go','timeView','leed','stockView','worldMode','project','rail'];
    document.addEventListener('click',event=>{
      const node=event.target.closest('[data-go],[data-time-view],[data-leed],[data-stock-view],[data-world-mode],[data-project],[data-rail]');
      if(!node)return;
      const key=keys.find(key=>node.dataset[key]!==undefined);
      const section=node.dataset.go || node.closest('section[id],main[id]')?.id || 'report';
      const control=key==='go'?'chapter':key+'_'+node.dataset[key];
      if(/^[a-zA-Z0-9_-]{1,64}$/.test(section)&&/^[a-zA-Z0-9_-]{1,64}$/.test(control))
        parent.postMessage({type:'research-reading',section,control},'*');
    });
  })();
  </script>`;
  return html.replace('</body>',script+'</body>');
}
