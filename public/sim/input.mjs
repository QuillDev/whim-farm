// Desktop keyboard/pointer-lock + mobile virtual joystick & button controls.
export function createInput({
  canvas,
  player,
  isTouch,
  grazing,
  isPlaying,
  onMoo,
  onEat,
  onCycleView,
  onToggleCamera,
}) {
  const keys = new Set();
  const move = { x: 0, y: 0 };
  let locked = false;
  let drag = null;
  let trotHeld = false;

  const trotBtn = document.getElementById('ttrot');
  function setTrot(on) {
    trotHeld = on;
    trotBtn.classList.toggle('on', on);
  }

  function look(dx, dy, sensitivity) {
    player.yaw -= dx * sensitivity;
    player.pitch = Math.max(-1.3, Math.min(1.1, player.pitch - dy * sensitivity));
  }

  function requestLock() {
    if (isTouch) return;
    try {
      const result = canvas.requestPointerLock();
      result?.catch?.(() => {});
    } catch {
      // Pointer lock unsupported or refused.
    }
  }

  addEventListener('keydown', e => {
    if (!isPlaying()) return;
    if (e.code === 'F5' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      if (!e.repeat) onToggleCamera();
      return;
    }
    if (grazing.blocked) return;
    if (e.code === 'KeyB' && !e.repeat) grazing.bankKey();
    if (e.code === 'KeyV' && !e.repeat) onCycleView();
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
    keys.add(e.code);
    if ((e.code === 'Space' || e.code === 'KeyM') && !e.repeat) onMoo();
    if (e.code === 'KeyE' && !e.repeat) onEat();
  });
  addEventListener('keyup', e => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());

  document.addEventListener('pointerlockchange', () => {
    locked = document.pointerLockElement === canvas;
  });

  canvas.addEventListener('mousedown', e => {
    if (!isPlaying() || isTouch || grazing.blocked) return;
    if (!locked) {
      requestLock();
      drag = { x: e.clientX, y: e.clientY };
    }
  });
  addEventListener('mouseup', () => {
    drag = null;
  });
  addEventListener('mousemove', e => {
    if (!isPlaying() || grazing.blocked) return;
    if (locked) {
      look(e.movementX, e.movementY, 0.0022);
    } else if (drag) {
      look(e.clientX - drag.x, e.clientY - drag.y, 0.005);
      drag = { x: e.clientX, y: e.clientY };
    }
  });

  // Touch: left stick to walk, drag anywhere on canvas to look
  const stick = document.getElementById('stick');
  const knob = document.getElementById('knob');
  let stickId = null;
  let lookId = null;
  let lookLast = null;

  function updateStick(touch) {
    const r = stick.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let dx = touch.clientX - cx;
    let dy = touch.clientY - cy;
    const dist = Math.hypot(dx, dy);
    const max = r.width / 2;
    if (dist > max) {
      dx *= max / dist;
      dy *= max / dist;
    }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    move.x = dx / max;
    move.y = dy / max;
  }

  stick.addEventListener(
    'touchstart',
    e => {
      e.preventDefault();
      const t = e.changedTouches[0];
      stickId = t.identifier;
      updateStick(t);
    },
    { passive: false },
  );
  canvas.addEventListener(
    'touchstart',
    e => {
      e.preventDefault();
      const t = e.changedTouches[0];
      if (lookId === null) {
        lookId = t.identifier;
        lookLast = { x: t.clientX, y: t.clientY };
      }
    },
    { passive: false },
  );
  addEventListener(
    'touchmove',
    e => {
      for (const t of e.changedTouches) {
        if (t.identifier === stickId) {
          updateStick(t);
        } else if (t.identifier === lookId && isPlaying()) {
          look(t.clientX - lookLast.x, t.clientY - lookLast.y, 0.006);
          lookLast = { x: t.clientX, y: t.clientY };
        }
      }
    },
    { passive: false },
  );
  addEventListener('touchend', e => {
    for (const t of e.changedTouches) {
      if (t.identifier === stickId) {
        stickId = null;
        move.x = 0;
        move.y = 0;
        knob.style.transform = '';
      }
      if (t.identifier === lookId) lookId = null;
    }
  });

  trotBtn.addEventListener(
    'touchstart',
    e => {
      e.preventDefault();
      e.stopPropagation();
      setTrot(true);
    },
    { passive: false },
  );
  trotBtn.addEventListener('touchend', e => {
    e.preventDefault();
    setTrot(false);
  });
  trotBtn.addEventListener('touchcancel', () => setTrot(false));

  document.getElementById('tmoo').addEventListener('click', () => {
    if (isPlaying() && !grazing.blocked) onMoo();
  });
  document.getElementById('teat').addEventListener('click', () => {
    if (isPlaying()) onEat();
  });

  return {
    keys,
    move,
    get isTrotting() {
      return keys.has('ShiftLeft') || keys.has('ShiftRight') || trotHeld;
    },
    setTrot,
    requestLock,
    clear() {
      keys.clear();
      setTrot(false);
    },
  };
}
