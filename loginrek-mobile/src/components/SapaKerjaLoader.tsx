import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';

export type SapaKerjaLoaderProps = {
  /** 'intro': animasi masuk sekali jalan (~1,2 dtk) | 'loop': animasi muat berulang. */
  mode?: 'intro' | 'loop';
  /** Ukuran sisi kotak SVG (px). Default 96. */
  size?: number;
  /** 'light': simbol putih di atas latar teal | 'dark': simbol teal di atas latar terang. */
  variant?: 'light' | 'dark';
  /** Dipanggil sekali setelah animasi mode 'intro' selesai. */
  onFinish?: () => void;
  /** Label aksesibilitas untuk pembaca layar. */
  accessibilityLabel?: string;
};

// Path simbol resmi SapaKerja (terverifikasi identik dengan https://sapakerja.com/images/sapakerja-logo-putih.svg).
// Ditanam langsung di dalam kode agar loader selalu tampil saat offline maupun jaringan lambat.
const CORNER_PATHS = [
  'M7 22V14A7 7 0 0 1 14 7H22', // kiri-atas
  'M42 7H50A7 7 0 0 1 57 14V22', // kanan-atas
  'M57 42V50A7 7 0 0 1 50 57H42', // kanan-bawah
  'M22 57H14A7 7 0 0 1 7 50V42', // kiri-bawah
] as const;

const BODY_PATH = 'M18 50A14 14 0 0 1 46 50Z';
const LANYARD_STRAP_PATH = 'M27.5 36.5L32 42.5L36.5 36.5';

const CORNER_LENGTH = 27;
const HEAD_RADIUS = 7;

const BRAND_TEAL = '#0B7F78';
const BRAND_WHITE = '#FFFFFF';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedRect = Animated.createAnimatedComponent(Rect);
const AnimatedG = Animated.createAnimatedComponent(G);

