(function (root) {
  'use strict';

  function mount(document, window, onActivate) {
    const tabs = Array.from(document.querySelectorAll('.tab'));
    const panels = Array.from(document.querySelectorAll('.panel'));
    function activate(panel) {
      if (!panels.includes(panel)) return false;
      const selected = tabs.find(tab => 'panel-' + tab.dataset.tab === panel.id);
      if (!selected) return false;
      for (const tab of tabs) {
        const active = tab === selected;
        tab.classList.toggle('active', active);
        tab.ariaSelected = String(active);
        tab.tabIndex = active ? 0 : -1;
      }
      for (const candidate of panels) {
        const active = candidate === panel;
        candidate.classList.toggle('active', active);
        candidate.hidden = !active;
      }
      onActivate?.(panel);
      return true;
    }
    function followHash() {
      let id;
      try { id = decodeURIComponent(window.location.hash.slice(1)); }
      catch { return; }
      const target = document.getElementById(id);
      const panel = target?.closest('.panel');
      reveal(target);
      if (activate(panel)) target.scrollIntoView({ block: 'start' });
    }
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => activate(document.getElementById('panel-' + tab.dataset.tab)));
      tab.addEventListener('keydown', event => {
        let next;
        switch (event.key) {
          case 'ArrowRight': next = (index + 1) % tabs.length; break;
          case 'ArrowLeft': next = (index + tabs.length - 1) % tabs.length; break;
          case 'Home': next = 0; break;
          case 'End': next = tabs.length - 1; break;
          default: return;
        }
        event.preventDefault();
        const target = tabs[next];
        if (activate(document.getElementById('panel-' + target.dataset.tab))) target.focus();
      });
    });
    window.addEventListener('hashchange', followHash);
    followHash();
  }

  function reveal(target) {
    for (let node = target; node; node = node.parentElement)
      if (node.tagName === 'DETAILS') node.open = true;
  }

  const api = { mount, reveal };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Web4Tabs = api;
})(globalThis);
