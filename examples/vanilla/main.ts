import { createPlayer, type CuteRigPlayer } from 'banana-live2d-player';

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const rigUrlInput = document.getElementById('rig-url') as HTMLInputElement;
const loadBtn = document.getElementById('load-btn') as HTMLButtonElement;
const statusEl = document.getElementById('status') as HTMLSpanElement;
const exprContainer = document.getElementById('expressions') as HTMLDivElement;
const cursorBtn = document.getElementById('cursor-btn') as HTMLButtonElement;
const playBtn = document.getElementById('play-btn') as HTMLButtonElement;
const resetBtn = document.getElementById('reset-btn') as HTMLButtonElement;

let player: CuteRigPlayer | null = null;
let cursorFollow = true;

function renderExpressionButtons(): void {
  exprContainer.innerHTML = '';
  if (!player) return;
  const active = player.getActiveExpression();
  const neutralBtn = document.createElement('button');
  neutralBtn.type = 'button';
  neutralBtn.textContent = 'Neutral';
  if (!active) neutralBtn.classList.add('active');
  neutralBtn.addEventListener('click', () => {
    player?.setExpression(null);
    renderExpressionButtons();
  });
  exprContainer.appendChild(neutralBtn);

  for (const expr of player.getExpressions()) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = expr.name || expr.id;
    if (active === expr.id) btn.classList.add('active');
    btn.addEventListener('click', () => {
      player?.setExpression(expr.id);
      renderExpressionButtons();
    });
    exprContainer.appendChild(btn);
  }
}

async function loadFromInput(): Promise<void> {
  const rigUrl = rigUrlInput.value.trim();
  if (!rigUrl) return;
  statusEl.textContent = `Loading ${rigUrl}...`;
  try {
    if (!player) {
      player = await createPlayer(canvas, { rigUrl, cursorFollow });
    } else {
      await player.loadRigUrl(rigUrl);
    }
    const manifest = player.getManifest();
    statusEl.textContent = manifest
      ? `Loaded (${manifest.parts.length} parts, ${manifest.canvasWidth}x${manifest.canvasHeight})`
      : 'Loaded';
    renderExpressionButtons();
  } catch (err) {
    statusEl.textContent = `Error: ${err instanceof Error ? err.message : String(err)}`;
  }
}

loadBtn.addEventListener('click', () => void loadFromInput());
rigUrlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void loadFromInput();
});
cursorBtn.addEventListener('click', () => {
  cursorFollow = !cursorFollow;
  cursorBtn.classList.toggle('active', cursorFollow);
  player?.setCursorFollow(cursorFollow);
});
playBtn.addEventListener('click', () => {
  if (!player) return;
  if (player.isPlaying()) {
    player.pause();
    playBtn.textContent = 'Play';
  } else {
    player.play();
    playBtn.textContent = 'Pause';
  }
});
resetBtn.addEventListener('click', () => {
  player?.setView({ zoom: 1, panX: 0, panY: -0.04 });
});
window.addEventListener('beforeunload', () => player?.destroy());

const initialRig = new URLSearchParams(window.location.search).get('rig');
if (initialRig) {
  rigUrlInput.value = initialRig;
  void loadFromInput();
}
