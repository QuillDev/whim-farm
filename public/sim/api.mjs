// Farm score server client: session lifecycle, action reporting, and leaderboard sync.
const KEY_PREFIX = 'whimfarm-key:';

export async function apiRequest(path, body) {
  const init = body
    ? {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }
    : undefined;
  const res = await fetch('api/' + path, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(new Error(data.error || String(res.status)), { status: res.status });
  }
  return data;
}

export function createFarmClient({
  room,
  getName,
  getAnimal,
  onCharged,
  getPlayerPos,
  onSessionOpen,
  onSnapshot,
  onSessionTaken,
  onBoardUpdate,
  onPointsUpdate,
  toast,
}) {
  let board = {};
  let session = null;
  let seq = 0;
  let latestRev = 0;
  let positionSeq = 0;
  let life = 0;
  let opening = null;

  const myPts = () => {
    const name = getName();
    return (name && board[name]?.pts) || 0;
  };

  async function startSession() {
    if (!opening) {
      const name = getName();
      opening = apiRequest('session', {
        name,
        animal: getAnimal(),
        room,
        key: localStorage.getItem(KEY_PREFIX + name) || '',
      })
        .then(s => {
          localStorage.setItem(KEY_PREFIX + name, s.key);
          session = s.session;
          seq = 0;
          positionSeq = 0;
          latestRev = s.rev ?? 0;
          life = s.life ?? 0;
          board[name] = { pts: s.pts };
          onSessionOpen(s);
          onCharged(s.charged);
        })
        .finally(() => {
          opening = null;
        });
    }
    return opening;
  }

  async function report(path, body) {
    const token = session;
    const n = ++seq;
    const pos = getPlayerPos();
    const x = pos.x;
    const z = pos.z;

    let d;
    try {
      d = await apiRequest(path, { session: token, seq: n, life, x, z, ...body });
    } catch (e) {
      if (session !== token) return;
      if (e.status === 410) {
        session = null;
        onSessionTaken();
        return;
      }
      throw e;
    }

    if (session !== token) return;
    onCharged(d.charged);
    const rev = d.rev;
    // An older food snapshot cannot rewind the world, but its booked hay still counts locally.
    if (rev <= latestRev) {
      return path === 'points' ? { awarded: d.awarded, hit: d.hit, hits: d.hits } : undefined;
    }
    latestRev = rev;
    const died = d.life !== undefined && life !== d.life;
    life = d.life ?? life;

    const shouldReconcilePos = !d.home && !died && n > positionSeq && Math.hypot(d.x - x, d.z - z) > 0.1;
    positionSeq = Math.max(positionSeq, n);

    onSnapshot(d, { died, sentX: x, sentZ: z, shouldReconcilePos });

    const name = getName();
    if (name && Number.isFinite(d.pts) && d.pts !== myPts()) {
      board[name] = { pts: d.pts };
      onPointsUpdate();
    }
    return d;
  }

  async function loadBoard() {
    const token = session;
    const rev = latestRev;
    try {
      const query =
        'board?room=' + encodeURIComponent(room) + (session ? '&session=' + session : '');
      const d = await apiRequest(query);
      if (token !== session) return;
      const name = getName();
      const localPts = myPts();
      board = Object.fromEntries(d.board.map(r => [r.name, { pts: r.pts }]));
      if (name && rev !== latestRev) board[name] = { pts: localPts };
      onBoardUpdate();
    } catch (e) {
      if (e.status === 404 && session && token === session) {
        session = null;
        startSession().catch(() => {});
      }
    }
  }

  async function award(kind, why, extra) {
    if (!getName()) return;
    for (let tries = 0; tries < 2; tries++) {
      try {
        if (!session) await startSession();
        const d = await report('points', { kind, ...extra });
        if (!d) return;
        if (why && !d.home && !d.cause) {
          toast(d.awarded ? `${why} +${d.awarded}` : why, 1600);
        }
        return d;
      } catch (e) {
        if (e.status === 404) {
          session = null;
          continue;
        }
        if (why && e.status !== 429) {
          toast(['forage', 'repair', 'hay'].includes(kind) ? e.message : why, 1600);
        }
        return;
      }
    }
  }

  return {
    get board() {
      return board;
    },
    get hasSession() {
      return !!session;
    },
    myPts,
    ensureLocalRow(name) {
      if (name && !board[name]) board[name] = { pts: 0 };
    },
    resetSession() {
      session = null;
    },
    startSession,
    report,
    loadBoard,
    award,
  };
}
