# Changelog

## 2026-05-12
- Added: setting "Require participant list before transcription". When on, recordings are parked at status `awaiting_participants` after stop; saving participants in the detail view auto-fires transcription. (`popup/popup.html`, `popup/popup.js`, `popup/popup.css`, `background/service_worker.js`)
- Added: estimated transcription cost in USD, computed from Gemini `usageMetadata` and a per-model price table. Shown next to "Transcript ready" in the detail view, with model + token counts on hover. (`lib/gemini.js` `MODEL_PRICING` / `estimateCostUsd`, `lib/storage.js` `updateTranscript`, `background/service_worker.js`, `popup/popup.js` `formatCostUsd`)
- Changed: Gemini transcription prompt no longer asks for a Summary section. Output is Participants + Transcript only. (`lib/gemini.js`)
- Changed: offscreen document now writes the captured audio Blob directly to IndexedDB instead of serializing bytes over `chrome.runtime.sendMessage`. Removes the ~64 MB messaging ceiling and the ~10× memory blowup from `Array.from(uint8Array)`. (`offscreen/offscreen.html` module script, `offscreen/offscreen.js`, `lib/storage.js` `savePendingAudio`/`getPendingAudio`/`clearPendingAudio`, `background/service_worker.js`)
- Fixed: recording timer reset to 00:00 every time the popup was closed and reopened. Service worker now tracks `recordingStartedAt` and returns it via `GET_STATUS` / `RECORDING_STARTED`; popup computes elapsed time from that timestamp. (`background/service_worker.js`, `popup/popup.js` `setRecordingUI` / `updateTimer`)
