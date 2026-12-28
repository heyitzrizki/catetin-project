import type { Env, ExecutionContext, ScheduledController } from './env.ts';
import { handleAuthRequest } from './auth.ts';
import { handleAccountRequest } from './account.ts';
import { handleWorkspaceRequest } from './workspace/workspace-api.ts';
import { handleTranscriptionRequest } from './transcription/transcription-api.ts';
import { handleUploadRequest } from './storage/r2-upload-api.ts';
import { handleBillingRequest } from './billing/midtrans-billing.ts';
import { AssemblyAIAdapter } from './transcription/assemblyai-adapter.ts';
import { ElevenLabsScribeAdapter } from './transcription/elevenlabs-scribe-adapter.ts';
import {
  expireStaleUploadSessions,
  processCleanupOutbox,
  purgeExpiredTranscriptionJobs,
} from './transcription/deletion-service.ts';

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (url.pathname === '/api/auth' || url.pathname.startsWith('/api/auth/')) {
      return handleAuthRequest(request, env);
    }

    if (url.pathname === '/api/account' || url.pathname.startsWith('/api/account/')) {
      return handleAccountRequest(request, env);
    }

    if (url.pathname === '/api/workspaces' || url.pathname.startsWith('/api/workspaces/')) {
      return handleWorkspaceRequest(request, env);
    }

    if (url.pathname === '/api/transcription' || url.pathname.startsWith('/api/transcription/')) {
      return handleTranscriptionRequest(request, env);
    }

    if (url.pathname === '/api/uploads' || url.pathname.startsWith('/api/uploads/')) {
      return handleUploadRequest(request, env);
    }

    if (url.pathname === '/api/billing' || url.pathname.startsWith('/api/billing/')) {
      return handleBillingRequest(request, env);
    }

    if (url.pathname.startsWith('/api/')) {
      return new Response(JSON.stringify({ error: 'not_found' }), {
        status: 404,
        headers: {
          'Content-Type': 'application/json',
        },
      });
    }

    return env.ASSETS.fetch(request);
  },

  async scheduled(
    controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    const task = (async () => {
      const nowMs = controller?.scheduledTime || Date.now();
      const providers = {
        'elevenlabs-scribe': new ElevenLabsScribeAdapter({
          apiKey: env.ELEVENLABS_API_KEY ?? '',
        }),
        'assemblyai-universal-2': new AssemblyAIAdapter({
          apiKey: env.ASSEMBLYAI_API_KEY ?? '',
        }),
      };

      let purgedCount = 0;
      try {
        const outcomes = await purgeExpiredTranscriptionJobs(
          env.DB,
          providers,
          nowMs,
          50,
          env.AUDIO_BUCKET
        );
        purgedCount = outcomes.length;
      } catch {
        purgedCount = 0;
      }

      const staleUploads = await expireStaleUploadSessions(env.DB, env.AUDIO_BUCKET, nowMs, 50);
      const outbox = await processCleanupOutbox(env.DB, env.AUDIO_BUCKET, nowMs, 50);

      console.log(
        JSON.stringify({
          event: 'scheduled_cleanup_completed',
          cron: controller?.cron ?? '',
          purgedCount,
          expiredUploadSessions: staleUploads.expiredCount,
          recoveredUploadLeases: staleUploads.recoveredLeases,
          outboxCompleted: outbox.completed,
          outboxRescheduled: outbox.rescheduled,
          outboxFailed: outbox.failed,
        })
      );
    })();

    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(task);
    }
    await task;
  },
};
