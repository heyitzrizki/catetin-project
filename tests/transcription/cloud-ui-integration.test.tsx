import '../account/dom-setup.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { ContextualUtilityPanel } from '../../src/components/workspace/ContextualUtilityPanel.tsx';
import { AccountCenterView, type AccountCenterViewProps } from '../../src/components/account/AccountCenter.tsx';
import { PricingPage } from '../../src/components/pricing/PricingPage.tsx';
import { setLanguage } from '../../src/lib/i18n.ts';

function baseAccountProps(overrides?: Partial<AccountCenterViewProps>): AccountCenterViewProps {
  return {
    status: 'authenticated',
    user: { id: 'u1', name: 'Rizki', email: 'rizki@example.com', image: null },
    currentSessionId: 's1',
    summaryStatus: 'success',
    summary: {
      user: { id: 'u1', name: 'Rizki', email: 'rizki@example.com', createdAt: '2026-10-01T00:00:00Z' },
      usage: {
        totals: { local_transcription_completed: 0, transcript_export_completed: 0, catetin_backup_completed: 0 },
        recentDaily: [],
        totalCount: 0,
      },
    },
    entitlementStatus: 'success',
    entitlement: null,
    sessionsStatus: 'success',
    sessions: [],
    onBack: () => {},
    onSignOut: () => {},
    onRevokeOtherSessions: async () => {},
    onRevokeSession: async () => {},
    onDeleteAccount: async () => {},
    onRetry: () => {},
    onSignIn: () => {},
    ...overrides,
  };
}

test('ContextualUtilityPanel switches cleanly between disabled honest card and live cloud controls', () => {
  setLanguage('id');
  const common = {
    viewMode: 'naskah' as const,
    onChangeViewMode: () => {},
    segments: [],
    speakerNames: {},
    activeSpeakerFilter: null,
    onSelectSpeakerFilter: () => {},
    onExportTxt: () => {},
    onExportWord: () => {},
    onExportSrt: () => {},
    onCopyAll: () => {},
  };

  // Disabled state shows honest "Belum dibuka"
  const disabledHtml = renderToString(<ContextualUtilityPanel {...common} cloudConfig={null} />);
  assert.ok(disabledHtml.includes('Belum dibuka'));
  assert.equal(disabledHtml.includes('Jalankan Pratinjau 3 Menit'), false);

  // Enabled guest state prompts Google sign-in
  const guestHtml = renderToString(
    <ContextualUtilityPanel
      {...common}
      cloudConfig={{
        cloudEnabled: true,
        previewAvailable: true,
        r2UploadEnabled: true,
        turnstileSiteKey: null,
        paymentEnabled: false,
      }}
      isAuthenticated={false}
    />
  );
  assert.ok(guestHtml.includes('Cloud aktif'));
  assert.ok(guestHtml.includes('Masuk dengan Google'));

  // Enabled authenticated preview state with active job shows preview CTA & 1-click delete
  const previewHtml = renderToString(
    <ContextualUtilityPanel
      {...common}
      cloudConfig={{
        cloudEnabled: true,
        previewAvailable: true,
        r2UploadEnabled: true,
        turnstileSiteKey: null,
        paymentEnabled: false,
      }}
      cloudQuota={{
        planTier: 'free',
        availableSeconds: 0,
        reservedSeconds: 0,
        remainingSpendableSeconds: 0,
        lifetimeUsedSeconds: 0,
        previewUsed: false,
        activePreviewJobs: 0,
        activePaidJobs: 0,
        isSuspended: false,
        retentionGraceUntil: null,
      }}
      isAuthenticated={true}
      canStartCloud={true}
      activeCloudJobId="job_123"
      onDeleteCloudJob={() => {}}
    />
  );
  assert.ok(previewHtml.includes('Jalankan Pratinjau 3 Menit'));
  assert.ok(previewHtml.includes('Hapus dari Cloud'));
  assert.doesNotMatch(previewHtml, /ElevenLabs|AssemblyAI|Scribe|Whisper/i);
  assert.equal(previewHtml.includes('\u2014'), false);

  // Enabled uploading state shows progress percentage
  const uploadingHtml = renderToString(
    <ContextualUtilityPanel
      {...common}
      cloudConfig={{
        cloudEnabled: true,
        previewAvailable: true,
        r2UploadEnabled: true,
        turnstileSiteKey: null,
        paymentEnabled: false,
      }}
      cloudState={{ status: 'uploading', progressPercent: 45 }}
      isAuthenticated={true}
      canStartCloud={true}
    />
  );
  assert.ok(uploadingHtml.includes('45%'));
});

