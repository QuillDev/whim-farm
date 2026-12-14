import { GOOSE_BITES } from './grazing-b3.mjs';
import { BUFFS, TASTES, rangeBonus } from './grazing.mjs';
import { BARN } from './world.mjs';

const HEART_PATH =
  '<path d="M12 20.5C5.5 15.6 3 12.3 3 8.8A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 9 1.8c0 3.5-2.5 6.8-9 11.7Z"/>';

// Personal grazing HUD: health, cargo, XP bar, buff picker, barn unload prompt, and death screen.
export function grazingUI(send, notify) {
  const strip = document.createElement('div');
  strip.id = 'graze-strip';
  strip.hidden = true;
  strip.innerHTML =
    '<div><span id="graze-hp" role="img"></span><span id="graze-cargo" hidden></span></div>' +
    '<div><span id="graze-xp" hidden><span></span><span class="bar"><b></b></span><i></i></span><span id="graze-buffs"></span></div>';
  const [health, cargo, xp, buffs] = strip.querySelectorAll('[id]');

  const air = document.createElement('span');
  air.id = 'breath';
  air.hidden = true;
  strip.prepend(air);
  let drownAt;

  function renderHearts(value, max) {
    health.setAttribute('aria-label', `health ${value} of ${max}`);
    health.innerHTML = Array.from(
      { length: max },
      (_, i) => `<svg viewBox="0 0 24 24"${i < value ? '' : ' class="gone"'}>${HEART_PATH}</svg>`,
    ).join('');
  }

  function renderLevel(run) {
    const [name, bar, count] = xp.children;
    name.textContent = `Lv ${run.level}`;
    bar.firstElementChild.style.width = `${Math.min(100, (100 * run.xp) / run.need)}%`;
    count.textContent = `${run.xp}/${run.need}`;
    cargo.hidden = !run.cargo;
    cargo.innerHTML = `<b>${run.cargo}</b>cargo<span> to unload at the barn</span>`;
  }

  const picker = document.createElement('dialog');
  picker.id = 'graze-pick';
  picker.setAttribute('aria-labelledby', 'graze-heading');
  picker.innerHTML = '<h2 id="graze-heading"></h2><div></div>';
  const choices = picker.lastElementChild;
  picker.addEventListener('cancel', e => e.preventDefault());

  const bank = document.createElement('button');
  bank.id = 'graze-bank';
  bank.className = 'slab';
  bank.hidden = true;
  bank.innerHTML = 'unload at the barn <kbd>B</kbd>';

  // Storm cellar: the one-use drop box, usable only beside it (the server checks the distance).
  const cellar = document.createElement('button');
  cellar.id = 'graze-cellar';
  cellar.className = 'slab';
  cellar.hidden = true;
  cellar.textContent = 'send half your cargo home';

  // Four-leaf engine: three leaves buy a fresh hand of cards.
  const reroll = document.createElement('button');
  reroll.id = 'graze-reroll';
  reroll.className = 'slab';
  reroll.hidden = true;
  reroll.textContent = 'spend 3 clover leaves: new cards';
  picker.append(reroll);


  const death = document.createElement('div');
  death.id = 'graze-death';
  death.hidden = true;
  death.setAttribute('role', 'status');

  document.body.append(strip, picker, bank, cellar, death);

  let awayFromDoor = true;
  let at = null;
  let run = null;
  let healthBefore = null;
  let tastedBefore = 0;
  let lastOffer = '';
  let busy = false;
  let deathTimer = null;
  let steering = null;

  async function act(body) {
    if (busy) return;
    busy = true;
    try {
      await send(body);
    } catch (e) {
      notify(e.message || 'could not reach the farm');
    } finally {
      busy = false;
    }
  }

  cellar.onclick = () => {
    if (!cellar.hidden) act({ action: 'cellar' });
  };
  reroll.onclick = () => {
    if (run && !reroll.hidden) act({ action: 'reroll', level: run.level });
  };

  bank.onclick = () => {
    if (!bank.hidden) act({ action: 'bank' });
  };

  picker.addEventListener('keydown', e => {
    if (/^[1-3]$/.test(e.key)) {
      e.preventDefault();
      if (!e.repeat) choices.children[Number(e.key) - 1]?.click();
    }
  });

  return {
    get blocked() {
      return picker.open || !death.hidden;
    },
    get reach() {
      return rangeBonus(run);
    },
    bankKey() {
      bank.click();
    },
    breath(now, swimming) {
      air.hidden = !swimming || !drownAt;
      if (air.hidden) return;
      const seconds = Math.max(0, Math.ceil((drownAt - now) / 1000));
      const text = `${seconds <= 5 ? 'reach shore!' : 'breath'} · ${seconds}s`;
      if (air.textContent !== text) {
        air.textContent = text;
        air.classList.toggle('low', seconds <= 5);
      }
    },
    update(d, died = false) {
      drownAt = d.drownAt;
      strip.hidden = !Number.isFinite(d.health);
      if (!strip.hidden) renderHearts(d.health, d.maxHealth);
      if (!died && healthBefore !== null && d.health < healthBefore) {
        notify(`${d.cause || 'ouch'} · ${d.health}/${d.maxHealth} HP`);
      }
      healthBefore = d.health ?? null;

      run = d.grazing ?? null;
      const tasted = run?.tasted ?? 0;
      // After the bite's own toast, which the same reply shows next.
      if (run?.buffs.tour && tasted > tastedBefore) {
        const text = `new taste · +${5 * run.buffs.tour} cargo · ${tasted}/${TASTES} tasted`;
        setTimeout(() => notify(text, 2000), 1700);
      }
      tastedBefore = tasted;
      xp.hidden = !run;
      if (run) renderLevel(run);
      else cargo.hidden = true;

      const icons = Object.entries(run?.buffs || {}).map(([id, rank]) => {
        const icon = document.createElement('span');
        icon.textContent = `${BUFFS[id].icon} ${rank}`;
        icon.title = `${BUFFS[id].name} · level ${rank}${id === 'tour' ? ` · ${tasted}/${TASTES} tasted` : ''}`;
        if (id === 'goose') {
          const fed = run.gooseFed ?? 0;
          icon.textContent = `${BUFFS[id].icon} ${fed}/${GOOSE_BITES}`;
          icon.title = `Golden goose · ${fed} of ${GOOSE_BITES} bites toward a golden egg`;
        }
        icon.setAttribute('aria-label', icon.title);
        return icon;
      });
      buffs.replaceChildren(...icons);
      if (!run) bank.hidden = true;

      reroll.hidden = !(run?.buffs.leaf && run.leaves >= 3);
      const offer = run?.offer?.length ? `${run.level}:${run.offer.join(',')}` : '';
      if (offer !== lastOffer) {
        lastOffer = offer;
        if (offer) {
          picker.firstElementChild.textContent = `level ${run.level + 1}. pick one.`;
          choices.replaceChildren(
            ...run.offer.map((id, i) => {
              const btn = document.createElement('button');
              const info = BUFFS[id];
              const level = run.level;
              btn.className = 'tag';
              btn.innerHTML =
                `<span class="icon"></span><strong></strong>` +
                `<em>level ${(run.buffs[id] || 0) + 1}</em><small></small><kbd>${i + 1}</kbd>`;
              btn.querySelector('.icon').textContent = info.icon;
              btn.querySelector('strong').textContent = info.name;
              btn.querySelector('small').textContent = info.description;
              btn.onclick = () => act({ action: 'pick', level, id });
              return btn;
            }),
          );
          steering = document.pointerLockElement;
          if (steering) document.exitPointerLock();
          if (!picker.open) picker.showModal();
          choices.firstElementChild.focus();
        } else if (picker.open) {
          picker.close();
          // Hand pointer lock back to the canvas that was steering before the cards opened.
          if (run && steering) {
            try {
              steering.requestPointerLock()?.catch?.(() => {});
            } catch {
              // ignore
            }
          }
          steering = null;
        }
      }

      if (died) {
        const cause = d.deathCause || d.cause || 'the farm';
        death.textContent = `${cause === 'drowning' ? 'you drowned' : `rounded up by ${cause}`} · back at the barn`;
        if (d.kept) notify(`cud stash kept +${d.kept} points`);
        death.hidden = false;
        clearTimeout(deathTimer);
        deathTimer = setTimeout(() => {
          death.hidden = true;
          death.textContent = '';
        }, 1000);
      } else if (d.reason === 'bank') {
        notify('unloaded. eat to start again.');
      }
      // A reply can open or close the drop box while she stands still; recheck the buttons now.
      if (at) this.position(at.x, at.z);
    },
    position(x, z) {
      at = { x, z };
      awayFromDoor = Math.hypot(x - BARN.x, z - BARN.z - BARN.d / 2) > 4;
      bank.hidden = !run || picker.open || !death.hidden || awayFromDoor;
      cellar.hidden = !run?.cellar || picker.open || !death.hidden || Math.hypot(x - run.cellar.x, z - run.cellar.z) > 3.5;
    },
  };
}
