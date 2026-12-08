import { Alert, Platform, StyleSheet, Text, View } from 'react-native';
import { useThemeStore } from '@/stores/themeStore';
import { useAuthStore } from '@/stores/authStore';
import { useSettingsStore } from '@/stores/settingsStore';
import SettingsPage from '@/components/settings/SettingsPage';
import UserAvatar from '@/components/ui/UserAvatar';
import { SettingsGroup, SettingsRow, SettingsSection } from '@/components/ui/Settings';
import { pickProfilePhoto } from '@/lib/photoPicker';
import { displayName, googlePhotoUrl } from '@/lib/profilePhoto';

/** Who's signed in, their profile photo, and signing in or out. */
export default function AccountScreen() {
  const { theme } = useThemeStore();
  const { user, signOut } = useAuthStore();
  const { customAvatarUri, setCustomAvatar } = useSettingsStore();
  const hasGooglePhoto = !!googlePhotoUrl(user);
  const name = displayName(user);

  const choosePhoto = async () => {
    try {
      const uri = await pickProfilePhoto();
      if (uri) setCustomAvatar(uri);
    } catch {
      Alert.alert('Couldn’t use that photo', 'Please try a different image.');
    }
  };

  const confirmSignOut = () => {
    // react-native-web's Alert is a no-op, so the browser's own dialog confirms there.
    if (Platform.OS === 'web') {
      if (window.confirm('Are you sure you want to sign out?')) signOut();
      return;
    }
    Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign Out', style: 'destructive', onPress: () => signOut() },
    ]);
  };

  return (
    <SettingsPage title="Account">
      <View style={styles.profile}>
        <UserAvatar size={88} />
        {name ? <Text style={[styles.name, { color: theme.colors.text }]}>{name}</Text> : null}
      </View>

      <SettingsSection label="Profile photo">
        <SettingsGroup>
          <SettingsRow
            kind="button"
            testID="choose-profile-photo"
            icon="camera"
            title={customAvatarUri ? 'Change photo' : 'Choose a photo'}
            description={
              hasGooglePhoto && !customAvatarUri
                ? 'Using your Google photo. A photo you choose stays in Meep and isn’t sent to Google.'
                : 'Only used in Meep.'
            }
            onPress={choosePhoto}
          />
          {customAvatarUri ? (
            <SettingsRow
              kind="button"
              testID="reset-profile-photo"
              title={hasGooglePhoto ? 'Use my Google photo' : 'Remove photo'}
              tone={hasGooglePhoto ? theme.colors.accent : theme.colors.error}
              chevron={false}
              onPress={() => setCustomAvatar(null)}
            />
          ) : null}
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection>
        <SettingsGroup>
          {user ? (
            <SettingsRow
              kind="info"
              title={user.email ?? 'Signed in'}
              description="Signed in. Your data syncs across devices."
            />
          ) : (
            <SettingsRow
              kind="info"
              title="Guest mode"
              description="Your data stays on this device. Sign in to sync it across devices."
            />
          )}
        </SettingsGroup>
        <SettingsGroup>
          {user ? (
            <SettingsRow
              kind="button"
              testID="sign-out"
              title="Sign out"
              tone={theme.colors.error}
              chevron={false}
              onPress={confirmSignOut}
            />
          ) : (
            // Leaving guest mode returns to the sign-in screen.
            <SettingsRow
              kind="button"
              testID="sign-in"
              title="Sign in or create an account"
              tone={theme.colors.accent}
              onPress={() => signOut()}
            />
          )}
        </SettingsGroup>
      </SettingsSection>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  profile: { alignItems: 'center', gap: 10, marginTop: 8, marginBottom: 8 },
  name: { fontSize: 20, fontWeight: '600' },
});
