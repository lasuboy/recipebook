// Small progressive enhancements. Every page also works without JavaScript,
// except for adding/reordering ingredient rows beyond the ones rendered by the server.
(function () {
  'use strict';

  // -- Theme (light / dark / auto) ------------------------------------------------------------
  // The initial theme is applied by an inline script in layout.ejs to avoid a flash.
  var THEME_ICONS = { light: 'bi-sun', dark: 'bi-moon-stars', auto: 'bi-circle-half' };
  var darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

  function storedTheme() {
    try {
      var value = localStorage.getItem('theme');
      return value === 'light' || value === 'dark' ? value : 'auto';
    } catch (e) {
      return 'auto';
    }
  }

  function applyTheme(pref) {
    var dark = pref === 'dark' || (pref === 'auto' && darkQuery.matches);
    document.documentElement.setAttribute('data-bs-theme', dark ? 'dark' : 'light');
    document.querySelectorAll('[data-theme-value]').forEach(function (button) {
      var active = button.getAttribute('data-theme-value') === pref;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    var icon = document.getElementById('themeIcon');
    if (icon) icon.className = 'bi ' + THEME_ICONS[pref];
  }

  document.querySelectorAll('[data-theme-value]').forEach(function (button) {
    button.addEventListener('click', function () {
      var pref = button.getAttribute('data-theme-value');
      try {
        if (pref === 'auto') localStorage.removeItem('theme');
        else localStorage.setItem('theme', pref);
      } catch (e) { /* storage unavailable: theme still changes for this page */ }
      applyTheme(pref);
    });
  });
  darkQuery.addEventListener('change', function () {
    if (storedTheme() === 'auto') applyTheme('auto');
  });
  applyTheme(storedTheme());

  // -- Confirmation before destructive actions -------------------------------------------------
  document.querySelectorAll('form[data-confirm]').forEach(function (form) {
    form.addEventListener('submit', function (event) {
      if (!window.confirm(form.getAttribute('data-confirm'))) event.preventDefault();
    });
  });

  // -- Shopping list: check items as bought without reloading the page --------------------------
  // Without JavaScript each item's form posts and the page reloads; the server answers JSON
  // to this request instead.
  function showChecked(form, checked, checkedCount) {
    var button = form.querySelector('button');
    var text = form.querySelector('[data-shopping-text]');
    form.querySelector('input[name="checked"]').value = checked ? '0' : '1';
    button.setAttribute('aria-pressed', String(checked));
    button.querySelector('.bi').className = 'bi ' + (checked ? 'bi-check-square-fill text-success' : 'bi-square');
    text.classList.toggle('text-decoration-line-through', checked);
    text.classList.toggle('opacity-50', checked);
    document.querySelectorAll('[data-checked-count]').forEach(function (el) { el.textContent = checkedCount; });
    var clear = document.querySelector('[data-shopping-clear]');
    if (clear) clear.hidden = checkedCount === 0;
  }

  document.querySelectorAll('form[data-shopping-check]').forEach(function (form) {
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var button = form.querySelector('button');
      if (button.disabled) return;
      button.disabled = true;
      fetch(form.action, {
        method: 'POST',
        body: new URLSearchParams(new FormData(form)),
        headers: { Accept: 'application/json' },
      })
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        })
        .then(function (result) {
          button.disabled = false;
          if (result.status === 'ok') return showChecked(form, result.checked, result.checkedCount);
          // The week's list changed since the page was loaded, so its checks were reset.
          var url = new URL(window.location.href);
          url.searchParams.set('msg', 'shopping.reset');
          // Only the hash differing would not reload the page.
          if (url.toString() === window.location.href) window.location.reload();
          else window.location.assign(url.toString());
        })
        .catch(function () {
          button.disabled = false;
          form.submit();
        });
    });
  });

  // -- Slow forms (recipe import): show a spinner and prevent double submits -------------------
  document.querySelectorAll('form[data-loading]').forEach(function (form) {
    form.addEventListener('submit', function () {
      var button = form.querySelector('[type="submit"]');
      var spinner = form.querySelector('[data-loading-spinner]');
      if (spinner) spinner.classList.remove('d-none');
      // Disable after the submit has started, so the button's own value is not lost.
      setTimeout(function () { if (button) button.disabled = true; }, 0);
    });
  });

  // -- Recipe form: ingredient rows ------------------------------------------------------------
  var rowsContainer = document.getElementById('ingredientRows');
  var template = document.getElementById('ingredientRowTemplate');
  var recipeForm = document.getElementById('recipeForm');

  function renumberRows() {
    rowsContainer.querySelectorAll('[data-ingredient-row]').forEach(function (row, index) {
      row.querySelectorAll('[name^="ingredients["]').forEach(function (input) {
        input.name = input.name.replace(/^ingredients\[[^\]]*\]/, 'ingredients[' + index + ']');
      });
    });
  }

  // Empty "or" fields stay hidden until the row's "or" button is clicked.
  function setupRow(row) {
    var field = row.querySelector('[data-alternatives]');
    var button = row.querySelector('[data-row-action="alternatives"]');
    if (!field || !button) return;
    button.hidden = false;
    if (!field.querySelector('input').value.trim()) field.hidden = true;
  }

  function addRow(focus) {
    var row = template.content.firstElementChild.cloneNode(true);
    setupRow(row);
    rowsContainer.appendChild(row);
    renumberRows();
    if (focus) row.querySelector('input').focus();
    return row;
  }

  if (rowsContainer && template && recipeForm) {
    rowsContainer.querySelectorAll('[data-ingredient-row]').forEach(setupRow);

    document.getElementById('addIngredient').addEventListener('click', function () {
      addRow(true);
    });

    rowsContainer.addEventListener('click', function (event) {
      var button = event.target.closest('[data-row-action]');
      if (!button) return;
      var row = button.closest('[data-ingredient-row]');
      var action = button.getAttribute('data-row-action');
      if (action === 'alternatives') {
        var field = row.querySelector('[data-alternatives]');
        field.hidden = false;
        field.querySelector('input').focus();
        return;
      }
      if (action === 'remove') {
        row.remove();
        if (!rowsContainer.querySelector('[data-ingredient-row]')) addRow(false);
      } else if (action === 'up' && row.previousElementSibling) {
        rowsContainer.insertBefore(row, row.previousElementSibling);
      } else if (action === 'down' && row.nextElementSibling) {
        rowsContainer.insertBefore(row.nextElementSibling, row);
      }
      renumberRows();
      button.focus();
    });

    // Pressing Enter in the last ingredient row adds a new row instead of submitting the form.
    rowsContainer.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' || event.target.tagName !== 'INPUT') return;
      var row = event.target.closest('[data-ingredient-row]');
      if (row && row === rowsContainer.lastElementChild) {
        event.preventDefault();
        addRow(true);
      }
    });

    recipeForm.addEventListener('submit', renumberRows);
  }

  // -- Recipe page: scale ingredient amounts to a number of portions --------------------------
  var scaleInput = document.getElementById('scalePortions');
  if (scaleInput) {
    var basePortions = Number(scaleInput.getAttribute('data-base-portions'));
    var numberFormat = new Intl.NumberFormat(document.documentElement.lang, { maximumFractionDigits: 2, useGrouping: false });
    scaleInput.addEventListener('input', function () {
      var portions = Number(scaleInput.value);
      if (!(portions > 0)) return;
      var factor = portions / basePortions;
      document.querySelectorAll('[data-quantity]').forEach(function (el) {
        el.textContent = numberFormat.format(Number(el.getAttribute('data-quantity')) * factor);
      });
    });
  }

  // -- Week planner: lock edited days and show which days leftovers cover ----------------------
  // Mirrors the server: a day covered by an earlier pick's leftovers is disabled, so it is
  // neither saved nor shuffled.
  var plannerRows = Array.prototype.slice.call(document.querySelectorAll('[data-planner-row]'));
  function updatePlannerCoverage() {
    var coveredLeft = 0;
    var coveringName = '';
    plannerRows.forEach(function (row) {
      var pick = row.querySelector('[data-pick]');
      var covered = coveredLeft > 0;
      if (covered) coveredLeft--;
      if (!pick) return;
      var leftovers = row.querySelector('[data-leftovers]');
      var keep = row.querySelector('[data-keep]');
      var label = row.querySelector('[data-covered-label]');
      [pick, leftovers, keep].forEach(function (el) { el.disabled = covered; });
      label.classList.toggle('d-none', !covered);
      if (covered) {
        label.querySelector('[data-covered-name]').textContent = coveringName ? ': ' + coveringName : '';
        return;
      }
      var days = Number(leftovers.value);
      if (pick.value && days > 0) {
        coveredLeft = days;
        coveringName = pick.options[pick.selectedIndex].text;
      }
    });
  }
  if (plannerRows.length) {
    plannerRows.forEach(function (row) {
      row.addEventListener('change', function (event) {
        var keep = row.querySelector('[data-keep]');
        if (keep && (event.target.matches('[data-pick]') || event.target.matches('[data-leftovers]'))) {
          keep.checked = true;
        }
        updatePlannerCoverage();
      });
    });
    updatePlannerCoverage();
  }

  // -- Weekly menu: "Add" buttons pre-fill the date in the shared dialog -----------------------
  var menuModal = document.getElementById('addMenuEntry');
  if (menuModal && window.bootstrap) {
    menuModal.addEventListener('show.bs.modal', function (event) {
      var date = event.relatedTarget && event.relatedTarget.getAttribute('data-menu-date');
      if (date) document.getElementById('entryDate').value = date;
    });
    menuModal.addEventListener('shown.bs.modal', function () {
      document.getElementById('entryRecipe').focus();
    });
    // Re-open the dialog when the server returned validation errors.
    if (menuModal.hasAttribute('data-show-on-load')) {
      window.bootstrap.Modal.getOrCreateInstance(menuModal).show();
    }
  }
})();
