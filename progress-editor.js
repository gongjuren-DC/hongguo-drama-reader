(() => {
  'use strict';

  const api = () => window.AssetProgress;
  const state = () => {
    const store = api();
    return store.getSnapshot ? store.getSnapshot() : store.snapshot();
  };

  const tokenUrl = new URL('https://github.com/settings/personal-access-tokens/new');
  tokenUrl.search = new URLSearchParams({
    name: '剧本制作台 · 资产进度',
    description: '维护 hongguo-drama-reader 的 asset-progress 分支中的 progress.md',
    target_name: 'gongjuren-DC',
    contents: 'write'
  }).toString();

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function button(text, kind, action) {
    const node = element('button', 'pe-button ' + (kind || ''), text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function external(text, href) {
    const a = element('a', 'pe-link', text);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  function namedAsset(id) {
    const asset = window.DRAMA?.assets?.find(entry => entry.id === id);
    return asset ? asset.name + '（' + id + '）' : id;
  }

  const valueName = desired => desired ? '已完成' : '未完成';
  const modal = element('dialog', 'progress-editor');
  modal.id = 'progress-editor';
  modal.setAttribute('aria-labelledby', 'pe-title');
  modal.setAttribute('aria-describedby', 'pe-summary');
  const header = element('header', 'pe-header');
  const heading = element('h2', '', '编辑制作进度');
  heading.id = 'pe-title';
  heading.tabIndex = -1;
  const close = button('关闭', 'pe-close', dismiss);
  header.append(heading, close);
  const summary = element('p', 'pe-summary');
  summary.id = 'pe-summary';
  const status = element('p', 'pe-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  const error = element('p', 'pe-error');
  error.setAttribute('role','alert');
  error.setAttribute('aria-atomic','true');

  const connected = element('div', 'pe-connected');
  const identity = element('p', 'pe-hint');
  const save = button('保存进度', 'pe-primary', () => saveTarget(session));
  const disconnect = button('断开本页授权', '', () => {
    if (!session || session.busy) return;
    api().clearToken();
    password.value = '';
    note('已断开本页授权。');
    syncPanel();
  });
  connected.append(identity, save, disconnect);

  const form = element('form', 'pe-form');
  form.autocomplete = 'off';
  const authSection = element('details','pe-auth');
  const authSummary = element('summary','','启用本页直接勾选');
  const access = element('p', 'pe-hint');
  access.append('使用有此仓库写入权限的 GitHub 账号，', external('创建细粒度令牌', tokenUrl.href), '。在 Repository access 选择 Only select repositories，只选 hongguo-drama-reader。将 Contents 设为 Read and write，保留自动添加的 Metadata · Read-only。');
  const label = element('label', 'pe-label','GitHub 细粒度令牌');
  label.htmlFor = 'pe-token';
  const password = element('input', 'pe-token');
  password.id = 'pe-token';
  password.type = 'password';
  password.autocomplete = 'off';
  password.setAttribute('autocapitalize', 'none');
  password.spellcheck = false;
  password.setAttribute('aria-describedby', 'pe-token-help');
  const privacy = element('p','pe-small','令牌只在当前页面内存中使用，刷新或关闭页面后需要重新授权。');
  privacy.id = 'pe-token-help';
  const authorize = element('button', 'pe-button pe-primary','连接 GitHub');
  authorize.type = 'submit';
  form.append(access, label, password, privacy, authorize);
  authSection.append(authSummary, form);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const request = session;
    if (!request || request.busy) return;
    if (!password.value.trim()) {
      password.setAttribute('aria-invalid', 'true');
      note('请先粘贴细粒度令牌。', true);
      password.focus();
      return;
    }
    let token = password.value.trim();
    password.value = '';
    password.removeAttribute('aria-invalid');
    request.busy = 'connecting';
    syncPanel();
    note('正在验证 GitHub 授权…');
    try {
      const verification = api().setToken(token);
      token = '';
      await verification;
      if (session !== request) return;
      if (!state().editor) throw new Error('GitHub 授权未生效，请检查仓库和令牌权限。');
      request.busy = '';
      if (request.id) {
        await saveTarget(request);
      } else {
        syncPanel();
        note('本页已连接 GitHub，可以编辑资产进度。');
        disconnect.focus();
      }
    } catch (reason) {
      if (session !== request) return;
      request.busy = '';
      syncPanel();
      note(problem(reason), true);
      if (!form.hidden) password.focus();
    } finally {
      token = '';
    }
  });
  password.addEventListener('input', () => password.removeAttribute('aria-invalid'));

  const manual = element('section', 'pe-manual');
  const manualTitle = element('h3', '', '在 GitHub 修改此项');
  const manualHelp = element('p', 'pe-hint', '使用有仓库写入权限的 GitHub 账号，在共享清单中替换这一行。');
  const quick = external('复制目标行并打开 GitHub', 'https://github.com/');
  quick.className='pe-button pe-primary pe-quick';
  const steps = element('ol', 'pe-steps');
  const step1 = element('li');
  const lineHint = element('span');
  step1.append(lineHint);
  const step2 = element('li');
  const editLink = external('在 GitHub 修改此项', 'https://github.com/');
  step2.append(editLink, '，只替换对应资产的一行。完成用 [x]，撤回用 [ ]（一个半角空格）。');
  const step3 = element('li', '', '点击 Commit changes，将更改直接提交到 asset-progress 分支。回到本页，点击“检查共享进度”。');
  const command = element('input', 'pe-command');
  command.readOnly = true;
  command.type = 'text';
  command.setAttribute('aria-label', '该资产修改后的 Markdown 完整行');
  command.autocomplete = 'off';
  async function copyCommand() {
    const request = session;
    if (!request?.id) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error();
      await navigator.clipboard.writeText(command.value);
      if (session === request) {
        request.copyFailed=false;
        note('目标行已复制，在 GitHub 的 progress.md 中替换对应行后提交即可。');
      }
    } catch {
      if (session !== request) return;
      request.copyFailed=true;
      command.focus();
      command.select();
      note('已选中完整目标行，请按 Ctrl+C 或 ⌘C。手机上可使用系统的“复制”菜单。');
    }
  }
  const copyBtn = button('复制这一行', '', copyCommand);
  // Use a real user-activated link so opening the tab never waits on clipboard permission.
  quick.addEventListener('click', () => {
    if (!session) return;
    session.followed=true;
    void copyCommand();
  });
  const clipRow = element('div', 'pe-command-row');
  clipRow.append(command, copyBtn);
  step1.append(clipRow);
  steps.append(step1, step2, step3);
  manual.append(manualTitle, manualHelp, quick, steps);
  const check = button('检查共享进度', '', () => verifyShared(session));
  const footer = element('footer', 'pe-footer');
  const cancel = button('取消', '', dismiss);
  footer.append(check, cancel);
  const content = element('div','pe-content');
  content.append(summary, connected, manual, authSection);
  const feedback = element('div','pe-feedback');
  feedback.append(status, error);
  modal.append(header, content, feedback, footer);
  document.body.append(modal);

  // Keep live announcements in the active accessibility tree, including a detail dialog.
  const toast = element('div','pe-toast');
  toast.setAttribute('role','status');
  toast.setAttribute('aria-live','polite');
  toast.setAttribute('aria-atomic','true');
  document.body.append(toast);
  let toastTimer;
  function announce(text) {
    const host = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
    if (toast.parentNode !== host) host.append(toast);
    clearTimeout(toastTimer);
    toast.textContent = text;
    toastTimer = setTimeout(() => { toast.textContent = ''; }, 6500);
  }

  let session = null;
  let watching = false;
  function note(text, isError=false) {
    status.textContent = isError ? '' : text;
    error.textContent = isError ? text : '';
  }

  function problem(reason) {
    const raw = typeof reason === 'string' ? reason : reason?.message || 'GitHub 暂时没有回应，请稍后重试。';
    return String(raw).replace(/(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]+/g, '［令牌］').slice(0, 400);
  }

  function syncPanel() {
    if (!session) return;
    const snap = state();
    const authorized = Boolean(snap.editor);
    const waiting = Boolean(session.busy);
    const hasChange = Boolean(session.id);
    authSection.hidden = form.hidden = authorized;
    connected.hidden = !authorized;
    manual.hidden = !hasChange;
    identity.textContent = typeof snap.editor === 'string'
      ? '本页已连接 GitHub · ' + snap.editor : '本页已连接 GitHub。';
    save.hidden = !hasChange;
    save.disabled = waiting;
    disconnect.disabled = waiting;
    password.disabled = waiting;
    authorize.disabled = waiting;
    authorize.textContent = session.busy==='connecting' ? '正在验证…' : hasChange ? '验证并保存进度' : '连接 GitHub';
    check.disabled = waiting;
    check.textContent = session.busy==='refreshing' ? '正在检查…' : '检查共享进度';
    copyBtn.disabled = waiting;
    cancel.textContent = hasChange && session.busy!=='saving' ? '取消' : '关闭';
  }

  function begin(id, desired, opener, fail) {
    if (session?.busy) return;
    const previous = session?.opener || opener || document.activeElement;
    session = {id, desired, opener: previous, busy:'', followed:false, copyFailed:false};
    authSection.open = !id;
    password.value = '';
    password.removeAttribute('aria-invalid');
    heading.textContent = id ? '编辑资产进度' : '共享进度设置';
    summary.textContent = id ? '将「' + namedAsset(id) + '」标记为' + valueName(desired) + '。' : '连接 GitHub 后，可在本页直接更新共享制作进度。';
    if (id) {
      command.value = api().command(id,desired);
      const edit = new URL(api().editUrl);
      if (edit.origin!=='https://github.com' || !/^\/gongjuren-DC\/hongguo-drama-reader\/edit\/(?:refs\/heads\/)?asset-progress\/progress\.md$/i.test(edit.pathname)) {
        throw new Error('共享清单的编辑地址无效。');
      }
      const line = api().lineNumber(id);
      const hasLine = Number.isSafeInteger(line) && line>0;
      if (hasLine) edit.hash = 'L' + line;
      editLink.href = quick.href = edit.href;
      lineHint.textContent = (hasLine ? '在 progress.md 第 '+line+' 行' : '在 progress.md 中') + '找到资产编号 '+id+'。也可按 Ctrl+F 或 ⌘F 搜索编号。下方是修改后的整行文本。';
    } else {
      command.value = '';
    }
    if (!watching) {
      watching = true;
      api().subscribe(() => { if (session) syncPanel(); });
    }
    syncPanel();
    note(fail ? problem(fail) : '', Boolean(fail));
    if (!modal.open) modal.showModal();
    heading.focus();
  }

  function dismiss() {
    if (!session) return;
    modal.close();
    endSession();
  }
  function endSession() {
    const prior = session;
    if (!prior) return;
    session = null;
    if (prior.busy==='connecting') api().clearToken();
    password.value = '';
    password.removeAttribute('aria-invalid');
    command.value = '';
    note('');
    queueMicrotask(() => {
      if (session || modal.open) return;
      const host = [...document.querySelectorAll('dialog[open]')].at(-1) || document;
      let target = prior.opener;
      if (!target?.isConnected || target.disabled || !host.contains(target)) {
        target = prior.id ? host.querySelector('[data-completion="'+CSS.escape(prior.id)+'"] input') : null;
        if (!target || target.disabled) target = host.querySelector('#progress-settings, #close, .nav-item.active');
      }
      target?.focus({preventScroll:true});
    });
  }
  modal.addEventListener('cancel', event => {
    event.preventDefault();
    event.stopPropagation();
    dismiss();
  });
  modal.addEventListener('close', () => { if (!modal.open) endSession(); });
  modal.addEventListener('keydown', event => event.stopPropagation());

  async function saveTarget(request) {
    if (!request || session !== request || !request.id || request.busy) return;
    request.busy='saving';
    syncPanel();
    note('正在保存共享进度…');
    const done = '「'+namedAsset(request.id)+'」已标记为'+valueName(request.desired)+'。';
    try {
      if (!state().ready) {
        await api().refresh();
        if (session!==request) return;
      }
      await api().set(request.id,request.desired);
      if (session === request) dismiss();
      announce(done);
    } catch (reason) {
      if (session === request) {
        request.busy='';
        syncPanel();
        note(problem(reason),true);
        if (save.hidden || connected.hidden) {
          authSection.open=true;
          authorize.focus();
        } else {
          save.focus();
        }
      } else {
        announce('「'+namedAsset(request.id)+'」保存失败。'+problem(reason));
      }
    }
  }

  async function verifyShared(request) {
    if (!request || request.busy || session !== request) return;
    request.busy='refreshing';
    syncPanel();
    note('正在读取 GitHub 上的共享清单…');
    try {
      await api().refresh({fresh:true});
      if (session !== request) return;
      request.busy='';
      const snap = state();
      if (request.id && snap.ready && snap.done.has(request.id)===request.desired) {
        const message='已同步。「'+namedAsset(request.id)+'」当前为'+valueName(request.desired)+'。';
        dismiss();
        announce(message);
        return;
      }
      syncPanel();
      if (request.id) {
        note('共享状态仍为'+valueName(snap.done.has(request.id))+'。请确认已将修改提交到 asset-progress 分支。公开缓存可能延迟几分钟，可稍后再次检查。');
      } else {
        note('已读取最新共享进度。');
      }
    } catch (reason) {
      if (session !== request) return;
      request.busy='';
      syncPanel();
      note(problem(reason),true);
    }
  }
  editLink.addEventListener('click', () => {
    if (session) { session.followed=true; session.copyFailed=false; }
  });
  function checkOnReturn() {
    if (!session?.followed || session.busy || document.visibilityState!=='visible') return;
    session.followed=false;
    if (session.copyFailed) {
      command.focus();
      command.select();
      note('请手动复制已选中的目标行，再回到 GitHub 替换并提交。');
      return;
    }
    verifyShared(session);
  }
  document.addEventListener('visibilitychange',checkOnReturn);
  window.addEventListener('focus',checkOnReturn);

  async function toggle(id, desired, opener) {
    if (!id || typeof desired!=='boolean') return;
    const source = opener || document.activeElement;
    const snap = state();
    if (snap.saving.has(id)) return;
    if (!snap.editor || !snap.ready) {
      begin(id,desired,source);
      return;
    }
    try {
      await api().set(id,desired);
      announce('「'+namedAsset(id)+'」已标记为'+valueName(desired)+'。');
    } catch (reason) {
      if (session) {
        note('「'+namedAsset(id)+'」保存失败。'+problem(reason), true);
      } else {
        begin(id,desired,source,reason);
      }
    }
  }
  window.ProgressEditor=Object.freeze({open: opener => begin(null,false,opener), toggle});
})();
