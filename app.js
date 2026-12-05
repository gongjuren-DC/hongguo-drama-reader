'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const data = window.DRAMA || {};
  const offlineFile = location.protocol === 'file:';
  const project = document.documentElement.dataset.project;
  const publishedReader = 'https://gongjuren-dc.github.io/hongguo-drama-reader/' + project + '/';
  const assets = Array.isArray(data.assets) ? data.assets : [];
  const shots = (Array.isArray(data.shots) ? data.shots : []).filter(s => Number.isSafeInteger(s.ep) && s.ep >= 1);
  const downloads = (Array.isArray(data.downloads) ? data.downloads : []).filter(d => d && typeof d.url === 'string' && !/^(?:[a-z]+:|[\\/]{1,2})/i.test(d.url) && !d.url.split(/[\\/]/).includes('..'));
  const types = {character:'角色',prop:'道具',location:'场景',shot:'分镜'};
  const library = {all:'全剧检索', character:'角色库', prop:'道具库', location:'场景库', shot:'分集分镜'};
  const glyphs = {all:'⌕',character:'♙',prop:'◇',location:'⌂',shot:'▤'};
  const byAsset = new Map(assets.map(a => [String(a.id),a]));
  const byShot = new Map(shots.map(s => [String(s.id),s]));
  const relatedShots = new Map(assets.map(a => [String(a.id),[]]));
  const episodeScenes = new Map();
  const sceneNames = new Map();
  for (const s of shots) {
    const ep = Number(s.ep), scene = String(s.scene || '');
    if (!episodeScenes.has(ep)) episodeScenes.set(ep,new Set());
    episodeScenes.get(ep).add(scene);
    if (scene && !sceneNames.has(scene)) sceneNames.set(scene, data.sceneLabels?.[scene] || s.location || '场景');
    for (const id of new Set(s.assetIds || [])) relatedShots.get(String(id))?.push(s);
  }
  const episodes = [...episodeScenes.keys()].sort((a,b) => a-b);
  const collator = new Intl.Collator('zh-CN',{numeric:true});
  const node = $('drawer'), query = $('query');
  const SIZE = 24;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g,c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const plain = (s) => String(s ?? '').normalize('NFKC').toLocaleLowerCase('zh-CN');
  const tokens = (s) => plain(s).trim().split(/\s+/).filter(Boolean);
  const display = (v) => Array.isArray(v) ? v.map(display).join('、') : v && typeof v === 'object' ? Object.values(v).map(display).join(' · ') : String(v ?? '');
  const keyOf = (a) => String(a.id);
  const normFields = (...fields) => plain(fields.map(display).join(' '));
  const longAsset = new Map(assets.map(a => [keyOf(a), normFields(a.id,a.name,a.aliases,types[a.type],a.summary,a.detail,a.evidence)]));
  const longShot = new Map(shots.map(s => [keyOf(s), normFields(s.id,'第'+s.ep+'集',s.scene,s.location,s.visual,s.dialogue,s.ref,s.sourceExcerpt,s.space,s.size,s.lens,s.move,s.angle,s.kind,s.light,s.color,s.voice,s.sfx,(s.assetIds||[]).map(id => {const a=byAsset.get(String(id));return a?[id,a.name,a.aliases]:id;}))]));
  const shortAsset = new Map(assets.map(a => [keyOf(a),normFields(a.id,a.name,a.aliases)]));
  const allNav = [{k:'shot',n:episodes.length},{k:'all',n:null},...['character','prop','location'].map(k=>({k,n:assets.filter(a=>a.type===k).length}))];
  const number = (n) => new Intl.NumberFormat('zh-CN').format(n);
  let state = {}, opener = null, drawerKey = '', inputTimer;
  const progressClient = window.AssetProgress;
  const editor = window.ProgressEditor;
  const unknownProgress = {ready:false,done:new Set(),saving:new Set(),syncing:false,error:'',editor:false};
  let progress = progressClient?.snapshot() || unknownProgress;
  const confirmations = new Set();
  const isAssetView = view => ['character','prop','location'].includes(view);
  function readState() {
    const h = new URLSearchParams(location.hash.slice(1)), page = Number(h.get('page'));
    const view = h.get('view') || 'shot';
    const filter=h.get('progress');
    return {view:Object.hasOwn(library,view)?view:'shot',q:h.get('q') || '',ep:h.get('ep') || '',scene:h.get('scene') || '',page:Number.isSafeInteger(page)&&page>0?page:1,item:h.get('item') || '',mode:h.get('mode') || '',at:h.get('at') || '',progress:['completed','unfinished'].includes(filter)?filter:''};
  }
  function change(patch,{replace=false,depth=0}={}) {
    clearTimeout(inputTimer);
    const next = {...state,...patch}; const hash = new URLSearchParams();
    for (const [k,v] of Object.entries(next)) if (v && !(k==='page' && v===1)) hash.set(k,v);
    const url = hash.size ? '#'+hash.toString() : '#';
    history[replace?'replaceState':'pushState']({depth},'',url);
    render();
  }
  function filterChange(patch) {
    change({q:query.value,at:'',...patch,page:1,item:'',mode:''});
  }
  function highlight(s) {
    const str = display(s), q = state.q.trim();
    if (!q || q.length>120) return esc(str);
    const start = str.toLocaleLowerCase('zh-CN').indexOf(q.toLocaleLowerCase('zh-CN'));
    if (start<0) return esc(str);
    return esc(str.slice(0,start))+'<mark>'+esc(str.slice(start,start+q.length))+'</mark>'+esc(str.slice(start+q.length));
  }
  const pill = (type) => '<span class="type '+esc(type)+'">'+esc(types[type]||type)+'</span>';
  const attr = (s) => esc(s);
  const option = (value,label) => '<option value="'+attr(value)+'">'+esc(label)+'</option>';
  function completion(a) {
    return '<label class="completion" data-completion="'+attr(a.id)+'"><input type="checkbox" aria-label="'+attr(a.name+'的制作完成状态')+'" disabled><span>待同步</span></label>';
  }
  function assetCard(a) {
    return '<article class="card asset-card"><button type="button" class="card-open" data-open="'+attr(a.id)+'"><div class="card-head">'+pill(a.type)+'<span>'+esc(a.id)+'</span></div><h4>'+highlight(a.name)+'</h4><p>'+highlight(a.summary || display(a.aliases))+'</p></button>'+completion(a)+'</article>';
  }
  function episodeHref(ep,at='',q='') {
    const params=new URLSearchParams({view:'shot',ep:String(ep)});
    if(at) params.set('at',at);
    if(q) params.set('q',q);
    return '#'+attr(params.toString());
  }
  function downloadControl(path, label, style, episode) {
    if (offlineFile) {
      const params = new URLSearchParams(episode ? {view:'shot', ep:String(episode)} : {mode:'files'});
      params.set('download', path);
      return '<a class="'+attr(style)+'" data-online-download="'+attr(path)+'" rel="noreferrer" href="'+attr(publishedReader+'#'+params)+'">'+esc(label)+'</a>';
    }
    return '<span class="download-action"><button type="button" class="'+attr(style)+'" data-download="'+attr(path)+'">'+esc(label)+'</button><small class="download-status" role="status"></small></span>';
  }
  function episodeDirectory() {
    return '<section class="episode-index"><div class="group-head"><h3>选择集数</h3>'+downloadControl('downloads/分集分镜.zip','下载全剧 TXT','plain')+'</div><nav class="episode-links" aria-label="按集阅读">'+episodes.map(ep=>'<a href="'+episodeHref(ep)+'">第'+ep+'集</a>').join('')+'</nav></section>';
  }
  function shotText(s,showLocation=false) {
    const settings=[String(s.space||'').replace(/^(?:S[1-4]|O[12]|X)\s*/i,''),s.size,s.lens,s.angle,s.move,s.kind].filter(Boolean).join('、');
    const line=(name,value,klass='')=>'<p class="script-line '+klass+'">'+(name?'<b>'+name+'　</b>':'')+highlight(value)+'</p>';
    const source=s.sourceExcerpt?sourceQuote(s.sourceExcerpt,s.ref):'<p>'+esc(s.ref)+'</p>';
    const materials='<details class="beat-material"><summary>制作资料</summary>'+assetTags(s.assetIds)+source+'</details>';
    const shotNumber=data.showShotNumbers && Number.isSafeInteger(s.seq) ? '<h5 class="shot-number">镜头 '+String(s.seq).padStart(4,'0')+'</h5>' : '';
    return '<div class="script-beat" data-shot="'+attr(s.id)+'">'+shotNumber+(showLocation?line('拍摄位置',s.location,'technical'):'')+line('',s.visual,'action')+
      line('台词',s.dialogue||'无','spoken')+line('摄影',settings,'technical')+
      line('光影',s.light,'technical')+line('色调',s.color,'technical')+
      line('人声',s.voice||'无','technical')+line('音效',s.sfx||'无','technical')+materials+'</div>';
  }
  function episodeText(list) {
    const ep=Number(list[0].ep),index=episodes.indexOf(ep);
    const nav='<nav class="chapter-nav" aria-label="分集翻页">'+(index>0?'<a href="'+episodeHref(episodes[index-1])+'">上一集</a>':'')+
      '<a href="#view=shot">返回选集</a>'+(index<episodes.length-1?'<a href="'+episodeHref(episodes[index+1])+'">下一集</a>':'')+'</nav>';
    const sections=new Map();
    for(const s of list){if(!sections.has(s.scene)) sections.set(s.scene,[]);sections.get(s.scene).push(s);}
    const body=[...sections].map(([scene,items])=>{
      const title=sceneNames.get(scene)||'场景';
      const paragraphs=items.map((s,i)=>shotText(s,Boolean(s.location)&&s.location!==items[i-1]?.location&&(i>0||!title.includes(s.location)))).join('');
      return '<section class="script-scene" data-scene="'+attr(scene)+'"><h4>'+esc(title)+'</h4>'+paragraphs+'</section>';
    }).join('');
    const file = 'downloads/episodes/第'+String(ep).padStart(2,'0')+'集.txt';
    return '<article class="script-episode"><div class="read-head"><h3>第'+ep+'集</h3>'+downloadControl(file,'下载本集 TXT','small-btn',ep)+'</div>'+nav+body+nav+'</article>';
  }
  function episodeMatches(list,showSnippet=false) {
    const groups=new Map();
    for(const s of list){if(!groups.has(s.ep))groups.set(s.ep,[]);groups.get(s.ep).push(s);}
    return '<div class="matched-episodes">'+[...groups].sort((a,b)=>a[0]-b[0]).map(([ep,items])=>{
      const first=items[0],q=showSnippet?state.q.trim():'';
      const names=[...new Set(items.map(s=>sceneNames.get(s.scene)))].filter(Boolean).join('、');
      const excerpt=q?[first.dialogue,first.visual,first.light,first.sfx].find(v=>v&&plain(v).includes(plain(q))):'';
      return '<a class="matched-episode" data-read-ep="'+attr(ep)+'" href="'+episodeHref(ep,first.id,q)+'"><strong>第'+ep+'集</strong> <span>'+esc(names)+'</span><small>'+items.length+' 处</small>'+(excerpt?'<p>'+highlight(excerpt)+'</p>':'')+'</a>';
    }).join('')+'</div>';
  }
  function group(title,list,kind,more) {
    if (!list.length) return '';
    const entries = more ? list.slice(0,6) : list;
    const action = more && list.length>entries.length ? '<button type="button" class="plain" data-view="'+attr(kind)+'">查看全部</button>' : '';
    const cards = '<div class="cards">'+entries.map(assetCard).join('')+'</div>';
    return '<section class="group"><div class="group-head"><h3>'+esc(title)+(more?'<span class="count">'+number(list.length)+'</span>':'')+'</h3>'+action+'</div>'+cards+'</section>';
  }
  function pagination(page,total) {
    if (total<=1) return '';
    const key = 'data-page';
    return '<nav class="pagination" aria-label="分页"><button type="button" '+key+'="'+(page-1)+'" '+(page<=1?'disabled':'')+'>上一页</button><span>'+page+' / '+total+'</span><button type="button" '+key+'="'+(page+1)+'" '+(page>=total?'disabled':'')+'>下一页</button></nav>';
  }
  function ranked(list,words,full,short) {
    if (!words.length) return list;
    return list.filter(row => words.every(w=>full.get(keyOf(row)).includes(w))).sort((a,b) => {
      const score = row => words.reduce((n,w) => n+(short.get(keyOf(row)).includes(w)?1:0),0);
      return score(b)-score(a);
    });
  }
  function renderList() {
    const words=tokens(state.q), scoped=Boolean(state.ep || state.scene);
    const scopeMatch=s => (!state.ep || String(s.ep)===state.ep) && (!state.scene || String(s.scene)===state.scene);
    const sceneShots=shots.filter(scopeMatch), scopeAssetIds=scoped?new Set(sceneShots.flatMap(s=>(s.assetIds||[]).map(String))):null;
    const progressFilter=isAssetView(state.view)?state.progress:'';
    const assetList=ranked(assets.filter(a=>(!scopeAssetIds || scopeAssetIds.has(keyOf(a))) &&
      (!progressFilter || progress.ready && progress.done.has(keyOf(a))===(progressFilter==='completed'))),words,longAsset,shortAsset);
    const shotList=sceneShots.filter(s=>words.every(w=>longShot.get(keyOf(s)).includes(w))).sort((a,b)=>Number(a.ep)-Number(b.ep)||collator.compare(String(a.scene),String(b.scene))||collator.compare(String(a.id),String(b.id)));
    const lists={character:assetList.filter(a=>a.type==='character'),prop:assetList.filter(a=>a.type==='prop'),location:assetList.filter(a=>a.type==='location'),shot:shotList};
    const episodeCount=new Set(shotList.map(s=>s.ep)).size;
    const total=state.view==='all'?assetList.length+episodeCount:state.view==='shot'?episodeCount:lists[state.view].length;
    $('nav').innerHTML=allNav.map(v=>'<button type="button" class="nav-item'+(state.view===v.k?' active':'')+'" aria-pressed="'+(state.view===v.k)+'" data-view="'+v.k+'"><span class="nav-mark" aria-hidden="true">'+glyphs[v.k]+'</span>'+library[v.k]+(v.n===null?'':'<span class="nav-count">'+number(v.n)+'</span>')+'</button>').join('');
    $('heading').textContent=library[state.view]; $('totals').textContent=state.view==='shot'?(state.ep?'':number(episodeCount)+' 集'):number(total)+' 条'+(words.length||scoped?'匹配结果':'记录');
    if(query.value!==state.q) query.value=state.q;
    $('episode').innerHTML=option('','全部集数')+episodes.map(ep=>option(ep,'第'+ep+'集')).join(''); $('episode').value=state.ep;
    const sceneSet=state.ep ? [...(episodeScenes.get(Number(state.ep))||[])] : [...sceneNames.keys()];
    $('scene').innerHTML=option('','全部场景')+sceneSet.filter(Boolean).sort(collator.compare).map(s=>option(s,(state.ep?'':'第'+s.split('-')[0]+'集 · ')+(sceneNames.get(s)||''))).join(''); $('scene').value=state.scene;
    $('progress-filter-label').hidden=!isAssetView(state.view);
    $('progress-filter').value=progressFilter;
    $('clear').hidden=!(words.length||scoped||progressFilter);
    if(progressFilter&&!progress.ready){
      $('totals').textContent='进度待同步';
      $('results').innerHTML='<div class="empty"><strong>共享进度尚未加载</strong><p class="muted">可刷新进度，或选择全部状态浏览资产。</p></div>';return;
    }
    if(state.view==='shot'&&state.ep&&episodeScenes.has(Number(state.ep))){
      const entire=shots.filter(s=>String(s.ep)===state.ep);
      const notice=words.length&&!shotList.length?'<p class="no-match">本集未找到该关键词。</p>':'';
      $('results').innerHTML=notice+episodeText(entire);return;
    }
    if(!total){ $('results').innerHTML='<div class="empty"><strong>没有找到匹配记录</strong><p class="muted">试试人物名、场景名或更短的台词片段。</p><button class="plain" data-reset type="button">清除筛选</button></div>'; return; }
    if(state.view==='all'){
      const chapters=shotList.length?'<section class="group"><div class="group-head"><h3>相关集数<span class="count">'+episodeCount+'</span></h3></div>'+episodeMatches(shotList,true)+'</section>':'';
      const assetGroups=['character','prop','location'].map(k=>group(library[k],lists[k],k,true)).join('');
      $('results').innerHTML=words.length||scoped?chapters+assetGroups:assetGroups+episodeDirectory();
    } else if(state.view==='shot') {
      if(!words.length&&!scoped){$('results').innerHTML=episodeDirectory();return;}
      $('results').innerHTML=episodeMatches(shotList,true);
    } else {
      const list=lists[state.view], pages=Math.ceil(list.length/SIZE), page=Math.min(state.page,pages);
      const section=group(types[state.view]+'条目',list.slice((page-1)*SIZE,page*SIZE),state.view,false);
      $('results').innerHTML=section+pagination(page,pages);
    }
  }
  function section(label,content) {return content?'<section class="drawer-section"><h3>'+esc(label)+'</h3>'+content+'</section>':'';}
  function fields(items) {
    const present=items.filter(x=>x && display(x.text).trim());
    return present.length?'<dl class="fields">'+present.map(x=>'<dt>'+esc(x.label)+'</dt><dd>'+highlight(x.text)+'</dd>').join('')+'</dl>':'';
  }
  function assetTags(ids) {
    const found=[...new Set((ids||[]).map(String))].map(id=>byAsset.get(id)).filter(Boolean);
    return found.length?'<div class="tags">'+found.map(a=>'<span class="tag-pair"><button type="button" class="pill" data-open="'+attr(a.id)+'">'+esc(types[a.type])+' · '+esc(a.name)+'</button>'+completion(a)+'</span>').join('')+'</div>':'';
  }
  function sourceQuote(text,ref) {return '<blockquote class="quote">'+highlight(text)+(ref?'<footer>'+esc(ref)+'</footer>':'')+'</blockquote>';}
  function assetDetail(a) {
    const related=relatedShots.get(keyOf(a)) || [];
    const refs=related.length?episodeMatches(related):'';
    const aliases=(a.aliases||[]).map(display).filter(Boolean);
    const evidence=(a.evidence||[]).map(e=>sourceQuote(e.text,e.ref)).join('');
    return '<div class="drawer-kicker">'+pill(a.type)+'<span class="mono">'+esc(a.id)+'</span></div><h2 class="drawer-title" id="detail-title">'+esc(a.name)+'</h2><div class="detail-completion">'+completion(a)+'<span data-progress-feedback role="status"></span></div>'+
      (aliases.length?'<p class="muted">别名 · '+esc(aliases.join('、'))+'</p>':'')+'<p class="intro">'+highlight(a.summary)+'</p>'+
      section('制作资料',fields(a.detail||[]))+section('关联资产',assetTags(a.links))+section('关联集数 · '+new Set(related.map(s=>s.ep)).size,refs)+section('原文依据',evidence);
  }
  function shotDetail(s) {
    return '<h2 class="drawer-title" id="detail-title">第'+esc(s.ep)+'集</h2><p class="muted">'+esc(sceneNames.get(s.scene)||s.location)+'</p>'+shotText(s)+
      '<section class="drawer-section"><a class="small-btn" href="'+episodeHref(s.ep,s.id)+'">阅读整集</a></section>';
  }
  function renderDetail() {
    const isDownload=state.mode==='files', id=state.item;
    if (!isDownload && !id) {
      if(node.open) { node.close(); if(opener){document.querySelector('[data-open="'+CSS.escape(opener)+'"]')?.focus({preventScroll:true});opener=null;} }
      drawerKey=''; document.body.style.overflow=''; return;
    }
    const key=isDownload?'files':id, changed=drawerKey!==key;
    drawerKey=key;
    let html;
    if(isDownload) html='<h2 class="drawer-title" id="detail-title">下载资料</h2><p class="muted">'+(offlineFile?'选择文件将打开本剧在线下载页。':'下载需验证本剧剧组密码。')+'</p><div class="file-list">'+downloads.map(d=>downloadControl(d.url,d.name,'file-download')).join('')+'</div>';
    else if(byAsset.has(id)) html=assetDetail(byAsset.get(id));
    else if(byShot.has(id)) html=shotDetail(byShot.get(id));
    else html='<h2 id="detail-title">未找到该条目</h2>';
    $('detail').innerHTML=html; $('back').hidden=!(history.state?.depth>1); document.body.style.overflow='hidden';
    if(!node.open) node.showModal(); if(changed) node.scrollTop=0;
  }
  let listKey='';
  function render(){
    const old=state;
    state=readState();
    const key=JSON.stringify([state.view,state.q,state.ep,state.scene,state.page,state.progress]);
    if(key!==listKey){renderList();listKey=key;}
    renderDetail();
    paintProgress();
    if(!state.item && !state.mode && state.view==='shot' && state.ep && (old.ep!==state.ep || old.at!==state.at || old.scene!==state.scene)){
      const target=(state.at&&document.querySelector('[data-shot="'+CSS.escape(state.at)+'"]'))||(state.scene&&document.querySelector('[data-scene="'+CSS.escape(state.scene)+'"]'))||document.querySelector('.script-episode');
      if(target) requestAnimationFrame(()=>target.scrollIntoView({block:'start'}));
    }
  }
  function closeDrawer(all=true){
    const depth=Number(history.state?.depth)||0;
    if(depth>0) history.go(all?-depth:-1);
    else change({item:'',mode:''},{replace:true});
  }
  function openItem(id,mode='') {
    if(id===state.item && mode===state.mode) return;
    if(!node.open && id) opener=id;
    change({q:query.value,item:id,mode},{depth:(history.state?.depth||0)+1});
  }
  function progressInfo() {
    if(!progressClient) return '共享进度暂不可用';
    if(progress.offlineFile) return '请在在线站点查看共享进度。';
    const issues=[];
    if(progress.authError) issues.push(progress.authError);
    if(progress.writeError) issues.push(progress.writeError);
    if(progress.readError) issues.push(progress.readError+(progress.ready?' 当前显示上次确认的进度。':' 尚未取得进度。'));
    if(issues.length) return issues.join(' ');
    if(progress.saving.size) return '正在保存';
    if(progress.syncing) return progress.stale?'正在核对上次确认的进度':'正在同步';
    return progress.ready?'':'等待读取';
  }
  function paintProgress() {
    const count=assets.reduce((n,a)=>n+Number(progress.done.has(keyOf(a))),0);
    const meter=$('progress-meter');
    meter.max=Math.max(1,assets.length);
    if(progress.ready) meter.value=count; else meter.removeAttribute('value');
    $('progress-count').textContent='已完成 '+(progress.ready?number(count):'—')+' / '+number(assets.length);
    const message=progressInfo();
    $('progress-message').textContent=message;
    $('progress-access').textContent=progress.offlineFile?'离线只读':progress.editor?'剧组可编辑':progress.connecting?'正在验证编辑权限':progress.crew?'剧组入口 · 只读':'普通只读';
    $('progress-login').hidden=!editor||!progress.canLogin||progress.editor;
    $('progress-logout').hidden=!progress.editor;
    $('progress-refresh').disabled=!progressClient||progress.syncing||progress.offlineFile;
    $('progress-settings').hidden=!progress.canReconnect||progress.editor||!progress.authError;
    $('progress-settings').disabled=!editor||progress.connecting;
    for(const feedback of document.querySelectorAll('[data-progress-feedback]')) feedback.textContent=message;
    for(const label of document.querySelectorAll('[data-completion]')){
      const id=label.dataset.completion, box=label.querySelector('input');
      const saving=progress.saving.has(id),waiting=confirmations.has(id);
      const done=progress.ready&&progress.done.has(id);
      box.checked=done;
      box.indeterminate=!progress.ready || saving || waiting;
      box.disabled=!progress.ready || !progress.editor || !editor || saving || waiting || progress.stale;
      label.dataset.state=!progress.ready?'unknown':saving||waiting?'pending':done?'done':'unfinished';
      label.querySelector('span').textContent=!progress.ready?'进度未知':saving||waiting?'保存中':done?'已完成':'未完成';
    }
  }
  function membership(snapshot) {
    return snapshot.ready?assets.filter(a=>snapshot.done.has(keyOf(a))).map(keyOf).join(','):'?';
  }
  let previousMembership=membership(progress);
  function receiveProgress() {
    progress=progressClient?.snapshot() || unknownProgress;
    const current=membership(progress);
    if(isAssetView(state.view)&&state.progress&&current!==previousMembership&&query.value===state.q) renderList();
    previousMembership=current;
    paintProgress();
  }
  async function refreshProgress() {
    try { await progressClient.refresh(); }
    catch { /* The shared client publishes the read error and clears it after a successful retry. */ }
    finally { receiveProgress(); }
  }
  async function toggleProgress(box) {
    const id=box.closest('[data-completion]').dataset.completion, desired=box.checked;
    if(!progress.ready||!progress.editor||!editor||progress.stale||confirmations.has(id)||progress.saving.has(id)){paintProgress();return;}
    confirmations.add(id);
    paintProgress();
    try { await editor.toggle(id,desired); }
    catch { /* The service client keeps the last confirmed value and displays the reason. */ }
    finally { confirmations.delete(id);receiveProgress(); }
  }
  async function downloadFromButton(button) {
    if (button.getAttribute('aria-busy') === 'true') return;
    const status = button.parentElement.querySelector('.download-status');
    button.setAttribute('aria-busy', 'true');
    status.textContent = '';
    try {
      if (!progressClient?.snapshot().canLogin || !editor) throw new Error('剧组验证服务暂不可用，请稍后重试。');
      if (!await editor.requestDownloadAccess(button)) return;
      status.textContent = '正在准备下载…';
      await progressClient.download(button.dataset.download);
      status.textContent = '文件已交给浏览器下载。';
    } catch (e) {
      status.textContent = e.message;
    } finally {
      button.removeAttribute('aria-busy');
    }
  }
  function resumeDownload() {
    if (offlineFile) return;
    const url = new URL(location.href);
    const params = new URLSearchParams(url.hash.slice(1));
    if (!params.has('download')) return;
    const requested = params.get('download');
    params.delete('download');
    url.hash = params.toString();
    history.replaceState(history.state, '', url.href);
    const container = node.open ? node : $('results');
    const button = Array.from(container.querySelectorAll('button[data-download]')).find(b => b.dataset.download === requested);
    if (button) void downloadFromButton(button);
  }
  $('progress-refresh').onclick=refreshProgress;
  $('progress-settings').onclick=async ()=>{
    try { await editor.reconnect(); }
    catch { /* The service client exposes the error beside the reconnect button. */ }
    receiveProgress();
  };
  document.addEventListener('change',event=>{
    if(event.target.matches('[data-completion] input')) void toggleProgress(event.target);
  });
  if(data.title) document.title=display(data.title)+' · 剧本制作台';
  $('scope').textContent=(episodes.length?'第 '+episodes[0]+'–'+episodes.at(-1)+' 集':'分集制作资料')+'  /  '+number(assets.length)+' 项资产  /  '+number(shots.length)+' 个镜头';
  $('downloads').hidden=!downloads.length;
  $('downloads').onclick=()=>openItem('','files'); $('close').onclick=()=>closeDrawer(true); $('back').onclick=()=>closeDrawer(false);
  node.addEventListener('cancel',e=>{e.preventDefault();closeDrawer(true);});
  node.addEventListener('click',e=>{if(e.target===node && e.clientX<node.getBoundingClientRect().left)closeDrawer(true);});
  $('episode').onchange=e=>filterChange({ep:e.target.value,scene:''});
  $('scene').onchange=e=>filterChange({scene:e.target.value});
  $('progress-filter').onchange=e=>filterChange({progress:e.target.value});
  $('clear').onclick=()=>filterChange({q:'',ep:'',scene:'',progress:''});
  query.oninput=()=>{clearTimeout(inputTimer);inputTimer=setTimeout(()=>change({q:query.value,page:1},{replace:true}),100);};
  query.onkeydown=e=>{if(e.key==='Enter')change({q:query.value,page:1},{replace:true});};
  document.addEventListener('keydown',e=>{if(e.key==='/' && !e.ctrlKey && !e.metaKey && !node.open && !['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName)){e.preventDefault();query.focus();}});
  document.addEventListener('click',e=>{
    const b=e.target.closest('button'); if(!b)return;
    if(b.dataset.download) void downloadFromButton(b);
    else if(b.dataset.open) openItem(b.dataset.open);
    else if(b.dataset.view) filterChange({view:b.dataset.view});
    else if(b.dataset.page) {change({q:query.value,page:Number(b.dataset.page)});$('heading').scrollIntoView({block:'nearest'});}
    else if(b.hasAttribute('data-reset')) filterChange({q:'',ep:'',scene:'',progress:''});
  });
  window.addEventListener('hashchange',render);
  window.addEventListener('popstate',render);
  render();
  progressClient?.subscribe(receiveProgress);
  progressClient?.start();
  resumeDownload();
})();
