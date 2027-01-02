import { win } from '../account/dom-setup.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React, { act } from 'react';
import ReactDOM from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { LandingPage } from '../../src/components/LandingPage.tsx';
import { PricingPage } from '../../src/components/pricing/PricingPage.tsx';
import { PrivacyPolicyPage, TermsOfServicePage } from '../../src/components/legal/LegalPages.tsx';
import { AccountCenterView, type AccountCenterViewProps } from '../../src/components/account/AccountCenter.tsx';
import { WorkspaceDashboard } from '../../src/components/dashboard/WorkspaceDashboard.tsx';
import { WorkspaceSidebar } from '../../src/components/dashboard/WorkspaceSidebar.tsx';
import { StartTranscriptionDialog } from '../../src/components/transcription/StartTranscriptionDialog.tsx';
import { RecordingConsentDialog } from '../../src/components/recording/RecordingConsentDialog.tsx';
import { RecordingRecoveryPanel } from '../../src/components/recording/RecordingRecoveryPanel.tsx';
import { ExportDialog } from '../../src/components/dashboard/ExportDialog.tsx';
import { ImportDialog } from '../../src/components/dashboard/ImportDialog.tsx';
import { PRODUCT_IDENTITY } from '../../src/config/product-identity.ts';
import { setLanguage } from '../../src/lib/i18n.ts';

const ROOT = process.cwd();

function stripAllowedCompatReferences(text: string): string {
  return text
    .replace(/\.catetin/gi, '')
    .replace(/https:\/\/catetin-project\.anwars-rizki\.workers\.dev/gi, '')
    .replace(/\bcatetin-brand\b/gi, '');
}

function assertNoCatetinLeak(label: string, html: string) {
  const sanitized = stripAllowedCompatReferences(html);
  assert.doesNotMatch(sanitized, /catetin/i, `Unexpected Catetin leak found in ${label}`);
}

function renderMountedBody(node: React.ReactElement): string {
  win.document.body.innerHTML = '';
  const container = win.document.createElement('div');
  win.document.body.appendChild(container);
  const root = ReactDOM.createRoot(container as any);
  act(() => {
    root.render(node);
  });
  const html = win.document.body.innerHTML;
  act(() => {
    root.unmount();
  });
  win.document.body.innerHTML = '';
  return html;
}

function makeAccountViewProps(): AccountCenterViewProps {
  return {
    status: 'authenticated',
    user: { id: 'u1', name: 'Rani', email: 'rani@example.com' },
    summaryStatus: 'success',
    summary: {
      usage: {
        totals: { local_transcription_completed: 2, transcript_export_completed: 1, catetin_backup_completed: 1 },
        recentDaily: [],
        totalCount: 4,
      },
      sessions: { activeCount: 1 },
    } as any,
    entitlementStatus: 'success',
    entitlement: {
      plan: 'free',
      status: 'none',
      startsAt: null,
      endsAt: null,
      source: null,
      serverNow: '2027-01-02T00:00:00Z',
      features: ['local_workspace', 'standard_exports', 'local_backup'],
    },
    sessionsStatus: 'success',
    sessions: [],
    localStats: { projectCount: 1, recordingCount: 1, totalDurationSec: 60 },
    onBack: () => {},
    onSignOut: async () => {},
    onRevokeOtherSessions: async () => {},
    onRevokeSession: async () => {},
    onDeleteAccount: async () => {},
    onRetry: () => {},
    onOpenPricing: () => {},
    onSignIn: async () => {},
  };
}

test('PRODUCT_IDENTITY, index.html, dan manifest.webmanifest memakai nama Salinin dan tagline resmi', () => {
  assert.equal(PRODUCT_IDENTITY.productName, 'Salinin');
  assert.equal(PRODUCT_IDENTITY.tagline.id, 'Salinin rekamanmu jadi teks.');

  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('Salinin rekamanmu jadi teks.'));
  assertNoCatetinLeak('index.html', indexHtml);

  const manifestRaw = fs.readFileSync(path.join(ROOT, 'public/manifest.webmanifest'), 'utf8');
  const manifest = JSON.parse(manifestRaw);
  assert.equal(manifest.name, 'Salinin');
  assert.equal(manifest.short_name, 'Salinin');
  assert.ok(manifest.description.includes('Salinin rekamanmu jadi teks.'));
  assertNoCatetinLeak('manifest.webmanifest', manifestRaw);
});

