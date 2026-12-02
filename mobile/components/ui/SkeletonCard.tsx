import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { Colors } from '@/constants/theme';

function usePulseOpacity() {
  const opacity = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 0.9,
          duration: 650,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 0.45,
          duration: 650,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return opacity;
}

export function ProductGridSkeleton({ count = 4 }: { count?: number }) {
  const opacity = usePulseOpacity();

  return (
    <View style={styles.grid} accessibilityLabel="Đang tải danh sách sản phẩm">
      {Array.from({ length: count }).map((_, index) => (
        <Animated.View key={`prod-skel-${index}`} style={[styles.productCard, { opacity }]}>
          <View style={styles.productImage} />
          <View style={styles.productBody}>
            <View style={[styles.bar, { width: '55%', height: 10 }]} />
            <View style={[styles.bar, { width: '92%', height: 13 }]} />
            <View style={[styles.bar, { width: '70%', height: 13 }]} />
            <View style={styles.footerRow}>
              <View style={[styles.bar, { width: '50%', height: 15 }]} />
              <View style={[styles.bar, { width: '26%', height: 11 }]} />
            </View>
          </View>
        </Animated.View>
      ))}
    </View>
  );
}

export function PhotographerListSkeleton({ count = 3 }: { count?: number }) {
  const opacity = usePulseOpacity();

  return (
    <View style={styles.list} accessibilityLabel="Đang tải danh sách nhiếp ảnh gia">
      {Array.from({ length: count }).map((_, index) => (
        <Animated.View key={`photo-skel-${index}`} style={[styles.photoCard, { opacity }]}>
          <View style={styles.photoCover} />
          <View style={styles.photoBody}>
            <View style={styles.photoTitleRow}>
              <View style={styles.avatarCircle} />
              <View style={{ flex: 1, gap: 6 }}>
                <View style={[styles.bar, { width: '65%', height: 14 }]} />
                <View style={[styles.bar, { width: '42%', height: 11 }]} />
              </View>
            </View>
            <View style={[styles.bar, { width: '88%', height: 11 }]} />
            <View style={styles.footerRow}>
              <View style={[styles.bar, { width: '38%', height: 16 }]} />
              <View style={[styles.bar, { width: 96, height: 32, borderRadius: 999 }]} />
            </View>
          </View>
        </Animated.View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 14,
  },
  productCard: {
    width: '48.2%',
    backgroundColor: Colors.surface,
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: Colors.border,
  },
  productImage: {
    height: 190,
    backgroundColor: '#EFE6EA',
  },
  productBody: {
    padding: 12,
    gap: 8,
  },
  list: {
    gap: 14,
  },
  photoCard: {
    backgroundColor: Colors.surface,
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: Colors.border,
  },
  photoCover: {
    height: 164,
    backgroundColor: '#EFE6EA',
  },
  photoBody: {
    padding: 14,
    gap: 10,
  },
  photoTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  avatarCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#EFE6EA',
  },
  bar: {
    borderRadius: 6,
    backgroundColor: '#EFE6EA',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
});
