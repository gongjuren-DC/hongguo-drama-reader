'use strict';
(() => {
  const toast = document.createElement('div');
  toast.className = 'pe-toast';
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  document.body.append(toast);
  let hideTimer;
  function announce(message) {
    clearTimeout(hideTimer);
    toast.textContent = message;
    hideTimer = setTimeout(() => { toast.textContent = ''; }, 3000);
  }
  async function toggle(id, desired) {
    await window.AssetProgress.set(id, desired);
    const asset = window.DRAMA.assets.find(a => a.id === id);
    announce((asset?.name || id) + (desired ? '已完成' : '已标为未完成'));
  }
  async function reconnect() {
    await window.AssetProgress.reconnect();
    await window.AssetProgress.refresh();
    announce('剧组编辑已连接');
  }
  const byId = id => document.getElementById(id);
  const dialog = byId('progress-login-dialog');
  const password = byId('progress-password');
  const error = byId('progress-login-error');
  const submit = byId('progress-login-submit');
  const login = byId('progress-login');
  const logout = byId('progress-logout');
  let attempt = 0;
  let downloadPrompt = null;

  function closeLogin(accepted = false) {
    attempt++;
    window.AssetProgress.cancelLogin();
    password.value = '';
    password.readOnly = false;
    password.removeAttribute('aria-invalid');
    error.textContent = '';
    submit.disabled = false;
    dialog.close();
    if (downloadPrompt) {
      const {trigger, resolve} = downloadPrompt;
      downloadPrompt = null;
      trigger.focus({preventScroll:true});
      resolve(accepted);
    } else {
      (window.AssetProgress.snapshot().editor ? logout : login).focus();
    }
  }
  function openLogin(forDownload) {
    byId('progress-login-title').textContent = forDownload ? '验证剧组身份后下载' : '解锁本剧编辑';
    byId('progress-login-help').textContent = forDownload ? '粘贴本剧密码。验证后会继续下载所选文件。' : '粘贴制片方提供的本剧密码，即可修改资产完成状态。';
    submit.textContent = forDownload ? '验证并下载' : '解锁编辑';
    dialog.showModal();
    password.focus();
  }
  async function requestDownloadAccess(trigger) {
    const client = window.AssetProgress;
    if (!dialog.open && client.snapshot().connecting) {
      try { await client.reconnect(); } catch { /* The password prompt can start a fresh session. */ }
    }
    if (client.snapshot().editor) return true;
    if (dialog.open) return false;
    return new Promise(resolve => {
      downloadPrompt = {trigger, resolve};
      openLogin(true);
    });
  }
  login.addEventListener('click', () => openLogin(false));
  byId('progress-login-cancel').addEventListener('click', () => closeLogin());
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    closeLogin();
  });
  byId('progress-login-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const current = ++attempt;
    submit.disabled = true;
    submit.textContent = '正在验证…';
    password.readOnly = true;
    password.removeAttribute('aria-invalid');
    error.textContent = '';
    try {
      const accepted = await window.AssetProgress.login(password.value);
      if (current !== attempt || !accepted) return;
      closeLogin(true);
      announce('剧组身份已验证');
      window.AssetProgress.refresh().catch(() => {});
    } catch (e) {
      if (current !== attempt) return;
      error.textContent = e.message;
      if (e.invalidPassword) password.setAttribute('aria-invalid', 'true');
      password.focus();
      password.select();
    } finally {
      if (current === attempt) {
        password.readOnly = false;
        submit.disabled = false;
        submit.textContent = downloadPrompt ? '验证并下载' : '解锁编辑';
      }
    }
  });
  logout.addEventListener('click', () => {
    window.AssetProgress.logout();
    announce('已退出编辑');
    login.focus();
  });
  window.ProgressEditor = Object.freeze({toggle, reconnect, requestDownloadAccess});
})();
