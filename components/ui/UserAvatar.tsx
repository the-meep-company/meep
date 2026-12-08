import React, { useEffect, useState } from 'react';
import { Image, View } from 'react-native';
import { useAuthStore } from '@/stores/authStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { googlePhotoUrl, displayName } from '@/lib/profilePhoto';
import { decorative } from '@/lib/accessibility';
import { GlowAvatar } from './ScreenHeader';

/**
 * The signed-in user's photo: their Meep-only photo if they chose one, else their
 * Google photo, else a glowing initial. Decorative — the surrounding row names the user.
 */
export default function UserAvatar({ size = 44 }: { size?: number }) {
  const user = useAuthStore((s) => s.user);
  const customAvatarUri = useSettingsStore((s) => s.customAvatarUri);
  const companionName = useSettingsStore((s) => s.companionName);
  const uri = customAvatarUri ?? googlePhotoUrl(user);

  // An expired Google URL or a deleted file falls back to the initial.
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [uri]);

  if (!uri || failed) {
    return <GlowAvatar initial={displayName(user) ?? user?.email ?? companionName} size={size} />;
  }
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden' }} {...decorative}>
      <Image
        source={{ uri }}
        style={{ width: size, height: size }}
        resizeMode="cover"
        onError={() => setFailed(true)}
      />
    </View>
  );
}
