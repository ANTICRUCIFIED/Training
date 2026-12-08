import { GOOGLE_APP_NUMBER } from '../firebase';

export interface PickedDriveVideo {
  fileId: string;
  name: string;
  mimeType: string;
  url: string;
}

interface GooglePickerDoc {
  id: string;
  name?: string;
  mimeType?: string;
  url?: string;
}

interface GooglePickerResponse {
  action: string;
  docs?: GooglePickerDoc[];
}

interface GooglePickerBuilderInstance {
  addView: (view: unknown) => GooglePickerBuilderInstance;
  setAppId: (appId: string) => GooglePickerBuilderInstance;
  setOAuthToken: (token: string) => GooglePickerBuilderInstance;
  setOrigin: (origin: string) => GooglePickerBuilderInstance;
  setTitle: (title: string) => GooglePickerBuilderInstance;
  setCallback: (cb: (data: GooglePickerResponse) => void) => GooglePickerBuilderInstance;
  build: () => { setVisible: (visible: boolean) => void };
}

declare global {
  interface Window {
    gapi?: {
      load: (api: string, options: { callback: () => void; onerror?: () => void }) => void;
    };
    google?: {
      picker?: {
        PickerBuilder: new () => GooglePickerBuilderInstance;
        DocsView: new (viewId: string) => {
          setMimeTypes: (mimeTypes: string) => unknown;
          setIncludeFolders: (include: boolean) => unknown;
        };
        ViewId: {
          DOCS: string;
          DOCS_VIDEOS: string;
        };
        Action: {
          PICKED: string;
          CANCEL: string;
        };
      };
    };
  }
}

let gapiScriptPromise: Promise<void> | null = null;
let pickerApiPromise: Promise<void> | null = null;

function loadGoogleApiScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Picker is only available in the browser.'));
  }
  if (window.gapi) {
    return Promise.resolve();
  }
  if (gapiScriptPromise) {
    return gapiScriptPromise;
  }

  gapiScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://apis.google.com/js/api.js"]',
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => reject(new Error('Unable to load Google Picker script.')),
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gapiScriptPromise = null;
      reject(new Error('Unable to load Google Picker script.'));
    };
    document.head.appendChild(script);
  });

  return gapiScriptPromise;
}

async function ensurePickerLoaded(): Promise<NonNullable<NonNullable<Window['google']>['picker']>> {
  if (window.google?.picker) {
    return window.google.picker;
  }

  await loadGoogleApiScript();

  if (!pickerApiPromise) {
    pickerApiPromise = new Promise<void>((resolve, reject) => {
      if (!window.gapi) {
        reject(new Error('Google API client failed to initialize.'));
        return;
      }
      window.gapi.load('picker', {
        callback: () => resolve(),
        onerror: () => {
          pickerApiPromise = null;
          reject(new Error('Failed to load Google Picker module.'));
        },
      });
    });
  }

  await pickerApiPromise;
  if (!window.google?.picker) {
    throw new Error('Google Picker is unavailable right now.');
  }
  return window.google.picker;
}

/**
 * Opens Google Drive Picker using the non-restricted `drive.file` OAuth access token
 * (without any developer/API key). Picking a file authorizes this app to read & share
 * that specific Drive video under `drive.file`.
 */
export async function openGoogleDriveVideoPicker(
  accessToken: string,
): Promise<PickedDriveVideo | null> {
  const pickerLib = await ensurePickerLoaded();

  const pickerOrigin =
    window.location.ancestorOrigins && window.location.ancestorOrigins.length > 0
      ? window.location.ancestorOrigins[window.location.ancestorOrigins.length - 1]
      : window.location.origin;

  return new Promise<PickedDriveVideo | null>((resolve) => {
    const videosView = new pickerLib.DocsView(pickerLib.ViewId.DOCS_VIDEOS);
    videosView.setIncludeFolders(true);

    const allFilesView = new pickerLib.DocsView(pickerLib.ViewId.DOCS);
    allFilesView.setIncludeFolders(true);
    allFilesView.setMimeTypes(
      'video/mp4,video/webm,video/quicktime,video/x-msvideo,video/x-matroska,video/mpeg,video/ogg',
    );

    const picker = new pickerLib.PickerBuilder()
      .addView(videosView)
      .addView(allFilesView)
      .setAppId(GOOGLE_APP_NUMBER)
      .setOAuthToken(accessToken)
      .setOrigin(pickerOrigin)
      .setTitle('Select Training Video from Google Drive')
      .setCallback((data) => {
        if (data.action === pickerLib.Action.PICKED && data.docs && data.docs.length > 0) {
          const doc = data.docs[0];
          const cleanId = String(doc.id ?? '').trim();
          if (!cleanId) {
            resolve(null);
            return;
          }
          resolve({
            fileId: cleanId,
            name: String(doc.name ?? 'Training Video').trim(),
            mimeType: String(doc.mimeType ?? 'video/mp4').trim(),
            url: `https://drive.google.com/file/d/${encodeURIComponent(cleanId)}/view`,
          });
        } else if (data.action === pickerLib.Action.CANCEL) {
          resolve(null);
        }
      })
      .build();

    picker.setVisible(true);
  });
}
