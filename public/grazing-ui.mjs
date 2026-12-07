import { BUFFS, rangeBonus } from './grazing.mjs';
import { BARN } from './world.mjs';

const rateDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const HEART_PATH =
  '<path d="M12 20.5C5.5 15.6 3 12.3 3 8.8A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 9 1.8c0 3.5-2.5 6.8-9 11.7Z"/>';

// Personal grazing HUD: health, cargo, XP bar, buff picker, barn bank prompt, and death screen.
export function grazingUI(send, notify) {
  const strip = document.createElement('div');
  strip.id = 'graze-strip';
  strip.hidden = true;
  strip.innerHTML =
    '<div><span id="graze-hp" role="img"></span><span id="graze-cargo" hidden></span></div>' +
    '<div><span id="graze-xp" hidden><span></span><span class="bar"><b></b></span><i></i></span><span id="graze-buffs"></span></div>';
  const [health, cargo, xp, buffs] = strip.querySelectorAll('[id]');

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
    cargo.innerHTML = `<b>${run.cargo}</b>cargo<span> to bank at the barn</span>`;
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
  bank.innerHTML = 'bank at the barn <kbd>B</kbd>';

  const account = document.createElement('span');
  account.id = 'graze-account';
  account.hidden = true;

  const death = document.createElement('div');
  death.id = 'graze-death';
  death.hidden = true;
  death.setAttribute('role', 'status');

  document.body.append(strip, picker, bank, account, death);

  let awayFromDoor = true;
  let run = null;
  let healthBefore = null;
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
    update(d, died = false) {
      strip.hidden = !Number.isFinite(d.health);
      if (!strip.hidden) renderHearts(d.health, d.maxHealth);
      if (!died && healthBefore !== null && d.health < healthBefore) {
        notify(`${d.cause || 'ouch'} · ${d.health}/${d.maxHealth} HP`);
      }
      healthBefore = d.health ?? null;

      const rate = d.barn?.sofr;
      account.textContent = rate ? `barn: ${d.barn.balance.toLocaleString()} hay · SOFR ${rate.percentRate.toFixed(2)}% (${rateDate.format(new Date(rate.effectiveDate))}) · +${d.barn.interestToday} today` : '';
      run = d.grazing ?? null;
      xp.hidden = !run;
      if (run) renderLevel(run);
      else cargo.hidden = true;

      const icons = Object.entries(run?.buffs || {}).map(([id, rank]) => {
        const icon = document.createElement('span');
        icon.textContent = `${BUFFS[id].icon} ${rank}`;
        icon.title = `${BUFFS[id].name} · level ${rank}`;
        icon.setAttribute('aria-label', icon.title);
        return icon;
      });
      buffs.replaceChildren(...icons);
      if (!run) bank.hidden = true;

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
        death.textContent = `rounded up by ${d.deathCause || d.cause || 'the farm'} · back at the barn`;
        death.hidden = false;
        clearTimeout(deathTimer);
        deathTimer = setTimeout(() => {
          death.hidden = true;
          death.textContent = '';
        }, 1000);
      } else if (d.reason === 'bank') {
        notify('banked. eat to start again.');
      }
      account.hidden = !d.barn || awayFromDoor || picker.open || !death.hidden;
    },
    position(x, z) {
      awayFromDoor = Math.hypot(x - BARN.x, z - BARN.z - BARN.d / 2) > 4;
      account.hidden = !account.textContent || picker.open || !death.hidden || awayFromDoor;
      bank.hidden = !run || picker.open || !death.hidden || awayFromDoor;
    },
  };
}
