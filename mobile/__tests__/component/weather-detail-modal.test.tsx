import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import type { Product } from '@/types/product';

const mockPush = jest.fn();

jest.mock('@expo/vector-icons', () => {
  const ReactLib = require('react');
  const { Text } = require('react-native');
  return {
    Ionicons: ({ name }: { name: string }) =>
      ReactLib.createElement(Text, { testID: `ion-${name}` }, name),
    MaterialIcons: ({ name }: { name: string }) =>
      ReactLib.createElement(Text, { testID: `mat-${name}` }, name),
  };
});

jest.mock('expo-router', () => ({
  router: {
    push: (...args: any[]) => mockPush(...args),
  },
}));

jest.mock('expo-image', () => {
  const ReactLib = require('react');
  const { View } = require('react-native');
  return {
    Image: (props: any) => ReactLib.createElement(View, props),
  };
});

import { WeatherDetailModal } from '@/components/weather/WeatherDetailModal';

const MOCK_PRODUCTS: Product[] = [
  {
    _id: 'prod-1',
    name: 'Mây Trắng Ngàn Năm',
    basePrice: 200000,
    images: ['https://example.com/aodai-1.jpg'],
    sizes: ['S', 'M'],
    colors: ['Vàng'],
  },
  {
    _id: 'prod-2',
    name: 'Áo dài biểu diễn sen xanh',
    basePrice: 220000,
    images: ['https://example.com/aodai-2.jpg'],
    sizes: ['M', 'L'],
    colors: ['Xanh'],
  },
];

describe('WeatherDetailModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('stacks CTA buttons vertically full-width with overflow guards for Cố đô Huế', async () => {
    const onClose = jest.fn();
    const view = await render(
      <WeatherDetailModal
        visible
        onClose={onClose}
        cityName="Cố đô Huế"
        cityCode="hue"
        tempC={31}
        conditionLabel="Trời mát · Nhiều mây"
        goldenHourSlot="16:45 - 17:45"
        heroSpot="Đại Nội Huế & Cung An Định"
        isTomorrow
        suggestedProducts={MOCK_PRODUCTS}
      />,
    );

    const actionRow = view.getByTestId('weather-action-row');
    const storeBtn = view.getByTestId('weather-find-store-btn');
    const photoBtn = view.getByTestId('weather-find-photo-btn');
    const storeLabel = view.getByText('Xem tiệm áo dài tại Cố đô Huế');
    const photoLabel = view.getByText('Thợ ảnh sẵn lịch');

    const actionRowStyle = StyleSheet.flatten(actionRow.props.style);
    const storeBtnStyle = StyleSheet.flatten(storeBtn.props.style);
    const photoBtnStyle = StyleSheet.flatten(photoBtn.props.style);
    const storeLabelStyle = StyleSheet.flatten(storeLabel.props.style);
    const photoLabelStyle = StyleSheet.flatten(photoLabel.props.style);

    expect(actionRowStyle.flexDirection).toBe('column');

    for (const btnStyle of [storeBtnStyle, photoBtnStyle]) {
      expect(btnStyle.width).toBe('100%');
      expect(btnStyle.paddingHorizontal).toBe(16);
      expect(btnStyle.overflow).toBe('hidden');
      expect(btnStyle.flex).toBeUndefined();
    }

    expect(storeLabel.props.numberOfLines).toBe(2);
    expect(photoLabel.props.numberOfLines).toBe(2);
    expect(storeLabelStyle.flexShrink).toBe(1);
    expect(photoLabelStyle.flexShrink).toBe(1);
  });

  it('renders full CTA labels for long city names like TP. Hồ Chí Minh and navigates on press', async () => {
    const onClose = jest.fn();
    const view = await render(
      <WeatherDetailModal
        visible
        onClose={onClose}
        cityName="TP. Hồ Chí Minh"
        cityCode="hcm"
        tempC={32}
        conditionLabel="Nắng nhẹ"
        goldenHourSlot="16:50 - 17:45"
        suggestedProducts={MOCK_PRODUCTS}
      />,
    );

    expect(view.getByText('Xem tiệm áo dài tại TP. Hồ Chí Minh')).toBeTruthy();

    await fireEvent.press(view.getByTestId('weather-find-store-btn'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith('/stores?city=hcm');

    await fireEvent.press(view.getByTestId('weather-find-photo-btn'));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(mockPush).toHaveBeenCalledWith(
      `/(tabs)/photography?location=${encodeURIComponent('TP. Hồ Chí Minh')}`,
    );
  });
});
