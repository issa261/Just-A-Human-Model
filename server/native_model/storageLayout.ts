import fs from 'fs';
import path from 'path';

export const STORAGE_BUCKETS = [
  'models',
  'tokenizers',
  'checkpoints',
  'datasets/raw',
  'datasets/processed',
  'datasets/evaluation',
  'knowledge',
  'exports',
  'backups',
  'reports',
  'sources',
  'logs',
] as const;

export type StorageFolder = (typeof STORAGE_BUCKETS)[number];

export interface StorageAdapter {
  readonly providerName: string;
  ensureLayout(): void;
  writeJson(folder: StorageFolder, filename: string, payload: unknown): string;
  readJson<T>(folder: StorageFolder, filename: string): T | null;
  listFiles(folder: StorageFolder): Array<{ name: string; bytes: number; modifiedAtUtc: string }>;
  getStats(): Record<StorageFolder, { fileCount: number; totalBytes: number }>;
}

export class LocalDiskStorageAdapter implements StorageAdapter {
  public readonly providerName = 'local-gcs-mirror';
  public readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = rootDir;
    this.ensureLayout();
  }

  public ensureLayout(): void {
    for (const folder of STORAGE_BUCKETS) {
      const target = path.join(this.rootDir, folder);
      if (!fs.existsSync(target)) {
        fs.mkdirSync(target, { recursive: true });
      }
    }
  }

  private safeFilePath(folder: StorageFolder, filename: string): string {
    const cleanName = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
    return path.join(this.rootDir, folder, cleanName);
  }

  public writeJson(folder: StorageFolder, filename: string, payload: unknown): string {
    this.ensureLayout();
    const target = this.safeFilePath(folder, filename);
    fs.writeFileSync(target, JSON.stringify(payload, null, 2), 'utf-8');
    return `storage://${folder}/${path.basename(target)}`;
  }

  public readJson<T>(folder: StorageFolder, filename: string): T | null {
    const target = this.safeFilePath(folder, filename);
    if (!fs.existsSync(target)) return null;
    try {
      return JSON.parse(fs.readFileSync(target, 'utf-8')) as T;
    } catch {
      return null;
    }
  }

  public listFiles(folder: StorageFolder): Array<{ name: string; bytes: number; modifiedAtUtc: string }> {
    const target = path.join(this.rootDir, folder);
    if (!fs.existsSync(target)) return [];
    return fs
      .readdirSync(target)
      .filter((name) => !name.startsWith('.'))
      .map((name) => {
        const stat = fs.statSync(path.join(target, name));
        return {
          name,
          bytes: stat.size,
          modifiedAtUtc: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => b.modifiedAtUtc.localeCompare(a.modifiedAtUtc));
  }

  public getStats(): Record<StorageFolder, { fileCount: number; totalBytes: number }> {
    const summary = {} as Record<StorageFolder, { fileCount: number; totalBytes: number }>;
    for (const folder of STORAGE_BUCKETS) {
      const files = this.listFiles(folder);
      summary[folder] = {
        fileCount: files.length,
        totalBytes: files.reduce((sum, f) => sum + f.bytes, 0),
      };
    }
    return summary;
  }
}
