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

export function applySecurityHeaders(response: Response, isApi: boolean): Response {
  const headers = new Headers(response.headers);
  if (!headers.has('X-Content-Type-Options')) {
    headers.set('X-Content-Type-Options', 'nosniff');
  }
  if (!headers.has('X-Frame-Options')) {
    headers.set('X-Frame-Options', 'DENY');
  }
  if (!headers.has('Referrer-Policy')) {
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  }
  if (!headers.has('Permissions-Policy')) {
    headers.set('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
  }
  if (isApi && !headers.has('Cache-Control')) {
    headers.set('Cache-Control', 'no-store');
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const isApi = url.pathname === '/api' || url.pathname.startsWith('/api/');

    let response: Response;
    if (url.pathname === '/api/health') {
      response = new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        },
      });
    } else if (url.pathname === '/api/auth' || url.pathname.startsWith('/api/auth/')) {
      response = await handleAuthRequest(request, env);
    } else if (url.pathname === '/api/account' || url.pathname.startsWith('/api/account/')) {
      response = await handleAccountRequest(request, env);
    } else if (url.pathname === '/api/workspaces' || url.pathname.startsWith('/api/workspaces/')) {
      response = await handleWorkspaceRequest(request, env);
    } else if (url.pathname === '/api/transcription' || url.pathname.startsWith('/api/transcription/')) {
      response = await handleTranscriptionRequest(request, env);
    } else if (url.pathname === '/api/uploads' || url.pathname.startsWith('/api/uploads/')) {
      response = await handleUploadRequest(request, env);
    } else if (url.pathname === '/api/billing' || url.pathname.startsWith('/api/billing/')) {
      response = await handleBillingRequest(request, env);
    } else if (url.pathname.startsWith('/api/')) {
      response = new Response(JSON.stringify({ error: 'not_found' }), {
        status: 404,
        headers: {
          'Content-Type': 'application/json',
        },
      });
    } else {
      response = await env.ASSETS.fetch(request);
    }

    return applySecurityHeaders(response, isApi);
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
