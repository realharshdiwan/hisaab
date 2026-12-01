export interface EditorialAvatarTone {
  bgClass: string;
  textClass: string;
}

const EDITORIAL_TONES: EditorialAvatarTone[] = [
  { bgClass: 'bg-[#ECEAE4]', textClass: 'text-[#111111]' }, // Warm Stone
  { bgClass: 'bg-[#E2EBE4]', textClass: 'text-[#133320]' }, // Soft Sage
  { bgClass: 'bg-[#E3E8EF]', textClass: 'text-[#16263A]' }, // Muted Slate
  { bgClass: 'bg-[#EFE5E0]', textClass: 'text-[#3C1E14]' }, // Warm Clay
  { bgClass: 'bg-[#EDE9D8]', textClass: 'text-[#33290E]' }, // Soft Ochre
  { bgClass: 'bg-[#EAE4EE]', textClass: 'text-[#291C36]' }, // Stone Plum
];

const AVATAR_DATA_URL_REGEX =
  /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_AVATAR_DATA_URL_LENGTH = 95_000;

export function getAvatarInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';

  if (words.length === 1) {
    const chars = Array.from(words[0]);
    const alphaChars = chars.filter((ch) => /[\p{L}\p{N}]/u.test(ch));
    const picked = alphaChars.length > 0 ? alphaChars.slice(0, 2) : chars.slice(0, 1);
    return picked.join('').toUpperCase();
  }

  const firstChars = Array.from(words[0]);
  const secondChars = Array.from(words[1]);
  const firstAlpha = firstChars.find((ch) => /[\p{L}\p{N}]/u.test(ch)) ?? firstChars[0];
  const secondAlpha = secondChars.find((ch) => /[\p{L}\p{N}]/u.test(ch)) ?? secondChars[0];
  return `${firstAlpha}${secondAlpha}`.toUpperCase();
}

export function getEditorialAvatarTone(seed: string): EditorialAvatarTone {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return EDITORIAL_TONES[hash % EDITORIAL_TONES.length];
}

export function isValidAvatarUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > MAX_AVATAR_DATA_URL_LENGTH) {
    return false;
  }
  return AVATAR_DATA_URL_REGEX.test(value);
}

export async function compressImageFileToAvatarDataUrl(
  file: File,
  targetSize = 128
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a PNG, JPEG, or WebP image.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read that image file.'));
      el.src = objectUrl;
    });

    const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
    if (!side || side <= 0) {
      throw new Error('Selected image has invalid dimensions.');
    }
    const sx = Math.floor(((img.naturalWidth || img.width) - side) / 2);
    const sy = Math.floor(((img.naturalHeight || img.height) - side) / 2);

    const canvas = document.createElement('canvas');
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas is unavailable to resize this photo.');
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetSize, targetSize);
    ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);

    let dataUrl = canvas.toDataURL('image/webp', 0.82);
    if (!isValidAvatarUrl(dataUrl)) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    }
    if (!isValidAvatarUrl(dataUrl)) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.6);
    }
    if (!isValidAvatarUrl(dataUrl)) {
      throw new Error('Photo is still too large after compression. Try a smaller image.');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
