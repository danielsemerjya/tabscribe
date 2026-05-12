import { getAllRecordings, getRecording, deleteRecording, getSetting, setSetting, updateParticipants } from '../lib/storage.js';

// DOM refs
const btnSettings = document.getElementById('btn-settings');
const settingsPanel = document.getElementById('settings-panel');
const mainPanel = document.getElementById('main-panel');
const detailPanel = document.getElementById('detail-panel');

const inputApiKey = document.getElementById('input-apikey');
const selectModel = document.getElementById('select-model');
const btnRefreshModels = document.getElementById('btn-refresh-models');
const btnSaveSettings = document.getElementById('btn-save-settings');
const settingsStatus = document.getElementById('settings-status');
const inputIncludeMic = document.getElementById('input-include-mic');
const btnGrantMic = document.getElementById('btn-grant-mic');
const inputRequireParticipants = document.getElementById('input-require-participants');
const inputDictionary = document.getElementById('input-dictionary');

const btnRecord = document.getElementById('btn-record');
const btnRecordLabel = document.getElementById('btn-record-label');
const recordTimer = document.getElementById('record-timer');
const recordingsList = document.getElementById('recordings-list');
const recordingsEmpty = document.getElementById('recordings-empty');
const inputSearch = document.getElementById('input-search');

const btnBack = document.getElementById('btn-back');
const btnSettingsBack = document.getElementById('btn-settings-back');
const btnResume = document.getElementById('btn-resume');
const detailTitle = document.getElementById('detail-title');
const detailStatus = document.getElementById('detail-status');
const detailTranscript = document.getElementById('detail-transcript');
const inputParticipants = document.getElementById('input-participants');
const btnSaveParticipants = document.getElementById('btn-save-participants');
const participantsHint = document.getElementById('participants-hint');
const btnCopy = document.getElementById('btn-copy');
const btnDownloadAudio = document.getElementById('btn-download-audio');
const btnRetranscribe = document.getElementById('btn-retranscribe');
const btnDelete = document.getElementById('btn-delete');

const VISIBLE_RECORDINGS = 3;
const OLD_THRESHOLD_DAYS = 3;

let currentDetailId = null;
let timerInterval = null;
let recordingStartedAt = null;
let isRecording = false;
let showAllRecordings = false;
let setupReady = false;
let searchQuery = '';

// Settings tabs
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.tab-content').forEach((c) => c.classList.toggle('hidden', c.dataset.tab !== tab));
  });
});

// Init
async function init() {
  const [apiKey, model, includeMic, dictionary, requireParticipants] = await Promise.all([
    getSetting('apiKey'), getSetting('model'), getSetting('includeMic'), getSetting('dictionary'),
    getSetting('requireParticipants')
  ]);
  if (apiKey) inputApiKey.value = apiKey;
  inputIncludeMic.checked = includeMic !== false;
  inputRequireParticipants.checked = requireParticipants === true;
  inputDictionary.value = dictionary || '';

  if (apiKey) {
    await loadModels(apiKey, model);
  }

  const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
  if (status?.recording) {
    setRecordingUI(true, status.startedAt);
  }

  await refreshSetupState();
  await renderRecordingsList();
}

// Setup gate
async function refreshSetupState() {
  const apiKey = await getSetting('apiKey');
  const hasApiKey = !!apiKey;

  let micGranted = null;
  try {
    if (navigator.permissions) {
      const res = await navigator.permissions.query({ name: 'microphone' });
      micGranted = res.state === 'granted';
    }
  } catch {
    micGranted = null;
  }

  const includeMic = await getSetting('includeMic');
  const micRequired = includeMic !== false;

  const items = [];
  items.push({ done: hasApiKey, label: hasApiKey ? 'Gemini API key configured' : 'Gemini API key required' });
  if (micRequired) {
    if (micGranted === true) {
      items.push({ done: true, label: 'Microphone permission granted' });
    } else if (micGranted === false) {
      items.push({ done: false, label: 'Microphone permission denied — fix via Options page' });
    } else {
      items.push({ done: false, label: 'Microphone permission not yet granted' });
    }
  }

  const allDone = items.every((i) => i.done);
  setupReady = allDone;

  const banner = document.getElementById('setup-banner');
  const checklist = document.getElementById('setup-checklist');
  checklist.innerHTML = '';
  for (const item of items) {
    const li = document.createElement('li');
    li.className = item.done ? 'done' : 'todo';
    li.textContent = `${item.done ? '✓' : '✗'} ${item.label}`;
    checklist.appendChild(li);
  }
  banner.classList.toggle('hidden', allDone);
  btnRecord.disabled = !allDone && !isRecording;
}

