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

  function closeLogin() {
    attempt++;
    window.AssetProgress.cancelLogin();
    password.value = '';
    password.readOnly = false;
    password.removeAttribute('aria-invalid');
    error.textContent = '';
    submit.disabled = false;
    submit.textContent = '解锁编辑';
    dialog.close();
    (window.AssetProgress.snapshot().editor ? logout : login).focus();
  }
  login.addEventListener('click', () => {
    dialog.showModal();
    password.focus();
  });
  byId('progress-login-cancel').addEventListener('click', closeLogin);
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
      closeLogin();
      announce('已解锁本剧编辑');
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
        submit.textContent = '解锁编辑';
      }
    }
  });
  logout.addEventListener('click', () => {
    window.AssetProgress.logout();
    announce('已退出编辑');
    login.focus();
  });
  window.ProgressEditor = Object.freeze({toggle, reconnect});
})();
