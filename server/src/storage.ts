import * as Minio from 'minio';
import crypto from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { config } from './config.js';

// Two backends: "local" (a Docker volume, default) or "s3" (any S3-compatible
// service: AWS S3, Cloudflare R2, SeaweedFS, RustFS, MinIO...).
const s3 = config.storage.driver === 's3'
  ? new Minio.Client({
    endPoint: config.storage.s3.endPoint,
    port: config.storage.s3.port,
    useSSL: config.storage.s3.useSSL,
    accessKey: config.storage.s3.accessKey,
    secretKey: config.storage.s3.secretKey,
    region: config.storage.s3.region || undefined,
  })
  : null;
const bucket = config.storage.s3.bucket;
const localPath = (key: string) => path.join(config.storage.localDir, key);

export async function ensureBucket() {
  if (s3) {
    const exists = await s3.bucketExists(bucket).catch(() => false);
    if (!exists) await s3.makeBucket(bucket, config.storage.s3.region || undefined);
  } else {
    await mkdir(config.storage.localDir, { recursive: true });
  }
}

export function newKey(roomId: string, fileName: string) {
  const ext = (fileName.match(/\.[A-Za-z0-9]{1,8}$/)?.[0] ?? '').toLowerCase();
  return `rooms/${roomId}/${crypto.randomUUID()}${ext}`;
}

export async function putObject(key: string, data: Buffer, mime: string) {
  if (s3) {
    await s3.putObject(bucket, key, data, data.length, { 'Content-Type': mime });
  } else {
    await mkdir(path.dirname(localPath(key)), { recursive: true });
    await writeFile(localPath(key), data);
    await writeFile(`${localPath(key)}.meta`, JSON.stringify({ mime }));
  }
}

export async function getObject(key: string): Promise<{ stream: Readable; size: number; mime: string }> {
  if (s3) {
    const st = await s3.statObject(bucket, key);
    const stream = await s3.getObject(bucket, key);
    return { stream, size: st.size, mime: (st.metaData?.['content-type'] as string) || 'application/octet-stream' };
  }
  const st = await stat(localPath(key));
  const meta = JSON.parse(await readFile(`${localPath(key)}.meta`, 'utf8').catch(() => '{}'));
  return { stream: createReadStream(localPath(key)), size: st.size, mime: meta.mime || 'application/octet-stream' };
}

// Files are served through signed, unguessable URLs so LINE's servers can fetch
// images we push to OA contacts without a session cookie.
export function signKey(key: string) {
  return crypto.createHmac('sha256', config.jwtSecret).update(key).digest('base64url').slice(0, 32);
}
export function fileUrl(key: string | null | undefined, absolute = false) {
  if (!key) return null;
  const p = `/files/${key}?sig=${signKey(key)}`;
  return absolute ? `${config.publicBaseUrl}${p}` : p;
}
export function verifyKeySig(key: string, sig: string) {
  const expected = signKey(key);
  return sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}
