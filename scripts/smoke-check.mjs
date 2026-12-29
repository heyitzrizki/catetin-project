const targetBase = (process.argv[2] || 'https://catetin-project.anwars-rizki.workers.dev').replace(/\/+$/, '');

const SECRET_PATTERNS = [
  /MIDTRANS_SERVER_KEY/i,
  /ELEVENLABS_API_KEY/i,
  /ASSEMBLYAI_API_KEY/i,
  /BETTER_AUTH_SECRET/i,
  /R2_SECRET_ACCESS_KEY/i,
  /GOOGLE_CLIENT_SECRET/i,
  /TURNSTILE_SECRET_KEY/i,
];

function checkSecurityHeaders(res, label, requireNoStore) {
  const errors = [];
  if (res.headers.get('x-content-type-options') !== 'nosniff') {
    errors.push(`${label}: missing X-Content-Type-Options: nosniff`);
  }
  if (res.headers.get('x-frame-options') !== 'DENY') {
    errors.push(`${label}: missing X-Frame-Options: DENY`);
  }
  if (res.headers.get('referrer-policy') !== 'strict-origin-when-cross-origin') {
    errors.push(`${label}: missing Referrer-Policy: strict-origin-when-cross-origin`);
  }
  if (!(res.headers.get('permissions-policy') || '').includes('microphone=(self)')) {
    errors.push(`${label}: Permissions-Policy must allow microphone=(self)`);
  }
  if (requireNoStore && !(res.headers.get('cache-control') || '').includes('no-store')) {
    errors.push(`${label}: API response must set Cache-Control: no-store`);
  }
  return errors;
}

function checkNoSecrets(bodyText, label) {
  const errors = [];
  for (const re of SECRET_PATTERNS) {
    if (re.test(bodyText)) {
      errors.push(`${label}: leaked secret identifier matching ${re}`);
    }
  }
  return errors;
}

async function run() {
  console.log(`Running Catetin smoke check against ${targetBase}`);
  const failures = [];

  const checks = [
    {
      path: '/api/health',
      isApi: true,
      validate: async res => {
        const text = await res.text();
        if (res.status !== 200) return [`/api/health returned ${res.status}`];
        const data = JSON.parse(text);
        if (data?.ok !== true) return [`/api/health expected { ok: true }, got ${text}`];
        return checkNoSecrets(text, '/api/health');
      },
    },
    {
      path: '/api/transcription/config',
      isApi: true,
      validate: async res => {
        const text = await res.text();
        if (res.status !== 200) return [`/api/transcription/config returned ${res.status}`];
        JSON.parse(text);
        return checkNoSecrets(text, '/api/transcription/config');
      },
    },
    {
      path: '/api/billing/status',
      isApi: true,
      validate: async res => {
        const text = await res.text();
        if (res.status !== 200) return [`/api/billing/status returned ${res.status}`];
        JSON.parse(text);
        return checkNoSecrets(text, '/api/billing/status');
      },
    },
    {
      path: '/',
      isApi: false,
      validate: async res => {
        const text = await res.text();
        if (res.status !== 200) return [`/ returned ${res.status}`];
        if (!text.toLowerCase().includes('<div id="root">')) return ['/: missing SPA root element'];
        return checkNoSecrets(text, '/');
      },
    },
  ];

  for (const check of checks) {
    const url = `${targetBase}${check.path}`;
    try {
      const res = await fetch(url, { redirect: 'follow' });
      const headerErrors = checkSecurityHeaders(res, check.path, check.isApi);
      const bodyErrors = await check.validate(res);
      const all = [...headerErrors, ...bodyErrors];
      if (all.length === 0) {
        console.log(`PASS ${check.path} (${res.status})`);
      } else {
        console.error(`FAIL ${check.path}:`, all);
        failures.push(...all);
      }
    } catch (err) {
      const msg = `${check.path}: ${err instanceof Error ? err.message : String(err)}`;
      console.error(`FAIL ${msg}`);
      failures.push(msg);
    }
  }

  if (failures.length > 0) {
    console.error(`Smoke check failed with ${failures.length} issue(s).`);
    process.exit(1);
  }
  console.log('Smoke check passed.');
}

run();
