import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Feather } from '@expo/vector-icons';

import { AppHeader } from '@/components/AppHeader';
import { ApiError, companyApi } from '@/lib/api';
import { colors, radius, Text, TextInput } from '@/lib/theme';
import { useWorkspaceStore } from '@/lib/workspace-store';

type MainSegment = 'cuti' | 'sakit' | 'izin';
type LeaveType = 'cuti' | 'sakit' | 'tidak_hadir' | 'terlambat' | 'lainnya';

const MAIN_SEGMENTS: { key: MainSegment; label: string }[] = [
  { key: 'cuti', label: 'Cuti' },
  { key: 'sakit', label: 'Sakit' },
  { key: 'izin', label: 'Izin' },
];

const IZIN_SUBTYPES: {
  key: Extract<LeaveType, 'tidak_hadir' | 'terlambat' | 'lainnya'>;
  label: string;
}[] = [
  { key: 'tidak_hadir', label: 'Tidak Hadir' },
  { key: 'terlambat', label: 'Terlambat' },
  { key: 'lainnya', label: 'Lainnya' },
];

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isoToDisplay(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function displayToIso(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const match = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(trimmed);
  if (!match) return null;
  const dd = match[1].padStart(2, '0');
  const mm = match[2].padStart(2, '0');
  const yyyy = match[3];
  return `${yyyy}-${mm}-${dd}`;
}

function photoEvidenceHint(segment: MainSegment): string {
  if (segment === 'sakit') {
    return 'Lampirkan foto surat keterangan dokter atau resep obat sebagai bukti bila tersedia.';
  }
  if (segment === 'cuti') {
    return 'Lampirkan foto dokumen pendukung atau bukti keperluan cuti bila tersedia.';
  }
  return 'Lampirkan foto bukti pendukung (surat undangan, foto kondisi, atau dokumen terkait) bila tersedia.';
}

async function uriToDataUrl(uri: string): Promise<string> {
  if (uri.startsWith('data:image/')) return uri;
  const response = await fetch(uri);
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Gagal membaca berkas gambar.'));
    };
    reader.onerror = () => reject(new Error('Gagal membaca berkas gambar.'));
    reader.readAsDataURL(blob);
  });
}

