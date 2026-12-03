'use strict';
(() => {
  const owner = 'gongjuren-DC';
  const name = 'hongguo-drama-reader';
  const repository = '/repos/' + owner + '/' + name;
  const branch = 'asset-progress';
  const path = 'progress.md';
  const contents = repository + '/contents/' + path;
  const rawUrl = 'https://raw.githubusercontent.com/' + owner + '/' + name + '/' + branch + '/' + path;
  const editUrl = 'https://github.com/' + owner + '/' + name + '/edit/' + branch + '/' + path;
  const minute = 60000;
  const limits = new Map();
  const publicCalls = [];
  const listeners = new Set();
  const pending = new Map();
  const confirmed = new Map();
  let assets;
  let documentState = null;
  let editor = null;
  let generation = 0;
  let revision = 0;
  let readInFlight = null;
  let readingHead = false;
  let queuedHeadRead = null;
  let writeTail = Promise.resolve();
  let lastRead = 0;
  let timer;
  let authError = '';
  let readError = '';
  let writeError = '';

  function catalog() {
    if (!assets) {
      if (!Array.isArray(window.DRAMA?.assets) || !window.DRAMA.assets.length) throw new Error('请等待资产清单载入后刷新。');
      assets = new Map(window.DRAMA.assets.map(asset => [String(asset.id), String(asset.name)]));
    }
    return assets;
  }

  function malformed(message) {
    return Object.assign(new Error('进度文件格式异常，' + message), {malformed: true});
  }

  function parse(text) {
    const ids = catalog(), lines = new Map(), done = new Set();
    const rows = /([^\r\n]*)(\r\n|\n|\r|$)/g;
    let number = 0;
    for (const match of text.matchAll(rows)) {
      const line = match[1], start = match.index;
      number++;
      // The UTF-8 BOM, original line endings and every character except the check mark are preserved.
      const bom = start === 0 && line.charCodeAt(0) === 0xfeff ? 1 : 0;
      const m = /^- \[([ xX])\] ([A-Za-z0-9_-]+) (.+)$/.exec(line.slice(bom));
      if (!m) {
        const malformedRow = /^-\s+\[[^\]]*\]\s+([A-Za-z0-9_-]+)(?:\s|$)/.exec(line.slice(bom));
        if (malformedRow && ids.has(malformedRow[1])) throw malformed('资产 ' + malformedRow[1] + ' 的勾选行无效。');
        continue;
      }
      if (!ids.has(m[2])) continue;
      if (lines.has(m[2])) throw malformed('资产 ' + m[2] + ' 的勾选行重复。');
      lines.set(m[2], {index: start + bom + 3, line: line.slice(bom), number});
      if (m[1] !== ' ') done.add(m[2]);
    }
    for (const id of ids.keys()) {
      if (!lines.has(id)) throw malformed('缺少资产 ' + id + ' 的有效勾选行。');
    }
    return {text, lines, done};
  }

  function command(id, desired) {
    if (!catalog().has(id) || typeof desired !== 'boolean') throw new Error('资产编号或完成状态无效。');
    const line = documentState?.lines.get(id)?.line || '- [ ] ' + id + ' ' + catalog().get(id);
    return line.slice(0, 3) + (desired ? 'x' : ' ') + line.slice(4);
  }

  function lineNumber(id) { return documentState?.lines.get(id)?.number ?? null; }
  function snapshot() {
    return Object.freeze({
      ready: Boolean(documentState), done: new Set(documentState?.done),
      saving: new Set(pending.keys()), syncing: Boolean(readInFlight),
      error: authError || writeError || readError, editor: Boolean(editor)
    });
  }
  function emit() {
    for (const listener of listeners) {
      try { listener(snapshot()); } catch (error) { window.reportError?.(error); }
    }
  }
  function subscribe(listener) {
    listeners.add(listener);
    listener(snapshot());
    return () => listeners.delete(listener);
  }

  function limitUntil(token) {
    let until = limits.get(token ? 'member' : 'public') || 0;
    if (!token) {
      while (publicCalls.length && publicCalls[0] <= Date.now() - 60 * minute) publicCalls.shift();
      if (publicCalls.length >= 55) until = Math.max(until, publicCalls[0] + 60 * minute + 1000);
    }
    return until;
  }

  function timeout(ms) {
    return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(ms) : undefined;
  }

  function retryAfter(response) {
    const retry = response.headers.get('Retry-After');
    const until = /^\d+$/.test(retry || '') ? Date.now() + Number(retry) * 1000 : Date.parse(retry || '');
    if (until > Date.now()) return until + 1000;
    const reset = Number(response.headers.get('X-RateLimit-Reset')) * 1000;
    return reset > Date.now() ? reset + 1000 : Date.now() + 2 * minute;
  }

  async function api(route, token, body) {
    if (route !== '/user' && route !== repository && !route.startsWith(repository + '/')) {
      throw new Error('GitHub 接口地址无效。');
    }
    if (limitUntil(token) > Date.now()) throw new Error('GitHub 接口请求受限，请稍后刷新。');
    if (!token) publicCalls.push(Date.now());
    const headers = {Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28'};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetch('https://api.github.com' + route, {
        method: body ? 'PUT' : 'GET', headers, credentials: 'omit', cache: 'no-store',
        redirect: 'error', referrerPolicy: 'no-referrer', signal: timeout(30000),
        body: body ? JSON.stringify(body) : undefined
      });
    } catch {
      throw new Error(body ? '未收到 GitHub 写入结果，请刷新后核对该资产。' : '未能连接 GitHub，请稍后刷新。');
    }
    const remaining = response.headers.get('X-RateLimit-Remaining');
    let data;
    try { data = await response.json(); } catch { /* Error bodies can be empty. */ }
    const limited = response.status === 429 || (response.status === 403 &&
      (response.headers.has('Retry-After') || /rate limit|abuse detection/i.test(String(data?.message || ''))));
    if (limited || (remaining !== null && Number(remaining) === 0)) {
      limits.set(token ? 'member' : 'public', retryAfter(response));
    }
    if (!response.ok) {
      const messages = {
        401: 'GitHub 凭据无效或已过期。', 403: 'GitHub 拒绝访问，请核对目标仓库的 Contents 读写权限。',
        404: 'GitHub 未找到进度文件或仓库资源，请核对访问权限。',
        409: '进度文件已有新版本。', 422: 'GitHub 未接受本次进度更新。'
      };
      const message = limited ? 'GitHub 接口请求受限，请稍后刷新。' : messages[response.status];
      throw Object.assign(new Error(message || 'GitHub 请求失败（' + response.status + '）。'), {status: response.status});
    }
    if (!data) throw new Error('GitHub 返回的数据不完整。');
    return data;
  }

  function decode(bytes) {
    try { return new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes); }
    catch { throw malformed('文件编码必须是 UTF-8。'); }
  }

  function encode(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
  }

  async function readContents(token) {
    const file = await api(contents + '?ref=' + branch, token);
    if (file.path !== path || file.type !== 'file' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(file.sha || '') ||
        file.encoding !== 'base64' || typeof file.content !== 'string') throw malformed('GitHub 未返回完整 Markdown 文件。');
    let bytes;
    try { bytes = Uint8Array.from(atob(file.content.replace(/\s/g, '')), c => c.charCodeAt(0)); }
    catch { throw malformed('GitHub 文件内容编码无效。'); }
    return {...parse(decode(bytes)), sha: file.sha};
  }

  async function readPublic() {
    // Public raw requests never receive authentication headers or browser credentials.
    const url = rawUrl + '?v=' + Math.floor(Date.now() / 10000);
    let response;
    try {
      response = await fetch(url, {method: 'GET', credentials: 'omit', cache: 'no-store',
        redirect: 'error', referrerPolicy: 'no-referrer', signal: timeout(12000)});
      if (!response.ok) throw new Error('raw unavailable');
      return parse(decode(await response.arrayBuffer()));
    } catch (error) {
      if (error.malformed) throw error;
      throw new Error('公开进度文件暂时无法读取。');
    }
  }

  function accept(file, authoritative) {
    if (authoritative) {
      for (const id of confirmed.keys()) confirmed.set(id, file.done.has(id));
      if (documentState) {
        for (const id of catalog().keys()) {
          if (file.done.has(id) !== documentState.done.has(id)) confirmed.set(id, file.done.has(id));
        }
      }
    }
    documentState = file;
  }

  async function sync(fresh) {
    catalog();
    const start = revision, session = editor;
    let file, authoritative = Boolean(session);
    if (session) {
      file = await readContents(session.token);
    } else {
      if (fresh) {
        try { file = await readContents(); authoritative = true; }
        catch (error) {
          if (error.malformed) throw error;
          file = await readPublic();
        }
      } else {
        try { file = await readPublic(); }
        catch (error) {
          if (error.malformed) throw error;
          file = await readContents();
          authoritative = true;
        }
      }
      const mismatch = !authoritative && [...confirmed].some(([id, desired]) => file.done.has(id) !== desired);
      if (mismatch && revision === start) {
        // Raw branch URLs can temporarily serve an older blob. The branch Contents endpoint
        // also distinguishes a stale CDN response from a genuine later edit or reversal.
        if (fresh) throw new Error('公开文件与最近确认的进度有差异，稍后请重新核对。');
        try { file = await readContents(editor?.token); authoritative = true; }
        catch (error) {
          if (error.malformed) throw error;
          throw new Error('公开文件与最近确认的进度有差异，暂时保留已确认状态，稍后将重新核对。');
        }
      }
    }
    if (start !== revision) return;
    if (session !== editor) return sync(fresh);
    accept(file, authoritative);
  }

  function refresh(options) {
    const fresh = options?.fresh === true;
    if (readInFlight) {
      if (!fresh || readingHead) return readInFlight;
      if (!queuedHeadRead) {
        queuedHeadRead = readInFlight.catch(() => {}).then(() => {
          queuedHeadRead = null;
          return refresh({fresh: true});
        });
      }
      return queuedHeadRead;
    }
    lastRead = Date.now();
    readingHead = fresh || Boolean(editor);
    readInFlight = Promise.resolve().then(() => sync(fresh)).then(() => {
      readError = '';
      return true;
    }).catch(error => {
      readError = error.message;
      throw error;
    }).finally(() => {
      readInFlight = null;
      readingHead = false;
      emit();
      schedule();
    });
    emit();
    return readInFlight;
  }

  function schedule() {
    clearTimeout(timer);
    if (!lastRead || document.hidden || readInFlight) return;
    const due = Math.max(lastRead + 2 * minute, editor ? limitUntil(editor.token) : 0);
    timer = setTimeout(() => { refresh().catch(() => {}); }, Math.max(0, due - Date.now()));
  }

  async function setToken(raw) {
    const attempt = ++generation;
    editor = null;
    authError = '';
    emit();
    const token = String(raw || '').trim();
    try {
      if (!token || /[\x00-\x20\x7f]/.test(token)) throw new Error('请输入 GitHub 访问令牌。');
      const user = await api('/user', token);
      if (attempt !== generation) throw new Error('授权已取消。');
      if (user?.type !== 'User' || !/^[\w-]+$/.test(user.login || '')) throw new Error('GitHub 用户身份验证失败。');
      const repo = await api(repository, token);
      if (String(repo.full_name || '').toLowerCase() !== (owner + '/' + name).toLowerCase()) throw new Error('GitHub 仓库身份验证失败。');
      const permission = repo.permissions || {};
      let allowed = user.login.toLowerCase() === owner.toLowerCase() ||
        permission.admin === true || permission.maintain === true || permission.push === true;
      if (!allowed) {
        if (attempt !== generation) throw new Error('授权已取消。');
        const access = await api(repository + '/collaborators/' + encodeURIComponent(user.login) + '/permission', token);
        allowed = ['write', 'maintain', 'admin'].includes(access.permission) || ['write', 'maintain', 'admin'].includes(access.role_name);
      }
      if (!allowed) throw new Error('该账户没有目标仓库的写入权限。');
      if (attempt !== generation) throw new Error('授权已取消。');
      editor = {token};
      emit();
      schedule();
      return true;
    } catch (error) {
      if (attempt === generation) { authError = error.message; emit(); schedule(); }
      throw error;
    }
  }

  function clearToken() {
    generation++;
    editor = null;
    authError = '';
    writeError = '';
    emit();
    schedule();
  }

  function authorize(attempt) {
    if (!editor || attempt !== generation) throw new Error('请先授权具有目标仓库 Contents 读写权限的 GitHub 账户。');
    return editor.token;
  }

  async function write(id, desired, attempt) {
    for (let tries = 0; tries < 4; tries++) {
      const prior = await readContents(authorize(attempt));
      authorize(attempt);
      const checked = prior.done.has(id);
      let next = prior;
      if (checked !== desired) {
        const marker = prior.lines.get(id).index;
        const text = prior.text.slice(0, marker) + (desired ? 'x' : ' ') + prior.text.slice(marker + 1);
        try {
          const result = await api(contents, authorize(attempt), {
            message: '更新 ' + id + ' 制作进度', content: encode(text), branch, sha: prior.sha
          });
          if (result.content?.path !== path || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(result.content?.sha || '')) {
            throw new Error('GitHub 写入回执不完整，请刷新核对。');
          }
        } catch (error) {
          if (error.status === 409 || error.status === 422) {
            if (tries < 3) continue;
            throw new Error('文件持续变动或 GitHub 拒绝更新，连续四次未能保存，请刷新后重试。');
          }
          throw error;
        }
        next = parse(text);
      }
      revision++;
      accept(next, true);
      confirmed.set(id, desired);
      writeError = '';
      readError = '';
      return true;
    }
  }

  function set(id, desired) {
    try { command(id, desired); }
    catch (error) { return Promise.reject(error); }
    const previous = pending.get(id);
    if (previous?.desired === desired && previous.attempt === generation) return previous.promise;
    const attempt = generation;
    // Different assets remain independently clickable. Local writes share a single file and
    // serialize here; concurrent writes from other browsers are handled by GitHub blob SHA.
    const promise = writeTail.then(() => write(id, desired, attempt)).catch(error => {
      writeError = error.message;
      throw error;
    }).finally(() => {
      if (pending.get(id)?.promise === promise) pending.delete(id);
      emit();
    });
    writeTail = promise.catch(() => {});
    pending.set(id, {promise, desired, attempt});
    emit();
    return promise;
  }

  window.AssetProgress = Object.freeze({subscribe, refresh, setToken, clearToken, set, command, lineNumber,
    editUrl, snapshot, getSnapshot: snapshot});
  document.addEventListener('visibilitychange', schedule);
  window.addEventListener('focus', schedule);
})();
