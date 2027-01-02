import '../account/dom-setup.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { PrivacyPolicyPage, TermsOfServicePage } from '../../src/components/legal/LegalPages.tsx';
import { setLanguage } from '../../src/lib/i18n.ts';

test('PrivacyPolicyPage renders UU PDP disclosures in ID and EN without vendor names, em dashes, or fake certifications', () => {
  try {
    setLanguage('id');
    const idHtml = renderToString(<PrivacyPolicyPage onBack={() => {}} onOpenPricing={() => {}} />);
    assert.ok(idHtml.includes('Kebijakan Privasi Salinin'));
    assert.ok(idHtml.includes('UU PDP'));
    assert.ok(idHtml.includes('30 hari'));
    assert.ok(idHtml.includes('90 hari'));
    assert.ok(idHtml.includes('server pemrosesan audio terenkripsi'));
    assert.equal(idHtml.includes('\u2014'), false);
    assert.doesNotMatch(idHtml, /ElevenLabs|AssemblyAI|Scribe|Whisper|SOC 2|ISO 27001|Catetin/i);

    setLanguage('en');
    const enHtml = renderToString(<PrivacyPolicyPage onBack={() => {}} onOpenPricing={() => {}} />);
    assert.ok(enHtml.includes('Salinin Privacy Policy'));
    assert.ok(enHtml.includes('UU PDP'));
    assert.ok(enHtml.includes('30 days'));
    assert.ok(enHtml.includes('90 days'));
    assert.ok(enHtml.includes('encrypted cloud audio processing servers'));
    assert.equal(enHtml.includes('\u2014'), false);
    assert.doesNotMatch(enHtml, /ElevenLabs|AssemblyAI|Scribe|Whisper|SOC 2|ISO 27001|Catetin/i);
  } finally {
    setLanguage('id');
  }
});

test('TermsOfServicePage renders honest pricing and refund terms in ID and EN without vendor names or em dashes', () => {
  try {
    setLanguage('id');
    const idHtml = renderToString(<TermsOfServicePage onBack={() => {}} onOpenPricing={() => {}} />);
    assert.ok(idHtml.includes('Syarat &amp; Ketentuan Salinin'));
    assert.ok(idHtml.includes('Rp10.000'));
    assert.ok(idHtml.includes('Rp59.000'));
    assert.ok(idHtml.includes('Rp119.000'));
    assert.ok(idHtml.includes('dikembalikan otomatis'));
    assert.equal(idHtml.includes('\u2014'), false);
    assert.doesNotMatch(idHtml, /ElevenLabs|AssemblyAI|Scribe|Whisper|SOC 2|ISO 27001|Catetin/i);

    setLanguage('en');
    const enHtml = renderToString(<TermsOfServicePage onBack={() => {}} onOpenPricing={() => {}} />);
    assert.ok(enHtml.includes('Salinin Terms &amp; Conditions'));
    assert.ok(enHtml.includes('refunded automatically'));
    assert.equal(enHtml.includes('\u2014'), false);
    assert.doesNotMatch(enHtml, /ElevenLabs|AssemblyAI|Scribe|Whisper|SOC 2|ISO 27001|Catetin/i);
  } finally {
    setLanguage('id');
  }
});