export default function LeaveCreateScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { activeCompanyId } = useWorkspaceStore();
  const params = useLocalSearchParams<{ segment?: string }>();

  const [segment, setSegment] = useState<MainSegment>(() => {
    const p = typeof params.segment === 'string' ? params.segment.toLowerCase() : '';
    if (p === 'sakit' || p === 'izin' || p === 'cuti') return p;
    return 'cuti';
  });
  const [izinSubtype, setIzinSubtype] = useState<'tidak_hadir' | 'terlambat' | 'lainnya'>(
    'tidak_hadir',
  );
  const [startDate, setStartDate] = useState(() => todayIso());
  const [endDate, setEndDate] = useState(() => todayIso());
  const [startDisplay, setStartDisplay] = useState(() => isoToDisplay(todayIso()));
  const [endDisplay, setEndDisplay] = useState(() => isoToDisplay(todayIso()));
  const [description, setDescription] = useState('');
  const [photoData, setPhotoData] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Efek memudar putih di tepi atas & bawah saat scroll (tanpa re-render)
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

  const resolvedType: LeaveType =
    segment === 'cuti' ? 'cuti' : segment === 'sakit' ? 'sakit' : izinSubtype;

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(app)/leaves');
    }
  };

  const handleWebStartChange = (val: string) => {
    setStartDate(val);
    setStartDisplay(isoToDisplay(val));
    if (val && endDate && val > endDate) {
      setEndDate(val);
      setEndDisplay(isoToDisplay(val));
    }
    if (errorMsg) setErrorMsg(null);
  };

  const handleWebEndChange = (val: string) => {
    setEndDate(val);
    setEndDisplay(isoToDisplay(val));
    if (errorMsg) setErrorMsg(null);
  };

  const pickPhoto = async () => {
    setErrorMsg(null);
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        base64: true,
        quality: 0.7,
      });
      if (res.canceled || !res.assets?.[0]) return;
      const asset = res.assets[0];
      if (asset.base64) {
        const mime = asset.mimeType || 'image/jpeg';
        setPhotoData(`data:${mime};base64,${asset.base64}`);
      } else if (asset.uri) {
        const dataUrl = await uriToDataUrl(asset.uri);
        setPhotoData(dataUrl);
      }
    } catch {
      setErrorMsg('Gagal membuka galeri foto. Silakan coba lagi.');
    }
  };

  const requestConfirm = () => {
    setErrorMsg(null);
    if (!activeCompanyId) {
      setErrorMsg('Pilih perusahaan terlebih dahulu.');
      return;
    }

    const parsedStart = Platform.OS === 'web' ? startDate : displayToIso(startDisplay);
    const parsedEnd = Platform.OS === 'web' ? endDate : displayToIso(endDisplay);
    if (!parsedStart || !parsedEnd) {
      setErrorMsg('Format tanggal tidak valid. Gunakan format DD/MM/YYYY.');
      return;
    }
    if (parsedEnd < parsedStart) {
      setErrorMsg('Tanggal selesai tidak boleh lebih awal dari tanggal mulai.');
      return;
    }
    if (!description.trim()) {
      setErrorMsg('Mohon tuliskan keterangan atau alasan pengajuan.');
      return;
    }

    setStartDate(parsedStart);
    setEndDate(parsedEnd);
    setConfirmOpen(true);
  };

  const submitLeave = async () => {
    if (!activeCompanyId) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await companyApi.leavesCreate(activeCompanyId, {
        type: resolvedType,
        startDate: startDate.trim(),
        endDate: endDate.trim(),
        description: description.trim(),
        ...(photoData ? { photo: photoData } : {}),
      });
      setConfirmOpen(false);
      handleBack();
    } catch (err) {
      setConfirmOpen(false);
      setErrorMsg(err instanceof ApiError ? err.message : t('login.offline'));
    } finally {
      setSubmitting(false);
    }
  };

  const renderDateField = (
    label: string,
    isoValue: string,
    displayValue: string,
    onWebChange: (v: string) => void,
    onNativeChange: (v: string) => void,
    minIso?: string,
  ) => (
    <View style={styles.dateCol}>
      <Text style={styles.fieldLabel}>{label}</Text>
      {Platform.OS === 'web' ? (
        <View style={styles.dateBoxWeb}>
          {React.createElement('input', {
            type: 'date',
            value: isoValue,
            min: minIso,
            onChange: (e: { target: { value: string } }) => onWebChange(e.target.value),
            style: {
              width: '100%',
              height: '100%',
              border: 'none',
              outline: 'none',
              backgroundColor: 'transparent',
              fontFamily: 'PlusJakartaSans-Regular, system-ui, sans-serif',
              fontSize: 13.5,
              color: colors.text,
              padding: '0 12px',
              boxSizing: 'border-box',
              cursor: 'pointer',
            },
          })}
        </View>
      ) : (
        <View style={styles.dateBoxNative}>
          <TextInput
            style={styles.dateInputNative}
            value={displayValue}
            onChangeText={onNativeChange}
            placeholder="DD/MM/YYYY"
            placeholderTextColor="#94A3B8"
            keyboardType="numbers-and-punctuation"
          />
          <Feather name="calendar" size={16} color={colors.textMuted} />
        </View>
      )}
    </View>
  );

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />

      {/* Header Seragam 1 Baris: Judul Ajukan Izin & Jam */}
      <AppHeader title="Ajukan Izin" showBack onBack={handleBack} />

      {/* Area Form Scrollable + Efek Memudar Putih di Tepi Atas & Bawah */}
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

            <View style={styles.formSection}>
              {/* Jenis Pengajuan — Segmented Control 3 Tab */}
              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>Jenis pengajuan</Text>
                <View style={styles.segmentTrack}>
                  {MAIN_SEGMENTS.map((seg) => {
                    const active = segment === seg.key;
                    return (
                      <Pressable
                        key={seg.key}
                        style={[styles.segmentBtn, active && styles.segmentBtnActive]}
                        onPress={() => {
                          setSegment(seg.key);
                          if (errorMsg) setErrorMsg(null);
                        }}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: active }}
                      >
                        <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                          {seg.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {segment === 'izin' ? (
                  <View style={styles.subChipRow}>
                    {IZIN_SUBTYPES.map((sub) => {
                      const selected = izinSubtype === sub.key;
                      return (
                        <Pressable
                          key={sub.key}
                          style={[styles.subChip, selected && styles.subChipActive]}
                          onPress={() => setIzinSubtype(sub.key)}
                        >
                          <Text style={[styles.subChipText, selected && styles.subChipTextActive]}>
                            {sub.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
              </View>

              {/* Mulai & Selesai (2 Kolom Berdampingan) */}
              <View style={styles.dateRow}>
                {renderDateField('Mulai', startDate, startDisplay, handleWebStartChange, (val) => {
                  setStartDisplay(val);
                  if (errorMsg) setErrorMsg(null);
                })}
                {renderDateField(
                  'Selesai',
                  endDate,
                  endDisplay,
                  handleWebEndChange,
                  (val) => {
                    setEndDisplay(val);
                    if (errorMsg) setErrorMsg(null);
                  },
                  startDate,
                )}
              </View>

              {/* Keterangan */}
              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>Keterangan</Text>
                <TextInput
                  style={styles.textArea}
                  value={description}
                  onChangeText={(val) => {
                    setDescription(val);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  placeholder="Tulis alasan pengajuan..."
                  placeholderTextColor="#94A3B8"
                  multiline
                  numberOfLines={4}
                  textAlignVertical="top"
                />
              </View>

              {/* Foto Bukti (Opsional) + Keterangan Dinamis */}
              <View style={styles.fieldGroup}>
                <View style={styles.photoLabelRow}>
                  <Text style={styles.fieldLabelNoMargin}>Foto bukti</Text>
                  <View style={styles.optionalBadge}>
                    <Text style={styles.optionalBadgeText}>Opsional</Text>
                  </View>
                </View>
                <Text style={styles.photoHintText}>{photoEvidenceHint(segment)}</Text>

                {photoData ? (
                  <View style={styles.photoCard}>
                    <Image
                      source={{ uri: photoData }}
                      style={styles.photoPreview}
                      resizeMode="cover"
                    />
                    <View style={styles.photoCardFooter}>
                      <View style={styles.photoStatusRow}>
                        <Feather name="check-circle" size={14} color="#047857" />
                        <Text style={styles.photoStatusText}>Foto bukti terlampir</Text>
                      </View>
                      <View style={styles.photoActionRow}>
                        <Pressable style={styles.photoActionBtn} onPress={pickPhoto}>
                          <Feather name="refresh-cw" size={12} color="#05564E" />
                          <Text style={styles.photoActionText}>Ganti</Text>
                        </Pressable>
                        <Pressable
                          style={[styles.photoActionBtn, styles.photoRemoveBtn]}
                          onPress={() => setPhotoData('')}
                        >
                          <Feather name="trash-2" size={12} color="#B91C1C" />
                          <Text style={styles.photoRemoveText}>Hapus</Text>
                        </Pressable>
                      </View>
                    </View>
                  </View>
                ) : (
                  <Pressable
                    style={({ pressed }) => [styles.dropzone, pressed && styles.dropzonePressed]}
                    onPress={pickPhoto}
                    accessibilityRole="button"
                  >
                    <View style={styles.dropzoneIconCircle}>
                      <Feather name="camera" size={19} color="#05564E" />
                    </View>
                    <Text style={styles.dropzoneTitle}>Pilih atau Unggah Foto Bukti</Text>
                    <Text style={styles.dropzoneMeta}>Format JPG / PNG · otomatis dikompresi</Text>
                  </Pressable>
                )}
              </View>

              {/* Konfirmasi Inline atau Tombol CTA Penuh */}
              {confirmOpen ? (
                <View style={styles.confirmBox}>
                  <Text style={styles.confirmTitle}>{t('workspace.leaveConfirmTitle')}</Text>
                  <Text style={styles.confirmDesc}>{t('workspace.leaveConfirmBody')}</Text>
                  <View style={styles.confirmActions}>
                    <Pressable
                      style={styles.cancelBtn}
                      onPress={() => setConfirmOpen(false)}
                      disabled={submitting}
                    >
                      <Text style={styles.cancelBtnText}>{t('common.cancel')}</Text>
                    </Pressable>
                    <Pressable
                      style={[styles.primaryBtn, { flex: 1 }, submitting && styles.btnDisabled]}
                      onPress={submitLeave}
                      disabled={submitting}
                    >
                      {submitting ? (
                        <ActivityIndicator color={colors.surface} size="small" />
                      ) : (
                        <Text style={styles.primaryBtnText}>Ya, Kirim Pengajuan</Text>
                      )}
                    </Pressable>
                  </View>
                </View>
              ) : (
                <View style={styles.submitActionStack}>
                  <Pressable
                    style={({ pressed }) => [styles.primaryBtn, pressed && styles.btnPressed]}
                    onPress={requestConfirm}
                    accessibilityRole="button"
                  >
                    <Text style={styles.primaryBtnText}>Kirim Pengajuan</Text>
                  </Pressable>
                  <Pressable
                    style={({ pressed }) => [
                      styles.secondaryCancelBtn,
                      pressed && styles.btnPressed,
                    ]}
                    onPress={handleBack}
                    accessibilityRole="button"
                  >
                    <Text style={styles.secondaryCancelBtnText}>{t('common.cancel')}</Text>
                  </Pressable>
                </View>
              )}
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
    backgroundColor: '#F4F7F7',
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
    padding: 20,
  },
  inner: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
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
    marginBottom: 14,
    gap: 8,
  },
  errorText: {
    color: '#991B1B',
    fontSize: 13,
    fontWeight: '400',
    flex: 1,
    lineHeight: 18,
  },
  formSection: {
    gap: 16,
  },
  fieldGroup: {
    gap: 7,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '500',
    color: '#334155',
  },
  fieldLabelNoMargin: {
    fontSize: 13,
    fontWeight: '500',
    color: '#334155',
  },
  segmentTrack: {
    flexDirection: 'row',
    backgroundColor: '#E8EFEF',
    borderRadius: 14,
    padding: 4,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentBtnActive: {
    backgroundColor: colors.surface,
    shadowColor: '#0F1F24',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
  },
  segmentText: {
    fontSize: 13.5,
    fontWeight: '500',
    color: '#5B6B70',
  },
  segmentTextActive: {
    color: '#05564E',
    fontWeight: '600',
  },
  subChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  subChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: '#D6E3E3',
    backgroundColor: colors.surface,
  },
  subChipActive: {
    borderColor: '#05564E',
    backgroundColor: colors.primaryLight,
  },
  subChipText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.textMuted,
  },
  subChipTextActive: {
    color: '#05564E',
    fontWeight: '600',
  },
  dateRow: {
    flexDirection: 'row',
    gap: 12,
  },
  dateCol: {
    flex: 1,
    gap: 7,
  },
  dateBoxWeb: {
    height: 44,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: '#DCE4E5',
    borderRadius: 12,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  dateBoxNative: {
    height: 44,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: '#DCE4E5',
    borderRadius: 12,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dateInputNative: {
    flex: 1,
    fontSize: 13.5,
    color: colors.text,
    paddingVertical: 0,
  },
  textArea: {
    minHeight: 100,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: '#DCE4E5',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    color: colors.text,
  },
  photoLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  optionalBadge: {
    backgroundColor: '#E6F4F5',
    borderRadius: radius.full,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  optionalBadgeText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#05564E',
  },
  photoHintText: {
    fontSize: 12,
    fontWeight: '400',
    color: colors.textMuted,
    lineHeight: 17,
  },
  dropzone: {
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#B8D4D4',
    borderRadius: 14,
    paddingVertical: 22,
    paddingHorizontal: 16,
    alignItems: 'center',
    gap: 6,
  },
  dropzonePressed: {
    backgroundColor: '#F1F8F8',
  },
  dropzoneIconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  dropzoneTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#05564E',
  },
  dropzoneMeta: {
    fontSize: 11.5,
    fontWeight: '400',
    color: colors.textMuted,
  },
  photoCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#DCE4E5',
    overflow: 'hidden',
  },
  photoPreview: {
    width: '100%',
    height: 170,
    backgroundColor: '#E5E7EB',
  },
  photoCardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  photoStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  photoStatusText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: '#047857',
  },
  photoActionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  photoActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: colors.primaryLight,
  },
  photoActionText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#05564E',
  },
  photoRemoveBtn: {
    backgroundColor: '#FEF2F2',
  },
  photoRemoveText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#B91C1C',
  },
  confirmBox: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#D6E4E4',
    padding: 15,
    gap: 8,
  },
  confirmTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    color: colors.text,
  },
  confirmDesc: {
    fontSize: 12.5,
    fontWeight: '400',
    color: colors.textMuted,
    lineHeight: 18,
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  cancelBtn: {
    height: 46,
    paddingHorizontal: 18,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DCE4E5',
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontSize: 13.5,
    fontWeight: '500',
    color: colors.text,
  },
  primaryBtn: {
    height: 48,
    backgroundColor: '#05564E',
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPressed: {
    backgroundColor: '#044740',
  },
  btnDisabled: {
    opacity: 0.65,
  },
  primaryBtnText: {
    fontSize: 14.5,
    fontWeight: '600',
    color: colors.surface,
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
