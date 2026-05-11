import { transcribeAudio, listModels } from '../lib/gemini.js';
import {
  saveRecording, updateAudioBlob, updateTranscript,
  updateStatus, getRecording, getSetting, setSetting
} from '../lib/storage.js';

let activeRecordingId = null;
let activeTabId = null;
let resumeBaseBlob = null;

// Auto-save when the recorded tab is closed
chrome.tabs.onRemoved.addListener(async (tabId) => {
  if (activeTabId === tabId && activeRecordingId) {
    console.log('[sw] recorded tab closed, finalizing recording', activeRecordingId);
    try {
      await handleStopRecording();
    } catch (err) {
      console.error('[sw] auto-stop failed:', err);
    }
  }
});

// Auto-save when the recorded tab navigates away (cross-origin nav kills tabCapture stream)
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (activeTabId === tabId && activeRecordingId && changeInfo.url) {
    console.log('[sw] recorded tab navigated, finalizing recording', activeRecordingId);
    try {
      await handleStopRecording();
    } catch (err) {
      console.error('[sw] auto-stop on nav failed:', err);
    }
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg.type) {
    case 'START_RECORDING':
      handleStartRecording(msg.tabId).then(sendResponse).catch((err) => sendResponse({ error: err.message }));
      return true;
    case 'STOP_RECORDING':
      handleStopRecording().then(sendResponse).catch((err) => sendResponse({ error: err.message }));
      return true;
    case 'GET_STATUS':
      sendResponse({ recording: activeRecordingId !== null, recordingId: activeRecordingId });
      return false;
    case 'LIST_MODELS':
      listModels(msg.apiKey).then(sendResponse).catch((err) => sendResponse({ error: err.message }));
      return true;
    case 'RETRANSCRIBE':
      handleRetranscribe(msg.recordingId).then(sendResponse).catch((err) => sendResponse({ error: err.message }));
      return true;
    case 'RESUME_RECORDING':
      handleResumeRecording(msg.recordingId, msg.tabId).then(sendResponse).catch((err) => sendResponse({ error: err.message }));
      return true;
    case 'TAB_STREAM_ENDED':
      if (activeRecordingId) {
        console.log('[sw] tab stream ended, finalizing recording', activeRecordingId);
        handleStopRecording().catch((err) => console.error('[sw] auto-stop on stream-end failed:', err));
      }
      return false;
  }
});

async function handleStartRecording(tabId) {
  if (activeRecordingId) throw new Error('Already recording');

  const tab = await chrome.tabs.get(tabId);
  const streamId = await new Promise((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(id);
    });
  });

  await ensureOffscreenDocument();

  const includeMic = (await getSetting('includeMic')) !== false;
  console.log('[sw] sending OFFSCREEN_START', { streamId, includeMic });
  const result = await chrome.runtime.sendMessage({ type: 'OFFSCREEN_START', streamId, includeMic });
  console.log('[sw] offscreen start result:', result);
  if (!result || result.error) throw new Error(result?.error || 'No response from offscreen');
  if (includeMic && !result.micEnabled) {
    console.warn('[sw] mic was requested but not captured:', result.micError);
  }

  const id = `rec_${Date.now()}`;
  const title = tab.title || `Recording ${new Date().toLocaleString()}`;
  activeRecordingId = id;
  activeTabId = tabId;

  await saveRecording({
    id,
    title,
    createdAt: Date.now(),
    audioBlob: null,
    mimeType: 'audio/webm;codecs=opus'
  });

  setBadge('REC', '#e53935');
  notifyPopup({
    type: 'RECORDING_STARTED',
    recordingId: id,
    micEnabled: result.micEnabled,
    micError: result.micError
  });

  return { ok: true, recordingId: id, micEnabled: result.micEnabled, micError: result.micError };
}

