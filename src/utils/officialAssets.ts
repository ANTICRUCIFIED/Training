import { RAC_FORGE_LOGO_PATH } from '../components/BrandMark';

export const RAC_FORGE_STAMP_PATH = '/assets/racforge-verified-stamp.jpg';
export const ATUL_SIGNATURE_PATH = '/assets/aistudio/aTUL-removebg-preview_4c0f0176.png';

export const AUTHORIZED_SIGNATORY_NAME = 'Atul Sharma Sankhyayan';
export const COMPANY_LEGAL_NAME = 'RAC Forge Private Limited';
export const AUTHORIZED_SIGNATORY_TITLE = 'Authorized Signatory';

export interface LoadedRasterAsset {
  dataUrl: string;
  width: number;
  height: number;
}

const assetCache = new Map<string, Promise<LoadedRasterAsset | null>>();

export function loadTransparentRasterAsset(
  src: string,
  options: {
    maxDim?: number;
    knockOutWhite?: boolean;
    fillWhiteBg?: boolean;
    fallbackSrc?: string;
  } = {},
): Promise<LoadedRasterAsset | null> {
  const {
    maxDim = 420,
    knockOutWhite = false,
    fillWhiteBg = false,
    fallbackSrc,
  } = options;
  const cacheKey = `${src}|${maxDim}|${knockOutWhite}|${fillWhiteBg}|${fallbackSrc ?? ''}`;
  const existing = assetCache.get(cacheKey);
  if (existing) return existing;

  const loadSingle = (url: string): Promise<LoadedRasterAsset | null> =>
    new Promise((resolve) => {
      if (typeof window === 'undefined' || typeof Image === 'undefined') {
        resolve(null);
        return;
      }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const natW = img.naturalWidth || 200;
          const natH = img.naturalHeight || 200;
          const scale = Math.min(1, maxDim / Math.max(natW, natH));
          const w = Math.max(1, Math.round(natW * scale));
          const h = Math.max(1, Math.round(natH * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          if (fillWhiteBg) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, w, h);
          }
          ctx.drawImage(img, 0, 0, w, h);

          if (knockOutWhite) {
            const imgData = ctx.getImageData(0, 0, w, h);
            const data = imgData.data;
            for (let i = 0; i < data.length; i += 4) {
              const r = data[i];
              const g = data[i + 1];
              const b = data[i + 2];
              const minChannel = Math.min(r, g, b);
              if (minChannel >= 242) {
                data[i + 3] = 0;
              } else if (minChannel >= 205) {
                // Smooth edge anti-aliasing around white perimeter
                const ratio = (242 - minChannel) / 37;
                data[i + 3] = Math.round(data[i + 3] * Math.max(0, Math.min(1, ratio)));
              }
            }
            ctx.putImageData(imgData, 0, 0);
          }

          resolve({
            dataUrl: canvas.toDataURL('image/png'),
            width: w,
            height: h,
          });
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });

  const promise = (async () => {
    const primary = await loadSingle(src);
    if (primary) return primary;
    if (fallbackSrc) return loadSingle(fallbackSrc);
    return null;
  })();

  assetCache.set(cacheKey, promise);
  return promise;
}

export function loadRacForgeLogoForPdf(fallbackUrl?: string): Promise<LoadedRasterAsset | null> {
  return loadTransparentRasterAsset(RAC_FORGE_LOGO_PATH, {
    maxDim: 240,
    fillWhiteBg: true,
    fallbackSrc: fallbackUrl,
  });
}

export function loadOfficialStampForPdf(): Promise<LoadedRasterAsset | null> {
  return loadTransparentRasterAsset(RAC_FORGE_STAMP_PATH, {
    maxDim: 520,
    knockOutWhite: true,
  });
}

export function loadAuthorizedSignatureForPdf(): Promise<LoadedRasterAsset | null> {
  return loadTransparentRasterAsset(ATUL_SIGNATURE_PATH, {
    maxDim: 520,
    knockOutWhite: false,
  });
}
