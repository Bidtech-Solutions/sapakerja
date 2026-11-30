import { Modal, StyleSheet, View } from 'react-native';

import { SapaKerjaLoader } from '@/components/SapaKerjaLoader';
import { colors, Text } from '@/lib/theme';

export type SapaKerjaLoaderOverlayProps = {
  /** Tampilkan atau sembunyikan overlay pemblokir layar. */
  visible: boolean;
  /** Teks status opsional di bawah loader (mis. "Mengirim presensi…"). */
  message?: string;
  /** Ukuran simbol loader (default 72). */
  size?: number;
  /** Varian tampilan kartu overlay: 'dark' (latar putih + loader teal) atau 'light' (transparan gelap + loader putih). */
  variant?: 'dark' | 'light';
};

export function SapaKerjaLoaderOverlay({
  visible,
  message,
  size = 72,
  variant = 'dark',
}: SapaKerjaLoaderOverlayProps) {
  if (!visible) return null;

  const isLightCard = variant === 'dark';

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent>
      <View style={styles.backdrop} accessibilityViewIsModal accessibilityLiveRegion="polite">
        <View style={[styles.card, isLightCard ? styles.cardLight : styles.cardTeal]}>
          <SapaKerjaLoader
            mode="loop"
            size={size}
            variant={isLightCard ? 'dark' : 'light'}
            accessibilityLabel={message || 'Memuat SapaKerja'}
          />
          {message ? (
            <Text style={[styles.message, !isLightCard && styles.messageLight]}>{message}</Text>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.42)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  card: {
    minWidth: 168,
    maxWidth: 280,
    borderRadius: 20,
    paddingHorizontal: 24,
    paddingVertical: 22,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    shadowColor: '#0F1F24',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.18,
    shadowRadius: 20,
    elevation: 10,
  },
  cardLight: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: 'rgba(15, 31, 36, 0.06)',
  },
  cardTeal: {
    backgroundColor: '#0B7F78',
  },
  message: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.text,
    textAlign: 'center',
    lineHeight: 19,
  },
  messageLight: {
    color: colors.surface,
  },
});