async function handleStopRecording() {
  if (!activeRecordingId) throw new Error('Not recording');
  const id = activeRecordingId;
  activeRecordingId = null;
  activeTabId = null;
  const baseBlob = resumeBaseBlob;
  resumeBaseBlob = null;

  setBadge('', '');

  console.log('[sw] sending OFFSCREEN_STOP');
  const result = await chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP' });
  console.log('[sw] offscreen stop result:', result ? { ok: result.ok, error: result.error, dataLen: result.audioData?.length } : 'null');
  if (!result || result.error) throw new Error(result?.error || 'No response from offscreen');
  if (!result.audioData || result.audioData.length === 0) throw new Error('Empty audio data returned from offscreen');

  const newBlob = new Blob([new Uint8Array(result.audioData)], { type: result.mimeType });
  const audioBlob = baseBlob
    ? new Blob([baseBlob, newBlob], { type: result.mimeType })
    : newBlob;
  console.log('[sw] audio blob size:', audioBlob.size, baseBlob ? `(resumed; base was ${baseBlob.size})` : '');
  await updateAudioBlob(id, audioBlob);
  console.log('[sw] audio blob saved for', id);

  notifyPopup({ type: 'RECORDING_STOPPED', recordingId: id });

  await runTranscription(id, audioBlob, result.mimeType);

  return { ok: true, recordingId: id };
}

async function handleResumeRecording(recordingId, tabId) {
  if (activeRecordingId) throw new Error('Already recording another session');

  const recording = await getRecording(recordingId);
  if (!recording) throw new Error('Recording not found');
  if (!recording.audioBlob) throw new Error('No existing audio to resume from');

  const streamId = await new Promise((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(id);
    });
  });

  await ensureOffscreenDocument();

  const includeMic = (await getSetting('includeMic')) !== false;
  console.log('[sw] sending OFFSCREEN_START (resume)', { streamId, includeMic });
  const result = await chrome.runtime.sendMessage({ type: 'OFFSCREEN_START', streamId, includeMic });
  console.log('[sw] offscreen start (resume) result:', result);
  if (!result || result.error) throw new Error(result?.error || 'No response from offscreen');

  activeRecordingId = recordingId;
  activeTabId = tabId;
  resumeBaseBlob = recording.audioBlob;

  await updateStatus(recordingId, 'recorded');

  setBadge('REC', '#e53935');
  notifyPopup({
    type: 'RECORDING_STARTED',
    recordingId,
    micEnabled: result.micEnabled,
    micError: result.micError,
    resumed: true
  });

  return { ok: true, recordingId, micEnabled: result.micEnabled, micError: result.micError };
}

async function handleRetranscribe(recordingId) {
  const recording = await getRecording(recordingId);
  if (!recording) throw new Error('Recording not found');
  if (!recording.audioBlob) throw new Error('Audio data not available for re-transcription');

  await runTranscription(recordingId, recording.audioBlob, recording.mimeType);
  return { ok: true };
}

async function runTranscription(id, audioBlob, mimeType) {
  await updateStatus(id, 'transcribing');
  notifyPopup({ type: 'STATUS_CHANGED', recordingId: id, status: 'transcribing' });

  try {
    const apiKey = await getSetting('apiKey');
    const model = await getSetting('model') || 'gemini-3-flash-preview';
    if (!apiKey) {
      await updateStatus(id, 'error', 'No API key configured. Open settings (⚙) to add your Gemini API key.');
      notifyPopup({ type: 'STATUS_CHANGED', recordingId: id, status: 'error' });
      return;
    }

    const blob = audioBlob instanceof Blob ? audioBlob : new Blob([audioBlob], { type: mimeType });
    const recording = await getRecording(id);
    const participants = recording?.participants || '';
    const dictionary = (await getSetting('dictionary')) || '';
    const transcript = await transcribeAudio(apiKey, model, blob, { participants, dictionary });
    await updateTranscript(id, transcript);
    notifyPopup({ type: 'TRANSCRIPT_READY', recordingId: id });
  } catch (err) {
    await updateStatus(id, 'error', err.message);
    notifyPopup({ type: 'STATUS_CHANGED', recordingId: id, status: 'error', error: err.message });
  }
}

async function ensureOffscreenDocument() {
  const existing = await chrome.offscreen.hasDocument();
  if (!existing) {
    await chrome.offscreen.createDocument({
      url: chrome.runtime.getURL('offscreen/offscreen.html'),
      reasons: ['USER_MEDIA'],
      justification: 'Capture tab audio for transcription'
    });
  }
}

function setBadge(text, color) {
  chrome.action.setBadgeText({ text });
  if (color) chrome.action.setBadgeBackgroundColor({ color });
}

function notifyPopup(msg) {
  chrome.runtime.sendMessage(msg).catch(() => {});
}
