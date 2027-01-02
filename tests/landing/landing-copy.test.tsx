import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { LandingPage, questions } from '../../src/components/LandingPage';
import { setLanguage, t } from '../../src/lib/i18n.ts';

test('landing page uses approved hero headline, Salinin tagline, and 100% cloud-first privacy guarantee Indonesian copy without vendor names', () => {
  setLanguage('id');
  const html = renderToStaticMarkup(
    <LandingPage onOpenStudio={() => {}} onOpenRecording={() => {}} cloudEnabled={false} />
  );

  for (const copy of [
    'Salinin rekamanmu jadi teks.',
    'Ubah rekaman panjang menjadi transkrip yang siap diedit.',
    'Dengarkan rekamannya, rapikan pembicaranya, lalu ekspor ke Word, SRT, atau arsip kerja.',
    'Daftar gratis',
    'Coba contoh suara',
    'Tiga langkah kerja yang tenang.',
    'JAMINAN PRIVASI SALININ',
    'Diproses di cloud,',
    'datamu tetap milikmu.',
    'Tidak diambil, dijual, atau melatih model kami',
    'Log &amp; analitik tanpa isi percakapan',
    'Kedaluwarsa otomatis &amp; hapus permanen',
    'PERBANDINGAN PRAKTIS',
    'Kenapa beralih dari ketik manual?',
    'Salinin',
    'Transkrip Manual',
    'Apakah Salinin membaca atau melatih model dari rekaman saya?',
    'Bagaimana cara kerja pratinjau gratis?',
    'Format rekaman apa saja yang bisa diunggah dan diekspor?',
    'Bisakah saya menghapus rekaman dan transkrip saya kapan saja?',
    'Siap merapikan rekaman pertamamu?',
  ]) assert.match(html, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

  assert.equal(html.includes('Salinin Cloud'), false, 'Comparison should label the column Salinin, not Salinin Cloud');
  assert.equal(html.includes('\u2014'), false, 'Landing page copy must not contain em dashes');
  assert.doesNotMatch(html, /\b(?:ElevenLabs|AssemblyAI|Scribe|Whisper)\b|Mode lokal|Gratis Lokal|Salinin Lokal|Catetin Lokal/i);
  assert.doesNotMatch(html, /catetin/i, 'Public landing page must not mention Catetin or .catetin');
  for (const [q, a] of questions) {
    assert.doesNotMatch(q, /catetin/i);
    assert.doesNotMatch(a, /catetin/i);
    assert.equal(t(q).includes('\u2014'), false);
    assert.equal(t(a).includes('\u2014'), false);
  }

  const cloudAuthHtml = renderToStaticMarkup(
    <LandingPage onOpenStudio={() => {}} onOpenRecording={() => {}} isAuthenticated={true} cloudEnabled={true} />
  );
  assert.ok(cloudAuthHtml.includes('Salinin rekamanmu jadi teks.'));
  assert.ok(cloudAuthHtml.includes('Ubah rekaman panjang menjadi transkrip yang siap diedit.'));
  assert.ok(cloudAuthHtml.includes('Transkripsikan rekaman'));
  assert.equal(cloudAuthHtml.includes('segera dibuka'), false, 'Active cloud hero must not claim soon to open');
  assert.equal(cloudAuthHtml.includes('\u2014'), false);
  assert.doesNotMatch(cloudAuthHtml, /\b(?:ElevenLabs|AssemblyAI|Scribe|Whisper)\b|Mode lokal|Gratis Lokal|Salinin Lokal|Catetin/i);

  const authStudioHtml = renderToStaticMarkup(
    <LandingPage onOpenStudio={() => {}} onOpenRecording={() => {}} isAuthenticated={true} cloudEnabled={false} />
  );
  assert.ok(authStudioHtml.includes('Buka Studio'));
});

test('landing page renders aligned English cloud-first privacy copy and Salinin tagline when language is set to en', () => {
  setLanguage('en');
  try {
    const html = renderToStaticMarkup(
      <LandingPage onOpenStudio={() => {}} onOpenRecording={() => {}} isAuthenticated={true} cloudEnabled={true} />
    );
    for (const copy of [
      'Turn your recordings into text.',
      'Turn long recordings into transcripts ready to edit.',
      'Transcribe recording',
      'Try audio sample',
      'Three calm steps from audio to draft.',
      'SALININ PRIVACY GUARANTEE',
      'Processed in the cloud,',
      'your data stays yours.',
      'Never harvested, sold, or used to train our models',
      'Content-free logs &amp; analytics',
      'Automatic expiry &amp; permanent deletion',
      'PRACTICAL COMPARISON',
      'Why switch from manual typing?',
      'Salinin',
      'Manual Transcription',
      'Does Salinin read or train models on my recordings?',
      'How does the free preview work?',
      'Ready to clean up your first recording?',
      'View pricing',
    ]) assert.ok(html.includes(copy), `Missing EN phrase: ${copy}`);
    assert.equal(html.includes('Salinin Cloud'), false);
    assert.equal(html.includes('\u2014'), false, 'EN landing page copy must not contain em dashes');
    assert.doesNotMatch(html, /\b(?:ElevenLabs|AssemblyAI|Scribe|Whisper)\b|Local mode|Salinin Local|Catetin/i);
  } finally {
    setLanguage('id');
  }
});
