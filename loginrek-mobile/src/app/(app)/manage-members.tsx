import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { StatusBar } from 'expo-status-bar';
import { Feather } from '@expo/vector-icons';

import { AppHeader } from '@/components/AppHeader';
import { ApiError, companyApi, type CompanyMemberItem } from '@/lib/api';
import { MobileTabBar } from '@/lib/mobile-tab-bar';
import { colors, radius, Text, TextInput } from '@/lib/theme';
import { useWorkspaceStore } from '@/lib/workspace-store';

type AddTab = 'email' | 'link' | 'alias';

export default function ManageMembersScreen() {
  const { t } = useTranslation();
  const { activeCompanyId, memberships } = useWorkspaceStore();
  const current = memberships.find((m) => m.companyId === activeCompanyId) ?? null;

  const [members, setMembers] = useState<CompanyMemberItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<AddTab>('email');
  const [inviteEmail, setInviteEmail] = useState('');
  const [createdInviteUrl, setCreatedInviteUrl] = useState<string | null>(null);
  const [aliasName, setAliasName] = useState('');
  const [aliasUsername, setAliasUsername] = useState('');
  const [aliasPassword, setAliasPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadMembers = useCallback(async () => {
    if (!activeCompanyId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await companyApi.listMembers(activeCompanyId);
      setMembers(res.data ?? []);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [activeCompanyId]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadMembers();
    });
    return () => {
      active = false;
    };
  }, [loadMembers]);

  const handleInviteEmail = async () => {
    if (!activeCompanyId || !inviteEmail.trim()) {
      setErrorMsg('Masukkan alamat email karyawan.');
      return;
    }
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusy(true);
    try {
      await companyApi.inviteByEmail(activeCompanyId, inviteEmail.trim().toLowerCase());
      setInviteEmail('');
      setSuccessMsg('Tautan undangan telah dikirim ke email karyawan.');
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : t('login.offline'));
    } finally {
      setBusy(false);
    }
  };

  const handleShareInviteUrl = async (url: string) => {
    const shareText = `Anda diundang bergabung ke ${current?.companyName ?? 'perusahaan kami'} di SapaKerja. Buka tautan berikut untuk daftar/masuk lalu langsung bergabung:\n${url}`;
    if (Platform.OS === 'web') {
      try {
        await navigator.clipboard?.writeText(url);
        setSuccessMsg('Tautan undangan disalin ke clipboard.');
      } catch {
        // ignore
      }
      return;
    }
    await Share.share({ message: shareText }).catch(() => {});
  };

  const handleCreateLink = async () => {
    if (!activeCompanyId) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusy(true);
    try {
      const res = await companyApi.createInviteLink(activeCompanyId);
      const inviteUrl = res.data.inviteUrl || res.data.token;
      setCreatedInviteUrl(inviteUrl);
      setSuccessMsg('Tautan undangan 24 jam berhasil dibuat.');
      if (Platform.OS !== 'web') {
        await handleShareInviteUrl(inviteUrl);
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : t('login.offline'));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAlias = async () => {
    if (
      !activeCompanyId ||
      !aliasName.trim() ||
      !aliasUsername.trim() ||
      aliasPassword.length < 6
    ) {
      setErrorMsg('Isi nama lengkap, username, dan kata sandi minimal 6 karakter.');
      return;
    }
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusy(true);
    try {
      await companyApi.createAliasAccount(activeCompanyId, {
        fullName: aliasName.trim(),
        username: aliasUsername.trim().toLowerCase(),
        password: aliasPassword,
      });
      setAliasName('');
      setAliasUsername('');
      setAliasPassword('');
      setSuccessMsg('Akun karyawan perusahaan berhasil dibuat.');
      await loadMembers();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : t('login.offline'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />

      {/* Header Seragam 1 Baris: Judul Anggota + Tanggal & Jam Realtime */}
      <AppHeader title="Anggota" showBack />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.inner}>
          <View style={styles.companyRowCard}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.companyRowName} numberOfLines={1}>
                {current?.companyName ?? 'Perusahaan'}
              </Text>
              <Text style={styles.companyRowMeta} numberOfLines={1}>
                {members.length} anggota terdaftar
              </Text>
            </View>
            <Pressable
              onPress={() => router.replace('/(app)/workspace')}
              style={({ pressed }) => [styles.switchBtn, pressed && styles.switchBtnPressed]}
            >
              <Text style={styles.switchText}>Ganti</Text>
            </Pressable>
          </View>
          {errorMsg ? (
            <View style={styles.errorBanner}>
              <Feather name="alert-circle" size={15} color={colors.danger} />
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          {successMsg ? (
            <View style={styles.successBanner}>
              <Feather name="check-circle" size={15} color="#15803D" />
              <Text style={styles.successText}>{successMsg}</Text>
            </View>
          ) : null}

          {/* Panel Tambah Anggota */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Tambah Anggota</Text>
            <View style={styles.tabRow}>
              {[
                { key: 'email' as const, label: 'Undang Email' },
                { key: 'link' as const, label: 'Tautan 24 Jam' },
                { key: 'alias' as const, label: 'Buatkan Akun' },
              ].map((item) => (
                <Pressable
                  key={item.key}
                  style={[styles.tabPill, tab === item.key && styles.tabPillActive]}
                  onPress={() => {
                    setTab(item.key);
                    setErrorMsg(null);
                  }}
                >
                  <Text style={[styles.tabText, tab === item.key && styles.tabTextActive]}>
                    {item.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            {tab === 'email' ? (
              <View style={styles.formGap}>
                <TextInput
                  style={styles.input}
                  placeholder="karyawan@email.com"
                  placeholderTextColor="#94A3B8"
                  autoCapitalize="none"
                  keyboardType="email-address"
                  value={inviteEmail}
                  onChangeText={setInviteEmail}
                />
                <Pressable
                  style={[styles.primaryBtn, busy && styles.btnDisabled]}
                  onPress={handleInviteEmail}
                  disabled={busy}
                >
                  {busy ? (
                    <ActivityIndicator color={colors.surface} size="small" />
                  ) : (
                    <Text style={styles.primaryBtnText}>{t('workspace.inviteEmail')}</Text>
                  )}
                </Pressable>
              </View>
            ) : tab === 'link' ? (
              <View style={styles.formGap}>
                <Text style={styles.helperText}>
                  Bagikan tautan ini ke WhatsApp atau kontak karyawan. Penerima cukup mendaftar atau
                  masuk lalu langsung bergabung (berlaku 24 jam).
                </Text>
                {createdInviteUrl ? (
                  <View style={styles.tokenBox}>
                    <Text style={styles.tokenText} selectable>
                      {createdInviteUrl}
                    </Text>
                    <Pressable
                      style={styles.shareInlineBtn}
                      onPress={() => void handleShareInviteUrl(createdInviteUrl)}
                    >
                      <Feather
                        name={Platform.OS === 'web' ? 'copy' : 'share-2'}
                        size={13}
                        color={colors.primaryDark}
                      />
                      <Text style={styles.shareInlineBtnText}>
                        {Platform.OS === 'web' ? 'Salin Tautan' : 'Bagikan Tautan'}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
                <Pressable
                  style={[styles.primaryBtn, busy && styles.btnDisabled]}
                  onPress={handleCreateLink}
                  disabled={busy}
                >
                  {busy ? (
                    <ActivityIndicator color={colors.surface} size="small" />
                  ) : (
                    <Text style={styles.primaryBtnText}>{t('workspace.createLink')}</Text>
                  )}
                </Pressable>
              </View>
            ) : (
              <View style={styles.formGap}>
                <Text style={styles.helperText}>
                  Email login: username@{current?.companySlug ?? 'slug'}.sapakerja.com
                </Text>
                <TextInput
                  style={styles.input}
                  placeholder={t('profile.fullName')}
                  placeholderTextColor="#94A3B8"
                  value={aliasName}
                  onChangeText={setAliasName}
                />
                <TextInput
                  style={styles.input}
                  placeholder="username"
                  placeholderTextColor="#94A3B8"
                  autoCapitalize="none"
                  value={aliasUsername}
                  onChangeText={setAliasUsername}
                />
                <TextInput
                  style={styles.input}
                  placeholder={t('login.passwordPlaceholder')}
                  placeholderTextColor="#94A3B8"
                  secureTextEntry
                  value={aliasPassword}
                  onChangeText={setAliasPassword}
                />
                <Pressable
                  style={[styles.primaryBtn, busy && styles.btnDisabled]}
                  onPress={handleCreateAlias}
                  disabled={busy}
                >
                  {busy ? (
                    <ActivityIndicator color={colors.surface} size="small" />
                  ) : (
                    <Text style={styles.primaryBtnText}>{t('workspace.createAlias')}</Text>
                  )}
                </Pressable>
              </View>
            )}
          </View>

          <Text style={styles.sectionTitle}>Daftar Anggota ({members.length})</Text>
          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : members.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>Belum ada anggota di perusahaan ini.</Text>
            </View>
          ) : (
            <View style={styles.memberCard}>
              {members.map((m, idx) => (
                <View
                  key={m.id}
                  style={[styles.memberRow, idx === members.length - 1 && { borderBottomWidth: 0 }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.memberName} numberOfLines={1}>
                      {m.fullName}
                    </Text>
                    <Text style={styles.memberEmail} numberOfLines={1}>
                      {m.email}
                    </Text>
                  </View>
                  <View style={styles.roleBadge}>
                    <Text style={styles.roleBadgeText}>{m.role.toUpperCase()}</Text>
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>
      </ScrollView>

      <MobileTabBar variant="manage" active="members" />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  companyRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 14,
  },
  companyRowName: { fontSize: 14.5, fontWeight: '600', color: colors.text },
  companyRowMeta: { fontSize: 12, color: colors.textMuted, marginTop: 1 },
  topBar: {
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    paddingHorizontal: 20,
    paddingBottom: 14,
  },
  topBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    gap: 12,
  },
  pageTitle: { fontSize: 19, fontWeight: '600', color: colors.text },
  pageSubtitle: { fontSize: 12.5, fontWeight: '400', color: colors.textMuted, marginTop: 2 },
  switchBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: colors.surface,
  },
  switchBtnPressed: { backgroundColor: '#F3F4F6' },
  switchText: { fontSize: 12.5, fontWeight: '500', color: colors.text },
  scrollContent: { padding: 20, paddingBottom: 32 },
  inner: { width: '100%', maxWidth: 520, alignSelf: 'center' },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    marginBottom: 14,
    gap: 8,
  },
  errorText: { color: '#991B1B', fontSize: 13, fontWeight: '400', flex: 1 },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    marginBottom: 14,
    gap: 8,
  },
  successText: { color: '#166534', fontSize: 13, fontWeight: '400', flex: 1 },
  card: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: colors.surface,
    padding: 16,
    gap: 12,
  },
  cardTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  tabRow: { flexDirection: 'row', gap: 6 },
  tabPill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: colors.surface,
    alignItems: 'center',
  },
  tabPillActive: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  tabText: { fontSize: 12, fontWeight: '400', color: colors.textMuted },
  tabTextActive: { color: colors.primaryDark, fontWeight: '500' },
  formGap: { gap: 10 },
  helperText: { fontSize: 12.5, fontWeight: '400', color: colors.textMuted, lineHeight: 18 },
  tokenBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 8,
    padding: 10,
    gap: 8,
  },
  tokenText: { fontSize: 12.5, fontWeight: '500', color: colors.primaryDark },
  shareInlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: colors.primaryLight,
  },
  shareInlineBtnText: { fontSize: 12, fontWeight: '600', color: colors.primaryDark },
  input: {
    height: 44,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    paddingHorizontal: 12,
    fontSize: 14,
    color: colors.text,
    backgroundColor: '#FAFAFA',
  },
  primaryBtn: {
    height: 44,
    backgroundColor: colors.primary,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnDisabled: { opacity: 0.65 },
  primaryBtnText: { color: colors.surface, fontSize: 14, fontWeight: '500' },
  sectionTitle: {
    marginTop: 22,
    marginBottom: 10,
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
  },
  centerBox: { paddingVertical: 24, alignItems: 'center' },
  emptyBox: {
    paddingVertical: 24,
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: colors.surface,
  },
  emptyText: { fontSize: 13, fontWeight: '400', color: colors.textMuted },
  memberCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  memberName: { fontSize: 14, fontWeight: '500', color: colors.text },
  memberEmail: { fontSize: 12.5, fontWeight: '400', color: colors.textMuted, marginTop: 1 },
  roleBadge: {
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radius.full,
  },
  roleBadgeText: { fontSize: 11, fontWeight: '500', color: colors.primaryDark },
});