document.getElementById('btn-open-setup').addEventListener('click', () => {
  showSettings();
});

// View switching
function showMain() {
  settingsPanel.classList.add('hidden');
  mainPanel.classList.remove('hidden');
  detailPanel.classList.add('hidden');
}

function showSettings() {
  settingsPanel.classList.remove('hidden');
  mainPanel.classList.add('hidden');
  detailPanel.classList.add('hidden');
}

function showDetail(id) {
  currentDetailId = id;
  settingsPanel.classList.add('hidden');
  mainPanel.classList.add('hidden');
  detailPanel.classList.remove('hidden');
  renderDetail(id);
}

btnSettings.addEventListener('click', async () => {
  if (!settingsPanel.classList.contains('hidden')) {
    showMain();
    await refreshSetupState();
  } else {
    showSettings();
  }
});

btnBack.addEventListener('click', showMain);
btnSettingsBack.addEventListener('click', async () => {
  showMain();
  await refreshSetupState();
});

// Settings
btnSaveSettings.addEventListener('click', async () => {
  const key = inputApiKey.value.trim();
  const model = selectModel.value;

  if (!key) {
    showSettingsStatus('Enter a valid API key', 'err');
    return;
  }

  try {
    await loadModels(key, model);
    await setSetting('apiKey', key);
    await setSetting('model', selectModel.value);
    await setSetting('includeMic', inputIncludeMic.checked);
    await setSetting('requireParticipants', inputRequireParticipants.checked);
    await setSetting('dictionary', inputDictionary.value);
    showSettingsStatus('Saved', 'ok');
    await refreshSetupState();
  } catch (err) {
    showSettingsStatus(err.message, 'err');
  }
});

btnGrantMic.addEventListener('click', () => {
  if (chrome.runtime.openOptionsPage) {
    chrome.runtime.openOptionsPage();
  } else {
    chrome.tabs.create({ url: chrome.runtime.getURL('permissions/permissions.html') });
  }
});

btnRefreshModels.addEventListener('click', async () => {
  const key = inputApiKey.value.trim();
  if (!key) { showSettingsStatus('Enter API key first', 'err'); return; }
  try {
    await loadModels(key, selectModel.value);
    showSettingsStatus('Models refreshed', 'ok');
  } catch (err) {
    showSettingsStatus(err.message, 'err');
  }
});

async function loadModels(apiKey, currentModel) {
  selectModel.innerHTML = '<option value="">Loading…</option>';
  const result = await chrome.runtime.sendMessage({ type: 'LIST_MODELS', apiKey });
  if (result?.error) throw new Error(result.error);

  selectModel.innerHTML = '';
  const models = result || [];
  const DEFAULT = 'gemini-3-flash-preview';

  for (const m of models) {
    const shortName = m.shortName;
    const opt = document.createElement('option');
    opt.value = shortName;
    opt.textContent = m.available === false ? `${shortName} (not in your key)` : shortName;
    if (m.available === false) opt.disabled = true;
    if (shortName === currentModel || (!currentModel && shortName === DEFAULT)) {
      opt.selected = true;
    }
    selectModel.appendChild(opt);
  }
}