test('AccountCenterView renders Cloud Quota & Jobs Loading, Error, Empty, and Populated states', () => {
  setLanguage('id');

  const loadingHtml = renderToString(
    <AccountCenterView {...baseAccountProps({ cloudQuotaStatus: 'loading', cloudJobsStatus: 'loading' })} />
  );
  assert.ok(loadingHtml.includes('Memuat kuota cloud...'));
  assert.ok(loadingHtml.includes('Memuat riwayat transkripsi cloud...'));

  const errorHtml = renderToString(
    <AccountCenterView
      {...baseAccountProps({
        cloudQuotaStatus: 'error',
        cloudQuotaError: 'Kuota gagal dimuat',
        cloudJobsStatus: 'error',
        cloudJobsError: 'Riwayat gagal dimuat',
        onRetryCloudData: () => {},
      })}
    />
  );
  assert.ok(errorHtml.includes('Kuota gagal dimuat'));
  assert.ok(errorHtml.includes('Riwayat gagal dimuat'));

  const emptyHtml = renderToString(
    <AccountCenterView
      {...baseAccountProps({
        cloudQuotaStatus: 'success',
        cloudQuota: {
          planTier: 'free',
          availableSeconds: 0,
          reservedSeconds: 0,
          remainingSpendableSeconds: 0,
          lifetimeUsedSeconds: 0,
          previewUsed: false,
          activePreviewJobs: 0,
          activePaidJobs: 0,
          isSuspended: false,
          retentionGraceUntil: null,
        },
        cloudJobsStatus: 'success',
        cloudJobs: [],
      })}
    />
  );
  assert.ok(emptyHtml.includes('Belum ada tugas transkripsi cloud yang tersimpan.'));
  assert.ok(emptyHtml.includes('Tersedia (1x)'));

  const populatedHtml = renderToString(
    <AccountCenterView
      {...baseAccountProps({
        cloudQuotaStatus: 'success',
        cloudQuota: {
          planTier: 'pro',
          availableSeconds: 3600,
          reservedSeconds: 0,
          remainingSpendableSeconds: 3600,
          lifetimeUsedSeconds: 600,
          previewUsed: true,
          activePreviewJobs: 0,
          activePaidJobs: 0,
          isSuspended: false,
          retentionGraceUntil: null,
        },
        cloudJobsStatus: 'success',
        cloudJobs: [
          {
            id: 'j1',
            workspaceId: null,
            recordingId: null,
            mode: 'paid',
            status: 'ready',
            provider: 'elevenlabs-scribe',
            fallbackUsed: false,
            mimeType: 'audio/mpeg',
            sizeBytes: 1024,
            probedDurationSeconds: 600,
            reservedSeconds: 600,
            settledSeconds: 600,
            previewUnlocked: true,
            errorCode: null,
            retentionExpiresAt: null,
            providerDeletedAt: null,
            providerDeletionNote: null,
            createdAt: Date.UTC(2026, 11, 28),
            completedAt: Date.UTC(2026, 11, 28),
            transcript: null,
          },
        ],
        onDeleteCloudJob: async () => {},
      })}
    />
  );
  assert.ok(populatedHtml.includes('60 menit'));
  assert.ok(populatedHtml.includes('90 hari'));
  assert.ok(populatedHtml.includes('Hapus permanen'));
  assert.doesNotMatch(populatedHtml, /ElevenLabs|AssemblyAI|Scribe|Whisper/i);
  assert.equal(populatedHtml.includes('\u2014'), false);
});

test('PricingPage with billing enabled shows QRIS/E-wallet on Coba (no VA) and VA on Plus/Pro', () => {
  setLanguage('id');
  const html = renderToString(
    <PricingPage
      onOpenStudio={() => {}}
      onGoHome={() => {}}
      isAuthenticated={true}
      initialBillingStatus={{
        enabled: true,
        clientKey: 'SB-Mid-client-123',
        isProduction: false,
        methodsByTier: {
          coba: ['qris', 'ewallet'],
          plus: ['qris', 'ewallet', 'virtual_account'],
          pro: ['qris', 'ewallet', 'virtual_account'],
        },
      }}
    />
  );

  assert.ok(html.includes('Beli Coba Rp10.000'));
  assert.ok(html.includes('Pilih Salinin Plus'));
  assert.ok(html.includes('Pilih Salinin Pro'));

  // Coba fieldset must NOT contain Virtual Account
  const cobaFieldsetMatch = html.match(/aria-label="Pilih metode pembayaran Coba"[\s\S]*?<\/fieldset>/);
  assert.ok(cobaFieldsetMatch);
  assert.ok(cobaFieldsetMatch[0].includes('QRIS'));
  assert.ok(cobaFieldsetMatch[0].includes('E-wallet'));
  assert.equal(cobaFieldsetMatch[0].includes('Virtual Account'), false);

  // Plus fieldset includes Virtual Account
  const plusFieldsetMatch = html.match(/aria-label="Pilih metode pembayaran Salinin Plus"[\s\S]*?<\/fieldset>/);
  assert.ok(plusFieldsetMatch);
  assert.ok(plusFieldsetMatch[0].includes('Virtual Account'));
  assert.doesNotMatch(html, /ElevenLabs|AssemblyAI|Scribe|Whisper|Catetin/i);
  assert.equal(html.includes('\u2014'), false);
});
