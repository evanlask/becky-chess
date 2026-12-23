// Model unpack kick-off, in two steps. build.mjs inlines this tiny classic script in <head>: it starts the unpack
// worker right away, because a worker can't get going while a long task holds the main thread, and the main
// bundle's compile + run is one long task. After the packed-model blocks, a one-line script calls
// __glbUnpack.post(), which hands them to the (by then running) worker, so they decode in parallel with the
// main bundle. glbpack.js collects the results, and decodes on the main thread if there is no worker or it fails.
(() => {
  if (__DEV__ && new URLSearchParams(location.search).has('nounpackworker')) return;
  const t0 = performance.now();
  const src = document.getElementById('glb-unpack-src')?.textContent;
  if (!src || typeof Worker !== 'function') return;
  let url, worker;
  try {
    url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    worker = new Worker(url);
  } catch {
    if (url) URL.revokeObjectURL(url);
    return;
  }
  const jobs = new Map(); // id -> { b64, size, done, promise, resolve, reject }
  const g = (globalThis.__glbUnpack = { jobs, startMs: performance.now() - t0, post });
  const finish = () => {
    if ([...jobs.values()].some((j) => !j.done)) return;
    worker.terminate();
    URL.revokeObjectURL(url);
  };
  let dead = false;
  const failAll = () => {
    dead = true;
    for (const j of jobs.values()) if (!j.done) { j.done = true; j.reject(new Error('unpack worker failed')); }
    finish();
  };
  worker.onerror = failAll;
  worker.onmessageerror = failAll;
  worker.onmessage = (e) => {
    const { id, bytes, ms, done, error } = e.data;
    const j = jobs.get(id);
    if (!j || j.done) return;
    j.done = true;
    if (error) j.reject(new Error(error));
    else {
      j.b64 = null; // keep the text only while a main-thread fallback might need it
      j.resolve({ bytes, ms, at: performance.now(), done: done - performance.timeOrigin });
    }
    finish();
  };
  function post() {
    if (dead) return; // no jobs: glbpack.js decodes on the main thread
    const t1 = performance.now();
    for (const el of document.querySelectorAll('script[type="application/octet-stream"][id^="glb-"]')) {
      const j = { b64: el.textContent, size: +el.dataset.size, done: false };
      j.promise = new Promise((resolve, reject) => { j.resolve = resolve; j.reject = reject; });
      j.promise.catch(() => {}); // handled where the bytes are awaited
      jobs.set(el.id.slice(4), j);
      worker.postMessage({ id: el.id.slice(4), b64: j.b64, size: j.size });
      el.remove(); // the text lives on in the job until it is decoded
    }
    g.startMs += performance.now() - t1;
  }
})();
