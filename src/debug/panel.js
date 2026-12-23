// The ?debug=1 status panel (debug build only; main.js installs it behind __DEV__).
// its CSS travels with it (a CSS import would land in the shared stylesheet of both builds)
const CSS = `
.debug-panel {
  position: absolute; left: 50%; bottom: 8px; transform: translateX(-50%); pointer-events: none !important; z-index: 5;
  font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace;
  background: rgba(255, 246, 229, 0.92); color: var(--ink);
  border: 2px solid var(--ink); border-radius: 10px; padding: 8px 10px;
  max-width: 420px; white-space: pre-wrap;
}
.debug-panel b { font-family: var(--font-display); font-weight: 400; letter-spacing: 0.5px; }

/* phone layouts: out of the way of the action bar */
:is(html[data-layout="phone"], html[data-layout="short"]) .debug-panel { bottom: auto; top: 40%; max-width: 90vw; opacity: 0.85; }
`;

export function installDebugPanel({ controller, world, status }) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  const panel = document.createElement('div');
  panel.className = 'debug-panel';
  document.getElementById('ui').appendChild(panel);
  setInterval(() => {
    const ri = window.beckyChess.renderInfo();
    const st = controller.state;
    panel.textContent = `BECKY CHESS · debug\nphase ${status.phase} · ${st} · worker ${status.worker}/${status.workerKind} · fonts ${status.fonts}\n` +
      `calls ${ri.calls} · tris ${ri.triangles} · programs ${ri.programs} · cpu ${ri.cpuMs} ms\n` +
      `grill ${world.quality.tier}×${world.quality.scale}${world.quality.bloom ? '' : ' nobloom'} · px ${world.renderer.getPixelRatio().toFixed(2)} · ${status.quality?.why ?? ''}\n` +
      (status.errors.length ? 'errors: ' + status.errors.join(' | ') : '');
  }, 500);
}
