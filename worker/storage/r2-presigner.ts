import type { Env } from '../env.ts';

export interface PresignR2UrlInput {
  accountId: string;
  bucketName: string;
  accessKeyId: string;
  secretAccessKey: string;
  method: 'PUT' | 'GET';
  objectKey: string;
  queryParams?: Record<string, string>;
  expiresInSeconds?: number;
  now?: Date;
}

export interface PresignedR2UrlResult {
  url: string;
  expiresAt: number;
}

const textEncoder = new TextEncoder();

export function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    ch => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function sha256Hex(message: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(message));
  return bytesToHex(new Uint8Array(digest));
}

async function hmacSha256(keyBytes: Uint8Array, message: string): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, textEncoder.encode(message));
  return new Uint8Array(sig);
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString();
  // YYYY-MM-DDTHH:mm:ss.sssZ -> YYYYMMDDTHHMMSSZ
  const dateStamp = `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}`;
  const timeStamp = `${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`;
  return {
    amzDate: `${dateStamp}T${timeStamp}Z`,
    dateStamp,
  };
}

export function isR2PresignConfigured(env: Env): boolean {
  return Boolean(
    env.R2_ACCOUNT_ID?.trim() &&
      env.R2_BUCKET_NAME?.trim() &&
      env.R2_ACCESS_KEY_ID?.trim() &&
      env.R2_SECRET_ACCESS_KEY?.trim()
  );
}

/**
 * Zero-dependency Web Crypto AWS SigV4 query-string presigner for Cloudflare R2.
 * Uses RFC 3986 encoding exactly once per parameter/segment to prevent double-encoding
 * of uploadId characters (+, /, =, space).
 */
export async function presignR2Url(input: PresignR2UrlInput): Promise<PresignedR2UrlResult> {
  const accountId = input.accountId.trim();
  const bucketName = input.bucketName.trim();
  const accessKeyId = input.accessKeyId.trim();
  const secretAccessKey = input.secretAccessKey.trim();
  const objectKey = input.objectKey.replace(/^\/+/, '');
  if (!accountId || !bucketName || !accessKeyId || !secretAccessKey || !objectKey) {
    throw new Error('Missing required R2 presign parameters.');
  }

  const expiresInSeconds = Math.min(
    604800,
    Math.max(1, Math.floor(input.expiresInSeconds ?? 900))
  );
  const now = input.now ?? new Date();
  const { amzDate, dateStamp } = formatAmzDate(now);
  const region = 'auto';
  const service = 's3';
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const host = `${accountId}.r2.cloudflarestorage.com`;

  const encodedBucket = encodeRfc3986(bucketName);
  const encodedKey = objectKey
    .split('/')
    .map(segment => encodeRfc3986(segment))
    .join('/');
  const canonicalUri = `/${encodedBucket}/${encodedKey}`;

  const rawParams: Record<string, string> = {
    ...(input.queryParams ?? {}),
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresInSeconds),
    'X-Amz-SignedHeaders': 'host',
  };

  const encodedPairs = Object.entries(rawParams).map(
    ([key, value]) => [encodeRfc3986(key), encodeRfc3986(value)] as const
  );
  encodedPairs.sort((a, b) => {
    if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
    if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
    return 0;
  });
  const canonicalQueryString = encodedPairs
    .map(([k, v]) => `${k}=${v}`)
    .join('&');

  const canonicalHeaders = `host:${host}\n`;
  const signedHeaders = 'host';
  const payloadHash = 'UNSIGNED-PAYLOAD';

  const canonicalRequest = [
    input.method,
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = await hmacSha256(textEncoder.encode(`AWS4${secretAccessKey}`), dateStamp);
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, service);
  const kSigning = await hmacSha256(kService, 'aws4_request');
  const signatureBytes = await hmacSha256(kSigning, stringToSign);
  const signatureHex = bytesToHex(signatureBytes);

  const url = `https://${host}${canonicalUri}?${canonicalQueryString}&X-Amz-Signature=${signatureHex}`;
  return {
    url,
    expiresAt: now.getTime() + expiresInSeconds * 1000,
  };
}
