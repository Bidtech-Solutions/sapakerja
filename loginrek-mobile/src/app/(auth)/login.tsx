import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  BackHandler,
  Image,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput as RNTextInput,
  View,
} from 'react-native';

import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import { Feather } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';

import { SapaKerjaLoader } from '@/components/SapaKerjaLoader';
import { SapaKerjaLoaderOverlay } from '@/components/SapaKerjaLoaderOverlay';
import { authApi, setAccessToken, ApiError, type User } from '@/lib/api';
import {
  signInWithAppleNative,
  signInWithGoogleNative,
} from '@/lib/oauth';
import { tokenStorage, userStore, UserAccount } from '@/lib/session';
import { colors, Text, TextInput } from '@/lib/theme';
import { useWorkspaceStore } from '@/lib/workspace-store';

export default function LoginScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<'google' | 'apple' | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const scrollViewRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const passwordInputRef = useRef<ComponentRef<typeof RNTextInput>>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const anyLoading = isLoading || oauthLoading !== null;

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  function handleIdentifierFocus() {
    setTimeout(() => {
      scrollViewRef.current?.scrollTo({ y: 70, animated: true });
    }, 150);
  }

  function handlePasswordFocus() {
    setTimeout(() => {
      scrollViewRef.current?.scrollToEnd({ animated: true });
    }, 150);
  }

  // Cegah tombol back Android kembali ke halaman Home atau sesi sebelumnya
  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => {
        BackHandler.exitApp();
        return true;
      };

      const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress);
      return () => subscription.remove();
    }, []),
  );

  async function completeLogin(token: string, apiUser: User) {
    await tokenStorage.set(token);
    setAccessToken(token);

    // Cache profil user aktif agar terbaca di Home dan Profile screen
    const userAccount: UserAccount = {
      id: `usr-${apiUser.id}`,
      email: apiUser.email,
      fullName: apiUser.fullName ?? t('common.employee'),
      role: apiUser.role ?? t('common.employee'),
      onTimeCount: 0,
      lateCount: 0,
      todayCheckIn: null,
      history: [],
      avatarUrl: apiUser.avatarUrl ?? undefined,
    };
    await userStore.setCurrentUser(userAccount);

    try {
      const ctx = await authApi.context();
      const memberships = ctx.data.memberships ?? [];
      const store = useWorkspaceStore.getState();
      store.setMemberships(memberships);
      if (memberships.length === 1 && memberships[0].role === 'employee') {
        store.selectWorkspace(memberships[0].companyId, 'general');
        router.replace('/(app)/home');
      } else {
        router.replace('/(app)/workspace');
      }
    } catch {
      router.replace('/(app)/home');
    }
  }

  async function handleLogin() {
    if (!identifier.trim() || !password) {
      setErrorMessage(t('login.fillAllFields'));
      return;
    }

    setErrorMessage(null);
    setIsLoading(true);

    try {
      // Kata sandi hanya diverifikasi server. Tidak ada login lokal/offline: sesi berikutnya
      // memakai JWT yang tersimpan (lihat app/index.tsx), jadi login hanya perlu online sekali.
      setAccessToken(null);
      const res = await authApi.login(identifier.trim(), password);
      await completeLogin(res.data.token, res.data.user);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        // Pesan server berbahasa Indonesia; tampilkan teks lokal sesuai bahasa perangkat.
        setErrorMessage(
          err.status === 400 || err.status === 401
            ? t('login.invalidCredentials')
            : t('login.serverError'),
        );
      } else {
        setErrorMessage(t('login.offline'));
      }
    } finally {
      setIsLoading(false);
    }
  }

  async function handleGoogleOAuth() {
    if (anyLoading) return;
    setErrorMessage(null);
    setOauthLoading('google');
    try {
      const oauth = await signInWithGoogleNative();
      if (oauth.status === 'cancelled') return;
      if (oauth.status === 'unavailable') {
        setErrorMessage(t('authV2.oauthNativeRequired'));
        return;
      }
      if (oauth.status === 'error') {
        setErrorMessage(oauth.message || t('authV2.oauthFailed'));
        return;
      }

      setAccessToken(null);
      const res = await authApi.oauthGoogle(oauth.idToken);
      await completeLogin(res.data.token, res.data.user);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setErrorMessage(
          err.status === 409
            ? t('authV2.oauthEmailConflict')
            : err.message || t('authV2.oauthFailed'),
        );
      } else {
        setErrorMessage(t('login.offline'));
      }
    } finally {
      setOauthLoading(null);
    }
  }

  async function handleAppleOAuth() {
    if (anyLoading) return;
    setErrorMessage(null);
    setOauthLoading('apple');
    try {
      const oauth = await signInWithAppleNative();
      if (oauth.status === 'cancelled') return;
      if (oauth.status === 'unavailable') {
        setErrorMessage(t('authV2.oauthNativeRequired'));
        return;
      }
      if (oauth.status === 'error') {
        setErrorMessage(oauth.message || t('authV2.oauthFailed'));
        return;
      }

      setAccessToken(null);
      const res = await authApi.oauthApple(oauth.idToken, oauth.fullName);
      await completeLogin(res.data.token, res.data.user);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setErrorMessage(
          err.status === 409
            ? t('authV2.oauthEmailConflict')
            : err.message || t('authV2.oauthFailed'),
        );
      } else {
        setErrorMessage(t('login.offline'));
      }
    } finally {
      setOauthLoading(null);
    }
  }

  const scrollBody = (
    <>
      {/* Header Gradien Hijau/Teal */}
      <LinearGradient
        colors={['#033F39', '#06574F', '#0B7369']}
        start={{ x: 0.1, y: 0 }}
        end={{ x: 0.9, y: 1 }}
        style={[styles.headerGradient, { paddingTop: insets.top + 28 }]}
      >
        {/* Logo SapaKerja */}
        <View style={styles.logoContainer}>
          <View style={styles.logoBadge}>
            <Image
              source={require('@/assets/logo-symbol.png')}
              style={styles.logoImage}
              accessibilityLabel={t('login.logoLabel')}
            />
          </View>
          <Text style={styles.brandTitle}>SapaKerja</Text>
          <Text style={styles.brandSubtitle}>{t('login.tagline')}</Text>
        </View>
      </LinearGradient>

      {/* Card Form Putih di Bawah */}
      <View
        style={[styles.cardContainer, { paddingBottom: Math.max(insets.bottom, 24) + 28 }]}
      >
        {/* Judul Form */}
        <Text style={styles.formTitle}>{t('login.title')}</Text>
        <Text style={styles.formSubtitle}>{t('login.subtitle')}</Text>

        {/* Banner Error jika ada */}
        {errorMessage ? (
          <View style={styles.errorBanner}>
            <Feather name="alert-circle" size={16} color={colors.danger} />
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        ) : null}

        {/* Input Email / No. HP */}
        <View style={styles.inputGroup}>
          <Text style={styles.label}>{t('login.identifierLabel')}</Text>
          <View style={styles.inputWrapper}>
            <Feather name="mail" size={20} color="#94A3B8" style={styles.inputIcon} />
            <TextInput
              style={styles.input}
              placeholder={t('login.identifierPlaceholder')}
              placeholderTextColor="#94A3B8"
              value={identifier}
              onFocus={handleIdentifierFocus}
              onChangeText={(text) => {
                setIdentifier(text);
                if (errorMessage) setErrorMessage(null);
              }}
              autoCapitalize="none"
              keyboardType="email-address"
              autoCorrect={false}
              returnKeyType="next"
              onSubmitEditing={() => passwordInputRef.current?.focus()}
            />
          </View>
        </View>

        {/* Input Password */}
        <View style={[styles.inputGroup, { marginTop: 18 }]}>
          <View style={styles.labelRow}>
            <Text style={styles.label}>{t('login.passwordLabel')}</Text>
            <Pressable
              onPress={() => router.push('/(auth)/forgot-password')}
              hitSlop={8}
            >
              <Text style={styles.forgotLink}>{t('authV2.forgotLink')}</Text>
            </Pressable>
          </View>
          <View style={styles.inputWrapper}>
            <Feather name="lock" size={20} color="#94A3B8" style={styles.inputIcon} />
            <TextInput
              ref={passwordInputRef}
              style={styles.input}
              placeholder={t('login.passwordPlaceholder')}
              placeholderTextColor="#94A3B8"
              value={password}
              onFocus={handlePasswordFocus}
              onChangeText={(text) => {
                setPassword(text);
                if (errorMessage) setErrorMessage(null);
              }}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              returnKeyType="done"
              onSubmitEditing={handleLogin}
            />
            <Pressable
              onPress={() => setShowPassword(!showPassword)}
              hitSlop={12}
              style={styles.eyeButton}
            >
              <Feather name={showPassword ? 'eye' : 'eye-off'} size={20} color="#94A3B8" />
            </Pressable>
          </View>
        </View>

        {/* Tombol Masuk */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('login.submit')}
          onPress={handleLogin}
          disabled={anyLoading}
          style={({ pressed }) => [
            styles.submitButton,
            pressed && styles.submitButtonPressed,
            anyLoading && styles.submitButtonDisabled,
          ]}
        >
          {isLoading ? (
            <SapaKerjaLoader mode="loop" size={24} variant="light" accessibilityLabel="Memverifikasi login" />
          ) : (
            <>
              <Text style={styles.submitButtonText}>{t('login.submit')}</Text>
              <Feather
                name="arrow-right"
                size={20}
                color={colors.surface}
                style={styles.arrowIcon}
              />
            </>
          )}
        </Pressable>

        {/* Pemisah OAuth */}
        <View style={styles.dividerRow}>
          <View style={styles.dividerLine} />
          <Text style={styles.dividerText}>{t('authV2.orContinueWith')}</Text>
          <View style={styles.dividerLine} />
        </View>

        {/* Tombol OAuth Google & Apple */}
        <View style={styles.oauthGroup}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('authV2.continueWithGoogle')}
            onPress={handleGoogleOAuth}
            disabled={anyLoading}
            style={({ pressed }) => [
              styles.oauthBtn,
              pressed && styles.oauthBtnPressed,
              anyLoading && styles.submitButtonDisabled,
            ]}
          >
            {oauthLoading === 'google' ? (
              <SapaKerjaLoader mode="loop" size={22} variant="dark" accessibilityLabel="Menghubungkan Google" />
            ) : (
              <>
                <Image
                  source={require('@/assets/google-logo.png')}
                  style={styles.oauthLogo}
                  resizeMode="contain"
                />
                <Text style={styles.oauthBtnText}>{t('authV2.continueWithGoogle')}</Text>
              </>
            )}
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('authV2.continueWithApple')}
            onPress={handleAppleOAuth}
            disabled={anyLoading}
            style={({ pressed }) => [
              styles.oauthBtn,
              pressed && styles.oauthBtnPressed,
              anyLoading && styles.submitButtonDisabled,
            ]}
          >
            {oauthLoading === 'apple' ? (
              <SapaKerjaLoader mode="loop" size={22} variant="dark" accessibilityLabel="Menghubungkan Apple" />
            ) : (
              <>
                <Image
                  source={require('@/assets/apple-logo.png')}
                  style={styles.oauthLogo}
                  resizeMode="contain"
                />
                <Text style={styles.oauthBtnText}>{t('authV2.continueWithApple')}</Text>
              </>
            )}
          </Pressable>
        </View>

        {/* Footer Daftar */}
        <Pressable
          style={styles.footerLinkWrap}
          onPress={() => router.push('/(auth)/register')}
          hitSlop={8}
        >
          <Text style={styles.footerPrompt}>
            {t('authV2.noAccount')}{' '}
            <Text style={styles.footerAction}>{t('authV2.registerLink')}</Text>
          </Text>
        </Pressable>
      </View>
    </>
  );

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />

      <ScrollView
        ref={scrollViewRef}
        contentContainerStyle={[
          styles.scrollContent,
          keyboardHeight > 0 && { paddingBottom: keyboardHeight + 36 },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        bounces={false}
      >
        {Platform.OS === 'web' ? (
          <View style={styles.scrollInner}>{scrollBody}</View>
        ) : (
          <Pressable onPress={Keyboard.dismiss} accessible={false} style={styles.scrollInner}>
            {scrollBody}
          </Pressable>
        )}
      </ScrollView>
      <SapaKerjaLoaderOverlay
        visible={anyLoading}
        message={oauthLoading ? 'Menghubungkan akun…' : 'Memverifikasi akun…'}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#033F39',
  },
  scrollContent: {
    flexGrow: 1,
  },
  scrollInner: {
    flexGrow: 1,
  },
  headerGradient: {
    paddingBottom: 70,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoContainer: {
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  logoBadge: {
    width: 64,
    height: 64,
    borderRadius: 20,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 6,
  },
  logoImage: {
    width: 44,
    height: 44,
  },
  brandTitle: {
    marginTop: 12,
    fontSize: 24,
    fontWeight: '600',
    color: colors.surface,
    letterSpacing: 0.2,
  },
  brandSubtitle: {
    marginTop: 4,
    fontSize: 13.5,
    fontWeight: '400',
    color: 'rgba(255, 255, 255, 0.88)',
  },
  cardContainer: {
    flex: 1,
    marginTop: -36,
    backgroundColor: colors.surface,
    borderTopLeftRadius: 36,
    borderTopRightRadius: 36,
    paddingHorizontal: 24,
    paddingTop: 28,
    minHeight: 480,
  },
  formTitle: {
    fontSize: 22,
    fontWeight: '600',
    color: colors.text,
    letterSpacing: -0.2,
  },
  formSubtitle: {
    marginTop: 6,
    fontSize: 14,
    fontWeight: '400',
    color: colors.textMuted,
    lineHeight: 20,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    marginTop: 16,
    gap: 8,
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
    fontWeight: '400',
    flex: 1,
  },
  inputGroup: {
    marginTop: 20,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  label: {
    fontSize: 13.5,
    fontWeight: '500',
    color: colors.text,
    marginBottom: 8,
  },
  forgotLink: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.primary,
    marginBottom: 8,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 52,
    backgroundColor: '#F8FAFC',
    borderWidth: 1.2,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    paddingHorizontal: 14,
  },
  inputIcon: {
    marginRight: 10,
  },
  input: {
    flex: 1,
    height: '100%',
    fontSize: 15,
    color: colors.text,
  },
  eyeButton: {
    padding: 6,
  },
  submitButton: {
    marginTop: 26,
    height: 52,
    backgroundColor: '#045850',
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#045850',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.28,
    shadowRadius: 10,
    elevation: 4,
  },
  submitButtonPressed: {
    backgroundColor: '#033F39',
    transform: [{ scale: 0.99 }],
  },
  submitButtonDisabled: {
    opacity: 0.7,
  },
  submitButtonText: {
    fontSize: 15.5,
    fontWeight: '500',
    color: colors.surface,
  },
  arrowIcon: {
    marginLeft: 8,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 20,
    gap: 12,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: colors.border,
  },
  dividerText: {
    fontSize: 12.5,
    fontWeight: '400',
    color: colors.textMuted,
  },
  oauthGroup: {
    gap: 12,
  },
  oauthBtn: {
    height: 52,
    borderRadius: 14,
    borderWidth: 1.2,
    borderColor: '#E2E8F0',
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  oauthBtnPressed: {
    backgroundColor: '#F8FAFC',
    transform: [{ scale: 0.99 }],
  },
  oauthLogo: {
    width: 20,
    height: 20,
  },
  oauthBtnText: {
    fontSize: 14.5,
    fontWeight: '500',
    color: colors.text,
  },
  footerLinkWrap: {
    marginTop: 22,
    alignItems: 'center',
    paddingVertical: 4,
  },
  footerPrompt: {
    fontSize: 13.5,
    fontWeight: '400',
    color: colors.textMuted,
  },
  footerAction: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.primary,
  },
});