function showSettingsStatus(msg, type) {
  settingsStatus.textContent = msg;
  settingsStatus.className = type;
}

// Record
btnRecord.addEventListener('click', async () => {
  if (isRecording) {
    btnRecord.disabled = true;
    try {
      await chrome.runtime.sendMessage({ type: 'STOP_RECORDING' });
    } finally {
      btnRecord.disabled = false;
    }
    setRecordingUI(false);
    await renderRecordingsList();
  } else {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return;
    btnRecord.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ type: 'START_RECORDING', tabId: tab.id });
      if (result?.error) {
        alert(result.error);
        return;
      }
      if (result?.micError) {
        alert(`Warning: microphone not captured.\n\n${result.micError}\n\nGrant mic permission in Settings, or uncheck "Include microphone".`);
      } else if (result?.micEnabled === false && inputIncludeMic.checked) {
        alert('Warning: microphone is OFF for this recording. Grant permission in Settings.');
      }
      setRecordingUI(true, result?.startedAt);
      await renderRecordingsList();
    } catch (err) {
      alert(err.message);
    } finally {
      btnRecord.disabled = false;
    }
  }
});

function setRecordingUI(recording, startedAt = null) {
  isRecording = recording;
  btnRecord.classList.toggle('recording', recording);
  btnRecordLabel.textContent = recording ? 'Stop recording' : 'Record tab';

  if (recording) {
    recordingStartedAt = startedAt || Date.now();
    recordTimer.classList.remove('hidden');
    updateTimer();
    timerInterval = setInterval(updateTimer, 1000);
  } else {
    recordingStartedAt = null;
    clearInterval(timerInterval);
    timerInterval = null;
    recordTimer.classList.add('hidden');
  }
}

function updateTimer() {
  if (!recordingStartedAt) return;
  const elapsed = Math.floor((Date.now() - recordingStartedAt) / 1000);
  const m = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const s = String(elapsed % 60).padStart(2, '0');
  recordTimer.textContent = `${m}:${s}`;
}

// Recordings list
async function renderRecordingsList() {
  const all = await getAllRecordings();
  const query = searchQuery.trim().toLowerCase();
  const recordings = query
    ? all.filter((r) => (r.title || '').toLowerCase().includes(query))
    : all;

  recordingsList.innerHTML = '';
  const toggleBtn = document.getElementById('btn-toggle-older');

  if (all.length === 0) {
    recordingsEmpty.textContent = 'No recordings yet';
    recordingsEmpty.classList.remove('hidden');
    toggleBtn.classList.add('hidden');
    return;
  }
  if (recordings.length === 0) {
    recordingsEmpty.textContent = 'No recordings match your search';
    recordingsEmpty.classList.remove('hidden');
    toggleBtn.classList.add('hidden');
    return;
  }
  recordingsEmpty.classList.add('hidden');

  // While searching, show all matches; otherwise apply the older-than-N collapse
  const showAll = showAllRecordings || query.length > 0;
  const visible = showAll ? recordings : recordings.slice(0, VISIBLE_RECORDINGS);
  for (const rec of visible) {
    recordingsList.appendChild(buildRecordingItem(rec));
  }

  if (query) {
    toggleBtn.classList.add('hidden');
    return;
  }

  const olderCount = recordings.length - VISIBLE_RECORDINGS;
  if (recordings.length > VISIBLE_RECORDINGS) {
    toggleBtn.classList.remove('hidden');
    toggleBtn.textContent = showAllRecordings
      ? 'Hide older recordings'
      : `Show ${olderCount} older recording${olderCount === 1 ? '' : 's'}`;
  } else {
    toggleBtn.classList.add('hidden');
  }
}

inputSearch.addEventListener('input', () => {
  searchQuery = inputSearch.value;
  renderRecordingsList();
});

