import { savePendingAudio, clearPendingAudio } from '../lib/storage.js';

let mediaRecorder = null;
let audioContext = null;
let tabStream = null;
let micStream = null;
let chunks = [];

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'OFFSCREEN_START') {
    startRecording(msg.streamId, msg.includeMic).then(sendResponse).catch((err) => {
      console.error('[offscreen] start error:', err);
      sendResponse({ error: err.message });
    });
    return true;
  }
  if (msg.type === 'OFFSCREEN_STOP') {
    stopRecording().then(sendResponse).catch((err) => {
      console.error('[offscreen] stop error:', err);
      sendResponse({ error: err.message });
    });
    return true;
  }
});

async function cleanup() {
  if (mediaRecorder) {
    try {
      if (mediaRecorder.state !== 'inactive') mediaRecorder.stop();
    } catch {}
    mediaRecorder = null;
  }
  for (const stream of [tabStream, micStream]) {
    if (stream) {
      try { stream.getTracks().forEach((t) => t.stop()); } catch {}
    }
  }
  tabStream = null;
  micStream = null;
  if (audioContext) {
    try { await audioContext.close(); } catch {}
    audioContext = null;
  }
  chunks = [];
}

async function startRecording(streamId, includeMic = true) {
  await cleanup();
  // Drop any leftover pending blob from a previous (possibly crashed) session
  try { await clearPendingAudio(); } catch {}

  // 1. Capture tab audio
  tabStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId
      }
    }
  });
  console.log('[offscreen] tab stream tracks:', tabStream.getAudioTracks().length);

  // If tab audio ends (tab closed/navigated), notify SW so it can finalize the recording
  for (const track of tabStream.getAudioTracks()) {
    track.onended = () => {
      console.warn('[offscreen] tab audio track ended unexpectedly — notifying SW');
      chrome.runtime.sendMessage({ type: 'TAB_STREAM_ENDED' }).catch(() => {});
    };
  }

  // 2. Capture microphone (optional)
  let micError = null;
  if (includeMic) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
      const tracks = micStream.getAudioTracks();
      console.log('[offscreen] mic stream tracks:', tracks.length, tracks.map((t) => t.label));
    } catch (err) {
      console.warn('[offscreen] mic capture failed:', err.name, err.message);
      micError = `${err.name}: ${err.message}`;
      micStream = null;
    }
  }

  // 3. Mix streams via Web Audio API
  audioContext = new AudioContext();
  const destination = audioContext.createMediaStreamDestination();

  const tabSource = audioContext.createMediaStreamSource(tabStream);
  tabSource.connect(destination);
  // Also route tab audio to speakers so user hears the meeting
  tabSource.connect(audioContext.destination);

  if (micStream) {
    const micSource = audioContext.createMediaStreamSource(micStream);
    micSource.connect(destination);
    // Do NOT connect mic to speakers (no echo/feedback)
  }

  const mixedStream = destination.stream;

  chunks = [];
  mediaRecorder = new MediaRecorder(mixedStream, { mimeType: 'audio/webm;codecs=opus' });
  mediaRecorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  mediaRecorder.start(1000);

  return { ok: true, micEnabled: !!micStream, micError };
}

async function stopRecording() {
  if (!mediaRecorder) return { error: 'Not recording' };

  return new Promise((resolve) => {
    mediaRecorder.onstop = async () => {
      const mimeType = 'audio/webm;codecs=opus';
      const blob = new Blob(chunks, { type: mimeType });
      console.log('[offscreen] final blob size:', blob.size);

      try {
        await savePendingAudio(blob, mimeType);
      } catch (err) {
        console.error('[offscreen] failed to persist pending audio:', err);
        await cleanup();
        resolve({ error: `Failed to persist audio: ${err.message}` });
        return;
      }

      await cleanup();
      resolve({ ok: true, size: blob.size, mimeType });
    };
    mediaRecorder.stop();
  });
}
