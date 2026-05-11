const BASE = 'https://generativelanguage.googleapis.com/v1beta';

export const ALLOWED_MODELS = [
  'gemini-3-flash-preview',
  'gemini-3-pro-preview',
  'gemini-3-1-pro-preview',
  'gemini-3-1-flash-lite'
];

export const DEFAULT_MODEL = 'gemini-3-flash-preview';

export async function listModels(apiKey) {
  const res = await fetch(`${BASE}/models?key=${apiKey}`);
  if (!res.ok) throw new GeminiError(res.status, await res.text());
  const data = await res.json();

  const apiNames = new Set(
    (data.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => m.name.replace('models/', ''))
  );

  // Always return the allowlist in the requested order. Mark each as
  // available=true if the user's key returned it from the API, false otherwise.
  return ALLOWED_MODELS.map((name) => ({
    name: `models/${name}`,
    shortName: name,
    available: apiNames.has(name)
  }));
}

export async function transcribeAudio(apiKey, modelName, audioBlob, options = {}) {
  const INLINE_LIMIT = 18 * 1024 * 1024;
  const mimeType = audioBlob.type || 'audio/webm;codecs=opus';
  const participants = (options.participants || '').trim();
  const dictionary = (options.dictionary || '').trim();

  const participantsBlock = participants
    ? `\n\nKnown participants in this recording (try to match each detected voice to one of these names based on context, speaking style, and what each person says):\n${participants.split('\n').map((n) => '- ' + n.trim()).filter((l) => l.length > 2).join('\n')}\n\nUse these real names in the **Speaker:** labels instead of "Speaker 1" / "Speaker 2". If you cannot confidently match a voice to a specific name, label them as "Unknown speaker A", "Unknown speaker B", etc. Do NOT assign a name unless you are reasonably confident.`
    : '';

  const dictionaryBlock = dictionary
    ? `\n\nVocabulary reference — these proper names, terms, or acronyms may appear in the audio. When you hear something that phonetically matches one of these, spell it EXACTLY as written here:\n${dictionary.split('\n').map((l) => '- ' + l.trim()).filter((l) => l.length > 2).join('\n')}\n\nDo not force these terms into the transcript — only use them when they actually match what is said. They are spelling hints, not a script.`
    : '';

  const prompt = `Transcribe this audio recording verbatim. Critical rules:

1. ONLY transcribe what you can clearly hear. Do NOT invent, guess, or hallucinate content.
2. If the audio is silent, mostly noise, or contains no intelligible speech, respond with exactly:
   "## Notice\\nNo intelligible speech detected in this recording."
   and nothing else.
3. If only short fragments are intelligible, transcribe only those fragments and mark unclear parts as [unintelligible].
4. Transcribe in the original language spoken — do not translate.

If there IS clear speech, format the output as markdown with these sections:

## Participants
List each detected speaker as "Speaker 1", "Speaker 2", etc. If only one speaker, write "Single speaker".

## Transcript
Full transcript with speaker labels where distinguishable:
**Speaker 1:** [exact words]
**Speaker 2:** [exact words]

Mark unclear parts as [unintelligible]. Do not fill in gaps with assumptions.

## Summary
3–5 bullet points: main topics, decisions, action items. Only include what was actually said.${participantsBlock}${dictionaryBlock}`;

  if (audioBlob.size <= INLINE_LIMIT) {
    return generateInline(apiKey, modelName, audioBlob, mimeType, prompt);
  } else {
    const fileUri = await uploadFile(apiKey, audioBlob, mimeType);
    return generateWithFileUri(apiKey, modelName, fileUri, mimeType, prompt);
  }
}

async function generateInline(apiKey, modelName, audioBlob, mimeType, prompt) {
  const base64 = await blobToBase64(audioBlob);
  const body = {
    contents: [{
      parts: [
        { text: prompt },
        { inline_data: { mime_type: mimeType, data: base64 } }
      ]
    }]
  };
  const res = await fetch(`${BASE}/models/${modelName}:generateContent?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new GeminiError(res.status, await res.text());
  const data = await res.json();
  return extractText(data);
}

async function uploadFile(apiKey, audioBlob, mimeType) {
  const startRes = await fetch(`https://generativelanguage.googleapis.com/upload/v1beta/files`, {
    method: 'POST',
    headers: {
      'x-goog-api-key': apiKey,
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': audioBlob.size,
      'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ file: { display_name: 'tabscribe_recording' } })
  });
  if (!startRes.ok) throw new GeminiError(startRes.status, await startRes.text());
  const uploadUrl = startRes.headers.get('X-Goog-Upload-URL');
  if (!uploadUrl) throw new Error('No upload URL returned from Files API');

  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'Content-Length': audioBlob.size,
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize'
    },
    body: audioBlob
  });
  if (!uploadRes.ok) throw new GeminiError(uploadRes.status, await uploadRes.text());
  const fileInfo = await uploadRes.json();
  return fileInfo.file.uri;
}

async function generateWithFileUri(apiKey, modelName, fileUri, mimeType, prompt) {
  const body = {
    contents: [{
      parts: [
        { text: prompt },
        { file_data: { mime_type: mimeType, file_uri: fileUri } }
      ]
    }]
  };
  const res = await fetch(`${BASE}/models/${modelName}:generateContent?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new GeminiError(res.status, await res.text());
  const data = await res.json();
  return extractText(data);
}

function extractText(data) {
  const candidate = (data.candidates || [])[0];
  if (!candidate) throw new Error('No candidates in Gemini response');
  if (candidate.finishReason === 'SAFETY') throw new Error('Content blocked by safety filters');
  const parts = candidate.content?.parts || [];
  return parts.map((p) => p.text || '').join('').trim();
}

async function blobToBase64(blob) {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export class GeminiError extends Error {
  constructor(status, body) {
    let message = `Gemini API error ${status}`;
    try {
      const parsed = JSON.parse(body);
      message = parsed.error?.message || message;
    } catch {}
    super(message);
    this.status = status;
  }
}
