import fs from 'node:fs';
import path from 'node:path';

const audioPath = process.argv[2];
const elevenKey = process.env.ELEVENLABS_API_KEY?.trim() || '';
const assemblyKey = process.env.ASSEMBLYAI_API_KEY?.trim() || '';

if (!audioPath) {
  console.log('Usage: ELEVENLABS_API_KEY=... ASSEMBLYAI_API_KEY=... node scripts/eval-transcription-sample.mjs ./sample.wav');
  process.exit(1);
}

if (!fs.existsSync(audioPath)) {
  console.error(`Audio file not found: ${audioPath}`);
  process.exit(1);
}

if (!elevenKey && !assemblyKey) {
  console.error('Set at least one API key in your environment: ELEVENLABS_API_KEY or ASSEMBLYAI_API_KEY.');
  console.error('Keys are read strictly from process.env and never stored in this repository.');
  process.exit(1);
}

const audioBuffer = fs.readFileSync(audioPath);
const fileName = path.basename(audioPath);

async function runElevenLabs() {
  const started = Date.now();
  const form = new FormData();
  form.append('file', new Blob([audioBuffer]), fileName);
  form.append('model_id', 'scribe_v1');
  form.append('diarize', 'true');
  form.append('language_code', 'ind');

  const res = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
    method: 'POST',
    headers: { 'xi-api-key': elevenKey },
    body: form,
  });
  const elapsedMs = Date.now() - started;
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  }
  const data = await res.json();
  const words = Array.isArray(data.words) ? data.words : [];
  const speakers = new Set(words.map(w => w.speaker_id).filter(Boolean));
  return {
    provider: 'elevenlabs-scribe',
    elapsedMs,
    speakerCount: speakers.size,
    snippet: String(data.text || '').slice(0, 280),
  };
}

async function runAssemblyAI() {
  const started = Date.now();
  const uploadRes = await fetch('https://api.assemblyai.com/v2/upload', {
    method: 'POST',
    headers: { authorization: assemblyKey, 'content-type': 'application/octet-stream' },
    body: audioBuffer,
  });
  if (!uploadRes.ok) {
    throw new Error(`Upload HTTP ${uploadRes.status}: ${await uploadRes.text()}`);
  }
  const { upload_url: uploadUrl } = await uploadRes.json();

  const submitRes = await fetch('https://api.assemblyai.com/v2/transcript', {
    method: 'POST',
    headers: { authorization: assemblyKey, 'content-type': 'application/json' },
    body: JSON.stringify({
      audio_url: uploadUrl,
      language_code: 'id',
      speaker_labels: true,
    }),
  });
  if (!submitRes.ok) {
    throw new Error(`Submit HTTP ${submitRes.status}: ${await submitRes.text()}`);
  }
  const { id } = await submitRes.json();

  let transcript;
  for (let attempt = 0; attempt < 60; attempt++) {
    await new Promise(r => setTimeout(r, 3000));
    const pollRes = await fetch(`https://api.assemblyai.com/v2/transcript/${id}`, {
      headers: { authorization: assemblyKey },
    });
    if (!pollRes.ok) throw new Error(`Poll HTTP ${pollRes.status}: ${await pollRes.text()}`);
    transcript = await pollRes.json();
    if (transcript.status === 'completed' || transcript.status === 'error') break;
  }

  const elapsedMs = Date.now() - started;
  if (!transcript || transcript.status !== 'completed') {
    throw new Error(transcript?.error || 'Transcription timed out or failed');
  }

  // Delete transcript copy after local comparison finishes
  await fetch(`https://api.assemblyai.com/v2/transcript/${id}`, {
    method: 'DELETE',
    headers: { authorization: assemblyKey },
  }).catch(() => {});

  const utterances = Array.isArray(transcript.utterances) ? transcript.utterances : [];
  const speakers = new Set(utterances.map(u => u.speaker).filter(Boolean));
  return {
    provider: 'assemblyai-universal-2',
    elapsedMs,
    speakerCount: speakers.size,
    snippet: String(transcript.text || '').slice(0, 280),
  };
}

async function main() {
  console.log(`Evaluating ${fileName} (${audioBuffer.byteLength} bytes)...`);
  const tasks = [];
  if (elevenKey) tasks.push(runElevenLabs());
  if (assemblyKey) tasks.push(runAssemblyAI());
  const results = await Promise.allSettled(tasks);
  for (const r of results) {
    if (r.status === 'fulfilled') {
      console.log(JSON.stringify(r.value, null, 2));
    } else {
      console.error('EVAL_ERROR:', r.reason instanceof Error ? r.reason.message : String(r.reason));
    }
  }
}

main();
