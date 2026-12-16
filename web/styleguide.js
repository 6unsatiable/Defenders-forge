'use strict';
const T = (k, d, v) => Forge.t(k, d, v);
// Live behaviour for styleguide.html: swatches and contrast measured from the real tokens, demos for the shared helpers.
(function () {
  const $ = s => document.querySelector(s);
  const F = () => window.Forge;
  function init(Forge) {
    const cs = getComputedStyle(document.documentElement);
    const tok = n => cs.getPropertyValue(n).trim();
    $('#sgMark').appendChild(Forge.brand.mark(96));

    // table of contents
    const toc = $('#sgToc');
    for (const h of document.querySelectorAll('.ui-section[id] > h2')) {
      const a = document.createElement('a'); a.className = 'ui-btn sm'; a.href = '#' + h.parentNode.id; a.textContent = h.textContent;
      a.addEventListener('click', e => { e.preventDefault(); h.parentNode.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); history.replaceState(null, '', '#' + h.parentNode.id); });
      toc.appendChild(a);
    }

    // swatches
    const SW = [['--bg', T('styleguide.rt.page', 'Page')], ['--panel', T('styleguide.rt.panel', 'Panel')], ['--panel2', T('styleguide.rt.raised', 'Raised')], ['--panel3', T('styleguide.rt.hover', 'Hover')], ['--line', T('styleguide.rt.line', 'Line')], ['--text', T('play.rt.text', 'Text')], ['--dim', T('styleguide.rt.dim_text', 'Dim text')], ['--faint', T('styleguide.rt.faint_text', 'Faint text')],
      ['--gold', T('styleguide.rt.gold_accent', 'Gold (accent)')], ['--gold2', T('styleguide.rt.gold_deep', 'Gold deep')], ['--gold-hi', T('styleguide.rt.gold_light', 'Gold light')], ['--blue', T('styleguide.rt.crystal_blue', 'Crystal blue')], ['--green', T('styleguide.rt.success', 'Success')], ['--red', T('styleguide.danger', 'Danger')], ['--focus', T('styleguide.rt.focus_ring', 'Focus ring')], ['--gold-soft', T('styleguide.rt.gold_wash', 'Gold wash')]];
    for (const [v, label] of SW) {
      const d = document.createElement('div'); d.className = 'ui-swatch';
      const i = document.createElement('i'); i.style.background = 'var(' + v + ')';
      const s = document.createElement('span'); s.textContent = label;
      const c = document.createElement('code'); c.textContent = v + ' ' + tok(v);
      s.appendChild(c); d.append(i, s); $('#sgSwatches').appendChild(d);
    }
    // contrast
    function lum(hex) {
      const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex); if (!m) return null;
      let h = m[1]; if (h.length === 3) h = h.replace(/./g, '$&$&');
      const c = [0, 2, 4].map(i => parseInt(h.substr(i, 2), 16) / 255).map(x => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    }
    const PAIRS = [['--text', '--bg'], ['--text', '--panel'], ['--dim', '--bg'], ['--dim', '--panel'], ['--dim', '--panel2'], ['--faint', '--bg'], ['--faint', '--panel'], ['--gold', '--panel'], ['--gold', '--gold-soft'], ['--ink', '--gold2'], ['--ink', '--gold-hi'], ['--green', '--panel'], ['--red', '--panel'], ['--blue', '--panel'], ['--focus', '--bg']];
    const tb = $('#sgContrast tbody');
    for (const [fg, bg] of PAIRS) {
      const a = lum(tok(fg)), b = lum(tok(bg)); if (a == null || b == null) continue;
      const r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const tr = document.createElement('tr');
      const cell = t => { const td = document.createElement('td'); if (t instanceof Node) td.appendChild(t); else td.textContent = t; return td; };
      const sample = document.createElement('span'); sample.textContent = fg + ' on ' + bg; sample.style.cssText = 'color:var(' + fg + ');background:var(' + bg + ');padding:2px 8px;border-radius:5px';
      const ok = r >= 4.5, large = r >= 3;
      const badge = document.createElement('span'); badge.className = 'ui-badge ' + (ok ? 'ok' : large ? 'warn' : 'bad'); badge.textContent = ok ? T('styleguide.rt.aa_pass', 'AA pass') : large ? T('styleguide.rt.large_text_only', 'Large text only') : T('styleguide.rt.fail', 'Fail');
      const num = cell(r.toFixed(2) + ' : 1'); num.className = 'num';
      tr.append(cell(sample), cell(tok(bg)), num, cell(badge)); tb.appendChild(tr);
    }
    // spacing
    for (let i = 1; i <= 8; i++) {
      const w = tok('--s-' + i), d = document.createElement('div'); d.style.cssText = 'text-align:center;font-size:11px;color:var(--dim)';
      d.innerHTML = '<div style="width:' + w + ';height:' + w + ';background:var(--gold2);border-radius:3px;margin:0 auto 4px"></div>';
      d.appendChild(document.createTextNode('s-' + i + ' ' + w)); $('#sgSpace').appendChild(d);
    }

    // tabs, range output, segment
    Forge.tabs($('#sgTabs'));
    $('#sgRange').addEventListener('input', e => { $('#sgRangeOut').textContent = e.target.value; });
    for (const seg of document.querySelectorAll('.ui-segment')) seg.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      for (const x of seg.children) x.setAttribute('aria-pressed', String(x === b));
    });
    const card = $('#sgCard');
    const press = () => Forge.toast(T('styleguide.rt.card_pressed', 'Card pressed'), 'info');
    card.addEventListener('click', press); card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); press(); } });

    // loading and empty
    $('#sgSk1').appendChild(Forge.skeleton.lines(4));
    $('#sgSk2').appendChild(Forge.skeleton.list(3));
    $('#sgEmpty1').appendChild(Forge.empty({ icon: 'shield', title: T('styleguide.rt.no_builds_yet', 'No builds yet'), text: T('styleguide.rt.save_a_hero_build', 'Save a hero build and it will be listed here, ready to share or compare.'), actions: [{ label: T('styleguide.rt.open_builds', 'Open Builds'), href: '/builds.html', primary: true }] }));
    $('#sgEmpty2').appendChild(Forge.empty({ icon: 'plug', title: T('ui.game_not_running', 'Game not running'), text: T('styleguide.rt.start_dungeon_defenders_with', 'Start Dungeon Defenders with mods to see live numbers on this page.'), actions: [{ label: T('styleguide.rt.how_to_start_the', 'How to start the game'), onClick: () => Forge.toast(T('styleguide.rt.see_docs_getting_started', 'See Docs, Getting started.'), 'info') }], compact: true }));

    // feedback
    const out = t => { $('#sgOut').textContent = t; };
    $('#sgBusy').addEventListener('click', e => Forge.busy(e.currentTarget, () => new Promise(r => setTimeout(r, 2000)), T('ui.working', 'Working')));
    $('#sgT1').onclick = () => Forge.toast(T('styleguide.rt.saved_a_backup_of', 'Saved. A backup of the old file was kept.'), 'ok');
    $('#sgT2').onclick = () => Forge.toast(T('styleguide.rt.the_item_list_has', 'The item list has 1101 entries.'), { type: 'info', title: T('mods.rt.loaded', 'Loaded') });
    $('#sgT3').onclick = () => Forge.toast(T('styleguide.rt.close_dungeon_defenders_first', 'Close Dungeon Defenders first, or it will overwrite your changes.'), 'warn');
    $('#sgT4').onclick = () => Forge.toast(T('styleguide.rt.could_not_read_the', 'Could not read the save file. It is in use by another program.'), 'bad');
    $('#sgT5').onclick = () => Forge.toast(T('styleguide.rt.item_removed_from_your', 'Item removed from your build.'), { type: 'info', action: { label: T('settings.rt.undo', 'Undo'), onClick: () => Forge.toast(T('styleguide.rt.restored', 'Restored'), 'ok') } });
    $('#sgD1').onclick = async () => out('confirm: ' + await Forge.confirm({ title: T('styleguide.rt.apply_to_game', 'Apply to game?'), message: T('styleguide.rt.this_writes_the_changed', 'This writes the changed items into the game package. A copy of the original is kept so you can restore it.'), confirmLabel: T('dashboard.rt.apply', 'Apply') }));
    $('#sgD2').onclick = async () => out('danger confirm: ' + await Forge.confirm({ title: T('missions.rt.restore_title', 'Restore the original game?'), message: T('styleguide.rt.all_your_item_edits', 'All your item edits will be removed from the game package.'), confirmLabel: T('missions.rt.restore_label', 'Restore original'), danger: true }));
    $('#sgD3').onclick = async () => out('prompt: ' + JSON.stringify(await Forge.prompt({ title: T('styleguide.rt.name_this_build', 'Name this build'), label: T('styleguide.build_name', 'Build name'), placeholder: T('styleguide.rt.example_build_name', 'e.g. Fire Squire'), maxLength: 40 })));
    $('#sgD4').onclick = async () => { await Forge.alert({ title: T('save.rt.nothing_undo', 'Nothing to undo'), message: T('styleguide.rt.no_save_write_has', 'No save write has been made in this session.') }); out('alert closed'); };
    $('#sgD5').onclick = () => {
      const body = document.createElement('div');
      const p = document.createElement('p'); p.textContent = T('styleguide.rt.dialogs_trap_focus_close', 'Dialogs trap focus, close with Esc or a click outside, and give focus back to the button that opened them.'); body.appendChild(p);
      Forge.modal({ title: T('styleguide.custom_dialog', 'Custom dialog'), body, actions: [{ label: T('save.close', 'Close'), primary: true, value: true }] });
    };
    $('#sgHelp').onclick = () => Forge.help.open();
    $('#sgPalette').onclick = () => Forge.palette.open();
    Forge.registerShortcut({ keys: ['Enter'], label: T('styleguide.rt.press_the_interactive_card', 'Press the interactive card on this page'), group: T('nav.styleguide.t', 'Style guide') });
    Forge.registerCommand({ id: 'sg-toast', title: T('styleguide.rt.show_a_test_toast', 'Show a test toast'), group: T('ui.g.page', 'This page'), run: () => Forge.toast(T('styleguide.rt.hello_from_the_palette', 'Hello from the palette'), 'ok') });
  }
  if (window.Forge && window.Forge.ui) init(window.Forge); else window.Forge.ready(init);
})();
