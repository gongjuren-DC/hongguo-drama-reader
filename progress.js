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
  const passwordSlot = scope + ':password-session';
  const cacheSlot = scope + ':last-progress';
  const oldIndexScope = oldReader ? 'hongguo101:' + rootPath + 'index.html:' + origin : '';
  const listeners = new Set();
  const pending = new Map();
  const tokenFormat = /^[A-Za-z0-9_-]{43}$/;
  let done = null, known = null, token = '', crew = false, editor = false;
  let dedicatedLink = false, passwordAttempt = false;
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
    const dedicated = !offlineFile && url.searchParams.getAll('crew').length === 1 && url.searchParams.get('crew') === '1';
    if (keys.length) {
      fragment.delete('key');
      url.hash = fragment.toString();
      history.replaceState(history.state, '', url.href);
    }
    if (!initial && !keys.length && dedicatedLink === dedicated) return false;
    dedicatedLink = dedicated;
    let candidate = '';
    const resumed = initial && legacyReload();
    const nav = window.performance?.getEntriesByType?.('navigation')?.[0]?.type;
    // Historical private links can resume only on a reload or a history restoration.
    const restore = initial && (nav === 'reload' || nav === 'back_forward' || resumed);
    // A manual login follows this tab between shows. A fresh popup can inherit its opener's storage.
    const sameTab = initial && (restore || !window.opener);
    const manual = !offlineFile && !dedicated && !keys.length && sameTab && stored(passwordSlot) === '1';
    if (dedicated && keys.length === 1 && tokenFormat.test(keys[0])) {
      candidate = keys[0];
    } else if (!keys.length && (manual || (dedicated && restore))) {
      candidate = stored(tokenSlot) || (dedicated && oldIndexScope && stored(oldIndexScope + ':crew-key'));
    }
    token = tokenFormat.test(candidate) ? candidate : '';
    crew = dedicated || Boolean(manual && token);
    remember(tokenSlot, token);
    remember(passwordSlot, manual && token ? '1' : '');
    if (oldIndexScope) remember(oldIndexScope + ':crew-key', '');
    authGeneration++;
    editor = false;
    passwordAttempt = false;
    connecting = null;
    authError = crew && !token ? '请输入本剧密码，或重新打开完整的剧组链接。' : '';
    return true;
  }
  applyLink(true);

  function snapshot() {
    return {
      ready: done !== null, done: new Set(done || []), saving: new Set(pending.keys()),
      syncing: Boolean(reading), connecting: Boolean(connecting), editor, crew, offlineFile,
      canLogin: Boolean(origin && !offlineFile), canReconnect: Boolean(crew && token && origin),
      stale, authError, readError, writeError,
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
    remember(passwordSlot, '');
    editor = false;
    crew = dedicatedLink;
    authError = '编辑凭据已失效，请重新输入本剧密码。';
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
  function verify(credential, manual) {
    const gen = authGeneration;
    const task = Promise.resolve().then(async () => {
      if (gen !== authGeneration) return false;
      const result = await request('/session', {bearer: credential});
      if (gen !== authGeneration) return false;
      if (result?.editor !== true) throw Object.assign(new Error('剧组编辑权限未获确认。'), {status:403});
      if (manual) {
        crew = true;
        token = credential;
        remember(tokenSlot, token);
        remember(passwordSlot, dedicatedLink ? '' : '1');
      }
      editor = true;
      authError = '';
      return true;
    }).catch(e => {
      if (gen !== authGeneration) return false;
      const denied = e.status === 401 || e.status === 403;
      if (manual && denied) throw Object.assign(new Error('本剧密码不正确，请重新输入。'), {invalidPassword:true});
      editor = false;
      if (denied) expired();
      else authError = e.message;
      throw e;
    }).finally(() => {
      if (connecting === task) {
        connecting = null;
        passwordAttempt = false;
      }
      emit();
    });
    connecting = task;
    passwordAttempt = manual;
    emit();
    return task;
  }
  function reconnect() {
    if (connecting) return connecting;
    if (!crew || !token || !origin || offlineFile) {
      return Promise.reject(new Error(authError || '请在在线站点输入本剧密码。'));
    }
    return verify(token, false);
  }
  function login(password) {
    if (offlineFile || !origin) return Promise.reject(new Error('请在在线站点输入本剧密码。'));
    const credential = String(password || '').trim();
    if (!tokenFormat.test(credential)) {
      return Promise.reject(Object.assign(new Error('本剧密码不正确，请重新输入。'), {invalidPassword:true}));
    }
    authGeneration++;
    token = '';
    remember(tokenSlot, '');
    remember(passwordSlot, '');
    editor = false;
    crew = dedicatedLink;
    authError = '';
    return verify(credential, true);
  }
  function cancelLogin() {
    if (!passwordAttempt) return;
    authGeneration++;
    connecting = null;
    passwordAttempt = false;
    emit();
  }
  function logout() {
    authGeneration++;
    token = '';
    remember(tokenSlot, '');
    remember(passwordSlot, '');
    if (oldIndexScope) remember(oldIndexScope + ':crew-key', '');
    if (dedicatedLink) {
      const url = new URL(location.href);
      url.searchParams.delete('crew');
      history.replaceState(history.state, '', url.href);
    }
    dedicatedLink = crew = editor = passwordAttempt = false;
    connecting = null;
    authError = writeError = '';
    emit();
  }
  async function download(logicalPath) {
    if (offlineFile || !editor || !token) throw new Error('请先输入本剧密码。');
    if (!/^downloads\/(?:[^/]+\/)*[^/]+$/.test(logicalPath) || /[\\:#?%\x00-\x1f]/.test(logicalPath) ||
        logicalPath.split('/').some(part => part === '.' || part === '..')) throw new Error('下载文件名无效。');
    if (!window.crypto?.subtle) throw new Error('请用支持安全下载的浏览器打开 HTTPS 站点。');
    const credential = token, generation = authGeneration;
    function checkSession() {
      if (generation !== authGeneration || token !== credential || !editor) throw new Error('已退出或切换剧组，请重新下载。');
    }
    try {
      const result = await request('/session', {bearer:credential});
      checkSession();
      if (result?.editor !== true) throw Object.assign(new Error('剧组编辑权限未获确认。'), {status:403});
    } catch (e) {
      if (generation === authGeneration && (e.status === 401 || e.status === 403)) {
        expired();
        throw new Error('本剧密码已失效，请重新输入后下载。');
      }
      throw e;
    }
    const utf8 = new TextEncoder();
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(logicalPath)));
    const filename = Array.from(digest, n => n.toString(16).padStart(2, '0')).join('') + '.bin';
    checkSession();
    let bytes;
    try {
      const url = new URL('./files/' + filename, location.href);
      const response = await fetch(url, {mode:'same-origin', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer'});
      if (!response.ok) throw new Error();
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch { throw new Error('未能读取下载文件，请稍后重试。'); }
    checkSession();
    if (bytes.length < 48 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'DRM1') {
      throw new Error('下载文件不完整，请重试。');
    }
    const info = utf8.encode('drama-file-v1/' + project + '/' + logicalPath);
    let plain;
    try {
      const material = await crypto.subtle.importKey('raw', utf8.encode(credential), 'HKDF', false, ['deriveKey']);
      const key = await crypto.subtle.deriveKey({name:'HKDF', hash:'SHA-256', salt:bytes.subarray(4, 20), info},
        material, {name:'AES-GCM', length:256}, false, ['decrypt']);
      plain = await crypto.subtle.decrypt({name:'AES-GCM', iv:bytes.subarray(20, 32), additionalData:info, tagLength:128},
        key, bytes.subarray(32));
    } catch { throw new Error('文件校验未通过，请重新下载。'); }
    checkSession();
    const url = URL.createObjectURL(new Blob([plain], {type:'application/octet-stream'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = logicalPath.split('/').pop();
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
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
  window.addEventListener('pageshow', event => {
    if (event.persisted && token && token !== stored(tokenSlot)) logout();
  });
  window.addEventListener('focus', wake);
  window.addEventListener('online', wake);
  document.addEventListener('visibilitychange', wake);
  window.AssetProgress = Object.freeze({snapshot, subscribe, refresh, reconnect, login, cancelLogin, logout, download, set, start});
})();
