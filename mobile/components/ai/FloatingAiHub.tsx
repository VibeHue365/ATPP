import React, { useState } from 'react';
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { type Href, router, usePathname } from 'expo-router';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, FontFamily, Radius, Shadow } from '@/constants/theme';
import { useDestination } from '@/contexts/DestinationContext';

const VISIBLE_TAB_PATHS = new Set(['/', '/index', '/rentals', '/photography']);

interface AiHubItem {
  id: string;
  title: string;
  description: string;
  route: Href;
  iconBg: string;
  iconColor: string;
  icon: keyof typeof Ionicons.glyphMap;
  badge?: string;
}

export function FloatingAiHub() {
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { destination } = useDestination();
  const [open, setOpen] = useState(false);

  if (!VISIBLE_TAB_PATHS.has(pathname)) {
    return null;
  }

  const items: AiHubItem[] = [
    {
      id: 'chat',
      title: 'Chat AI Stylist',
      description: `Tư vấn kiểu cổ phục, size & điểm chụp đẹp tại ${destination.shortName}`,
      route: '/ai-assistant' as Href,
      iconBg: '#BA0049',
      iconColor: '#FFFFFF',
      icon: 'chatbubble-ellipses',
      badge: 'Phổ biến',
    },
    {
      id: 'tryon',
      title: 'Thử đồ ảo AI 2D',
      description: 'Tải ảnh chân dung và ướm thử Nhật Bình, Áo Tấc trong 3 giây',
      route: '/virtual-tryon' as Href,
      iconBg: '#1E1418',
      iconColor: '#FFE082',
      icon: 'sparkles',
    },
    {
      id: 'visual-search',
      title: 'Tìm áo dài bằng ảnh',
      description: 'Chụp hoặc tải ảnh mẫu bất kỳ để tìm thiết kế tương tự trong kho',
      route: '/visual-search' as Href,
      iconBg: '#FFF0F3',
      iconColor: '#BA0049',
      icon: 'camera',
    },
  ];

  const handleOpenTool = (route: Href) => {
    setOpen(false);
    router.push(route);
  };

  const bottomOffset = Math.max(82, 68 + insets.bottom + 12);

  return (
    <>
      <View pointerEvents="box-none" style={[styles.fabContainer, { bottom: bottomOffset }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Mở trung tâm TàGo AI"
          onPress={() => setOpen(true)}
          style={({ pressed }) => [styles.fab, pressed && styles.fabPressed]}
        >
          <View style={styles.fabIconWrap}>
            <MaterialIcons name="auto-awesome" size={18} color="#FFFFFF" />
          </View>
          <Text style={styles.fabLabel}>Trợ lý AI</Text>
        </Pressable>
      </View>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <View style={styles.overlay}>
          <Pressable
            accessibilityLabel="Đóng menu AI"
            style={styles.backdrop}
            onPress={() => setOpen(false)}
          />

          <View style={[styles.sheet, { paddingBottom: Math.max(20, insets.bottom + 14) }]}>
            <View style={styles.handle} />

            <View style={styles.sheetHeader}>
              <View style={styles.sheetHeaderLeft}>
                <View style={styles.sheetBadge}>
                  <MaterialIcons name="auto-awesome" size={12} color={Colors.primary} />
                  <Text style={styles.sheetBadgeText}>TÀGO AI STUDIO</Text>
                </View>
                <Text style={styles.sheetTitle}>Bạn cần AI hỗ trợ gì?</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Đóng"
                style={styles.closeBtn}
                onPress={() => setOpen(false)}
                hitSlop={8}
              >
                <Ionicons name="close" size={18} color="#1E1418" />
              </Pressable>
            </View>

            <View style={styles.toolList}>
              {items.map((item) => (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityLabel={item.title}
                  onPress={() => handleOpenTool(item.route)}
                  style={({ pressed }) => [
                    styles.toolCard,
                    item.id === 'chat' && styles.toolCardPrimary,
                    pressed && styles.toolCardPressed,
                  ]}
                >
                  <View style={[styles.toolIconBox, { backgroundColor: item.iconBg }]}>
                    <Ionicons name={item.icon} size={20} color={item.iconColor} />
                  </View>
                  <View style={styles.toolCopy}>
                    <View style={styles.toolTitleRow}>
                      <Text style={styles.toolTitle}>{item.title}</Text>
                      {item.badge ? (
                        <View style={styles.hotPill}>
                          <Text style={styles.hotPillText}>{item.badge}</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={styles.toolDesc} numberOfLines={2}>
                      {item.description}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color="#9A8890" />
                </Pressable>
              ))}
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  fabContainer: {
    position: 'absolute',
    right: 14,
    zIndex: 40,
  },
  fab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 46,
    paddingLeft: 8,
    paddingRight: 14,
    borderRadius: Radius.pill,
    backgroundColor: Colors.primary,
    borderWidth: 1.5,
    borderColor: '#FFD9E2',
    shadowColor: '#8B0035',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.28,
    shadowRadius: 12,
    elevation: 8,
  },
  fabPressed: {
    transform: [{ scale: 0.96 }],
    opacity: 0.92,
  },
  fabIconWrap: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fabLabel: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 12,
    color: '#FFFFFF',
    letterSpacing: 0.2,
  },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(27, 20, 22, 0.45)',
    justifyContent: 'flex-end',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 16,
    paddingTop: 10,
    ...Shadow,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#E5D8DC',
    alignSelf: 'center',
    marginBottom: 12,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
    paddingHorizontal: 2,
  },
  sheetHeaderLeft: {
    flex: 1,
    gap: 3,
  },
  sheetBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  sheetBadgeText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 10,
    color: Colors.primary,
    letterSpacing: 0.7,
  },
  sheetTitle: {
    fontFamily: FontFamily.displayBold,
    fontSize: 18,
    color: '#1E1418',
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F5ECEF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolList: {
    gap: 10,
  },
  toolCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 16,
    backgroundColor: '#FCFAF9',
    borderWidth: 1,
    borderColor: '#EFE6EA',
  },
  toolCardPrimary: {
    backgroundColor: '#FFF5F8',
    borderColor: '#F3C4D5',
  },
  toolCardPressed: {
    opacity: 0.9,
    transform: [{ scale: 0.99 }],
  },
  toolIconBox: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolCopy: {
    flex: 1,
    gap: 2,
  },
  toolTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  toolTitle: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 13.5,
    color: '#1E1418',
  },
  hotPill: {
    backgroundColor: Colors.primary,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  hotPillText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 9,
    color: '#FFFFFF',
  },
  toolDesc: {
    fontFamily: FontFamily.body,
    fontSize: 11.5,
    lineHeight: 16,
    color: '#6E5A62',
  },
});
