const btnGrant = document.getElementById('btn-grant');
const btnTest = document.getElementById('btn-test');
const status = document.getElementById('status');
const currentStatus = document.getElementById('current-status');

function setStatus(msg, type) {
  status.textContent = msg;
  status.className = type;
}

async function checkCurrentPermission() {
  if (!navigator.permissions) {
    currentStatus.textContent = 'Permissions API not available — click Test Microphone below to check.';
    return;
  }
  try {
    const result = await navigator.permissions.query({ name: 'microphone' });
    if (result.state === 'granted') {
      currentStatus.innerHTML = '✓ <strong style="color: #188038">Granted</strong> — TabScribe can use your microphone.';
    } else if (result.state === 'denied') {
      currentStatus.innerHTML = '✗ <strong style="color: #d93025">Denied</strong> — see the "denied earlier" section below.';
    } else {
      currentStatus.innerHTML = '⚠ <strong style="color: #f9ab00">Not yet granted</strong> — click "Grant Microphone Access".';
    }
  } catch (err) {
    currentStatus.textContent = `Unable to check: ${err.message}`;
  }
}

btnGrant.addEventListener('click', async () => {
  btnGrant.disabled = true;
  setStatus('Requesting permission… look for a prompt at the top of this page.', '');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    setStatus('✓ Microphone access granted. You can close this tab and start recording in TabScribe — the permission persists.', 'ok');
    await checkCurrentPermission();
  } catch (err) {
    setStatus(`✗ ${err.name}: ${err.message}\n\nFollow the "denied earlier" section below to fix it manually via the lock icon.`, 'err');
  } finally {
    btnGrant.disabled = false;
  }
});

btnTest.addEventListener('click', async () => {
  btnTest.disabled = true;
  setStatus('Testing microphone for 2 seconds…', '');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    source.connect(analyser);
    const data = new Uint8Array(analyser.fftSize);

    let maxLevel = 0;
    const start = Date.now();
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let peak = 0;
      for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
      maxLevel = Math.max(maxLevel, peak);
      if (Date.now() - start < 2000) requestAnimationFrame(tick);
      else {
        stream.getTracks().forEach((t) => t.stop());
        ctx.close();
        if (maxLevel > 5) {
          setStatus(`✓ Microphone working! Peak level: ${maxLevel}/127`, 'ok');
        } else {
          setStatus(`⚠ Permission granted but no audio detected (peak: ${maxLevel}). Speak into the mic and try again.`, 'err');
        }
      }
    };
    tick();
  } catch (err) {
    setStatus(`✗ ${err.name}: ${err.message}`, 'err');
  } finally {
    btnTest.disabled = false;
  }
});

checkCurrentPermission();
