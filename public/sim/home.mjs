import { playMoo, resumeAudio } from './audio.mjs';
import { formatUsd, leaseScheduleRows } from './lease.mjs';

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
  pileEl.textContent = '🌾'.repeat(Math.min(hay, 40)) + (hay > 40 ? ' …' : '');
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
document.getElementById('feed').addEventListener('click', () => {
  hay += 1;
  localStorage.setItem(HAY_KEY, String(hay));
  renderHay();
  moo(hay % 10 === 0 ? `${hay} bales!` : 'nom');
});

document.getElementById('lease').innerHTML = leaseScheduleRows()
  .map(
    ([label, value], i) =>
      `<tr${i === 1 ? ' class="total"' : ''}><td>${label}</td><td class="n">${formatUsd(value)}</td></tr>`,
  )
  .join('');

const room = new URLSearchParams(location.search).get('room') || 'pasture';
const query = room === 'pasture' ? '' : '?room=' + encodeURIComponent(room);
const play = document.querySelector('.play');
play.href = '/sim.html' + query + '#play';
document.getElementById('full-board').href = 'board.html' + query;
function count(event) {
  if (room === 'pasture') navigator.sendBeacon?.('/api/visit?event=' + event);
}
count('landing');
play.addEventListener('click', () => count('play'));

const online = document.getElementById('online');
const ranks = document.getElementById('ranks');
async function refreshHerd() {
  try {
    const res = await fetch('/api/board' + query);
    if (!res.ok) throw new Error();
    const { live, board } = await res.json();
    online.textContent = `${live} ${live === 1 ? 'cow' : 'cows'} online now`;
    ranks.replaceChildren(...board.slice(0, 5).map(({ name, pts }) => {
      const li = document.createElement('li');
      const score = document.createElement('b');
      score.textContent = pts.toLocaleString();
      li.append(name, ' ', score);
      return li;
    }));
    if (!board.length) ranks.textContent = 'no scores yet';
  } catch {
    online.textContent = 'herd unavailable';
    ranks.replaceChildren();
  }
}
refreshHerd();
setInterval(refreshHerd, 10000);
