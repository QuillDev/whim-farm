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
