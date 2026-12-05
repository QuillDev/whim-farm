import { BUFFS, rangeBonus } from './grazing.mjs';
import { BARN } from './world.mjs';

// A personal HUD: nothing here advances the build or stops the world's clock.
export function grazingUI(send, notify) {
  const style = document.createElement('style');
  style.textContent = `
    #graze-strip { position:fixed; z-index:1; left:50%; top:12px; transform:translateX(-50%); display:flex; flex-wrap:wrap; align-items:center; justify-content:center; gap:4px 12px; max-width:min(340px, calc(100vw - 24px)); padding:6px 14px; border-radius:999px; background:var(--glass); border:1px solid var(--glass-line); box-shadow:var(--glass-shadow); -webkit-backdrop-filter:blur(8px) saturate(1.2); backdrop-filter:blur(8px) saturate(1.2); color:var(--ink); font:700 .75rem/1 var(--body); font-variant-numeric:tabular-nums; pointer-events:none; }
    #graze-strip[hidden], #graze-strip [hidden] { display:none; }
    #graze-hp, #graze-xp, #graze-buffs { display:flex; align-items:center; white-space:nowrap; }
    #graze-hp { gap:2px; }
    #graze-hp svg { width:17px; height:17px; fill:#d6493a; stroke:var(--ink); stroke-width:1.6; stroke-linejoin:round; }
    #graze-hp svg.gone { fill:rgb(59 42 32 / .14); stroke:rgb(59 42 32 / .4); }
    #graze-xp { gap:6px; }
    #graze-xp i { font-style:normal; color:var(--ink-soft); }
    #graze-xp .bar { width:64px; height:8px; border-radius:99px; background:rgb(59 42 32 / .16); box-shadow:inset 0 0 0 1px rgb(59 42 32 / .22); overflow:hidden; }
    #graze-xp .bar b { display:block; height:100%; border-radius:99px; background:linear-gradient(var(--hay), var(--hay-deep)); transition:width .25s; }
    #graze-buffs { gap:4px; }
    #graze-buffs:empty { display:none; }
    #graze-buffs span { padding:3px 7px 3px 5px; border-radius:99px; background:rgb(255 250 240 / .8); border:1px solid var(--glass-line); }
    #graze-bank { position:fixed; z-index:2; left:50%; bottom:calc(var(--prompt) + 46px); transform:translateX(-50%); display:flex; align-items:center; gap:8px; margin:0; padding:8px 16px; font-size:.92rem; white-space:nowrap; background:var(--card); }
    #graze-bank[hidden] { display:none; }
    #graze-bank:active { transform:translate(-50%, 3px); }
    .is-touch #graze-bank kbd { display:none; }
    #graze-pick { width:min(420px, 92vw); max-height:90vh; overflow:auto; padding:22px 20px 20px; border:2px solid var(--ink); border-radius:22px; background:var(--card); color:var(--ink); box-shadow:0 5px 0 var(--ink), 0 30px 60px -20px rgb(20 14 8 / .7); text-align:center; }
    #graze-pick::backdrop { background:radial-gradient(ellipse at center, rgb(40 32 18 / .3), rgb(30 26 14 / .62)); }
    #graze-pick h2 { margin:0 0 14px; font:700 1.7rem/1.05 var(--display); letter-spacing:-.02em; }
    #graze-pick h2::before { content:'level up'; display:block; margin-bottom:6px; font:700 .68rem var(--body); letter-spacing:.14em; text-transform:uppercase; color:var(--sage); }
    #graze-pick div { display:grid; gap:10px; }
    #graze-pick button { display:grid; grid-template-columns:auto 1fr auto; align-items:center; column-gap:12px; width:100%; margin:0; padding:11px 14px 11px 12px; text-align:left; background:#fff; border:1.5px solid var(--ink); border-radius:14px; box-shadow:0 3px 0 rgb(59 42 32 / .5); font-weight:500; }
    #graze-pick button:hover, #graze-pick button:focus-visible { background:#fdf0c4; transform:translateY(-1px); box-shadow:0 4px 0 var(--ink); filter:none; outline:0; }
    #graze-pick button:focus-visible { border-color:var(--barn); box-shadow:0 4px 0 var(--barn-deep); }
    #graze-pick button:active { transform:translateY(3px); box-shadow:0 0 0 var(--ink); }
    #graze-pick .icon { display:grid; place-items:center; width:44px; height:44px; border-radius:12px; background:var(--paper-deep); font-size:1.5rem; line-height:1; }
    #graze-pick strong { display:flex; align-items:baseline; gap:8px; font-size:1.02rem; }
    #graze-pick em { font:700 .68rem var(--body); letter-spacing:.06em; text-transform:uppercase; color:var(--barn); white-space:nowrap; }
    #graze-pick small { display:block; margin-top:2px; font-size:.82rem; line-height:1.35; color:var(--ink-soft); }
    #graze-death:not([hidden]) { position:fixed; z-index:6; inset:0; display:grid; place-items:center; padding:24px; background:radial-gradient(ellipse at center, rgb(60 28 20 / .55), rgb(30 18 12 / .82)); color:var(--card); font:700 clamp(1.4rem, 4.5vw, 2.2rem)/1.2 var(--display); text-align:center; text-shadow:0 2px 0 rgb(0 0 0 / .35); pointer-events:none; }
    @media(prefers-reduced-motion:no-preference) { #graze-death:not([hidden]) { animation:graze-fade 1s both; } @keyframes graze-fade { 0%,100% { opacity:0; } 15%,85% { opacity:1; } } }
    @media(max-width:560px), (max-height:520px) { #graze-strip { padding:6px 11px; border-radius:16px; } #graze-xp .bar { width:44px; } #graze-buffs { gap:8px; } #graze-buffs span { padding:0; border:0; background:none; } }
    @media(max-width:560px) { #graze-strip { left:8px; top:8px; transform:none; justify-content:flex-start; max-width:calc(100vw - 176px); } }
    @media(max-height:520px) { #graze-strip { left:50%; top:auto; bottom:8px; transform:translateX(-50%); justify-content:center; max-width:min(340px, calc(100vw - 290px)); } }
  `;
  document.head.append(style);
  const strip = document.createElement('div'); strip.id = 'graze-strip'; strip.hidden = true;
  strip.innerHTML = `<span id="graze-hp" role="img"></span><span id="graze-xp" hidden><span></span><span class="bar"><b></b></span><i></i></span><span id="graze-buffs"></span>`;
  const [health, xp, buffs] = strip.children;
  const HEART = '<path d="M12 20.5C5.5 15.6 3 12.3 3 8.8A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 9 1.8c0 3.5-2.5 6.8-9 11.7Z"/>';
  function hearts(value, max) {
    health.setAttribute('aria-label', `health ${value} of ${max}`);
    health.innerHTML = Array.from({ length:max }, (_, i) => `<svg viewBox="0 0 24 24"${i < value ? '' : ' class="gone"'}>${HEART}</svg>`).join('');
  }
  function level(run) {
    const [name, bar, count] = xp.children;
    name.textContent = `Lv ${run.level}`;
    bar.firstElementChild.style.width = `${Math.min(100, 100 * run.xp / run.need)}%`;
    count.textContent = `${run.xp}/${run.need}`;
  }
  const picker = document.createElement('dialog'); picker.id = 'graze-pick'; picker.setAttribute('aria-labelledby','graze-heading');
  picker.innerHTML = '<h2 id="graze-heading"></h2><div></div>';
  const choices = picker.lastElementChild;
  picker.addEventListener('cancel', e => e.preventDefault());
  const bank = document.createElement('button'); bank.id = 'graze-bank'; bank.hidden = true; bank.innerHTML = 'bank at the barn <kbd>B</kbd>';
  const death = document.createElement('div'); death.id = 'graze-death'; death.hidden = true; death.setAttribute('role','status');
  document.body.append(strip, picker, bank, death);
  let run = null, healthBefore = null, lastOffer = '', busy = false, deathTimer;
  async function act(body) {
    if (busy) return;
    busy = true;
    try { await send(body); } catch (e) { notify(e.message || 'could not reach the farm'); }
    finally { busy = false; }
  }
  bank.onclick = () => { if (!bank.hidden) act({ action:'bank' }); };
  picker.addEventListener('keydown', e => {
    if (/^[1-3]$/.test(e.key)) { e.preventDefault(); if (!e.repeat) choices.children[Number(e.key)-1]?.click(); }
  });
  return {
    get blocked() { return picker.open || !death.hidden; },
    get reach() { return rangeBonus(run); },
    bankKey() { bank.click(); },
    update(d, died = false) {
      strip.hidden = !Number.isFinite(d.health);
      if (!strip.hidden) hearts(d.health, d.maxHealth);
      if (!died && healthBefore !== null && d.health < healthBefore) notify(`${d.cause || 'ouch'} · ${d.health}/${d.maxHealth} HP`);
      healthBefore = d.health ?? null;
      run = d.grazing ?? null;
      xp.hidden = !run;
      if (run) level(run);
      const icons = Object.entries(run?.buffs || {}).map(([id, rank]) => {
        const icon = document.createElement('span'); icon.textContent = `${BUFFS[id].icon} ${rank}`;
        icon.title = `${BUFFS[id].name} · level ${rank}`; icon.setAttribute('aria-label',icon.title); return icon;
      });
      buffs.replaceChildren(...icons);
      if (!run) bank.hidden = true;
      const offer = run?.offer?.length ? `${run.level}:${run.offer.join(',')}` : '';
      if (offer !== lastOffer) {
        lastOffer = offer;
        if (offer) {
          picker.firstElementChild.textContent = `level ${run.level + 1} · pick one`;
          choices.replaceChildren(...run.offer.map((id, i) => {
            const b = document.createElement('button'), info = BUFFS[id], level = run.level;
            b.innerHTML = `<span class="icon"></span><span><strong></strong><small></small></span><kbd>${i+1}</kbd>`;
            b.querySelector('.icon').textContent = info.icon;
            b.querySelector('strong').innerHTML = `${info.name} <em>Lv ${(run.buffs[id] || 0) + 1}</em>`;
            b.querySelector('small').textContent = info.description;
            b.onclick = () => act({ action:'pick', level, id }); return b;
          }));
          if (document.pointerLockElement) document.exitPointerLock();
          if (!picker.open) picker.showModal();
          choices.firstElementChild.focus();
        } else if (picker.open) picker.close();
      }
      if (died) {
        death.textContent = `rounded up by ${d.deathCause || d.cause || 'the farm'} · back at the barn`;
        death.hidden = false; clearTimeout(deathTimer); deathTimer = setTimeout(() => { death.hidden = true; death.textContent = ''; }, 1000);
      } else if (d.reason === 'bank') notify('banked. eat to start again.');
    },
    position(x, z) {
      bank.hidden = !run || picker.open || !death.hidden || Math.hypot(x - BARN.x, z - BARN.z - BARN.d / 2) > 4;
    },
  };
}
