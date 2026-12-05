'use strict';
(() => {
  let origin = '';
  try {
    const url = new URL(window.CREW_PROGRESS_API);
    if (url.protocol === 'https:' && !url.username && !url.password &&
        url.pathname === '/' && !url.search && !url.hash) origin = url.origin;
  } catch { /* The downloadable site can operate without a service configuration. */ }
  const offlineFile = location.protocol === 'file:';
  const project = document.documentElement.dataset.project || 'hongguo';
  const oldReader = document.documentElement.dataset.project === 'hongguo';
  const rootPath = oldReader ? new URL('../', location.href).pathname : location.pathname;
  const projectPath = project === 'chuunibyou' ? new URL('./', location.href).pathname : rootPath;
  const scope = (project === 'chuunibyou' ? 'chuunibyou105:' : 'hongguo101:') + projectPath + ':' + origin;
  const tokenSlot = scope + ':crew-key';
  const cacheSlot = scope + ':last-progress';
  const oldIndexScope = oldReader ? 'hongguo101:' + rootPath + 'index.html:' + origin : '';
  const listeners = new Set();
  const pending = new Map();
  const tokenFormat = /^[A-Za-z0-9_-]{43}$/;
  let done = null, known = null, token = '', crew = false, editor = false;
  let authError = '', readError = '', writeError = '', stale = false;
  let authGeneration = 0, revision = 0, connecting = null, reading = null;
  let started = false, timer = null, lastRead = 0;

  function stored(key) {
    try { return sessionStorage.getItem(key) || ''; } catch { return ''; }
  }
  function remember(key, value) {
    try {
      if (value === '') sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, value);
    } catch { /* This tab can still use its in-memory state. */ }
  }
  function legacyReload() {
    if (!oldReader) return false;
    const slot = 'hongguo:legacy-return:' + location.pathname;
    const record = stored(slot);
    if (!record) return false;
    remember(slot, '');
    try {
      const {path,time} = JSON.parse(record);
      const age = Date.now() - time;
      return Number.isFinite(age) && age >= 0 && age < 30000 &&
        (path === rootPath || path === rootPath + 'index.html');
    } catch { return false; }
  }
  function applyLink(initial) {
    const url = new URL(location.href);
    const fragment = new URLSearchParams(url.hash.slice(1));
    const keys = fragment.getAll('key');
    const previouslyCrew = crew;
    crew = !offlineFile && url.searchParams.getAll('crew').length === 1 && url.searchParams.get('crew') === '1';
    if (keys.length) {
      fragment.delete('key');
      url.hash = fragment.toString();
      history.replaceState(history.state, '', url.href);
    }
    if (!initial && !keys.length && previouslyCrew === crew) return false;
    let candidate = '';
    const resumed = initial && legacyReload();
    if (crew && keys.length === 1 && tokenFormat.test(keys[0])) {
      candidate = keys[0];
    } else if (crew && !keys.length) {
      // A newly opened tab may inherit a copy of its opener's sessionStorage.
      // Only a reload or history restoration can recover a scrubbed crew link.
      const nav = window.performance?.getEntriesByType?.('navigation')?.[0]?.type;
      if (nav === 'reload' || nav === 'back_forward' || resumed) {
        candidate = stored(tokenSlot) || (oldIndexScope && stored(oldIndexScope + ':crew-key'));
      }
    }
    token = tokenFormat.test(candidate) ? candidate : '';
    remember(tokenSlot, token);
    if (oldIndexScope) remember(oldIndexScope + ':crew-key', '');
    authGeneration++;
    editor = false;
    connecting = null;
    authError = crew && !token ? '请重新打开制片方提供的完整剧组链接。' : '';
    return true;
  }
  applyLink(true);

  function snapshot() {
    return {
      ready: done !== null, done: new Set(done || []), saving: new Set(pending.keys()),
      syncing: Boolean(reading), connecting: Boolean(connecting), editor, crew, offlineFile,
      canReconnect: Boolean(crew && token && origin), stale, authError, readError, writeError,
      error: authError || writeError || readError
    };
  }
  function emit() {
    for (const f of listeners) {
      try { f(snapshot()); } catch (e) { window.reportError?.(e); }
    }
  }
  function subscribe(listener) {
    listeners.add(listener);
    listener(snapshot());
    return () => listeners.delete(listener);
  }
  function assetIds() {
    if (!known) {
      const assets = window.DRAMA?.assets;
      if (!Array.isArray(assets) || !assets.length) throw new Error('资产清单尚未加载。');
      known = new Set(assets.map(a => a.id));
    }
    return known;
  }
  function checkedIds(items) {
    if (!Array.isArray(items) || !items.every(id => typeof id === 'string' && assetIds().has(id))) {
      throw new Error('进度服务返回了无效的资产清单。');
    }
    return new Set(items);
  }
  function retain() {
    if (done !== null) remember(cacheSlot, JSON.stringify([...done]));
  }
  function expired() {
    authGeneration++;
    token = '';
    remember(tokenSlot, '');
    editor = false;
    authError = '剧组链接已失效，请使用制片方新发的完整链接。';
    emit();
  }
  async function request(path, options = {}) {
    if (offlineFile) throw new Error('离线文件仅支持浏览资料，请在在线站点查看共享进度。');
    if (!origin) throw new Error('共享进度服务尚未配置。');
    const headers = {Accept: 'application/json'};
    const opts = {method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store',
      redirect: 'error', referrerPolicy: 'no-referrer', headers};
    if (options.bearer) headers.Authorization = 'Bearer ' + options.bearer;
    if (options.body) {
      opts.method = 'PUT';
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(options.body);
    }
    const abort = new AbortController();
    const deadline = setTimeout(() => abort.abort(), 12000);
    try {
      const response = await fetch(origin + path, {...opts, signal: abort.signal});
      if (!response.ok) {
        const message = response.status === 401 || response.status === 403 ? '剧组编辑权限未获确认。'
          : response.status === 429 ? '请求较多，请稍后重试。'
          : '进度服务暂不可用（' + response.status + '）。';
        throw Object.assign(new Error(message), {status: response.status});
      }
      try { return await response.json(); }
      catch { throw Object.assign(new Error('进度服务的回执不完整。'), {invalidResponse:true}); }
    } catch (e) {
      if (e.status || e.invalidResponse) throw e;
      throw new Error(options.body ? '未收到保存回执，请刷新核对该项。' : '暂时无法连接进度服务。');
    } finally { clearTimeout(deadline); }
  }
  function reconnect() {
    if (connecting) return connecting;
    if (!crew || !token || !origin || offlineFile) {
      return Promise.reject(new Error(authError || '请使用完整的剧组链接进入在线站点。'));
    }
    const gen = authGeneration, credential = token;
    connecting = Promise.resolve().then(async () => {
      const result = await request('/session', {bearer: credential});
      if (gen !== authGeneration) return;
      if (result?.editor !== true) throw Object.assign(new Error('剧组链接无效。'), {status:403});
      editor = true;
      authError = '';
    }).catch(e => {
      if (gen === authGeneration) {
        editor = false;
        if (e.status === 401 || e.status === 403) expired();
        else authError = e.message;
      }
      throw e;
    }).finally(() => {
      if (gen === authGeneration || !token) connecting = null;
      emit();
    });
    emit();
    return connecting;
  }
  function schedule() {
    clearTimeout(timer);
    if (!started || offlineFile || !origin || document.hidden || reading) return;
    timer = setTimeout(() => refresh().catch(() => {}), Math.max(0, lastRead + 30000 - Date.now()));
  }
  function refresh() {
    if (reading) return reading;
    const at = revision;
    lastRead = Date.now();
    reading = Promise.resolve().then(async () => {
      const result = await request('/progress');
      const next = checkedIds(result?.done);
      if (at === revision) {
        done = next;
        retain();
        stale = false;
        readError = '';
        writeError = '';
      }
    }).catch(e => {
      readError = e.message;
      stale = done !== null;
      throw e;
    }).finally(() => {
      reading = null;
      emit();
      schedule();
    });
    emit();
    return reading;
  }
  function start() {
    if (started) return;
    started = true;
    const saved = stored(cacheSlot) || (oldIndexScope && stored(oldIndexScope + ':last-progress'));
    if (saved && !offlineFile) {
      try { done = checkedIds(JSON.parse(saved)); stale = true; retain(); }
      catch { remember(cacheSlot, ''); }
      if (oldIndexScope) remember(oldIndexScope + ':last-progress', '');
    }
    if (crew && token && origin) reconnect().catch(() => {});
    refresh().catch(() => {});
  }
  function set(id, desired) {
    if (!crew || !editor || !token || !done || stale || !assetIds().has(id) || typeof desired !== 'boolean') {
      return Promise.reject(new Error('当前入口无法修改这项进度。'));
    }
    if (pending.has(id)) return pending.get(id).desired === desired ? pending.get(id).promise
      : Promise.reject(new Error('此项正在保存。'));
    const gen = authGeneration, credential = token;
    const promise = Promise.resolve().then(async () => {
      if (gen !== authGeneration) throw new Error('剧组入口已切换，请刷新核对。');
      const result = await request('/progress/' + encodeURIComponent(id), {bearer:credential,body:{done:desired}});
      if (result?.id !== id || result.done !== desired) throw new Error('保存回执与请求不一致，请刷新核对。');
      if (gen !== authGeneration) return;
      revision++;
      if (desired) done.add(id); else done.delete(id);
      retain();
      writeError = '';
    }).catch(e => {
      if (gen === authGeneration) {
        if (e.status === 401 || e.status === 403) expired();
        else writeError = e.message;
      }
      throw e;
    }).finally(() => { pending.delete(id); emit(); });
    pending.set(id, {desired,promise});
    emit();
    return promise;
  }
  function wake() {
    if (started && !offlineFile && origin && !document.hidden && Date.now() - lastRead > 3000) refresh().catch(() => {});
    else schedule();
  }
  function entered() {
    if (applyLink(false)) {
      emit();
      if (started && crew && token && origin) reconnect().catch(() => {});
    }
  }
  window.addEventListener('hashchange', entered);
  window.addEventListener('popstate', entered);
  window.addEventListener('focus', wake);
  window.addEventListener('online', wake);
  document.addEventListener('visibilitychange', wake);
  window.AssetProgress = Object.freeze({snapshot, subscribe, refresh, reconnect, set, start});
})();
