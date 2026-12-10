import { COW_RADIUS } from '../world.mjs';
import { cowBounce, cowBrushVisit, isVisiting, tickCow } from './cow-skins.mjs';
import { cleanName } from './format.mjs';
import { createLabelTexture, disposeCow } from './labels.mjs';

const MAX_PEERS = 15;
// The server's roster lists everyone who reported in the last 3s; keep a player a little past a missed snapshot.
const ROSTER_TTL = 4000;
const RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://nostr.mom',
  'wss://relay.nostr.net',
  'wss://relay.snort.social',
];
const BLOCKED_MSG =
  "direct herd link unavailable. nearby players still appear.";

// P2P WebRTC multiplayer via Trystero over Nostr relays.
export function createMultiplayer({
  roomName,
  scene,
  world,
  player,
  netStatusEl,
  makeCow,
  makeBison,
  getMyName,
  isPlaying,
  getRange,
  travel,
  walkTo,
  cowMoo,
  noteMoo,
  toast,
  onPeersChange,
  onRemoteAction,
  coatOf,
  coatNow,
  setCowCoat,
  sparkleAt,
  brush,
}) {
  const net = {
    selfId: 'me',
    peers: new Map(),
    // Players known only from the server roster (no p2p link), by name. Drawn, but not part of the herd.
    players: new Map(),
    roster: new Map(),
    status: 'solo',
    room: null,
    blocked: false,
    sendState: null,
    sendEv: null,
    joinedAt: 0,
    lastPush: 0,
    boardSoon: null,

    setStatus(text) {
      if (text === this.status) return;
      this.status = text;
      netStatusEl.textContent = text;
    },

    async start() {
      if (this.room) return;
      this.setStatus('herd: connecting…');
      try {
        const { joinRoom, selfId } = await import('../vendor/trystero-nostr-0.26.0.mjs');
        if (!window.RTCPeerConnection) throw new Error('no webrtc');
        this.selfId = selfId;
        this.room = joinRoom(
          { appId: 'whim.farm/cow-sim-v1', relayConfig: { urls: RELAYS } },
          roomName,
        );
        // Managed/locked-down browsers can load the page but block relays or WebRTC.
        this.probe().then(ok => {
          this.blocked = !ok;
          this.updateStatus();
        });
        this.joinedAt = performance.now();

        const state = this.room.makeAction('state');
        const ev = this.room.makeAction('ev');
        this.sendState = d => state.send(d).catch(() => {});
        this.sendEv = d => ev.send(d).catch(() => {});
        state.onMessage = (d, ctx) => this.onState(d, ctx.peerId);
        ev.onMessage = (d, ctx) => this.onEv(d, ctx.peerId);
        this.room.onPeerJoin = () => this.updateStatus();
        this.room.onPeerLeave = id => this.drop(id);
        this.updateStatus();
        this.lastPush = 0;

        // Room cap: if the pasture is already full when we arrive, step out and graze solo.
        setTimeout(() => {
          if (!this.room) return;
          const ids = Object.keys(this.room.getPeers?.() || {});
          if (ids.length >= MAX_PEERS + 1) {
            this.room.leave();
            this.room = null;
            for (const id of [...this.peers.keys()]) this.drop(id);
            this.setStatus('herd is full (16 cows), grazing solo');
          }
        }, 6000);
      } catch (e) {
        console.warn('multiplayer off:', e);
        this.room = null;
        this.blocked = true;
        this.updateStatus();
      }
    },

    async probe() {
      const relay = new Promise(resolve => {
        let settled = false;
        let left = RELAYS.length;
        const sockets = [];
        const finish = ok => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          for (const ws of sockets) {
            try {
              ws.onerror = null;
              if (ws.readyState === WebSocket.OPEN) {
                ws.onopen = null;
                ws.close();
              } else if (ws.readyState === WebSocket.CONNECTING) {
                ws.onopen = () => ws.close();
              }
            } catch {
              // ignore
            }
          }
          resolve(ok);
        };
        const timer = setTimeout(() => finish(false), 8000);
        for (const url of RELAYS) {
          try {
            const ws = new WebSocket(url);
            sockets.push(ws);
            ws.onopen = () => finish(true);
            ws.onerror = () => {
              if (--left === 0) finish(false);
            };
          } catch {
            if (--left === 0) finish(false);
          }
        }
      });

      const rtc = new Promise(resolve => {
        let settled = false;
        let pc = null;
        const finish = ok => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (pc) {
            try {
              pc.onicecandidate = null;
              pc.close();
            } catch {
              // ignore
            }
          }
          resolve(ok);
        };
        const timer = setTimeout(() => finish(false), 6000);
        try {
          pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
          pc.createDataChannel('probe');
          pc.onicecandidate = e => {
            if (e.candidate?.candidate) finish(true);
          };
          pc.createOffer()
            .then(o => pc.setLocalDescription(o))
            .catch(() => finish(false));
        } catch {
          finish(false);
        }
      });

      const [relayOk, rtcOk] = await Promise.all([relay, rtc]);
      if (!relayOk || !rtcOk) console.warn('herd probe:', { relay: relayOk, webrtc: rtcOk });
      return relayOk && rtcOk;
    },

    updateStatus() {
      const n = this.peers.size + this.players.size;
      if (n) this.setStatus(`herd: ${n + 1} players here`);
      else if (this.blocked || this.room) this.setStatus(this.blocked ? BLOCKED_MSG : "herd: nobody nearby");
    },

    pushState() {
      if (!this.sendState || !isPlaying()) return;
      this.sendState({
        n: getMyName(),
        x: +player.pos.x.toFixed(2),
        z: +player.pos.z.toFixed(2),
        y: +player.yaw.toFixed(3),
        e: player.eating ? 1 : 0,
        a: player.animal === 'bison' ? 'bison' : 'cow',
      });
    },

    send(ev) {
      if (this.sendEv) this.sendEv(ev);
    },

    onState(d, id) {
      if (!d || ![d.x, d.z].every(v => Number.isFinite(v) && Math.abs(v) < 2 ** 40)) return;
      let p = this.peers.get(id);
      if (!p) {
        if (this.peers.size >= MAX_PEERS) return;
        const name = cleanName(d.n) || 'cow-' + String(id).slice(0, 4);
        // Someone already drawn from the roster keeps their model when their p2p link arrives.
        const known = this.players.get(name);
        this.players.delete(name);
        p = known || { name, x: d.x, z: d.z, yaw: 0, eating: 0 };
        p.id = id;
        p.last = 0;
        this.ensureModel(p, this.animalOf(name, d.a));
        this.peers.set(id, p);
        this.updateStatus();
        onPeersChange();
      }
      const name = cleanName(d.n);
      if (name && name !== p.name) {
        p.name = name;
        this.removePlayer(name);
        if (!this.ensureModel(p, this.animalOf(name, d.a))) {
          const u = p.cow.userData;
          const oldTex = u.nameTex;
          const nextTex = createLabelTexture(name);
          u.nameTex = nextTex;
          if (!u.mooT || u.mooT <= 0) u.sprite.material.map = nextTex;
          oldTex?.dispose();
        }
        onPeersChange();
      } else {
        this.ensureModel(p, this.animalOf(p.name, d.a));
      }
      p.x = d.x;
      p.z = d.z;
      p.yaw = Number.isFinite(Number(d.y)) ? Number(d.y) : p.yaw;
      p.eating = d.e ? 1 : 0;
      p.last = performance.now();
    },

    onEv(d, id) {
      const p = this.peers.get(id);
      if (!p || !d || typeof d.t !== 'string') return;
      const dist = Math.hypot(p.x - player.pos.x, p.z - player.pos.z);
      clearTimeout(this.boardSoon);
      this.boardSoon = setTimeout(onRemoteAction, 1500);

      if (d.t === 'moo') {
        cowMoo(p.cow, Math.max(0.04, 0.35 - dist / 120));
        const count = noteMoo(id);
        if (count >= 2) toast(`moo chorus x${count}!`, 1400);
      } else if (d.t === 'eat' || d.t === 'brush') {
        const u = p.cow.userData;
        if (u.anim && d.t === 'eat') cowBounce(p.cow);
        if (u.anim && d.t === 'brush' && !isVisiting(p.cow)) cowBrushVisit(p.cow, brush.x, brush.z);
        u.fx[d.t] ||= createLabelTexture(d.t === 'eat' ? 'nom' : 'brushed ✨', '#e8c25a');
        u.sprite.material.map = u.fx[d.t];
        u.mooT = 1.6;
      }
    },

    drop(id) {
      const p = this.peers.get(id);
      if (!p) return;
      this.peers.delete(id);
      // Still on the server's roster: keep drawing them from it instead of rebuilding the model.
      const r = this.roster.get(p.name);
      if (r && performance.now() - r.seen < ROSTER_TTL && !this.players.has(p.name)) {
        p.last = r.seen;
        p.id = null;
        p.x = r.x;
        p.z = r.z;
        p.eating = 0;
        this.ensureModel(p, r.animal);
        this.players.set(p.name, p);
      } else {
        scene.remove(p.cow);
        disposeCow(p.cow);
      }
      this.updateStatus();
      onPeersChange();
    },

    // The server's word on an animal wins over what an unauthenticated peer says about itself.
    animalOf(name, claimed) {
      const a = this.roster.get(name)?.animal ?? claimed;
      return a === 'bison' ? 'bison' : 'cow';
    },

    // Builds the model, or swaps it when the player changed animal. Returns true when it built one.
    ensureModel(p, animal) {
      if (p.cow && p.animal === animal) return false;
      const old = p.cow;
      const cow = animal === 'bison' ? makeBison(p.name) : makeCow(p.name);
      cow.userData.phase = Math.random() * 6;
      cow.userData.fx = {};
      cow.visible = false;
      if (old) {
        cow.position.copy(old.position);
        cow.rotation.y = old.rotation.y;
        cow.visible = old.visible;
        scene.remove(old);
        disposeCow(old);
      }
      p.cow = cow;
      p.animal = animal;
      scene.add(cow);
      return true;
    },

    removePlayer(name) {
      const p = this.players.get(name);
      if (!p) return;
      scene.remove(p.cow);
      disposeCow(p.cow);
      this.players.delete(name);
    },

    // Server roster [{name, x, z, animal}] of everyone in the room who reported in the last 3s. It keeps players
    // visible when the p2p link is down; anyone linked over p2p is drawn once, from p2p. Roster players never
    // join net.peers, so they don't count toward the herd cap, the chorus or the herd-up at the brush.
    syncPlayers(list) {
      if (!Array.isArray(list)) return;
      const now = performance.now();
      const me = getMyName();
      for (const r of list) {
        const name = cleanName(r?.name);
        if (!name || name === me || ![r.x, r.z].every(v => Number.isFinite(v) && Math.abs(v) < 2 ** 40)) continue;
        this.roster.set(name, { x: r.x, z: r.z, animal: r.animal === 'bison' ? 'bison' : 'cow', seen: now });
      }
      for (const [name, r] of this.roster) if (now - r.seen > ROSTER_TTL) this.roster.delete(name);

      const linked = new Set([...this.peers.values()].map(p => p.name));
      for (const p of this.peers.values()) this.ensureModel(p, this.animalOf(p.name, p.animal));
      // Nearest first, capped so peers plus roster players stay within the herd's draw budget.
      const near = [...this.roster]
        .filter(([name]) => !linked.has(name))
        .sort(([, a], [, b]) =>
          Math.hypot(a.x - player.pos.x, a.z - player.pos.z) - Math.hypot(b.x - player.pos.x, b.z - player.pos.z))
        .slice(0, Math.max(0, MAX_PEERS - this.peers.size));
      const keep = new Set(near.map(([name]) => name));
      for (const name of [...this.players.keys()]) if (!keep.has(name)) this.removePlayer(name);
      for (const [name, r] of near) {
        let p = this.players.get(name);
        if (!p) {
          p = { id: null, name, x: r.x, z: r.z, yaw: 0, eating: 0 };
          this.players.set(name, p);
        } else if (Math.hypot(r.x - p.x, r.z - p.z) > 0.05) {
          // No yaw on the roster: face the way they walked. Player yaw faces -Z at 0.
          p.yaw = Math.atan2(r.x - p.x, r.z - p.z) - Math.PI;
        }
        this.ensureModel(p, r.animal);
        p.x = r.x;
        p.z = r.z;
        p.last = r.seen;
      }
      this.updateStatus();
    },

    tick(dt, t) {
      const now = performance.now();
      const range = getRange();
      for (const [id, p] of this.peers) {
        if (now - p.last > 6000) {
          this.drop(id);
          continue;
        }
        this.animate(p, dt, t, range);
      }
      for (const [name, p] of this.players) {
        if (now - p.last > ROSTER_TTL) {
          this.removePlayer(name);
          continue;
        }
        this.animate(p, dt, t, range);
        // Peers get their matrices from the render pipeline; roster players aren't on its list.
        if (p.cow.visible) p.cow.updateMatrixWorld();
      }
    },

    animate(p, dt, t, range) {
      const c = p.cow;
      const u = c.userData;
      const bison = p.animal === 'bison';
      const k = Math.min(1, dt * 10);
      if (Math.hypot(p.x - player.pos.x, p.z - player.pos.z) > range + 16) {
        c.visible = false;
        return;
      }
      if (!c.visible || Math.hypot(c.position.x - p.x, c.position.z - p.z) > range) {
        const start = travel(p.x, p.z, p.x, p.z);
        c.position.set(start.x, 0, start.z);
        c.visible = true;
      }
      const moving = Math.hypot(p.x - c.position.x, p.z - c.position.z) > 0.05;
      const dxStep = p.x - c.position.x;
      const dzStep = p.z - c.position.z;
      const blend = Math.min(k, (12 * dt) / Math.max(0.001, Math.hypot(dxStep, dzStep)));
      walkTo(c.position, c.position.x + dxStep * blend, c.position.z + dzStep * blend, COW_RADIUS);
      c.position.y =
        world.groundY(c.position.x, c.position.z) +
        (moving ? Math.abs(Math.sin(t * 8)) * 0.04 : 0);

      // Player yaw faces -Z at 0; the cow model faces +Z.
      const want = p.yaw + Math.PI;
      let diff = want - c.rotation.y;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      c.rotation.y += diff * k;

      if (bison) {
        u.head.position.y = p.eating ? 0.95 + Math.sin(t * 18) * 0.04 : 1.15 + Math.sin(t * 1.5 + u.phase) * 0.03;
        u.tail.rotation.z = Math.sin(t * 3 + u.phase) * 0.35;
      } else {
        u.head.position.y = p.eating ? 1.3 + Math.sin(t * 18) * 0.04 : 1.55;
        u.tail.rotation.z = Math.sin(t * 2 + u.phase) * 0.3;
      }

      // The coat comes only from the server's roster and expires on server time. A grant seen after the
      // first roster leans and puffs once, even when the p2p brush event already started the lean.
      const coat = !bison && coatOf(p.name);
      if (coat) {
        if (u.coatAt !== undefined && coat.at > u.coatAt) {
          if (u.anim && !isVisiting(c)) cowBrushVisit(c, brush.x, brush.z);
          sparkleAt(c);
        }
        u.coatAt = coat.at;
        u.coatUntil = coat.until;
      }
      const brushed = (u.coatUntil ?? 0) > coatNow();
      if (brushed !== !!u.coatShown) {
        setCowCoat(c, brushed);
        u.coatShown = brushed;
      }
      tickCow(c);
      if (u.mooT > 0 && (u.mooT -= dt) <= 0) u.sprite.material.map = u.nameTex;

      // Prevent walking through other players.
      const dx = player.pos.x - c.position.x;
      const dz = player.pos.z - c.position.z;
      const d = Math.hypot(dx, dz);
      if (d < 1.6 && d > 0.001) {
        player.pos.x += (dx / d) * (1.6 - d);
        player.pos.z += (dz / d) * (1.6 - d);
      }
    },
  };

  addEventListener('pagehide', () => {
    try {
      net.room?.leave();
    } catch {
      // ignore
    }
  });

  return net;
}
