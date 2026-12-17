// fileTypeMagic.ts — Pure TypeScript Magic-Byte Signature Sniffing (sindresorhus/file-type pattern)
// Prevents spoofed extensions (e.g. HTML/PE/ELF renamed to .png) before upload or routing.

export type UploadAssetCategory = 'maps' | 'tokens' | 'audio' | 'models';

export interface MagicFileType {
  ext: string;
  mime: string;
  kind: 'image' | 'audio' | 'video' | 'document' | 'model' | 'archive';
}

function matchPrefix(bytes: Uint8Array, prefix: number[], offset = 0): boolean {
  if (bytes.length < offset + prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[offset + i] !== prefix[i]) return false;
  }
  return true;
}

/**
 * Inspects file header magic bytes and returns canonical file type or `null` if unknown/unsafe.
 */
export function detectMagicFileType(bytes: Uint8Array): MagicFileType | null {
  if (!bytes || bytes.length < 3) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (matchPrefix(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { ext: 'png', mime: 'image/png', kind: 'image' };
  }

  // JPEG: FF D8 FF
  if (matchPrefix(bytes, [0xff, 0xd8, 0xff])) {
    return { ext: 'jpg', mime: 'image/jpeg', kind: 'image' };
  }

  // WebP: RIFF .... WEBP
  if (matchPrefix(bytes, [0x52, 0x49, 0x46, 0x46]) && matchPrefix(bytes, [0x57, 0x45, 0x42, 0x50], 8)) {
    return { ext: 'webp', mime: 'image/webp', kind: 'image' };
  }

  // GIF: GIF87a or GIF89a
  if (matchPrefix(bytes, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || matchPrefix(bytes, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) {
    return { ext: 'gif', mime: 'image/gif', kind: 'image' };
  }

  // WebM / Matroska: 1A 45 DF A3
  if (matchPrefix(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
    return { ext: 'webm', mime: 'video/webm', kind: 'video' };
  }

  // MP4 ISO Base Media: ....ftyp
  if (matchPrefix(bytes, [0x66, 0x74, 0x79, 0x70], 4)) {
    return { ext: 'mp4', mime: 'video/mp4', kind: 'video' };
  }

  // OGG / Opus: OggS
  if (matchPrefix(bytes, [0x4f, 0x67, 0x67, 0x53])) {
    return { ext: 'ogg', mime: 'audio/ogg', kind: 'audio' };
  }

  // WAV: RIFF .... WAVE
  if (matchPrefix(bytes, [0x52, 0x49, 0x46, 0x46]) && matchPrefix(bytes, [0x57, 0x41, 0x56, 0x45], 8)) {
    return { ext: 'wav', mime: 'audio/wav', kind: 'audio' };
  }

  // MP3: ID3 tag or MPEG audio frame sync (FF Fx where top 3 bits of byte 1 are 1)
  if (
    matchPrefix(bytes, [0x49, 0x44, 0x33]) ||
    (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
  ) {
    return { ext: 'mp3', mime: 'audio/mpeg', kind: 'audio' };
  }

  // PDF: %PDF-
  if (matchPrefix(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return { ext: 'pdf', mime: 'application/pdf', kind: 'document' };
  }

  // GLB binary glTF: glTF
  if (matchPrefix(bytes, [0x67, 0x6c, 0x54, 0x46])) {
    return { ext: 'glb', mime: 'model/gltf-binary', kind: 'model' };
  }

  // ZIP / Archive: PK 03 04
  if (matchPrefix(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    return { ext: 'zip', mime: 'application/zip', kind: 'archive' };
  }

  return null;
}

const ALLOWED_KINDS_BY_CATEGORY: Record<UploadAssetCategory, MagicFileType['kind'][]> = {
  maps: ['image', 'video'],
  tokens: ['image', 'video'],
  audio: ['audio', 'video'],
  models: ['model', 'archive'],
};

/**
 * Validates file magic bytes against its upload category before posting over the network.
 */
export async function validateUploadFileMagic(
  file: File | Blob,
  category: UploadAssetCategory
): Promise<MagicFileType> {
  if (!file || file.size === 0) {
    throw new Error('Rejected upload: file is empty (0 B).');
  }

  const head = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  const detected = detectMagicFileType(head);
  if (!detected) {
    throw new Error('Rejected upload: unrecognized or unsupported binary file signature.');
  }

  const allowedKinds = ALLOWED_KINDS_BY_CATEGORY[category];
  if (!allowedKinds.includes(detected.kind)) {
    throw new Error(
      `Rejected upload: file signature "${detected.ext}" (${detected.kind}) is invalid for category "${category}".`
    );
  }

  return detected;
}