test('tidak ada halaman atau dialog user-facing yang masih menampilkan Catetin selain kompatibilitas .catetin (ID dan EN)', () => {
  try {
    for (const lang of ['id', 'en'] as const) {
      setLanguage(lang);

      const landingOff = renderToStaticMarkup(
        <LandingPage onOpenStudio={() => {}} onOpenRecording={() => {}} cloudEnabled={false} />
      );
      if (lang === 'id') {
        assert.ok(landingOff.includes('Salinin rekamanmu jadi teks.'));
      }
      assert.doesNotMatch(landingOff, /catetin/i, `Unexpected Catetin or .catetin leak in LandingPage(cloudEnabled=false, ${lang})`);

      const landingOn = renderToStaticMarkup(
        <LandingPage onOpenStudio={() => {}} onOpenRecording={() => {}} cloudEnabled={true} />
      );
      assert.doesNotMatch(landingOn, /catetin/i, `Unexpected Catetin or .catetin leak in LandingPage(cloudEnabled=true, ${lang})`);

      const pricing = renderToStaticMarkup(
        <PricingPage onOpenStudio={() => {}} onGoHome={() => {}} />
      );
      assert.doesNotMatch(pricing, /catetin/i, `Unexpected Catetin or .catetin leak in PricingPage(${lang})`);

      const privacy = renderToStaticMarkup(
        <PrivacyPolicyPage onBack={() => {}} onOpenPricing={() => {}} />
      );
      assertNoCatetinLeak(`PrivacyPolicyPage(${lang})`, privacy);

      const terms = renderToStaticMarkup(
        <TermsOfServicePage onBack={() => {}} onOpenPricing={() => {}} />
      );
      assertNoCatetinLeak(`TermsOfServicePage(${lang})`, terms);

      const account = renderToStaticMarkup(
        <AccountCenterView {...makeAccountViewProps()} />
      );
      assertNoCatetinLeak(`AccountCenterView(${lang})`, account);

      const sidebar = renderToStaticMarkup(<WorkspaceSidebar />);
      assertNoCatetinLeak(`WorkspaceSidebar(${lang})`, sidebar);

      const dashboard = renderToStaticMarkup(
        <WorkspaceDashboard
          projects={[]}
          folders={[]}
          allRecordings={[]}
          recentRecordings={[]}
          stats={{ projectCount: 0, recordingCount: 0, totalDurationSec: 0, lastUpdatedAt: null }}
          allWorkspaceTags={[]}
          onOpenProject={() => {}}
          onOpenRecording={() => {}}
          onCreateProjectClick={() => {}}
          onOpenRecordingClick={() => {}}
          onTryDemo={() => {}}
          onCreateFolderClick={() => {}}
          onRenameFolderClick={() => {}}
          onDeleteFolderClick={() => {}}
          onManageTagsClick={() => {}}
          onMoveFolderClick={() => {}}
        />
      );
      assertNoCatetinLeak(`WorkspaceDashboard(${lang})`, dashboard);

      const recovery = renderToStaticMarkup(
        <RecordingRecoveryPanel
          sessions={[
            {
              sessionId: 'sess-1',
              targetProjectId: 'proj-1',
              title: 'Rekaman darurat',
              status: 'paused',
              startedAt: 1700000000000,
              lastUpdatedAt: 1700000005000,
              activeDurationMs: 12000,
              mimeType: 'audio/webm',
              archiveChunkCount: 1,
              archiveTotalBytes: 1024,
              segmentCount: 1,
              errorCode: null,
              errorMessage: null,
            },
          ]}
          onRecover={() => {}}
          onDiscard={() => {}}
        />
      );
      assertNoCatetinLeak(`RecordingRecoveryPanel(${lang})`, recovery);

      const exportHtml = renderToStaticMarkup(
        <ExportDialog isOpen={true} onClose={() => {}} scope="workspace" />
      );
      assert.ok(exportHtml.includes('.salinin'));
      assertNoCatetinLeak(`ExportDialog(${lang})`, exportHtml);

      const importHtml = renderToStaticMarkup(
        <ImportDialog isOpen={true} onClose={() => {}} onImportSuccess={() => {}} />
      );
      assert.ok(importHtml.includes('.salinin'));
      assert.ok(importHtml.includes('.catetin'));
      assertNoCatetinLeak(`ImportDialog(${lang})`, importHtml);

      const startDialogHtml = renderMountedBody(
        <StartTranscriptionDialog
          open={true}
          onOpenChange={() => {}}
          projects={[]}
          targetProjectId=""
          onTargetProjectIdChange={() => {}}
          newProjectTitle=""
          onNewProjectTitleChange={() => {}}
          pendingFile={null}
          inspection={null}
          onFileSelected={() => {}}
          selectedMode="preview"
          onModeChange={() => {}}
          cloudConfig={null}
          cloudQuota={null}
          isAuthenticated={false}
          turnstileToken={null}
          onTurnstileToken={() => {}}
          onOpenStudioOnly={() => {}}
          onStartCloud={() => {}}
          onSignInForCloud={() => {}}
          onOpenPricing={() => {}}
        />
      );
      assertNoCatetinLeak(`StartTranscriptionDialog(${lang})`, startDialogHtml);

      const consentHtml = renderMountedBody(
        <RecordingConsentDialog
          open={true}
          capabilities={{
            supported: true,
            isSecureContext: true,
            hasMediaDevices: true,
            hasMediaRecorder: true,
            selectedMimeType: 'audio/webm',
            reason: null,
          }}
          onOpenChange={() => {}}
          onProceed={() => {}}
        />
      );
      assertNoCatetinLeak(`RecordingConsentDialog(${lang})`, consentHtml);
    }
  } finally {
    setLanguage('id');
  }
});
