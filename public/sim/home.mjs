import { playMoo, resumeAudio } from './audio.mjs';

const HAY_KEY = 'cow1-hay';
const MOOS = ['moo', 'mooo', 'MOO', 'moo?', 'mooooo'];

const cow = document.getElementById('cow');
const bubble = document.getElementById('bubble');
const hayEl = document.getElementById('hay');
const pileEl = document.getElementById('pile');

let hay = Number(localStorage.getItem(HAY_KEY) || 0);
let hideTimer = null;

function renderHay() {
  hayEl.textContent = hay.toLocaleString();
  pileEl.textContent = hayEl.textContent + ' bales of hay fed to Cow1 on this device';
}

function moo(text) {
  resumeAudio();
  cow.classList.remove('moo');
  void cow.getBBox();
  cow.classList.add('moo');
  bubble.textContent = text || MOOS[Math.floor(Math.random() * MOOS.length)];
  bubble.classList.add('show');
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => bubble.classList.remove('show'), 1200);
  playMoo(1, 0.35);
}

renderHay();

document.getElementById('moo').addEventListener('click', () => moo());
cow.addEventListener('click', () => moo());
cow.addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    if (!e.repeat) moo();
  }
});
const guide = document.getElementById('instructions');
document.getElementById('guide').addEventListener('click', () => guide.showModal());
document.getElementById('feed').addEventListener('click', () => {
  hay += 1;
  localStorage.setItem(HAY_KEY, String(hay));
  renderHay();
  moo(hay % 10 === 0 ? `${hay} bales!` : 'nom');
});

const room = new URLSearchParams(location.search).get('room') || 'pasture';
const query = room === 'pasture' ? '' : '?room=' + encodeURIComponent(room);

document.getElementById('board-nav').href = document.getElementById('full-board').href = 'board.html' + query;
function count(event) {
  if (room === 'pasture') navigator.sendBeacon?.('/api/visit?event=' + event);
}
count('landing');
for (const play of document.querySelectorAll('.play')) {
  play.href = '/sim.html' + query;
  play.addEventListener('click', () => count('play'));
}

const online = document.getElementById('online');
const ranks = document.getElementById('ranks');
async function refreshHerd() {
  try {
    const res = await fetch('/api/board' + query);
    if (!res.ok) throw new Error();
    const { live, board } = await res.json();
    online.classList.add('live');
    online.textContent = `${live} ${live === 1 ? 'cow' : 'cows'} online now`;
    ranks.replaceChildren(...board.slice(0, 5).map(({ name, pts }) => {
      const li = document.createElement('li');
      const score = document.createElement('b');
      score.textContent = pts.toLocaleString();
      const label = document.createElement('span');
      label.textContent = name;
      li.append(label, score);
      return li;
    }));
    if (!board.length) ranks.textContent = 'No scores yet. Eat a hay bale to claim the first spot!';
  } catch {
    online.classList.remove('live');
    online.textContent = 'Herd unavailable';
    ranks.replaceChildren();
  }
}
refreshHerd();
setInterval(refreshHerd, 10000);
