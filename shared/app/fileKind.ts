import { t } from '@shared/i18n';

const ARCHIVE = /zip|tar|gzip|bzip|xz|7z|rar|zstd|compressed|cpio|lzma|lzip/;

/** A readable kind ("PNG image", "Plain text") from a file's MIME type and name. */
export function fileKind(mime: string, name: string): string {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toUpperCase() : '';
  const [top = '', sub = ''] = mime.split('/');
  const type = ext || sub.replace(/^x-/, '').toUpperCase();
  if (mime === 'text/plain') return t('files.kind.text');
  if (top === 'image') return t('files.kind.image', { type });
  if (top === 'audio') return t('files.kind.audio', { type });
  if (top === 'video') return t('files.kind.video', { type });
  if (ARCHIVE.test(sub)) return t('files.kind.archive', { type });
  return type ? t('files.kind.document', { type }) : t('info.kind.file');
}
