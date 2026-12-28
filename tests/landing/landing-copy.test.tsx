import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { LandingPage } from '../../src/components/LandingPage';
import { setLanguage } from '../../src/lib/i18n.ts';

test('landing page uses aligned local-free and upcoming cloud Indonesian copy', () => {
  setLanguage('id');
  const html = renderToStaticMarkup(<LandingPage onOpenStudio={() => {}} onOpenRecording={() => {}} />);

  for (const copy of [
    'Dengarkan tanpa kehilangan konteks.',
    'Mode lokal tanpa unggah',
    'Mode cloud hanya atas pilihanmu',
    'Retensi jelas &amp; kontrol hapus',
    'LOKAL ATAU CLOUD',
    'Catetin Lokal',
    'Catetin Cloud',
    'DI SERVER CLOUD',
    'Bagaimana aturan pratinjau cloud gratis?',
    'Bisakah saya menghapus data cloud saya?',
    'Coba dengan berbagai',
    'jenis percakapan.',
    'Jawaban singkat tentang fitur, privasi, dan penyimpanan.',
  ]) assert.match(html, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

  assert.equal(html.includes('—'), false, 'Landing page copy must not contain em dashes');
  assert.doesNotMatch(html, /Audio tidak diunggah|Layanan cloud|Tergantung penyedia|Audio tanpa upload|DI INFRASTRUKTUR PENYEDIA|Beri setiap suara tempatnya/);
});

test('landing page renders aligned English copy when language is set to en', () => {
  setLanguage('en');
  try {
    const html = renderToStaticMarkup(<LandingPage onOpenStudio={() => {}} onOpenRecording={() => {}} />);
    for (const copy of [
      'Local mode runs free in your browser with no account required.',
      'Local mode with zero uploads',
      'Cloud mode only when you choose',
      'Clear retention &amp; deletion controls',
      'Catetin Local',
      'Catetin Cloud',
      'How does the free cloud preview work?',
      'Can I delete my cloud data?',
      'View plans &amp; pricing',
    ]) assert.ok(html.includes(copy), `Missing EN phrase: ${copy}`);
    assert.equal(html.includes('—'), false, 'EN landing page copy must not contain em dashes');
  } finally {
    setLanguage('id');
  }
});
