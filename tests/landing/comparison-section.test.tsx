import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { ComparisonSection } from '../../src/components/landing/ComparisonSection';
import { setLanguage } from '../../src/lib/i18n.ts';

test('comparison renders six criteria with Salinin Cloud and Layanan Cloud Umum columns', () => {
  setLanguage('id');
  const html = renderToStaticMarkup(<ComparisonSection />);
  assert.equal((html.match(/scope="row"/g) ?? []).length, 6);
  assert.equal((html.match(/scope="col"/g) ?? []).length, 3);
  assert.match(html, />Salinin Cloud</);
  assert.match(html, />Layanan Cloud Umum</);
  assert.match(html, /href="#pricing"/);
  assert.doesNotMatch(html, /architecture-(local|cloud)\.svg/);
  assert.doesNotMatch(html, /ElevenLabs|AssemblyAI|Scribe|Whisper|Salinin Lokal|Catetin/i);
  assert.equal(html.includes('\u2014'), false);
});

test('comparison keeps criterion, Salinin Cloud, then Layanan Cloud Umum in document order', () => {
  setLanguage('id');
  const html = renderToStaticMarkup(<ComparisonSection />);
  const criterion = html.indexOf('Berkas &amp; isi percakapan');
  const salinin = html.indexOf('Diproses di server pemrosesan audio terenkripsi; tidak dibaca tim, tidak dijual, dan tidak dipakai melatih AI Salinin');
  const general = html.indexOf('Banyak layanan mewajibkan opt-out manual agar audio tidak dipakai untuk peningkatan model');
  assert.ok(criterion >= 0 && criterion < salinin && salinin < general);
});

test('every comparison value carries an explicit accessible column label', () => {
  setLanguage('id');
  const html = renderToStaticMarkup(<ComparisonSection />);
  assert.equal((html.match(/aria-label="Salinin Cloud:/g) ?? []).length, 6);
  assert.equal((html.match(/aria-label="Layanan Cloud Umum:/g) ?? []).length, 6);
});

test('comparison translates column headers and rows to English without vendor names', () => {
  setLanguage('en');
  try {
    const html = renderToStaticMarkup(<ComparisonSection />);
    assert.match(html, />Salinin Cloud</);
    assert.match(html, />Typical Cloud Services</);
    assert.equal((html.match(/aria-label="Salinin Cloud:/g) ?? []).length, 6);
    assert.equal((html.match(/aria-label="Typical Cloud Services:/g) ?? []).length, 6);
    assert.ok(html.includes('Processed on encrypted cloud audio processing servers; not read by our team, never sold, and never used to train Salinin AI'));
    assert.ok(html.includes('View plan details &amp; pricing direction'));
    assert.doesNotMatch(html, /ElevenLabs|AssemblyAI|Scribe|Whisper|Salinin Local|Catetin/i);
    assert.equal(html.includes('\u2014'), false);
  } finally {
    setLanguage('id');
  }
});
