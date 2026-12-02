import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import {
  buildAiFollowUpChips,
  buildAiGreetingText,
  buildAiStarterCards,
} from '@/utils/aiPrompts';
import { findDestinationByCode } from '@/contexts/DestinationContext';

const mockPush = jest.fn();
let mockPathname = '/';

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
  usePathname: () => mockPathname,
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@/contexts/DestinationContext', () => {
  const actual = jest.requireActual('@/contexts/DestinationContext');
  return {
    ...actual,
    useDestination: () => ({
      destination: actual.findDestinationByCode('da-nang'),
    }),
  };
});

import { FloatingAiHub } from '@/components/ai/FloatingAiHub';

describe('aiPrompts helpers', () => {
  it('adapts greeting, 4 starter cards, and follow-up chips to the active destination', () => {
    const daNang = findDestinationByCode('da-nang');
    expect(buildAiGreetingText(daNang)).toContain('Đà Nẵng');

    const cards = buildAiStarterCards(daNang);
    expect(cards).toHaveLength(4);
    expect(cards[0].prompt).toContain('Đà Nẵng');
    expect(cards[3].action).toBe('PICK_IMAGE');

    const followUps = buildAiFollowUpChips(daNang);
    expect(followUps.length).toBeGreaterThanOrEqual(3);
    expect(followUps[0].prompt).toContain('Đà Nẵng');
  });
});

describe('FloatingAiHub', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockPathname = '/';
  });

  it('shows the floating button on main discovery tabs and opens all 3 AI tools', async () => {
    const view = await render(<FloatingAiHub />);
    const fab = view.getByRole('button', { name: 'Mở trung tâm TàGo AI' });
    await fireEvent.press(fab);

    expect(view.getByText('Chat AI Stylist')).toBeTruthy();
    expect(view.getByText('Thử đồ ảo AI 2D')).toBeTruthy();
    expect(view.getByText('Tìm áo dài bằng ảnh')).toBeTruthy();

    await fireEvent.press(view.getByRole('button', { name: 'Chat AI Stylist' }));
    expect(mockPush).toHaveBeenCalledWith('/ai-assistant');
  });

  it('routes to virtual try-on and visual search from the mini AI hub', async () => {
    mockPathname = '/rentals';
    const view = await render(<FloatingAiHub />);

    await fireEvent.press(view.getByRole('button', { name: 'Mở trung tâm TàGo AI' }));
    await fireEvent.press(view.getByRole('button', { name: 'Tìm áo dài bằng ảnh' }));
    expect(mockPush).toHaveBeenCalledWith('/visual-search');

    await fireEvent.press(view.getByRole('button', { name: 'Mở trung tâm TàGo AI' }));
    await fireEvent.press(view.getByRole('button', { name: 'Thử đồ ảo AI 2D' }));
    expect(mockPush).toHaveBeenCalledWith('/virtual-tryon');
  });

  it('hides the floating button on bookings and profile tabs', async () => {
    mockPathname = '/bookings';
    const bookingsView = await render(<FloatingAiHub />);
    expect(bookingsView.toJSON()).toBeNull();

    mockPathname = '/profile';
    const profileView = await render(<FloatingAiHub />);
    expect(profileView.toJSON()).toBeNull();
  });
});
