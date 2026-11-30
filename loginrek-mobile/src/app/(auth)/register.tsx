import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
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
import { router } from 'expo-router';

import { ApiError, authApi, setAccessToken, type User } from '@/lib/api';
import {
  signInWithAppleNative,
  signInWithGoogleNative,
} from '@/lib/oauth';
import { tokenStorage, userStore, type UserAccount } from '@/lib/session';
import { colors, Text, TextInput } from '@/lib/theme';
import { useWorkspaceStore } from '@/lib/workspace-store';

export default function RegisterScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<'form' | 'otp'>('form');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<'google' | 'apple' | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const emailRef = useRef<ComponentRef<typeof RNTextInput>>(null);
  const passwordRef = useRef<ComponentRef<typeof RNTextInput>>(null);

  const anyLoading = loading || oauthLoading !== null;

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

  async function completeAuth(token: string, apiUser: User, fallbackName?: string) {
    await tokenStorage.set(token);
    setAccessToken(token);

    const userAccount: UserAccount = {
      id: `usr-${apiUser.id}`,
      email: apiUser.email,
      fullName: apiUser.fullName ?? fallbackName ?? t('common.employee'),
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
      router.replace('/(app)/workspace');
    }
  }

  async function handleRegister() {
    if (!fullName.trim() || !email.trim() || password.length < 6) {
      setErrorMessage(t('login.fillAllFields'));
      return;
    }
    setErrorMessage(null);
    setLoading(true);
    try {
      await authApi.register(fullName.trim(), email.trim().toLowerCase(), password);
      setStep('otp');
    } catch (err: unknown) {
      setErrorMessage(err instanceof ApiError ? err.message : t('login.offline'));
    } finally {
      setLoading(false);
    }
  }

  async function handleVerify() {
    if (!otp.trim()) {
      setErrorMessage(t('authV2.otpPlaceholder'));
      return;
    }
    setErrorMessage(null);
    setLoading(true);
    try {
      const res = await authApi.verifyEmail(email.trim().toLowerCase(), otp.trim());
      await completeAuth(res.data.token, res.data.user, fullName.trim());
    } catch (err: unknown) {
      setErrorMessage(err instanceof ApiError ? err.message : t('login.offline'));
    } finally {
      setLoading(false);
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
      await completeAuth(res.data.token, res.data.user);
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
      await completeAuth(res.data.token, res.data.user, oauth.fullName);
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

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          keyboardHeight > 0 && { paddingBottom: keyboardHeight + 36 },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        bounces={false}
      >
        <View
          style={styles.scrollInner}
          onStartShouldSetResponder={() => {
            if (Platform.OS !== 'web') Keyboard.dismiss();
            return false;
          }}
        >
          {/* Header Gradien Teal (lebih ringkas untuk form register) */}
          <LinearGradient
            colors={['#033F39', '#06574F', '#0B7369']}
            start={{ x: 0.1, y: 0 }}
            end={{ x: 0.9, y: 1 }}
            style={[styles.headerGradient, { paddingTop: insets.top + 20 }]}
          >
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

          {/* Card Form Putih */}
          <View
            style={[styles.cardContainer, { paddingBottom: Math.max(insets.bottom, 24) + 28 }]}
          >
            <Text style={styles.formTitle}>
              {step === 'form' ? t('authV2.registerTitle') : t('authV2.verifyEmailTitle')}
            </Text>
            <Text style={styles.formSubtitle}>
              {step === 'form' ? t('authV2.registerSubtitle') : email.trim().toLowerCase()}
            </Text>

            {errorMessage ? (
              <View style={styles.errorBanner}>
                <Feather name="alert-circle" size={16} color={colors.danger} />
                <Text style={styles.errorText}>{errorMessage}</Text>
              </View>
            ) : null}

            {step === 'form' ? (
              <>
                {/* Input Nama Lengkap */}
                <View style={styles.inputGroup}>
                  <Text style={styles.label}>{t('profile.fullName')}</Text>
                  <View style={styles.inputWrapper}>
                    <Feather name="user" size={20} color="#94A3B8" style={styles.inputIcon} />
                    <TextInput
                      style={styles.input}
                      placeholder={t('profile.fullName')}
                      placeholderTextColor="#94A3B8"
                      value={fullName}
                      onChangeText={(text) => {
                        setFullName(text);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      autoCapitalize="words"
                      returnKeyType="next"
                      onSubmitEditing={() => emailRef.current?.focus()}
                    />
                  </View>
                </View>

                {/* Input Email */}
                <View style={[styles.inputGroup, { marginTop: 14 }]}>
                  <Text style={styles.label}>{t('login.emailLabel')}</Text>
                  <View style={styles.inputWrapper}>
                    <Feather name="mail" size={20} color="#94A3B8" style={styles.inputIcon} />
                    <TextInput
                      ref={emailRef}
                      style={styles.input}
                      placeholder={t('login.emailPlaceholder')}
                      placeholderTextColor="#94A3B8"
                      value={email}
                      onChangeText={(text) => {
                        setEmail(text);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      autoCapitalize="none"
                      keyboardType="email-address"
                      autoCorrect={false}
                      returnKeyType="next"
                      onSubmitEditing={() => passwordRef.current?.focus()}
                    />
                  </View>
                </View>

                {/* Input Password */}
                <View style={[styles.inputGroup, { marginTop: 14 }]}>
                  <Text style={styles.label}>{t('login.passwordLabel')}</Text>
                  <View style={styles.inputWrapper}>
                    <Feather name="lock" size={20} color="#94A3B8" style={styles.inputIcon} />
                    <TextInput
                      ref={passwordRef}
                      style={styles.input}
                      placeholder={t('login.passwordPlaceholder')}
                      placeholderTextColor="#94A3B8"
                      value={password}
                      onChangeText={(text) => {
                        setPassword(text);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      secureTextEntry={!showPassword}
                      autoCapitalize="none"
                      returnKeyType="done"
                      onSubmitEditing={handleRegister}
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

                {/* Tombol Kirim Kode */}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('authV2.sendCode')}
                  onPress={handleRegister}
                  disabled={anyLoading}
                  style={({ pressed }) => [
                    styles.submitButton,
                    pressed && styles.submitButtonPressed,
                    anyLoading && styles.submitButtonDisabled,
                  ]}
                >
                  {loading ? (
                    <ActivityIndicator color={colors.surface} size="small" />
                  ) : (
                    <>
                      <Text style={styles.submitButtonText}>{t('authV2.sendCode')}</Text>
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
                  <Text style={styles.dividerText}>{t('authV2.orRegisterWith')}</Text>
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
                      <ActivityIndicator color={colors.text} size="small" />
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
                      <ActivityIndicator color={colors.text} size="small" />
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
              </>
            ) : (
              <>
                {/* Step 2: Verifikasi OTP 6 digit */}
                <View style={styles.otpGroup}>
                  <TextInput
                    style={styles.otpInput}
                    placeholder="000000"
                    placeholderTextColor="#CBD5E1"
                    keyboardType="number-pad"
                    maxLength={6}
                    value={otp}
                    onChangeText={(text) => {
                      setOtp(text.replace(/[^0-9]/g, ''));
                      if (errorMessage) setErrorMessage(null);
                    }}
                    autoFocus
                    returnKeyType="done"
                    onSubmitEditing={handleVerify}
                  />
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('authV2.verifyAndContinue')}
                  onPress={handleVerify}
                  disabled={anyLoading}
                  style={({ pressed }) => [
                    styles.submitButton,
                    pressed && styles.submitButtonPressed,
                    anyLoading && styles.submitButtonDisabled,
                  ]}
                >
                  {loading ? (
                    <ActivityIndicator color={colors.surface} size="small" />
                  ) : (
                    <>
                      <Text style={styles.submitButtonText}>{t('authV2.verifyAndContinue')}</Text>
                      <Feather
                        name="check"
                        size={20}
                        color={colors.surface}
                        style={styles.arrowIcon}
                      />
                    </>
                  )}
                </Pressable>

                <Pressable
                  style={styles.changeEmailBtn}
                  onPress={() => {
                    setErrorMessage(null);
                    setOtp('');
                    setStep('form');
                  }}
                >
                  <Text style={styles.changeEmailText}>{t('authV2.changeEmailStep')}</Text>
                </Pressable>
              </>
            )}

            {/* Footer Kembali ke Login */}
            <Pressable
              style={styles.footerLinkWrap}
              onPress={() => router.replace('/(auth)/login')}
              hitSlop={8}
            >
              <Text style={styles.footerPrompt}>
                {t('authV2.alreadyHaveAccount')}{' '}
                <Text style={styles.footerAction}>{t('authV2.signInLink')}</Text>
              </Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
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
    paddingBottom: 62,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoContainer: {
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  logoBadge: {
    width: 56,
    height: 56,
    borderRadius: 18,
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
    width: 38,
    height: 38,
  },
  brandTitle: {
    marginTop: 10,
    fontSize: 21,
    fontWeight: '600',
    color: colors.surface,
    letterSpacing: 0.2,
  },
  brandSubtitle: {
    marginTop: 2,
    fontSize: 13,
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
    paddingTop: 26,
    minHeight: 500,
  },
  formTitle: {
    fontSize: 21,
    fontWeight: '600',
    color: colors.text,
    letterSpacing: -0.2,
  },
  formSubtitle: {
    marginTop: 5,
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
    marginTop: 14,
    gap: 8,
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
    fontWeight: '400',
    flex: 1,
  },
  inputGroup: {
    marginTop: 18,
  },
  label: {
    fontSize: 13.5,
    fontWeight: '500',
    color: colors.text,
    marginBottom: 7,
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
  otpGroup: {
    marginTop: 24,
  },
  otpInput: {
    height: 60,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: 14,
    backgroundColor: colors.background,
    fontSize: 26,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'center',
    letterSpacing: 10,
    paddingHorizontal: 16,
  },
  submitButton: {
    marginTop: 24,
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
    marginVertical: 18,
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
  changeEmailBtn: {
    marginTop: 14,
    alignItems: 'center',
    paddingVertical: 6,
  },
  changeEmailText: {
    fontSize: 13.5,
    fontWeight: '500',
    color: colors.primary,
  },
  footerLinkWrap: {
    marginTop: 20,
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
