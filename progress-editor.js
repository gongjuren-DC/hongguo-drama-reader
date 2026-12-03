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
  window.ProgressEditor = Object.freeze({toggle, reconnect});
})();