export function SapaKerjaLoader({
  mode = 'loop',
  size = 96,
  variant = 'light',
  onFinish,
  accessibilityLabel = 'Memuat SapaKerja',
}: SapaKerjaLoaderProps) {
  const reducedMotion = useReducedMotion();
  const onFinishRef = useRef(onFinish);
  const finishedOnceRef = useRef(false);

  useEffect(() => {
    onFinishRef.current = onFinish;
  }, [onFinish]);

  const symbolColor = variant === 'light' ? BRAND_WHITE : BRAND_TEAL;
  const lanyardColor = variant === 'light' ? BRAND_TEAL : BRAND_WHITE;

  const isIntro = mode === 'intro';

  // Shared values untuk keempat sudut bingkai kamera (dash offset & opacity)
  const dash0 = useSharedValue(isIntro && !reducedMotion ? CORNER_LENGTH : 0);
  const dash1 = useSharedValue(isIntro && !reducedMotion ? CORNER_LENGTH : 0);
  const dash2 = useSharedValue(isIntro && !reducedMotion ? CORNER_LENGTH : 0);
  const dash3 = useSharedValue(isIntro && !reducedMotion ? CORNER_LENGTH : 0);

  const op0 = useSharedValue(isIntro || reducedMotion ? 1 : 0.35);
  const op1 = useSharedValue(isIntro || reducedMotion ? 1 : 0.35);
  const op2 = useSharedValue(isIntro || reducedMotion ? 1 : 0.35);
  const op3 = useSharedValue(isIntro || reducedMotion ? 1 : 0.35);

  // Shared values untuk sosok karyawan
  const headScale = useSharedValue(isIntro && !reducedMotion ? 0 : 1);
  const bodyTranslateY = useSharedValue(isIntro && !reducedMotion ? 8 : 0);
  const bodyOpacity = useSharedValue(isIntro && !reducedMotion ? 0 : 1);
  const lanyardOpacity = useSharedValue(isIntro && !reducedMotion ? 0 : 1);
  const figurePulse = useSharedValue(1);
  const introDoneTrack = useSharedValue(0);

  useEffect(() => {
    const dashes = [dash0, dash1, dash2, dash3];
    const ops = [op0, op1, op2, op3];
    const allValues = [
      ...dashes,
      ...ops,
      headScale,
      bodyTranslateY,
      bodyOpacity,
      lanyardOpacity,
      figurePulse,
      introDoneTrack,
    ];

    const cancelAll = () => {
      allValues.forEach((sv) => cancelAnimation(sv));
    };

    const fireFinish = () => {
      if (finishedOnceRef.current) return;
      finishedOnceRef.current = true;
      onFinishRef.current?.();
    };

    cancelAll();

    // Aksesibilitas: Reduce Motion aktif -> simbol statis utuh tanpa animasi
    if (reducedMotion) {
      dashes.forEach((d) => {
        d.value = 0;
      });
      ops.forEach((o) => {
        o.value = 1;
      });
      headScale.value = 1;
      bodyTranslateY.value = 0;
      bodyOpacity.value = 1;
      lanyardOpacity.value = 1;
      figurePulse.value = 1;
      if (mode === 'intro') {
        fireFinish();
      }
      return cancelAll;
    }

    if (mode === 'intro') {
      finishedOnceRef.current = false;
      const cubicInOut = Easing.inOut(Easing.cubic);
      const easeOutCubic = Easing.out(Easing.cubic);

      // Reset ke keadaan awal intro
      dashes.forEach((d) => {
        d.value = CORNER_LENGTH;
      });
      ops.forEach((o) => {
        o.value = 1;
      });
      headScale.value = 0;
      bodyTranslateY.value = 8;
      bodyOpacity.value = 0;
      lanyardOpacity.value = 0;
      figurePulse.value = 1;
      introDoneTrack.value = 0;

      // 0 - 0,7 dtk: 4 sudut bingkai tergambar bergantian (jeda 80 ms antar sudut, durasi 460 ms -> selesai tepat 700 ms)
      dashes.forEach((d, idx) => {
        d.value = withDelay(idx * 80, withTiming(0, { duration: 460, easing: cubicInOut }));
      });

      // 0,4 - 0,75 dtk: kepala muncul scale 0 -> 1 dengan overshoot ringan (Easing.back)
      headScale.value = withDelay(400, withTiming(1, { duration: 350, easing: Easing.back(1.6) }));

      // 0,5 - 0,85 dtk: badan naik dari translateY +8 ke 0 sambil opacity 0 -> 1
      bodyTranslateY.value = withDelay(500, withTiming(0, { duration: 350, easing: easeOutCubic }));
      bodyOpacity.value = withDelay(500, withTiming(1, { duration: 350, easing: easeOutCubic }));

      // 0,75 - 0,95 dtk: lanyard muncul (opacity 0 -> 1)
      lanyardOpacity.value = withDelay(750, withTiming(1, { duration: 200, easing: easeOutCubic }));

      // Selesai total ~1,2 dtk -> panggil onFinish di JS thread
      introDoneTrack.value = withDelay(
        1180,
        withTiming(1, { duration: 20 }, (finished) => {
          'worklet';
          if (finished) {
            runOnJS(fireFinish)();
          }
        }),
      );

      return cancelAll;
    }

    // Mode 'loop': simbol utuh, 4 sudut menyala bergantian searah jarum jam (~1,2 dtk per putaran)
    dashes.forEach((d) => {
      d.value = 0;
    });
    headScale.value = 1;
    bodyTranslateY.value = 0;
    bodyOpacity.value = 1;
    lanyardOpacity.value = 1;

    const easeInOutSine = Easing.inOut(Easing.sin);

    ops.forEach((o, idx) => {
      o.value = 0.35;
      // Satu siklus = 1200 ms (150 ms naik + 150 ms turun = 300 ms menyala + 900 ms istirahat)
      o.value = withDelay(
        idx * 300,
        withRepeat(
          withSequence(
            withTiming(1, { duration: 150, easing: easeInOutSine }),
            withTiming(0.35, { duration: 150, easing: easeInOutSine }),
            withTiming(0.35, { duration: 900 }),
          ),
          -1,
          false,
        ),
      );
    });

    // Sosok karyawan berdenyut pelan: scale 1 -> 1,04 -> 1 (selaras 1,2 dtk)
    figurePulse.value = 1;
    figurePulse.value = withRepeat(
      withSequence(
        withTiming(1.04, { duration: 600, easing: easeInOutSine }),
        withTiming(1, { duration: 600, easing: easeInOutSine }),
      ),
      -1,
      false,
    );

    return cancelAll;
  }, [
    mode,
    reducedMotion,
    dash0,
    dash1,
    dash2,
    dash3,
    op0,
    op1,
    op2,
    op3,
    headScale,
    bodyTranslateY,
    bodyOpacity,
    lanyardOpacity,
    figurePulse,
    introDoneTrack,
  ]);

  const corner0Props = useAnimatedProps(() => ({
    strokeDashoffset: dash0.value,
    opacity: op0.value,
  }));
  const corner1Props = useAnimatedProps(() => ({
    strokeDashoffset: dash1.value,
    opacity: op1.value,
  }));
  const corner2Props = useAnimatedProps(() => ({
    strokeDashoffset: dash2.value,
    opacity: op2.value,
  }));
  const corner3Props = useAnimatedProps(() => ({
    strokeDashoffset: dash3.value,
    opacity: op3.value,
  }));

  // Grup sosok: mempertahankan posisi tengah optis translate(0, -3) sekaligus denyut halus sekitar (32, 32)
  const figureGroupProps = useAnimatedProps(() => {
    const s = figurePulse.value;
    return {
      transform: [
        { translateX: 32 },
        { translateY: 32 },
        { scale: s },
        { translateX: -32 },
        { translateY: -35 },
      ],
    };
  });

  // Kepala: scaling tepat dari titik pusat (32, 25) lewat radius efektif
  const headCircleProps = useAnimatedProps(() => {
    const r = Math.max(0, HEAD_RADIUS * headScale.value);
    return {
      r,
      opacity: r > 0.05 ? 1 : 0,
    };
  });

  // Badan: naik dari translateY +8 ke 0 sambil opacity 0 -> 1
  const bodyGroupProps = useAnimatedProps(() => ({
    opacity: bodyOpacity.value,
    transform: [{ translateY: bodyTranslateY.value }],
  }));

  // Lanyard (tali V + kartu ID): opacity 0 -> 1
  const lanyardPathProps = useAnimatedProps(() => ({
    opacity: lanyardOpacity.value,
  }));
  const lanyardRectProps = useAnimatedProps(() => ({
    opacity: lanyardOpacity.value,
  }));

  const cornerPropsList = [corner0Props, corner1Props, corner2Props, corner3Props];

  return (
    <View
      style={[styles.container, { width: size, height: size }]}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
    >
      <Svg width={size} height={size} viewBox="0 0 64 64">
        {/* Bingkai kamera: 4 sudut terpisah */}
        {CORNER_PATHS.map((d, idx) => (
          <AnimatedPath
            key={idx}
            d={d}
            fill="none"
            stroke={symbolColor}
            strokeWidth={6.5}
            strokeLinecap="round"
            strokeDasharray={CORNER_LENGTH}
            animatedProps={cornerPropsList[idx]}
          />
        ))}

        {/* Sosok karyawan pada posisi tengah optis translate(0, -3) */}
        <AnimatedG animatedProps={figureGroupProps}>
          <AnimatedCircle
            cx={32}
            cy={25}
            r={HEAD_RADIUS}
            fill={symbolColor}
            animatedProps={headCircleProps}
          />

          <AnimatedG animatedProps={bodyGroupProps}>
            <Path d={BODY_PATH} fill={symbolColor} />
          </AnimatedG>

          <AnimatedPath
            d={LANYARD_STRAP_PATH}
            fill="none"
            stroke={lanyardColor}
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            animatedProps={lanyardPathProps}
          />
          <AnimatedRect
            x={29}
            y={42}
            width={6}
            height={6}
            rx={1.5}
            fill={lanyardColor}
            animatedProps={lanyardRectProps}
          />
        </AnimatedG>
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