function buildRecordingItem(rec) {
  const li = document.createElement('li');
  li.className = 'recording-item';
  li.dataset.id = rec.id;

  const date = new Date(rec.createdAt).toLocaleString();
  const sizeMb = rec.audioBlob ? ` · ${(rec.audioBlob.size / 1024 / 1024).toFixed(1)} MB` : '';

  li.innerHTML = `
    <div class="recording-item-info">
      <div class="recording-title">${escapeHtml(rec.title)}</div>
      <div class="recording-meta">${date}${sizeMb}</div>
    </div>
    <span class="recording-status status-${rec.status}">${statusLabel(rec.status)}</span>
  `;
  li.addEventListener('click', () => showDetail(rec.id));
  return li;
}

document.getElementById('btn-toggle-older').addEventListener('click', async () => {
  showAllRecordings = !showAllRecordings;
  await renderRecordingsList();
});

document.getElementById('btn-delete-old').addEventListener('click', async () => {
  const all = await getAllRecordings();
  const cutoff = Date.now() - OLD_THRESHOLD_DAYS * 24 * 60 * 60 * 1000;
  const toDelete = all.filter((r) => r.createdAt < cutoff);
  if (toDelete.length === 0) {
    showSettingsStatus(`No recordings older than ${OLD_THRESHOLD_DAYS} days`, 'ok');
    return;
  }
  if (!confirm(`Delete ${toDelete.length} recording${toDelete.length === 1 ? '' : 's'} older than ${OLD_THRESHOLD_DAYS} days?`)) return;
  for (const r of toDelete) await deleteRecording(r.id);
  showSettingsStatus(`Deleted ${toDelete.length} recording${toDelete.length === 1 ? '' : 's'}`, 'ok');
  await renderRecordingsList();
});

async function renderDetail(id) {
  const rec = await getRecording(id);
  if (!rec) { showMain(); return; }

  detailTitle.textContent = rec.title;
  detailTranscript.textContent = rec.transcript || '';
  inputParticipants.value = rec.participants || '';

  const statusMap = {
    recorded: 'Waiting for transcription…',
    transcribing: 'Transcribing…',
    awaiting_participants: 'Add participants below, then save to start transcription',
    done: rec.costUsd != null
      ? `Transcript ready · ${formatCostUsd(rec.costUsd)}`
      : 'Transcript ready',
    error: `Error: ${rec.error || 'Unknown error'}`
  };
  detailStatus.textContent = statusMap[rec.status] || rec.status;
  detailStatus.className = rec.status;

  const participantsDetails = document.getElementById('participants-details');
  if (rec.status === 'awaiting_participants') {
    participantsDetails.open = true;
  }
  if (rec.status === 'done' && rec.costUsd != null) {
    const inT = rec.usage?.promptTokenCount ?? '?';
    const outT = rec.usage?.candidatesTokenCount ?? '?';
    detailStatus.title = `${rec.transcriptionModel || ''} · ${inT} in / ${outT} out tokens`;
  } else {
    detailStatus.title = '';
  }

  btnCopy.disabled = !rec.transcript;
  btnDownloadAudio.disabled = !rec.audioBlob;
  btnResume.disabled = !rec.audioBlob || isRecording || !setupReady;
  btnResume.title = !rec.audioBlob
    ? 'No existing audio to resume from'
    : isRecording
    ? 'Stop the current recording first'
    : !setupReady
    ? 'Complete setup first'
    : 'Continue recording on the current tab and append to this recording';
}

// Detail actions
btnCopy.addEventListener('click', async () => {
  const rec = await getRecording(currentDetailId);
  if (!rec?.transcript) return;
  await navigator.clipboard.writeText(rec.transcript);
  const orig = btnCopy.textContent;
  btnCopy.textContent = 'Copied!';
  setTimeout(() => { btnCopy.textContent = orig; }, 1500);
});

btnDownloadAudio.addEventListener('click', async () => {
  const rec = await getRecording(currentDetailId);
  if (!rec?.audioBlob) return;
  const url = URL.createObjectURL(rec.audioBlob);
  const a = document.createElement('a');
  a.href = url;
  const safeName = rec.title.replace(/[^a-z0-9\-_ ]/gi, '').trim().replace(/\s+/g, '_') || 'recording';
  a.download = `${safeName}.webm`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
});

