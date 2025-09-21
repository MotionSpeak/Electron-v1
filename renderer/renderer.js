// renderer.js — Drop this in (assumes hands.js is loaded via <script> in index.html)
document.addEventListener("DOMContentLoaded", () => {
  console.log("DOM loaded, statsList =", document.getElementById("statsList"));
});
// Dataset and state
let dataset = { labels: [], vectors: [] };
let inferOn = false;
let lastKeypoints = null;
let lastInfer = 0;  // add this


function updateStatsUI() {
  const statsList = document.getElementById("statsList");
  if (!statsList) {
    console.warn("[MotionSpeak] #statsList not found, skipping update");
    console.trace();
    return;
  }

  statsList.innerHTML = ""; // ✅ now safe
  for (const [label, samples] of Object.entries(dataset)) {
    const li = document.createElement("li");
    li.textContent = `${label}: ${samples.length} samples`;
    statsList.appendChild(li);
  }
}


document.addEventListener('DOMContentLoaded', () => {

  console.log("[MotionSpeak] DOM ready, initializing...");


  // Basic DOM refs (robust checking)
  const video = document.getElementById('video');
  const overlay = document.getElementById('overlay');
  const labelInput = document.getElementById('labelInput');
  const collectBtn = document.getElementById('collectBtn');
  const trainBtn = document.getElementById('trainBtn');
  const saveBtn = document.getElementById('saveBtn');
  const loadBtn = document.getElementById('loadBtn');
  const clearBtn = document.getElementById('clearBtn');
  const toggleInfer = document.getElementById('toggleInfer');
  const statsEl = document.getElementById('stats');
  const recognizedEl = document.getElementById('recognized');

  const statsList = document.getElementById("statsList");

  // Diagnostics: ensure elements exist
  const required = { video, overlay, labelInput, collectBtn, toggleInfer, statsEl, recognizedEl };
  for (const [k, v] of Object.entries(required)) {
    if (!v) console.error(`[MotionSpeak] Missing element: ${k}`);
  }

  /** 
   * @info Camera listing and selection 
   * */
  async function listCameras() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const videoDevices = devices.filter((d) => d.kind === "videoinput");

    // Tell main process to rebuild the camera menu
    window.electronAPI.sendCameras(videoDevices);
  }

  // Refresh request from menu
  window.electronAPI.onRefreshCameras(() => {
    listCameras();
  });

  // When a camera is selected from the menu
  window.electronAPI.onSelectCamera((deviceId) => {
    startCamera(deviceId); // reuse your existing startCamera()
  });

  /** */
  let datasetStats = {}; // keep track of counts per label

  // function updateStatsUI() {
  //   const statsList = document.getElementById("statsList");

  //   if (!statsList) {
  //     // Defensive: don't throw — warn + show stack so we can find the culprit
  //     console.warn('[MotionSpeak] updateStatsUI called but #statsList not found. document.readyState=', document.readyState);
  //     console.trace(); // shows call stack
  //     return;
  //   }

  //   statsList.innerHTML = "";

  //   if (Object.keys(datasetStats).length === 0) {
  //     statsList.innerHTML = "<li>No samples yet</li>";
  //     return;
  //   }

  //   for (const [label, count] of Object.entries(datasetStats)) {
  //     const li = document.createElement("li");
  //     li.textContent = `${label}: ${count} samples`;
  //     statsList.appendChild(li);
  //   }
  // }

  // Example: when collecting a sample
  document.getElementById("collectBtn").addEventListener("click", () => {
    const label = document.getElementById("labelInput").value.trim();
    if (!label) return alert("Enter a label first!");

    // here you would actually push sample into your KNN/dataset
    datasetStats[label] = (datasetStats[label] || 0) + 1;

    updateStatsUI();
  });

  // Prevent the canvas from capturing mouse/keyboard events (common cause)
  if (overlay) {
    overlay.style.pointerEvents = 'none';
  }

  // If there are duplicate elements with same id — detect & warn (helps debug)
  function warnDuplicateIds() {
    const ids = ['labelInput', 'collectBtn', 'toggleInfer', 'stats', 'recognized'];
    ids.forEach(id => {
      const matches = document.querySelectorAll(`#${id}`);
      if (matches.length > 1) {
        console.warn(`[MotionSpeak] Multiple elements found with id="${id}". Keep only one.`);
      }
    });
  }
  warnDuplicateIds();

  // KNN classifier
  function knnPredict(vector, k = 5) {
    if (!dataset.vectors.length) return null;
    const dists = dataset.vectors.map((v, i) => {
      let s = 0;
      for (let j = 0; j < v.length; j++) {
        const d = v[j] - vector[j];
        s += d * d;
      }
      return { i, d: Math.sqrt(s), label: dataset.labels[i] };
    });
    dists.sort((a, b) => a.d - b.d);
    const top = dists.slice(0, Math.min(k, dists.length));
    const counts = {};
    top.forEach(t => counts[t.label] = (counts[t.label] || 0) + 1);
    let best = null, bestC = 0;
    for (const lbl in counts) {
      if (counts[lbl] > bestC) { best = lbl; bestC = counts[lbl]; }
    }
    return best;
  }

  function updateStats() {
    if (!statsEl) return;
    const total = dataset.labels.length;
    const unique = new Set(dataset.labels).size;
    statsEl.textContent = `Samples: ${total}  —  Unique labels: ${unique}`;
  }

  // Normalize 21 landmarks -> 42-d vector relative to bbox center & scale
  function normalizeKeypoints(landmarks) {
    const xs = landmarks.map(p => p.x);
    const ys = landmarks.map(p => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const width = (maxX - minX) || 1;
    const height = (maxY - minY) || 1;
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const vec = [];
    for (const p of landmarks) {
      vec.push((p.x - cx) / width);
      vec.push((p.y - cy) / height);
    }
    return vec;
  }

  // Set up MediaPipe Hands (requires hands.js loaded in HTML)
  if (typeof Hands === 'undefined') {
    console.error('[MotionSpeak] MediaPipe Hands not found. Ensure <script src=".../hands.js"></script> is in index.html.');
    if (recognizedEl) recognizedEl.textContent = 'MediaPipe missing';
    return;
  }

  const hands = new Hands({
    locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`
  });

  hands.setOptions({
    maxNumHands: 1,
    modelComplexity: 0,
    minDetectionConfidence: 0.7,
    minTrackingConfidence: 0.5,
  });

  hands.onResults(onResults);

  // Camera: start only after video element exists
  async function startCamera() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480 },
        audio: false
      });
      video.srcObject = stream;
      await video.play();
      // ensure overlay has right size
      overlay.width = video.videoWidth || 640;
      overlay.height = video.videoHeight || 480;
      requestAnimationFrame(loop);
      console.log('[MotionSpeak] Camera started');
    } catch (err) {
      console.error('[MotionSpeak] Camera error:', err);
      alert('Camera failed: ' + err.message);
    }
  }

  let running = false;

  async function loop() {
    if (!video.paused && !video.ended) {
      await hands.send({ image: video }); // send frame to MediaPipe
      requestAnimationFrame(loop);     // keep looping
    }
  }

  const HAND_CONNECTIONS = [
    [0, 1], [1, 2], [2, 3], [3, 4],       // Thumb
    [0, 5], [5, 6], [6, 7], [7, 8],       // Index
    [0, 9], [9, 10], [10, 11], [11, 12],  // Middle
    [0, 13], [13, 14], [14, 15], [15, 16],// Ring
    [0, 17], [17, 18], [18, 19], [19, 20] // Pinky
  ];

  let prevLandmarks = null;
  const SMOOTHING = 0.7; // 0 = no smoothing, 1 = fully previous frame

  function smoothLandmarks(current) {
    if (!prevLandmarks) {
      prevLandmarks = current.map(p => ({ ...p }));
      return current;
    }

    return current.map((p, i) => {
      const prev = prevLandmarks[i];

      if (!p || !prev) {
        return p || prev || { x: 0, y: 0, z: 0 };
      }

      return {
        x: prev.x * SMOOTHING + p.x * (1 - SMOOTHING),
        y: prev.y * SMOOTHING + p.y * (1 - SMOOTHING),
        z: prev.z * SMOOTHING + p.z * (1 - SMOOTHING),
      };
    });
  }

  function onResults(results) {
    const ctx = overlay.getContext('2d');
    ctx.clearRect(0, 0, overlay.width, overlay.height);

    if (!results.multiHandLandmarks || results.multiHandLandmarks.length === 0) {
      lastKeypoints = null;
      if (!inferOn) recognizedEl.textContent = '—';
      return;
    }

    let landmarks = results.multiHandLandmarks[0];
    landmarks = smoothLandmarks(landmarks);
    prevLandmarks = landmarks;
    lastKeypoints = landmarks;

    // Draw lines
    ctx.strokeStyle = 'lime';
    ctx.lineWidth = 2;
    HAND_CONNECTIONS.forEach(([start, end]) => {
      const p1 = landmarks[start];
      const p2 = landmarks[end];
      if (!p1 || !p2) return;
      ctx.beginPath();
      ctx.moveTo(p1.x * overlay.width, p1.y * overlay.height);
      ctx.lineTo(p2.x * overlay.width, p2.y * overlay.height);
      ctx.stroke();
    });

    // Draw dots
    ctx.fillStyle = 'red';
    for (const p of landmarks) {
      if (!p) continue;
      ctx.beginPath();
      ctx.arc(p.x * overlay.width, p.y * overlay.height, 4, 0, 2 * Math.PI);
      ctx.fill();
    }


    // Inference
    if (inferOn) {
      const now = performance.now();
      if (now - lastInfer > 300) {
        lastInfer = now;
        const vec = normalizeKeypoints(landmarks);
        const pred = knnPredict(vec);
        recognizedEl.textContent = pred || "—";
      }
    } else {
      recognizedEl.textContent = 'Hand detected 👋';
    }
  }

  const MAX_SAMPLES = 400;
  // UI wiring: defensive checks and helpful console logs
  if (collectBtn) {
    collectBtn.addEventListener('click', () => {

      if (dataset.labels.length >= MAX_SAMPLES) {
        alert(`Dataset full (max ${MAX_SAMPLES} samples).`);
        return;
      }

      if (!lastKeypoints) { alert('No hand detected. Place your hand in view.'); return; }
      const label = (labelInput && labelInput.value || '').trim();
      if (!label) { labelInput && labelInput.focus(); alert('Enter a label (e.g. A)'); return; }
      const vec = normalizeKeypoints(lastKeypoints);
      dataset.labels.push(label);
      dataset.vectors.push(vec);
      updateStats();
      console.log(`[MotionSpeak] Collected sample for "${label}" (total ${dataset.labels.length})`);
    });
  } else {
    console.warn('[MotionSpeak] collectBtn not found');
  }

  if (labelInput) {
    // pressing Enter collects a sample
    labelInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        collectBtn && collectBtn.click();
      }
    });
  }

  if (toggleInfer) {
    toggleInfer.addEventListener('click', () => {
      inferOn = !inferOn;
      toggleInfer.textContent = inferOn ? 'Stop Inference' : 'Start Inference';
      if (!inferOn) recognizedEl.textContent = '—';
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      dataset = { labels: [], vectors: [] };
      updateStats();
      alert('Cleared dataset');
    });
  }

  // Save / Load (uses preload fsApi if present)
  if (saveBtn) {
    saveBtn.addEventListener('click', () => {
      if (typeof window.fsApi !== 'undefined' && window.fsApi.writeJson) {
        try {
          window.fsApi.writeJson('model-data.json', dataset);
          alert('Saved dataset to model-data.json');
        } catch (e) {
          alert('Save failed: ' + e.message);
        }
      } else {
        // fallback: download as file
        const blob = new Blob([JSON.stringify(dataset)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'model-data.json';
        a.click();
        URL.revokeObjectURL(url);
        alert('Downloaded dataset.json (no fsApi available)');
      }
    });
  }

  if (loadBtn) {
    loadBtn.addEventListener('click', () => {
      if (typeof window.fsApi !== 'undefined' && window.fsApi.readJson) {
        try {
          const d = window.fsApi.readJson('model-data.json');
          if (!d) { alert('No model-data.json found'); return; }
          dataset = d;
          updateStats();
          alert('Loaded dataset from model-data.json');
        } catch (e) {
          alert('Load failed: ' + e.message);
        }
      } else {
        // fallback: open file picker
        const inp = document.createElement('input');
        inp.type = 'file';
        inp.accept = 'application/json';
        inp.onchange = (ev) => {
          const f = ev.target.files[0];
          if (!f) return;
          const r = new FileReader();
          r.onload = () => {
            try {
              dataset = JSON.parse(r.result);
              updateStats();
              alert('Loaded dataset from file');
            } catch (err) { alert('Parse failed: ' + err.message); }
          };
          r.readAsText(f);
        };
        inp.click();
      }
    });
  }

  // Start camera last
  startCamera();
  updateStats();
});
