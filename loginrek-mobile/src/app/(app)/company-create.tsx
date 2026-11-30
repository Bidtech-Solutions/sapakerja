import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Feather } from '@expo/vector-icons';

import { AppHeader } from '@/components/AppHeader';
import { ApiError, authApi, companyApi, type PlanInfo } from '@/lib/api';
import { classifyPermission, mediaLibraryPermission } from '@/lib/permissions';
import { colors, radius, Text, TextInput } from '@/lib/theme';
import { useWorkspaceStore } from '@/lib/workspace-store';

const FALLBACK_PLANS: PlanInfo[] = [
  {
    id: 1,
    code: 'umkm',
    name: 'UMKM',
    pricePerEmployee: 2000,
    freeQuota: 5,
    modules: ['employees', 'attendance'],
  },
  {
    id: 2,
    code: 'startup',
    name: 'StartUp',
    pricePerEmployee: 5000,
    freeQuota: 5,
    modules: ['employees', 'attendance', 'leave', 'payroll'],
  },
];

function formatPriceIdr(amount: number): string {
  return `Rp${amount.toLocaleString('id-ID')}`;
}

export default function CompanyCreateScreen() {
  const insets = useSafeAreaInsets();
  const { setMemberships, selectWorkspace } = useWorkspaceStore();

  const [plans, setPlans] = useState<PlanInfo[]>(FALLBACK_PLANS);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [address, setAddress] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [npwp, setNpwp] = useState('');
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);
  const [planCode, setPlanCode] = useState('umkm');
  const [followHolidays, setFollowHolidays] = useState(true);
  const [locating, setLocating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Efek memudar putih di tepi atas & bawah saat scroll
  const [topFadeOpacity] = useState(() => new Animated.Value(0));
  const [bottomFadeOpacity] = useState(() => new Animated.Value(0));
  const scrollMetrics = useRef({ y: 0, viewH: 0, contentH: 0 });

  const updateEdgeFades = useCallback(
    (y: number, viewH: number, contentH: number) => {
      const topTarget = Math.min(1, Math.max(0, (y - 2) / 24));
      const remaining = contentH - (y + viewH);
      const bottomTarget = contentH > viewH + 4 ? Math.min(1, Math.max(0, remaining / 28)) : 0;
      topFadeOpacity.setValue(topTarget);
      bottomFadeOpacity.setValue(bottomTarget);
    },
    [topFadeOpacity, bottomFadeOpacity],
  );

  const handleScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
      scrollMetrics.current = {
        y: contentOffset.y,
        viewH: layoutMeasurement.height,
        contentH: contentSize.height,
      };
      updateEdgeFades(contentOffset.y, layoutMeasurement.height, contentSize.height);
    },
    [updateEdgeFades],
  );

  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const viewH = e.nativeEvent.layout.height;
      scrollMetrics.current.viewH = viewH;
      updateEdgeFades(scrollMetrics.current.y, viewH, scrollMetrics.current.contentH);
    },
    [updateEdgeFades],
  );

  const handleContentSizeChange = useCallback(
    (_w: number, contentH: number) => {
      scrollMetrics.current.contentH = contentH;
      updateEdgeFades(scrollMetrics.current.y, scrollMetrics.current.viewH, contentH);
    },
    [updateEdgeFades],
  );

  useEffect(() => {
    let cancelled = false;
    companyApi
      .listPlans()
      .then((res) => {
        if (!cancelled && Array.isArray(res.data) && res.data.length > 0) {
          setPlans(res.data);
        }
      })
      .catch(() => {
        // Fallback plans tetap dipakai
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(app)/workspace');
    }
  };

  const handleUseCurrentLocation = async () => {
    setErrorMsg(null);
    setLocating(true);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        setErrorMsg(
          'Izin lokasi belum diberikan. Anda tetap dapat mengisi Latitude & Longitude secara manual.',
        );
        return;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      setLatitude(pos.coords.latitude.toFixed(6));
      setLongitude(pos.coords.longitude.toFixed(6));
    } catch {
      setErrorMsg('Gagal membaca lokasi GPS saat ini. Silakan isi koordinat secara manual.');
    } finally {
      setLocating(false);
    }
  };

  const handlePickLogo = async () => {
    setErrorMsg(null);
    try {
      if (Platform.OS !== 'web') {
        let permission = await mediaLibraryPermission.get();
        let permState = classifyPermission(permission);
        if (permState === 'undetermined' || permState === 'canAsk') {
          permission = await mediaLibraryPermission.request();
          permState = classifyPermission(permission);
        }
        if (permState !== 'granted') {
          setErrorMsg(
            permState === 'blocked'
              ? 'Akses galeri diblokir. Aktifkan izin foto di Pengaturan perangkat.'
              : 'Izin akses galeri diperlukan untuk memilih logo perusahaan.',
          );
          if (permState === 'blocked') {
            void Linking.openSettings();
          }
          return;
        }
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.45,
        base64: true,
      });
      if (result.canceled || !result.assets || result.assets.length === 0) return;
      const asset = result.assets[0];
      const dataUri = asset.base64
        ? `data:${asset.mimeType || 'image/jpeg'};base64,${asset.base64}`
        : asset.uri;
      if (dataUri) setLogoDataUrl(dataUri);
    } catch {
      setErrorMsg('Gagal membuka galeri untuk memilih logo.');
    }
  };

  const handleSubmit = async () => {
    setErrorMsg(null);
    const trimmedName = name.trim();
    const trimmedSlug = slug.trim().toLowerCase();
    if (!trimmedName || !trimmedSlug) {
      setErrorMsg('Nama perusahaan dan slug permanen wajib diisi.');
      return;
    }

    const latRaw = latitude.trim();
    const lngRaw = longitude.trim();
    let parsedLat: number | undefined;
    let parsedLng: number | undefined;
    if (latRaw || lngRaw) {
      if (!latRaw || !lngRaw) {
        setErrorMsg('Mohon isi kedua kolom Latitude dan Longitude secara lengkap.');
        return;
      }
      const latNum = Number(latRaw.replace(',', '.'));
      const lngNum = Number(lngRaw.replace(',', '.'));
      if (
        Number.isNaN(latNum) ||
        Number.isNaN(lngNum) ||
        latNum < -90 ||
        latNum > 90 ||
        lngNum < -180 ||
        lngNum > 180
      ) {
        setErrorMsg('Koordinat Latitude (-90 s/d 90) atau Longitude (-180 s/d 180) tidak valid.');
        return;
      }
      parsedLat = latNum;
      parsedLng = lngNum;
    }

    setSubmitting(true);
    try {
      const res = await companyApi.create({
        name: trimmedName,
        slug: trimmedSlug,
        address: address.trim(),
        planCode,
        followNationalHolidays: followHolidays,
        ...(logoDataUrl ? { logoUrl: logoDataUrl } : {}),
        ...(npwp.trim() ? { npwp: npwp.trim() } : {}),
        ...(parsedLat !== undefined && parsedLng !== undefined
          ? { latitude: parsedLat, longitude: parsedLng }
          : {}),
      });

      try {
        const ctx = await authApi.context();
        setMemberships(ctx.data.memberships ?? []);
      } catch {}

      selectWorkspace(res.data.id, 'manage');
      router.replace('/(app)/home');
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal membuat profil perusahaan.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />

      {/* Header Seragam 1 Baris: Judul Buat Usaha Baru & Jam */}
      <AppHeader title="Buat Usaha Baru" showBack />

      {/* Form Lengkap Setara Dashboard + Efek Memudar Putih Saat Scroll */}
      <View style={styles.scrollWrap}>
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 20) + 28 },
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          onScroll={handleScroll}
          onLayout={handleLayout}
          onContentSizeChange={handleContentSizeChange}
          scrollEventThrottle={16}
        >
          <View style={styles.inner}>
            {errorMsg ? (
              <View style={styles.errorBanner}>
                <Feather name="alert-circle" size={15} color={colors.danger} />
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            ) : null}

            <View style={styles.formCard}>
              {/* Logo Perusahaan (Opsional) */}
              <View style={styles.logoPickerRow}>
                <Pressable
                  onPress={handlePickLogo}
                  style={styles.logoPickerBox}
                  accessibilityRole="button"
                  accessibilityLabel="Pilih logo perusahaan"
                >
                  {logoDataUrl ? (
                    <Image
                      source={{ uri: logoDataUrl }}
                      style={styles.logoPickerImg}
                      resizeMode="cover"
                    />
                  ) : (
                    <Feather name="image" size={22} color="#05564E" />
                  )}
                </Pressable>
                <View style={{ flex: 1, gap: 6 }}>
                  <Text style={styles.fieldLabel}>Logo Perusahaan (Opsional)</Text>
                  <View style={styles.logoPickerActions}>
                    <Pressable
                      onPress={handlePickLogo}
                      style={({ pressed }) => [styles.gpsBtn, pressed && styles.gpsBtnPressed]}
                    >
                      <Feather name="upload" size={12} color="#05564E" />
                      <Text style={styles.gpsBtnText}>
                        {logoDataUrl ? 'Ganti Logo' : 'Pilih Logo'}
                      </Text>
                    </Pressable>
                    {logoDataUrl ? (
                      <Pressable onPress={() => setLogoDataUrl(null)} hitSlop={6}>
                        <Text style={styles.removeLogoText}>Hapus</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              </View>

              {/* Nama Perusahaan */}
              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>Nama Perusahaan *</Text>
                <TextInput
                  style={styles.input}
                  placeholder="PT Maju Jaya"
                  placeholderTextColor="#94A3B8"
                  value={name}
                  onChangeText={(val) => {
                    setName(val);
                    if (!slugTouched) {
                      setSlug(
                        val
                          .toLowerCase()
                          .replace(/\s+/g, '-')
                          .replace(/[^a-z0-9-]/g, ''),
                      );
                    }
                    if (errorMsg) setErrorMsg(null);
                  }}
                />
              </View>

              {/* Slug Permanen */}
              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>Slug Permanen * (3–30 karakter)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="pt-maju-jaya"
                  placeholderTextColor="#94A3B8"
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={slug}
                  onChangeText={(val) => {
                    setSlugTouched(true);
                    setSlug(
                      val
                        .toLowerCase()
                        .replace(/\s+/g, '-')
                        .replace(/[^a-z0-9-]/g, ''),
                    );
                    if (errorMsg) setErrorMsg(null);
                  }}
                />
                <View style={styles.slugPreviewRow}>
                  <Feather name="globe" size={12} color="#05564E" />
                  <Text style={styles.slugPreviewText} numberOfLines={1}>
                    @{slug || 'perusahaan-anda'}.sapakerja.com
                  </Text>
                </View>
                <View style={styles.hintRow}>
                  <Feather name="info" size={13} color="#B45309" />
                  <Text style={styles.warningText}>
                    Peringatan: Slug bersifat permanen dan tidak dapat diubah setelah dibuat.
                  </Text>
                </View>
              </View>

              {/* Alamat Kantor */}
              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>Alamat Kantor</Text>
                <TextInput
                  style={[styles.input, styles.textArea]}
                  placeholder="Jl. Sudirman No. 1, Batam"
                  placeholderTextColor="#94A3B8"
                  multiline
                  numberOfLines={2}
                  textAlignVertical="top"
                  value={address}
                  onChangeText={setAddress}
                />
              </View>

              {/* Koordinat Latitude & Longitude Kantor */}
              <View style={styles.fieldGroup}>
                <View style={styles.coordHeaderRow}>
                  <Text style={styles.fieldLabel}>Koordinat Kantor (GPS)</Text>
                  <Pressable
                    style={({ pressed }) => [styles.gpsBtn, pressed && styles.gpsBtnPressed]}
                    onPress={handleUseCurrentLocation}
                    disabled={locating}
                  >
                    {locating ? (
                      <ActivityIndicator size="small" color="#05564E" />
                    ) : (
                      <>
                        <Feather name="crosshair" size={13} color="#05564E" />
                        <Text style={styles.gpsBtnText}>Ambil Lokasi Saat Ini</Text>
                      </>
                    )}
                  </Pressable>
                </View>

                <View style={styles.twoColRow}>
                  <View style={{ flex: 1, gap: 5 }}>
                    <Text style={styles.subLabel}>Latitude Kantor</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="1.105925"
                      placeholderTextColor="#94A3B8"
                      keyboardType="numbers-and-punctuation"
                      value={latitude}
                      onChangeText={(val) => {
                        setLatitude(val);
                        if (errorMsg) setErrorMsg(null);
                      }}
                    />
                  </View>
                  <View style={{ flex: 1, gap: 5 }}>
                    <Text style={styles.subLabel}>Longitude Kantor</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="104.075342"
                      placeholderTextColor="#94A3B8"
                      keyboardType="numbers-and-punctuation"
                      value={longitude}
                      onChangeText={(val) => {
                        setLongitude(val);
                        if (errorMsg) setErrorMsg(null);
                      }}
                    />
                  </View>
                </View>
              </View>

              {/* NPWP (Opsional) */}
              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>NPWP (Opsional)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="1000000007573369"
                  placeholderTextColor="#94A3B8"
                  keyboardType="numbers-and-punctuation"
                  value={npwp}
                  onChangeText={setNpwp}
                />
              </View>

              {/* Pilih Paket */}
              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>Pilih Paket</Text>
                <View style={styles.planList}>
                  {plans.map((p) => {
                    const selected = planCode === p.code;
                    return (
                      <Pressable
                        key={p.code}
                        style={[styles.planCard, selected && styles.planCardSelected]}
                        onPress={() => setPlanCode(p.code)}
                        accessibilityRole="radio"
                        accessibilityState={{ selected }}
                      >
                        <View style={[styles.radioOuter, selected && styles.radioOuterSelected]}>
                          {selected ? <View style={styles.radioInner} /> : null}
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.planName}>{p.name}</Text>
                          <Text style={styles.planDesc}>
                            Gratis {p.freeQuota} karyawan pertama, lalu{' '}
                            {formatPriceIdr(p.pricePerEmployee)}/karyawan/bln
                          </Text>
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {/* Toggle Hari Libur Nasional */}
              <View style={styles.toggleRow}>
                <View style={{ flex: 1, paddingRight: 12 }}>
                  <Text style={styles.toggleTitle}>Ikuti Hari Libur Nasional</Text>
                  <Text style={styles.toggleDesc}>
                    Otomatis mengikuti kalender libur nasional (SKB 3 Menteri)
                  </Text>
                </View>
                <Switch
                  value={followHolidays}
                  onValueChange={setFollowHolidays}
                  trackColor={{ false: '#CBD5E1', true: '#05564E' }}
                  thumbColor={colors.surface}
                />
              </View>
            </View>

            {/* Tombol CTA Simpan & Batal */}
            <View style={styles.submitActionStack}>
              <Pressable
                style={({ pressed }) => [
                  styles.primaryBtn,
                  pressed && styles.primaryBtnPressed,
                  submitting && styles.btnDisabled,
                ]}
                onPress={handleSubmit}
                disabled={submitting}
                accessibilityRole="button"
              >
                {submitting ? (
                  <ActivityIndicator color={colors.surface} size="small" />
                ) : (
                  <Text style={styles.primaryBtnText}>Simpan & Masuk Perusahaan</Text>
                )}
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.secondaryCancelBtn,
                  pressed && styles.backBtnPressed,
                ]}
                onPress={handleBack}
                disabled={submitting}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryCancelBtnText}>Batal</Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>

        {/* Gradien Memudar Putih Atas */}
        <Animated.View pointerEvents="none" style={[styles.fadeTop, { opacity: topFadeOpacity }]}>
          <LinearGradient
            colors={[
              'rgba(255, 255, 255, 0.96)',
              'rgba(255, 255, 255, 0.55)',
              'rgba(255, 255, 255, 0)',
            ]}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>

        {/* Gradien Memudar Putih Bawah */}
        <Animated.View
          pointerEvents="none"
          style={[styles.fadeBottom, { opacity: bottomFadeOpacity }]}
        >
          <LinearGradient
            colors={[
              'rgba(255, 255, 255, 0)',
              'rgba(255, 255, 255, 0.65)',
              'rgba(255, 255, 255, 0.96)',
            ]}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  topBar: {
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    paddingHorizontal: 18,
    paddingBottom: 14,
  },
  topBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    gap: 12,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backBtnPressed: {
    backgroundColor: '#F3F4F6',
  },
  submitActionStack: {
    gap: 10,
  },
  secondaryCancelBtn: {
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D5DEE2',
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryCancelBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textMuted,
  },
  pageTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.text,
  },
  pageSubtitle: {
    fontSize: 12.5,
    fontWeight: '400',
    color: colors.textMuted,
    marginTop: 2,
  },
  scrollWrap: {
    flex: 1,
    position: 'relative',
  },
  scrollContent: {
    padding: 18,
  },
  inner: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    gap: 16,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 12,
    gap: 8,
  },
  errorText: {
    color: '#991B1B',
    fontSize: 13,
    fontWeight: '400',
    flex: 1,
    lineHeight: 18,
  },
  formCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 16,
    gap: 16,
  },
  fieldGroup: {
    gap: 7,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#1E293B',
  },
  subLabel: {
    fontSize: 11.5,
    fontWeight: '500',
    color: colors.textMuted,
  },
  input: {
    height: 44,
    backgroundColor: '#F8FAFA',
    borderWidth: 1,
    borderColor: '#DCE4E5',
    borderRadius: 11,
    paddingHorizontal: 13,
    fontSize: 14,
    color: colors.text,
  },
  textArea: {
    height: 76,
    paddingVertical: 10,
  },
  slugPreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F0F9F8',
  },
  slugPreviewText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#05564E',
    flex: 1,
  },
  hintRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    backgroundColor: '#FFFBEB',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  warningText: {
    fontSize: 12,
    fontWeight: '400',
    color: '#92400E',
    lineHeight: 17,
    flex: 1,
  },
  coordHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  gpsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.full,
  },
  gpsBtnPressed: {
    opacity: 0.8,
  },
  gpsBtnText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#05564E',
  },
  logoPickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF3F3',
  },
  logoPickerBox: {
    width: 56,
    height: 56,
    borderRadius: 15,
    backgroundColor: colors.primaryLight,
    borderWidth: 1,
    borderColor: '#CFE5E6',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  logoPickerImg: {
    width: '100%',
    height: '100%',
  },
  logoPickerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  removeLogoText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.danger,
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 10,
  },
  planList: {
    gap: 9,
  },
  planCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    padding: 13,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFA',
  },
  planCardSelected: {
    borderColor: '#05564E',
    backgroundColor: '#F0F9F8',
  },
  radioOuter: {
    width: 19,
    height: 19,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#94A3B8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOuterSelected: {
    borderColor: '#05564E',
  },
  radioInner: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: '#05564E',
  },
  planName: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  planDesc: {
    fontSize: 12,
    fontWeight: '400',
    color: colors.textMuted,
    marginTop: 2,
    lineHeight: 17,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#EEF3F3',
  },
  toggleTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.text,
  },
  toggleDesc: {
    fontSize: 12,
    fontWeight: '400',
    color: colors.textMuted,
    marginTop: 2,
    lineHeight: 17,
  },
  primaryBtn: {
    height: 48,
    backgroundColor: '#05564E',
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnPressed: {
    backgroundColor: '#044740',
  },
  btnDisabled: {
    opacity: 0.65,
  },
  primaryBtnText: {
    color: colors.surface,
    fontSize: 14.5,
    fontWeight: '600',
  },
  fadeTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 30,
  },
  fadeBottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 38,
  },
});