btnSaveParticipants.addEventListener('click', async () => {
  if (!currentDetailId) return;
  const value = inputParticipants.value;
  await updateParticipants(currentDetailId, value);

  const rec = await getRecording(currentDetailId);
  const hasValue = !!(value && value.trim());
  if (rec?.status === 'awaiting_participants' && hasValue) {
    participantsHint.textContent = 'Saved. Starting transcription…';
    const result = await chrome.runtime.sendMessage({ type: 'RETRANSCRIBE', recordingId: currentDetailId });
    if (result?.error) {
      alert(result.error);
      participantsHint.textContent = 'After saving, click "Re-transcribe" below to apply names.';
      return;
    }
    await renderDetail(currentDetailId);
    return;
  }

  participantsHint.textContent = 'Saved. Click "Re-transcribe" to apply.';
  setTimeout(() => {
    participantsHint.textContent = 'After saving, click "Re-transcribe" below to apply names.';
  }, 3000);
});

btnResume.addEventListener('click', async () => {
  if (!currentDetailId) return;
  if (isRecording) {
    alert('Stop the current recording first.');
    return;
  }
  if (!setupReady) {
    alert('Complete setup first (API key + mic permission).');
    return;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  if (!confirm(`Resume recording on the current tab?\n\nNew audio will be appended to the existing recording.`)) return;

  btnResume.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({
      type: 'RESUME_RECORDING',
      recordingId: currentDetailId,
      tabId: tab.id
    });
    if (result?.error) {
      alert(result.error);
      return;
    }
    if (result?.micError) {
      alert(`Warning: microphone not captured.\n${result.micError}`);
    }
    showMain();
    setRecordingUI(true, result?.startedAt);
    await renderRecordingsList();
  } finally {
    btnResume.disabled = false;
  }
});

btnRetranscribe.addEventListener('click', async () => {
  if (!currentDetailId) return;
  btnRetranscribe.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ type: 'RETRANSCRIBE', recordingId: currentDetailId });
    if (result?.error) { alert(result.error); return; }
    await renderDetail(currentDetailId);
  } finally {
    btnRetranscribe.disabled = false;
  }
});

btnDelete.addEventListener('click', async () => {
  if (!currentDetailId) return;
  if (!confirm('Delete this recording and transcript?')) return;
  await deleteRecording(currentDetailId);
  currentDetailId = null;
  showMain();
  await renderRecordingsList();
});

// Live updates from service worker — sync handler that delegates to async, returns false so we never claim the response channel
chrome.runtime.onMessage.addListener((msg) => {
  handleSwMessage(msg);
  return false;
});

async function handleSwMessage(msg) {
  if (msg.type === 'RECORDING_STARTED') {
    setRecordingUI(true, msg.startedAt);
    await renderRecordingsList();
  }
  if (msg.type === 'RECORDING_STOPPED') {
    setRecordingUI(false);
    await renderRecordingsList();
  }
  if (msg.type === 'STATUS_CHANGED' || msg.type === 'TRANSCRIPT_READY') {
    await renderRecordingsList();
    if (currentDetailId === msg.recordingId && !detailPanel.classList.contains('hidden')) {
      await renderDetail(currentDetailId);
    }
  }
}

function statusLabel(status) {
  return {
    recorded: 'Recorded',
    transcribing: 'Transcribing…',
    awaiting_participants: 'Needs participants',
    done: 'Done',
    error: 'Error'
  }[status] || status;
}

function formatCostUsd(cost) {
  if (cost == null) return '';
  if (cost < 0.01) return `$${cost.toFixed(4)}`;
  if (cost < 1) return `$${cost.toFixed(3)}`;
  return `$${cost.toFixed(2)}`;
}

function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

init();
