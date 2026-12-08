import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';

interface PickOptions {
  /** Documents sub-folder; only the newest photo in it is kept. */
  folder: string;
  /** Longest edge of the web data URL, so it fits comfortably in localStorage. */
  maxWebEdge: number;
  /** Let the user crop to a square (native only; web pickers can't crop). */
  square?: boolean;
}

/**
 * Let the user pick a photo. Resolves to a persistable URI, or null if they cancelled.
 *  - Web: downscaled to a JPEG data URL.
 *  - Native: copied into the app's Documents folder; the picker's own file lives
 *    in a cache directory the OS may clear.
 */
async function pickPhoto({ folder, maxWebEdge, square }: PickOptions): Promise<string | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 0.85,
    ...(square ? { allowsEditing: true, aspect: [1, 1] as [number, number] } : null),
  });
  if (result.canceled || !result.assets?.[0]) return null;

  const uri = result.assets[0].uri;
  return Platform.OS === 'web' ? downscaleForWeb(uri, maxWebEdge, !!square) : persistNative(uri, folder);
}

/** A photo for the Liquid Glass background. */
export const pickBackgroundPhoto = () => pickPhoto({ folder: 'backgrounds', maxWebEdge: 1600 });

/** A profile photo that stays in Meep (never uploaded to Google). Cropped square. */
export const pickProfilePhoto = () => pickPhoto({ folder: 'avatars', maxWebEdge: 512, square: true });

function downscaleForWeb(uri: string, maxEdge: number, square: boolean): Promise<string> {
  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => {
      // Square photos are centre-cropped, since the browser picker can't crop.
      const side = Math.min(img.width, img.height);
      const sw = square ? side : img.width;
      const sh = square ? side : img.height;
      const sx = (img.width - sw) / 2;
      const sy = (img.height - sh) / 2;
      const scale = Math.min(1, maxEdge / Math.max(sw, sh));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(sw * scale);
      canvas.height = Math.round(sh * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve(uri);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => resolve(uri);
    img.src = uri;
  });
}

function persistNative(uri: string, folder: string): string {
  try {
    // Required lazily so the web bundle never loads the native module.
    const { File, Directory, Paths } = require('expo-file-system');
    const dir = new Directory(Paths.document, folder);
    if (dir.exists) {
      // Only one photo per folder is kept at a time.
      for (const entry of dir.list()) entry.delete();
    } else {
      dir.create();
    }
    const dest = new File(dir, `${folder}-${Date.now()}.jpg`);
    new File(uri).copy(dest);
    return dest.uri;
  } catch {
    return uri;
  }
}
