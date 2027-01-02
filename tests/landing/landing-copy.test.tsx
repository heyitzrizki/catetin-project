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
    'Dengarkan rekamannya. Rapikan naskahnya.',
    'Coba Studio',
    'Buka rekaman',
    'Dengarkan tanpa kehilangan konteks.',
    'JAMINAN PRIVASI SALININ',
    'Diproses di cloud,',
    'datamu tetap milikmu.',
    'Tidak diambil, dijual, atau melatih AI Salinin',
    'Log &amp; analitik tanpa isi percakapan',
    'Kedaluwarsa otomatis &amp; hapus permanen',
    'KENAPA SALININ CLOUD',
    'Salinin Cloud',
    'Layanan Cloud Umum',
    'Apakah Salinin mengambil, membaca, atau melatih AI dari rekaman saya?',
    'Bisakah saya menghapus rekaman dan transkrip cloud saya kapan saja?',
    'Bagaimana aturan Pratinjau Gratis 3 Menit?',
    'Coba dengan berbagai',
    'jenis percakapan.',
    'Jawaban singkat tentang fitur, privasi, dan penyimpanan.',
  ]) assert.match(html, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

  const exportFaq = questions.find(([q]) => q.includes('Format apa saja'));
  assert.ok(exportFaq && exportFaq[1].includes('.salinin; juga mendukung impor arsip lama .catetin'));
  assert.ok(t(exportFaq[1]).includes('.salinin; juga mendukung impor arsip lama .catetin'));

  assert.equal(html.includes('\u2014'), false, 'Landing page copy must not contain em dashes');
  assert.doesNotMatch(html, /\b(?:ElevenLabs|AssemblyAI|Scribe|Whisper)\b|Mode lokal|Gratis Lokal|Salinin Lokal|Catetin Lokal/i);
  assert.doesNotMatch(html.replace(/\.catetin/gi, ''), /catetin/i, 'Only legacy .catetin archive compatibility note may reference catetin');

  const cloudHtml = renderToStaticMarkup(
    <LandingPage onOpenStudio={() => {}} onOpenRecording={() => {}} cloudEnabled={true} />
  );
  assert.ok(cloudHtml.includes('Salinin rekamanmu jadi teks.'));
  assert.ok(cloudHtml.includes('Ubah rekaman panjang menjadi transkrip yang siap diedit.'));
  assert.ok(cloudHtml.includes('Transkripsikan rekaman'));
  assert.ok(cloudHtml.includes('Lihat demo Studio'));
  assert.equal(cloudHtml.includes('segera dibuka'), false, 'Active cloud hero must not claim soon to open');
  assert.equal(cloudHtml.includes('\u2014'), false);
  assert.doesNotMatch(cloudHtml, /\b(?:ElevenLabs|AssemblyAI|Scribe|Whisper)\b|Mode lokal|Gratis Lokal|Salinin Lokal|Catetin Lokal/i);
});

test('landing page renders aligned English cloud-first privacy copy and Salinin tagline when language is set to en', () => {
  setLanguage('en');
  try {
    const html = renderToStaticMarkup(
      <LandingPage onOpenStudio={() => {}} onOpenRecording={() => {}} cloudEnabled={true} />
    );
    for (const copy of [
      'Turn your recordings into text.',
      'Turn long recordings into transcripts ready to edit.',
      'Listen to the recording. Refine the script.',
      'Transcribe recording',
      'View Studio demo',
      'SALININ PRIVACY GUARANTEE',
      'Processed in the cloud,',
      'your data stays yours.',
      'Never harvested, sold, or used to train Salinin AI',
      'Content-free logs &amp; analytics',
      'Automatic expiry &amp; permanent deletion',
      'Salinin Cloud',
      'Typical Cloud Services',
      'Does Salinin harvest, read, or train AI on my recordings?',
      'How does the Free 3-Minute Preview work?',
      'View plans &amp; pricing',
    ]) assert.ok(html.includes(copy), `Missing EN phrase: ${copy}`);
    assert.equal(html.includes('\u2014'), false, 'EN landing page copy must not contain em dashes');
    assert.doesNotMatch(html, /\b(?:ElevenLabs|AssemblyAI|Scribe|Whisper)\b|Local mode|Salinin Local|Catetin Local/i);
    assert.doesNotMatch(html.replace(/\.catetin/gi, ''), /catetin/i);
  } finally {
    setLanguage('id');
  }
});
