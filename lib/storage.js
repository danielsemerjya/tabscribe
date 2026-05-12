const DB_NAME = 'tabscribe';
const DB_VERSION = 1;
const STORE_RECORDINGS = 'recordings';
const STORE_SETTINGS = 'settings';

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_RECORDINGS)) {
        const store = db.createObjectStore(STORE_RECORDINGS, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(db, storeName, mode, fn) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    const req = fn(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveRecording({ id, title, createdAt, audioBlob, mimeType }) {
  const db = await openDB();
  await tx(db, STORE_RECORDINGS, 'readwrite', (store) =>
    store.put({ id, title, createdAt, audioBlob, mimeType, status: 'recorded', transcript: null })
  );
}

export async function updateParticipants(id, participants) {
  const db = await openDB();
  const recording = await tx(db, STORE_RECORDINGS, 'readonly', (store) => store.get(id));
  if (!recording) throw new Error(`Recording ${id} not found`);
  recording.participants = participants;
  await tx(db, STORE_RECORDINGS, 'readwrite', (store) => store.put(recording));
}

export async function updateAudioBlob(id, audioBlob) {
  const db = await openDB();
  const recording = await tx(db, STORE_RECORDINGS, 'readonly', (store) => store.get(id));
  if (!recording) throw new Error(`Recording ${id} not found`);
  recording.audioBlob = audioBlob;
  recording.status = 'recorded';
  await tx(db, STORE_RECORDINGS, 'readwrite', (store) => store.put(recording));
}

export async function updateTranscript(id, transcript, meta = {}) {
  const db = await openDB();
  const recording = await tx(db, STORE_RECORDINGS, 'readonly', (store) => store.get(id));
  if (!recording) throw new Error(`Recording ${id} not found`);
  recording.transcript = transcript;
  recording.status = 'done';
  if (meta.usage) recording.usage = meta.usage;
  if (meta.costUsd !== undefined) recording.costUsd = meta.costUsd;
  if (meta.model) recording.transcriptionModel = meta.model;
  await tx(db, STORE_RECORDINGS, 'readwrite', (store) => store.put(recording));
}

export async function updateStatus(id, status, error = null) {
  const db = await openDB();
  const recording = await tx(db, STORE_RECORDINGS, 'readonly', (store) => store.get(id));
  if (!recording) throw new Error(`Recording ${id} not found`);
  recording.status = status;
  if (error) recording.error = error;
  await tx(db, STORE_RECORDINGS, 'readwrite', (store) => store.put(recording));
}

export async function getRecording(id) {
  const db = await openDB();
  return tx(db, STORE_RECORDINGS, 'readonly', (store) => store.get(id));
}

export async function getAllRecordings() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_RECORDINGS, 'readonly');
    const store = transaction.objectStore(STORE_RECORDINGS);
    const index = store.index('createdAt');
    const req = index.getAll();
    req.onsuccess = () => resolve((req.result || []).reverse());
    req.onerror = () => reject(req.error);
  });
}

export async function deleteRecording(id) {
  const db = await openDB();
  await tx(db, STORE_RECORDINGS, 'readwrite', (store) => store.delete(id));
}

const PENDING_AUDIO_KEY = '_pendingAudio';

export async function savePendingAudio(audioBlob, mimeType) {
  const db = await openDB();
  await tx(db, STORE_SETTINGS, 'readwrite', (store) =>
    store.put({ audioBlob, mimeType }, PENDING_AUDIO_KEY)
  );
}

export async function getPendingAudio() {
  const db = await openDB();
  return tx(db, STORE_SETTINGS, 'readonly', (store) => store.get(PENDING_AUDIO_KEY));
}

export async function clearPendingAudio() {
  const db = await openDB();
  await tx(db, STORE_SETTINGS, 'readwrite', (store) => store.delete(PENDING_AUDIO_KEY));
}

export async function getSetting(key) {
  const db = await openDB();
  return tx(db, STORE_SETTINGS, 'readonly', (store) => store.get(key));
}

export async function setSetting(key, value) {
  const db = await openDB();
  await tx(db, STORE_SETTINGS, 'readwrite', (store) => store.put(value, key));
}
