(function () {
  'use strict';

  /* ------------------------------------------------------------------------
     Galería de capturas: pestañas accesibles (clic + flechas del teclado)
     ------------------------------------------------------------------------ */
  var tabLists = document.querySelectorAll('[role="tablist"]');

  tabLists.forEach(function (tabList) {
    var tabs = Array.prototype.slice.call(tabList.querySelectorAll('[role="tab"]'));
    if (tabs.length === 0) {
      return;
    }

    function panelOf(tab) {
      var id = tab.getAttribute('aria-controls');
      return id ? document.getElementById(id) : null;
    }

    function activate(tab, moveFocus) {
      tabs.forEach(function (item) {
        var isSelected = item === tab;
        item.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        item.tabIndex = isSelected ? 0 : -1;
        var panel = panelOf(item);
        if (panel) {
          panel.hidden = !isSelected;
        }
      });
      if (moveFocus) {
        tab.focus();
      }
    }

    tabs.forEach(function (tab, index) {
      tab.addEventListener('click', function () {
        activate(tab, false);
      });

      tab.addEventListener('keydown', function (event) {
        var next = null;
        var key = event.key;

        if (key === 'ArrowRight' || key === 'ArrowDown') {
          next = tabs[(index + 1) % tabs.length];
        } else if (key === 'ArrowLeft' || key === 'ArrowUp') {
          next = tabs[(index - 1 + tabs.length) % tabs.length];
        } else if (key === 'Home') {
          next = tabs[0];
        } else if (key === 'End') {
          next = tabs[tabs.length - 1];
        }

        if (next) {
          event.preventDefault();
          activate(next, true);
        }
      });
    });
  });

  /* ------------------------------------------------------------------------
     Botones "Copiar" de los bloques de código
     ------------------------------------------------------------------------ */
  function copyText(text) {
    // Primero se intenta la copia síncrona: conserva la activación del clic del
    // usuario y funciona también fuera de contextos seguros (file://, http).
    if (legacyCopy(text)) {
      return Promise.resolve(true);
    }

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        return navigator.clipboard.writeText(text).then(
          function () { return true; },
          function () { return false; }
        );
      } catch (error) {
        return Promise.resolve(false);
      }
    }

    return Promise.resolve(false);
  }

  function legacyCopy(text) {
    var area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (error) {
      ok = false;
    }
    area.remove();
    return ok;
  }

  var copyButtons = document.querySelectorAll('[data-copy]');

  copyButtons.forEach(function (button) {
    var label = button.querySelector('span');
    var originalLabel = label ? label.textContent : 'Copiar';
    var block = button.closest('.code-block');
    var code = block ? block.querySelector('pre code') : null;
    var resetTimer = null;

    function setState(text, copied) {
      if (label) {
        label.textContent = text;
      }
      button.classList.toggle('is-copied', copied);
    }

    button.addEventListener('click', function () {
      if (!code) {
        return;
      }

      var text = code.textContent.replace(/\r\n/g, '\n').replace(/\n+$/, '') + '\n';

      copyText(text).then(function (ok) {
        setState(ok ? 'Copiado' : 'No se pudo copiar', ok);
        window.clearTimeout(resetTimer);
        resetTimer = window.setTimeout(function () {
          setState(originalLabel, false);
        }, 2200);
      });
    });
  });
})();
