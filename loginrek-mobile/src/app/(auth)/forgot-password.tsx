import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type TextStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ApiError, authApi } from '@/lib/api';
import { colors, radius, spacing, Text, TextInput } from '@/lib/theme';

const RESEND_COOLDOWN_SECONDS = 60;
const webNoOutline =
  Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : undefined;

export default function ForgotPasswordScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<'request' | 'reset' | 'done'>('request');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [focusedField, setFocusedField] = useState<'email' | 'code' | 'password' | null>(null);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => {
      setCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const busy = loading || resending;

  const handleRequest = async () => {
    if (busy) return;
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setErrorMsg(t('authV2.emailRequired'));
      return;
    }
    if (!normalizedEmail.includes('@')) {
      setErrorMsg(t('authV2.emailInvalid'));
      return;
    }

    setErrorMsg(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      const res = await authApi.forgotPassword(normalizedEmail);
      setEmail(normalizedEmail);
      setCode('');
      setStep('reset');
      setCooldown(RESEND_COOLDOWN_SECONDS);
      setInfoMsg(res?.data?.message || t('authV2.resetCodeSent', { email: normalizedEmail }));
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : t('login.offline'));
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (busy || cooldown > 0) return;
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return;

    setErrorMsg(null);
    setResending(true);
    try {
      const res = await authApi.forgotPassword(normalizedEmail);
      setCode('');
      setCooldown(RESEND_COOLDOWN_SECONDS);
      setInfoMsg(res?.data?.message || t('authV2.resetCodeSent', { email: normalizedEmail }));
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : t('login.offline'));
    } finally {
      setResending(false);
    }
  };

  const handleChangeEmail = () => {
    if (busy) return;
    setStep('request');
    setCode('');
    setNewPassword('');
    setCooldown(0);
    setErrorMsg(null);
    setInfoMsg(null);
  };

  const handleReset = async () => {
    if (busy) return;
    const normalizedEmail = email.trim().toLowerCase();
    const cleanedCode = code.replace(/\D/g, '');
    if (cleanedCode.length !== 6) {
      setErrorMsg(t('authV2.otpRequired'));
      return;
    }
    if (newPassword.length < 6) {
      setErrorMsg(t('authV2.passwordMin6'));
      return;
    }

    setErrorMsg(null);
    setLoading(true);
    try {
      await authApi.resetPassword(normalizedEmail, cleanedCode, newPassword);
      setInfoMsg(null);
      setCode('');
      setNewPassword('');
      setStep('done');
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : t('login.offline'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.xxl }]}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.title}>{t('authV2.forgotTitle')}</Text>
      <Text style={styles.subtitle}>{t('authV2.forgotSubtitle')}</Text>

      <View style={styles.card}>
        {errorMsg && (
          <View style={styles.errorBanner} accessibilityRole="alert">
            <Ionicons name="alert-circle-outline" size={18} color={colors.danger} />
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        )}

        {infoMsg && step === 'reset' && (
          <View style={styles.infoBanner}>
            <Ionicons name="information-circle-outline" size={18} color={colors.primaryDark} />
            <Text style={styles.infoText}>{infoMsg}</Text>
          </View>
        )}

        {step === 'done' ? (
          <View style={styles.doneBox}>
            <View style={styles.doneIconWrap}>
              <Ionicons name="checkmark-circle" size={48} color={colors.success} />
            </View>
            <Text style={styles.doneTitle}>{t('authV2.resetDoneTitle')}</Text>
            <Text style={styles.doneBody}>{t('authV2.resetDoneBody')}</Text>
            <Pressable
              style={({ pressed }) => [
                styles.primaryBtn,
                styles.fullWidth,
                pressed && styles.primaryBtnPressed,
              ]}
              onPress={() => router.replace('/(auth)/login')}
            >
              <Text style={styles.primaryBtnText}>{t('authV2.goToLogin')}</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <TextInput
              style={[
                styles.input,
                webNoOutline,
                focusedField === 'email' && styles.inputFocused,
                step === 'reset' && styles.inputDisabled,
              ]}
              placeholder={t('login.emailPlaceholder')}
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              editable={step === 'request' && !busy}
              value={email}
              onFocus={() => setFocusedField('email')}
              onBlur={() => setFocusedField((f) => (f === 'email' ? null : f))}
              onChangeText={(val) => {
                setEmail(val);
                if (errorMsg) setErrorMsg(null);
              }}
            />

            {step === 'reset' && (
              <>
                <TextInput
                  style={[
                    styles.input,
                    webNoOutline,
                    focusedField === 'code' && styles.inputFocused,
                    code.length > 0 && styles.otpInputFilled,
                  ]}
                  placeholder={t('authV2.otpPlaceholder')}
                  placeholderTextColor={colors.textMuted}
                  keyboardType="number-pad"
                  maxLength={6}
                  editable={!busy}
                  value={code}
                  onFocus={() => setFocusedField('code')}
                  onBlur={() => setFocusedField((f) => (f === 'code' ? null : f))}
                  onChangeText={(val) => {
                    setCode(val.replace(/\D/g, '').slice(0, 6));
                    if (errorMsg) setErrorMsg(null);
                  }}
                />

                <View
                  style={[styles.passwordWrap, focusedField === 'password' && styles.inputFocused]}
                >
                  <TextInput
                    style={[styles.passwordInput, webNoOutline]}
                    placeholder={t('authV2.newPasswordPlaceholder')}
                    placeholderTextColor={colors.textMuted}
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!busy}
                    value={newPassword}
                    onFocus={() => setFocusedField('password')}
                    onBlur={() => setFocusedField((f) => (f === 'password' ? null : f))}
                    onChangeText={(val) => {
                      setNewPassword(val);
                      if (errorMsg) setErrorMsg(null);
                    }}
                  />
                  <Pressable
                    style={styles.eyeBtn}
                    onPress={() => setShowPassword((prev) => !prev)}
                    accessibilityRole="button"
                    accessibilityLabel={
                      showPassword ? t('authV2.hidePassword') : t('authV2.showPassword')
                    }
                    hitSlop={8}
                  >
                    <Ionicons
                      name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                      size={20}
                      color={colors.textMuted}
                    />
                  </Pressable>
                </View>

                <View style={styles.helperRow}>
                  <Pressable onPress={handleResend} disabled={busy || cooldown > 0} hitSlop={6}>
                    <Text
                      style={[
                        styles.helperLink,
                        (busy || cooldown > 0) && styles.helperLinkDisabled,
                      ]}
                    >
                      {resending
                        ? '...'
                        : cooldown > 0
                          ? t('authV2.resendIn', { seconds: cooldown })
                          : t('authV2.resendCode')}
                    </Text>
                  </Pressable>

                  <Pressable onPress={handleChangeEmail} disabled={busy} hitSlop={6}>
                    <Text style={[styles.helperLinkMuted, busy && styles.helperLinkDisabled]}>
                      {t('authV2.changeEmailStep')}
                    </Text>
                  </Pressable>
                </View>
              </>
            )}

            <Pressable
              style={({ pressed }) => [
                styles.primaryBtn,
                busy && styles.primaryBtnDisabled,
                pressed && !busy && styles.primaryBtnPressed,
              ]}
              onPress={step === 'request' ? handleRequest : handleReset}
              disabled={busy}
            >
              {loading ? (
                <ActivityIndicator color={colors.surface} />
              ) : (
                <Text style={styles.primaryBtnText}>
                  {step === 'request' ? t('authV2.sendCode') : t('authV2.saveNewPassword')}
                </Text>
              )}
            </Pressable>
          </>
        )}
      </View>

      {step !== 'done' && (
        <Pressable
          style={styles.linkBtn}
          onPress={() => router.replace('/(auth)/login')}
          disabled={busy}
        >
          <Text style={styles.linkText}>{t('authV2.backToLogin')}</Text>
        </Pressable>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.xl, gap: spacing.lg },
  title: { fontSize: 22, fontWeight: '700', color: colors.text },
  subtitle: { fontSize: 14, color: colors.textMuted, lineHeight: 20 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: 'rgba(220, 38, 38, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(220, 38, 38, 0.25)',
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    color: colors.danger,
    lineHeight: 18,
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.primaryLight,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  },
  infoText: {
    flex: 1,
    fontSize: 13,
    color: colors.primaryDark,
    lineHeight: 18,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    fontSize: 15,
    color: colors.text,
    backgroundColor: colors.background,
  },
  inputFocused: {
    borderColor: colors.primary,
  },
  inputDisabled: {
    opacity: 0.72,
  },
  otpInputFilled: {
    letterSpacing: 4,
    fontWeight: '600',
  },
  passwordWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.background,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
  },
  passwordInput: {
    flex: 1,
    paddingVertical: spacing.md,
    fontSize: 15,
    color: colors.text,
  },
  eyeBtn: {
    padding: spacing.xs + 2,
  },
  helperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  helperLink: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.primary,
  },
  helperLinkMuted: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.textMuted,
  },
  helperLinkDisabled: {
    opacity: 0.5,
  },
  primaryBtn: {
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: 14,
    alignItems: 'center',
  },
  primaryBtnPressed: {
    backgroundColor: colors.primaryDark,
  },
  primaryBtnDisabled: {
    opacity: 0.7,
  },
  primaryBtnText: { color: colors.surface, fontSize: 15, fontWeight: '700' },
  fullWidth: { width: '100%' },
  doneBox: {
    alignItems: 'center',
    paddingVertical: spacing.sm,
    gap: spacing.md,
  },
  doneIconWrap: {
    width: 64,
    height: 64,
    borderRadius: radius.full,
    backgroundColor: 'rgba(22, 163, 74, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'center',
  },
  doneBody: {
    fontSize: 14,
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: spacing.xs,
  },
  linkBtn: { alignItems: 'center', paddingVertical: spacing.sm },
  linkText: { color: colors.primary, fontSize: 14, fontWeight: '600' },
});
