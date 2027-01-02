import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { ComparisonSection } from '../../src/components/landing/ComparisonSection';
import { setLanguage } from '../../src/lib/i18n.ts';

test('comparison renders six criteria with Salinin and Transkrip Manual columns', () => {
  setLanguage('id');
  const html = renderToStaticMarkup(<ComparisonSection />);
  assert.equal((html.match(/scope="row"/g) ?? []).length, 6);
  assert.equal((html.match(/scope="col"/g) ?? []).length, 3);
  assert.match(html, />Salinin</);
  assert.match(html, />Transkrip Manual</);
  assert.match(html, /href="#pricing"/);
  assert.equal(html.includes('Salinin Cloud'), false);
  assert.doesNotMatch(html, /architecture-(local|cloud)\.svg|comparison-(local|cloud)\./);
  assert.doesNotMatch(html, /ElevenLabs|AssemblyAI|Scribe|Whisper|Salinin Lokal|Catetin/i);
  assert.equal(html.includes('\u2014'), false);
});

test('comparison keeps criterion, Salinin, then Transkrip Manual in document order', () => {
  setLanguage('id');
  const html = renderToStaticMarkup(<ComparisonSection />);
  const criterion = html.indexOf('Privasi &amp; pelatihan model');
  const salinin = html.indexOf('Tidak dibaca, dijual, atau dipakai melatih model kami');
  const manual = html.indexOf('Tersebar di berbagai aplikasi catatan dan chat');
  assert.ok(criterion >= 0 && criterion < salinin && salinin < manual);
});

test('every comparison value carries an explicit accessible column label', () => {
  setLanguage('id');
  const html = renderToStaticMarkup(<ComparisonSection />);
  assert.equal((html.match(/aria-label="Salinin:/g) ?? []).length, 6);
  assert.equal((html.match(/aria-label="Transkrip Manual:/g) ?? []).length, 6);
});

test('comparison translates column headers and rows to English without vendor names', () => {
  setLanguage('en');
  try {
    const html = renderToStaticMarkup(<ComparisonSection />);
    assert.match(html, />Salinin</);
    assert.match(html, />Manual Transcription</);
    assert.equal(html.includes('Salinin Cloud'), false);
    assert.equal((html.match(/aria-label="Salinin:/g) ?? []).length, 6);
    assert.equal((html.match(/aria-label="Manual Transcription:/g) ?? []).length, 6);
    assert.ok(html.includes('Never read, sold, or used to train our models'));
    assert.ok(html.includes('View plan &amp; pricing details'));
    assert.doesNotMatch(html, /ElevenLabs|AssemblyAI|Scribe|Whisper|Salinin Local|Catetin/i);
    assert.equal(html.includes('\u2014'), false);
  } finally {
    setLanguage('id');
  }
});
