import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { type Href, router } from 'expo-router';
import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors, FontFamily } from '@/constants/theme';
import { useNotifications } from '@/contexts/NotificationContext';
import { useAuth } from '@/contexts/AuthContext';
import { useCart } from '@/contexts/CartContext';
import { useDestination } from '@/contexts/DestinationContext';
import { buildLoginHref } from '@/utils/navigation';

export function BrandHeader() {
  const { unreadCount } = useNotifications();
  const { isAuthenticated } = useAuth();
  const { count: cartCount } = useCart();
  const { destination, openDestinationPicker } = useDestination();

  return (
    <View style={styles.root}>
      <View style={styles.brandGroup}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Trang chủ TàGo"
          onPress={() => router.push('/(tabs)' as Href)}
        >
          <Image
            source={require('@/assets/images/logo-transparent.png')}
            style={styles.logoImage}
            contentFit="contain"
          />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Đổi điểm đến, hiện tại ${destination.shortName}`}
          style={styles.locationBadge}
          onPress={openDestinationPicker}
          hitSlop={6}
        >
          <Ionicons name="compass-outline" size={13} color={Colors.primary} />
          <Text style={styles.locationText} numberOfLines={1}>
            {destination.shortName}
          </Text>
          <Ionicons name="chevron-down" size={11} color={Colors.primary} />
        </Pressable>
      </View>

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Yêu thích"
          onPress={() =>
            router.push(isAuthenticated ? ('/favorites' as Href) : buildLoginHref('/favorites'))
          }
          style={styles.iconBtn}
        >
          <Ionicons name="heart-outline" size={19} color={Colors.text} />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Giỏ hàng"
          onPress={() => router.push('/cart' as Href)}
          style={styles.iconBtn}
        >
          <Ionicons name="bag-handle-outline" size={19} color={Colors.text} />
          {cartCount > 0 && (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{Math.min(cartCount, 99)}</Text>
            </View>
          )}
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Thông báo"
          onPress={() =>
            router.push(
              isAuthenticated ? ('/notifications' as Href) : buildLoginHref('/notifications'),
            )
          }
          style={styles.iconBtn}
        >
          <Ionicons name="notifications-outline" size={19} color={Colors.text} />
          {unreadCount > 0 && (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{unreadCount > 9 ? '9+' : unreadCount}</Text>
            </View>
          )}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    gap: 8,
  },
  brandGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  logoImage: {
    width: 78,
    height: 28,
  },
  locationBadge: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FFF0F3',
    borderWidth: 1,
    borderColor: '#FFD9DE',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    maxWidth: 136,
  },
  locationText: {
    flexShrink: 1,
    fontFamily: FontFamily.bodyBold,
    fontSize: 11.5,
    color: Colors.primary,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: 2,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F5F3F3',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  badge: {
    position: 'absolute',
    right: -3,
    top: -3,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    paddingHorizontal: 3,
    backgroundColor: Colors.primary,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 9,
    color: '#FFFFFF',
  },
});
