// Spectator view of the all-time herd leaderboard.
const room = new URLSearchParams(location.search).get('room') || 'pasture';
const boardList = document.getElementById('board-text');
const updatedEl = document.getElementById('last-updated');
const statusEl = document.getElementById('herd-status');

if (room !== 'pasture') {
  const roomEl = document.getElementById('room');
  const nameEl = document.createElement('b');
  nameEl.textContent = room;
  roomEl.append('room ', nameEl);
  roomEl.hidden = false;
  for (const id of ['play', 'play-nav']) {
    document.getElementById(id).href = 'sim.html?room=' + encodeURIComponent(room) + '#play';
  }
}

function renderMessage(message) {
  const li = document.createElement('li');
  li.className = 'empty';
  li.textContent = message;
  boardList.replaceChildren(li);
}

async function refresh() {
  try {
    const res = await fetch('api/board?room=' + encodeURIComponent(room));
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    if (data.board.length) {
      boardList.replaceChildren(
        ...data.board.map(row => {
          const li = document.createElement('li');
          const name = document.createElement('span');
          const pts = document.createElement('b');
          name.textContent = row.name;
          pts.textContent = row.pts.toLocaleString();
          li.append(name, ' ', pts, '\n');
          return li;
        }),
      );
    } else {
      renderMessage('no scores yet');
    }
    statusEl.textContent = data.live ? `herd: ${data.live} online` : 'herd: nobody online right now';
    statusEl.className = data.live ? 'live' : '';
    updatedEl.textContent = 'last updated: ' + new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  } catch {
    statusEl.textContent = "couldn't reach the farm, trying again";
    statusEl.className = 'down';
  }
}

refresh();
setInterval(refresh, 10000);
