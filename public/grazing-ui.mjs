import { BUFFS, rangeBonus } from './grazing.mjs';
import { BARN } from './world.mjs';

// A personal HUD: nothing here advances the build or stops the world's clock.
export function grazingUI(send, notify) {
  const style = document.createElement('style');
  style.textContent = `
    #graze-strip { position:fixed; z-index:1; left:50%; top:12px; transform:translateX(-50%); max-width:calc(100vw - 24px); padding:4px 9px; border-radius:8px; background:var(--ink); color:var(--paper); font:700 12px/1.4 system-ui; pointer-events:none; }
    #graze-strip label, #graze-buffs span { white-space:nowrap; }
    #graze-strip progress { width:45px; height:8px; vertical-align:2px; accent-color:#e98682; }
    #graze-strip #graze-xp progress { accent-color:var(--hay); }
    #graze-buffs { display:block; text-align:center; }
    #graze-buffs span + span { margin-left:8px; }
    #graze-bank { position:fixed; z-index:2; left:50%; bottom:22%; transform:translateX(-50%); font-size:.95rem; }
    #graze-pick { padding:12px 16px; width:min(380px,92vw); max-height:86vh; overflow:auto; border:2px solid var(--ink); background:var(--paper); color:var(--ink); border-radius:8px; }
    #graze-pick::backdrop { background:rgb(28 36 24 / 44%); }
    #graze-pick h2 { font-size:1.15rem; margin:0 0 6px; }
    #graze-pick button { display:block; width:100%; margin:0; min-height:48px; padding:8px 4px; background:transparent; border:0; border-top:1px solid #b5b0a3; border-radius:0; box-shadow:none; text-align:left; font-size:1rem; }
    #graze-pick button:hover, #graze-pick button:focus-visible { background:#faeab9; }
    #graze-pick small { display:block; font-weight:500; }
    #graze-death:not([hidden]) { position:fixed; z-index:3; inset:0; display:grid; place-items:center; background:rgb(30 35 24 / 65%); color:white; font-weight:800; pointer-events:none; }
    @media(prefers-reduced-motion:no-preference) { #graze-death:not([hidden]) { animation:graze-fade 1s both; } @keyframes graze-fade { 0%,100% { opacity:0; } 15%,85% { opacity:1; } } }
    @media(max-width:560px) { #graze-strip { left:8px; top:8px; transform:none; } }
    @media(max-width:385px) { #graze-strip progress { width:26px; } }
    @media(max-width:560px) and (max-height:520px) { #graze-strip { left:auto; right:8px; top:62px; } }
    @media(max-height:520px) and (min-width:561px) { #graze-strip { left:12px; top:auto; bottom:8px; transform:none; } .is-touch #graze-strip { bottom:154px; } }
  `;
  document.head.append(style);
  const strip = document.createElement('div'); strip.id = 'graze-strip'; strip.hidden = true;
  strip.innerHTML = `<label>HP <progress></progress> <span></span></label> <label id="graze-xp" hidden>XP <progress></progress> <span></span></label><div id="graze-buffs"></div>`;
  const [health, xp] = strip.querySelectorAll('label');
  const buffs = strip.lastElementChild;
  function meter(label, value, max) {
    label.querySelector('progress').max = max;
    label.querySelector('progress').value = value;
    label.querySelector('span').textContent = `${value}/${max}`;
  }
  const picker = document.createElement('dialog'); picker.id = 'graze-pick'; picker.setAttribute('aria-labelledby','graze-heading');
  picker.innerHTML = '<h2 id="graze-heading"></h2><div></div>';
  const choices = picker.lastElementChild;
  picker.addEventListener('cancel', e => e.preventDefault());
  const bank = document.createElement('button'); bank.id = 'graze-bank'; bank.hidden = true; bank.textContent = 'bank at barn · B';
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
      if (!strip.hidden) meter(health, d.health, d.maxHealth);
      if (!died && healthBefore !== null && d.health < healthBefore) notify(`${d.cause || 'ouch'} · ${d.health}/${d.maxHealth} HP`);
      healthBefore = d.health ?? null;
      run = d.grazing ?? null;
      xp.hidden = !run;
      if (run) meter(xp, run.xp, run.need);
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
            b.textContent = `${i+1}. ${info.icon} ${info.name} · Lv ${(run.buffs[id] || 0) + 1}`;
            const desc = document.createElement('small'); desc.textContent = info.description; b.append(desc);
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
