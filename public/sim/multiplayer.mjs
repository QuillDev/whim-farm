import { COW_RADIUS } from '../world.mjs';
import { cowBounce, cowBrushVisit, isVisiting, tickCow } from './cow-skins.mjs';
import { cleanName } from './format.mjs';
import { createLabelTexture, disposeCow } from './labels.mjs';

const MAX_PEERS = 15;
const RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://nostr.mom',
  'wss://relay.nostr.net',
  'wss://relay.snort.social',
];
const BLOCKED_MSG =
  "couldn't reach the herd from this browser (its network blocks the p2p link). keep playing, your points still count here.";

// P2P WebRTC multiplayer via Trystero over Nostr relays.
export function createMultiplayer({
  roomName,
  scene,
  world,
  player,
  netStatusEl,
  makeCow,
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
    status: 'solo',
    room: null,
    blocked: false,
    sendState: null,
    sendEv: null,
    joinedAt: 0,
    lastPush: 0,
    boardSoon: null,

    setStatus(text) {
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
        this.setStatus(BLOCKED_MSG);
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
      if (!this.room) return;
      const n = this.peers.size;
      if (n) this.setStatus(`herd: ${n + 1} cows online`);
      else this.setStatus(this.blocked ? BLOCKED_MSG : "herd: you're the only cow online");
    },

    pushState() {
      if (!this.sendState || !isPlaying()) return;
      this.sendState({
        n: getMyName(),
        x: +player.pos.x.toFixed(2),
        z: +player.pos.z.toFixed(2),
        y: +player.yaw.toFixed(3),
        e: player.eating ? 1 : 0,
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
        const cow = makeCow(name);
        cow.userData.phase = Math.random() * 6;
        cow.userData.fx = {};
        cow.visible = false;
        p = { id, name, cow, x: 0, z: 0, yaw: 0, last: 0, eating: 0 };
        scene.add(cow);
        this.peers.set(id, p);
        this.updateStatus();
        onPeersChange();
      }
      const name = cleanName(d.n);
      if (name && name !== p.name) {
        p.name = name;
        const u = p.cow.userData;
        const oldTex = u.nameTex;
        const nextTex = createLabelTexture(name);
        u.nameTex = nextTex;
        if (!u.mooT || u.mooT <= 0) u.sprite.material.map = nextTex;
        oldTex?.dispose();
        onPeersChange();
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
      scene.remove(p.cow);
      disposeCow(p.cow);
      this.peers.delete(id);
      this.updateStatus();
      onPeersChange();
    },

    tick(dt, t) {
      const now = performance.now();
      const range = getRange();
      for (const [id, p] of this.peers) {
        if (now - p.last > 6000) {
          this.drop(id);
          continue;
        }
        const c = p.cow;
        const u = c.userData;
        const k = Math.min(1, dt * 10);
        if (Math.hypot(p.x - player.pos.x, p.z - player.pos.z) > range + 16) {
          c.visible = false;
          continue;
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

        u.head.position.y = p.eating ? 1.3 + Math.sin(t * 18) * 0.04 : 1.55;
        u.tail.rotation.z = Math.sin(t * 2 + u.phase) * 0.3;

        // The coat comes only from the server's roster and expires on server time. A grant seen after the
        // first roster leans and puffs once, even when the p2p brush event already started the lean.
        const coat = coatOf(p.name);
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
