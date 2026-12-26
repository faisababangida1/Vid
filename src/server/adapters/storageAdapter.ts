import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { BRAND_ASSETS_DIR } from '../dataStore';

export const YANDEX_S3_ENDPOINT = 'https://storage.yandexcloud.net';
export const YANDEX_S3_REGION = 'ru-central1';

export interface S3StorageConfig {
  configured: boolean;
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl: string;
}

export function sanitizeS3BucketName(raw: string): string {
  return raw.trim().replace(/^\/+|\/+$/g, '');
}

export function getS3StorageConfig(): S3StorageConfig {
  const bucket = sanitizeS3BucketName(process.env.YANDEX_S3_BUCKET || '');
  const accessKeyId = (process.env.YANDEX_S3_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.YANDEX_S3_SECRET_ACCESS_KEY || '').trim();

  const configured = Boolean(bucket && accessKeyId && secretAccessKey);
  return {
    configured,
    endpoint: YANDEX_S3_ENDPOINT,
    region: YANDEX_S3_REGION,
    bucket,
    accessKeyId,
    secretAccessKey,
    publicBaseUrl: bucket ? `${YANDEX_S3_ENDPOINT}/${bucket}` : '',
  };
}

let cachedS3Client: S3Client | null = null;
let cachedS3Key = '';

export function createYandexS3Client(cfg: S3StorageConfig): S3Client {
  const cacheKey = `${cfg.endpoint}|${cfg.region}|${cfg.bucket}|${cfg.accessKeyId}`;
  if (cachedS3Client && cachedS3Key === cacheKey) {
    return cachedS3Client;
  }
  cachedS3Key = cacheKey;
  cachedS3Client = new S3Client({
    endpoint: YANDEX_S3_ENDPOINT,
    region: YANDEX_S3_REGION,
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
  });
  return cachedS3Client;
}

function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

/**
 * Computes AWS Signature V4 headers for Yandex Cloud Object Storage
 * (https://storage.yandexcloud.net, region ru-central1).
 */
export function buildS3SigV4Headers(params: {
  method: 'PUT' | 'GET' | 'HEAD' | 'DELETE';
  url: URL;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  contentType: string;
  payload: Buffer;
  now?: Date;
}): Record<string, string> {
  const now = params.now || new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(params.payload);
  const host = params.url.host;
  const canonicalUri = params.url.pathname
    .split('/')
    .map((seg) => encodeURIComponent(decodeURIComponent(seg)))
    .join('/');

  const canonicalQuery = Array.from(params.url.searchParams.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const canonicalHeaders =
    `content-type:${params.contentType}\n` +
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    params.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${params.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, params.region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return {
    'Content-Type': params.contentType,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

/**
 * Live signed bucket readiness ping against Yandex Cloud Object Storage.
 * Never returns raw keys or signatures.
 */
export async function pingYandexS3(): Promise<{
  ok: boolean;
  latencyMs: number;
  detail: string;
}> {
  const started = Date.now();
  const cfg = getS3StorageConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      latencyMs: 0,
      detail: 'YANDEX_S3_* credentials are not set — using local disk asset storage.',
    };
  }
  try {
    const client = createYandexS3Client(cfg);
    await client.send(
      new ListObjectsV2Command({
        Bucket: cfg.bucket,
        MaxKeys: 1,
      }),
      { abortSignal: AbortSignal.timeout(5_000) }
    );
    return {
      ok: true,
      latencyMs: Date.now() - started,
      detail: `Yandex S3 bucket "${cfg.bucket}" reachable (${cfg.region}).`,
    };
  } catch (err: unknown) {
    const e = err as {
      Code?: string;
      name?: string;
      message?: string;
      $metadata?: { httpStatusCode?: number };
    };
    const awsCode = e?.Code || e?.name || 'S3Error';
    const httpStatus = e?.$metadata?.httpStatusCode;
    const msg = (e?.message || 'Unable to reach Yandex S3.').slice(0, 140);
    return {
      ok: false,
      latencyMs: Date.now() - started,
      detail: `${awsCode}${httpStatus ? ` (HTTP ${httpStatus})` : ''}: ${msg}`,
    };
  }
}

export interface StoredObjectResult {
  url: string;
  key: string;
  provider: 's3_yandex' | 'local_disk';
  byteLength: number;
}

/**
 * Stores a tenant-scoped asset (`vault/{companyId}/{subBrandId}/{productId}/{fileName}`)
 * in Yandex Cloud Object Storage when configured, falling back cleanly to confined
 * local disk storage (`data/brand-assets/` or `/tmp/pulsecut/data/brand-assets/` on Vercel).
 */
export async function storeVaultAssetObject(params: {
  companyId: string;
  subBrandId: string;
  productId: string;
  prefix: 'logo' | 'logo-clean' | 'shot' | 'keyframe' | 'media';
  buffer: Buffer;
  mimeType: string;
  ext: string;
}): Promise<StoredObjectResult> {
  const safeExt = params.ext.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'png';
  const safeCompany = params.companyId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'default';
  const safeSub = params.subBrandId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'default';
  const safeProd = params.productId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'default';
  const hash = crypto.createHash('sha256').update(params.buffer).digest('hex').slice(0, 16);
  const fileName = `${params.prefix}-${hash}.${safeExt}`;
  const objectKey = `vault/${safeCompany}/${safeSub}/${safeProd}/${fileName}`;

  const cfg = getS3StorageConfig();
  if (cfg.configured) {
    try {
      const client = createYandexS3Client(cfg);
      await client.send(
        new PutObjectCommand({
          Bucket: cfg.bucket,
          Key: objectKey,
          Body: params.buffer,
          ContentType: params.mimeType,
        }),
        { abortSignal: AbortSignal.timeout(15_000) }
      );
      return {
        url: `${cfg.publicBaseUrl}/${objectKey}`,
        key: objectKey,
        provider: 's3_yandex',
        byteLength: params.buffer.byteLength,
      };
    } catch {
      // Graceful fallback to local confined disk if S3 endpoint is temporarily unreachable
    }
  }

  fs.mkdirSync(BRAND_ASSETS_DIR, { recursive: true });
  const localPath = path.resolve(BRAND_ASSETS_DIR, fileName);
  if (!localPath.startsWith(BRAND_ASSETS_DIR + path.sep)) {
    throw new Error('Asset storage path escaped confinement directory.');
  }
  if (!fs.existsSync(localPath)) {
    fs.writeFileSync(localPath, params.buffer);
  }
  return {
    url: `/api/brand-kit/assets/${fileName}`,
    key: fileName,
    provider: 'local_disk',
    byteLength: params.buffer.byteLength,
  };
}
