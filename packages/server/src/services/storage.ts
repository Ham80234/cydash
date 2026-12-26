import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { AppConfig } from '../config.js';

export interface StoredObject {
  driver: 'local' | 's3';
  key: string;
  sizeBytes: number;
}

export interface StorageReadResult {
  stream: NodeJS.ReadableStream;
  sizeBytes: number;
  contentType?: string;
}

export interface ArtifactStorage {
  driver: 'local' | 's3';
  put(key: string, data: Buffer, mimeType: string): Promise<StoredObject>;
  getStream(key: string, range?: { start: number; end: number }): Promise<StorageReadResult | null>;
}

function sanitizeKey(key: string): string {
  return key.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.\.(\/|$)/g, '');
}

class LocalArtifactStorage implements ArtifactStorage {
  public readonly driver = 'local' as const;
  private readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
    fs.mkdirSync(this.rootDir, { recursive: true });
  }

  private resolvePath(key: string): string {
    const safe = sanitizeKey(key);
    const full = path.resolve(this.rootDir, safe);
    if (!full.startsWith(this.rootDir)) {
      throw new Error('Invalid storage key path');
    }
    return full;
  }

  async put(key: string, data: Buffer): Promise<StoredObject> {
    const safe = sanitizeKey(key);
    const full = this.resolvePath(safe);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    await fs.promises.writeFile(full, data);
    return { driver: 'local', key: safe, sizeBytes: data.byteLength };
  }

  async getStream(key: string, range?: { start: number; end: number }): Promise<StorageReadResult | null> {
    const full = this.resolvePath(key);
    try {
      const stat = await fs.promises.stat(full);
      const stream = range
        ? fs.createReadStream(full, { start: range.start, end: range.end })
        : fs.createReadStream(full);
      return { stream, sizeBytes: stat.size };
    } catch {
      return null;
    }
  }
}

class S3ArtifactStorage implements ArtifactStorage {
  public readonly driver = 's3' as const;
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: AppConfig['s3']) {
    if (!config.bucket) {
      throw new Error('S3_BUCKET is required when STORAGE_DRIVER=s3');
    }
    this.bucket = config.bucket;
    this.client = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      forcePathStyle: config.forcePathStyle,
      credentials:
        config.accessKeyId && config.secretAccessKey
          ? {
              accessKeyId: config.accessKeyId,
              secretAccessKey: config.secretAccessKey,
            }
          : undefined,
    });
  }

  async put(key: string, data: Buffer, mimeType: string): Promise<StoredObject> {
    const safe = sanitizeKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: safe,
        Body: data,
        ContentType: mimeType,
      }),
    );
    return { driver: 's3', key: safe, sizeBytes: data.byteLength };
  }

  async getStream(key: string, range?: { start: number; end: number }): Promise<StorageReadResult | null> {
    const safe = sanitizeKey(key);
    try {
      const res = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: safe,
          Range: range ? `bytes=${range.start}-${range.end}` : undefined,
        }),
      );
      if (!res.Body) return null;
      const nodeStream =
        res.Body instanceof Readable ? res.Body : Readable.from(res.Body as AsyncIterable<Uint8Array>);
      return {
        stream: nodeStream,
        sizeBytes: res.ContentLength ?? 0,
        contentType: res.ContentType,
      };
    } catch {
      return null;
    }
  }
}

export function createArtifactStorage(config: AppConfig): ArtifactStorage {
  if (config.storageDriver === 's3') {
    return new S3ArtifactStorage(config.s3);
  }
  return new LocalArtifactStorage(config.artifactsDir);
}
