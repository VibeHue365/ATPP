import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { productApi } from '@/apis/productApi';
import { ProductSizeChartModal } from '@/components/product/ProductSizeChartModal';
import { useAuth } from '@/contexts/AuthContext';
import type {
  ProductSizeChartResponse,
  SizeRecommendationResponse,
} from '@/types/product';

jest.mock('@/apis/productApi', () => ({
  productApi: {
    sizeChart: jest.fn(),
    recommendSize: jest.fn(),
  },
}));

jest.mock('@/contexts/AuthContext', () => ({
  useAuth: jest.fn(),
}));

const mockedSizeChart = productApi.sizeChart as jest.Mock;
const mockedRecommendSize = productApi.recommendSize as jest.Mock;
const mockedUseAuth = useAuth as jest.Mock;

const AVAILABLE_CHART: ProductSizeChartResponse = {
  status: 'READY',
  sizeChart: {
    version: 1,
    measurementType: 'BODY',
    lengthUnit: 'CM',
    weightUnit: 'KG',
    rows: [
      {
        size: 'S',
        height: { min: 150, max: 158 },
        weight: { min: 42, max: 48 },
        chest: { min: 78, max: 83 },
        waist: { min: 60, max: 65 },
      },
      {
        size: 'M',
        height: { min: 158, max: 165 },
        weight: { min: 48, max: 55 },
        chest: { min: 83, max: 88 },
        waist: { min: 65, max: 70 },
      },
    ],
  },
};

const MATCH_RECOMMENDATION: SizeRecommendationResponse = {
  status: 'MATCH',
  chartVersion: 1,
  recommendedSize: 'M',
  candidates: ['M'],
  closestSizes: ['M', 'S'],
  missingMeasurements: [],
  missingChartMeasurements: [],
  evaluations: [
    {
      size: 'M',
      outcome: 'MATCH',
      reasons: [],
      missing: [],
      violations: [],
      referenceOutliers: [],
    },
  ],
  warnings: [],
};

describe('ProductSizeChartModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedUseAuth.mockReturnValue({ user: null });
  });

  it('loads and displays live BODY size chart rows', async () => {
    mockedSizeChart.mockResolvedValueOnce(AVAILABLE_CHART);

    const screen = await render(
      <ProductSizeChartModal
        visible
        productId="prod-1"
        productName="Áo dài Nhật Bình"
        selectedSize="M"
        onClose={jest.fn()}
        onApplySize={jest.fn()}
      />,
    );

    await waitFor(() => {
      expect(mockedSizeChart).toHaveBeenCalledWith('prod-1');
    });

    expect(await screen.findByText(/Số đo cơ thể phù hợp \(BODY\)/)).toBeTruthy();
    expect(screen.getByText('S')).toBeTruthy();
    expect(screen.getByText('M')).toBeTruthy();
    expect(screen.getByText(/150.*158/)).toBeTruthy();
    expect(screen.getByText(/48.*55/)).toBeTruthy();
  });

  it('submits measurements, displays recommended size, and applies it', async () => {
    mockedSizeChart.mockResolvedValueOnce(AVAILABLE_CHART);
    mockedRecommendSize.mockResolvedValueOnce(MATCH_RECOMMENDATION);
    const onClose = jest.fn();
    const onApplySize = jest.fn();

    const screen = await render(
      <ProductSizeChartModal
        visible
        productId="prod-1"
        productName="Áo dài Nhật Bình"
        onClose={onClose}
        onApplySize={onApplySize}
      />,
    );

    const heightInput = await screen.findByPlaceholderText('160');
    const weightInput = screen.getByPlaceholderText('50');

    await fireEvent.changeText(heightInput, '162');
    await fireEvent.changeText(weightInput, '52');

    await fireEvent.press(screen.getByText('Tư vấn Size theo bảng đo'));

    await waitFor(() => {
      expect(mockedRecommendSize).toHaveBeenCalledWith(
        'prod-1',
        expect.objectContaining({
          height: 162,
          weight: 52,
        }),
      );
    });

    expect(await screen.findByText('SIZE M')).toBeTruthy();
    expect(screen.getByText('Size phù hợp với số đo của bạn')).toBeTruthy();

    await fireEvent.press(screen.getByText('Áp dụng Size M'));
    expect(onApplySize).toHaveBeenCalledWith('M');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('displays unavailable message when store has no size chart configured', async () => {
    mockedSizeChart.mockResolvedValueOnce({
      status: 'UNAVAILABLE',
      sizeChart: null,
    } satisfies ProductSizeChartResponse);

    const screen = await render(
      <ProductSizeChartModal
        visible
        productId="prod-2"
        productName="Áo dài Ngũ Thân"
        onClose={jest.fn()}
        onApplySize={jest.fn()}
      />,
    );

    expect(
      await screen.findByText(
        'Cửa hàng chưa cấu hình bảng size chi tiết cho mẫu này. Bạn vẫn có thể chọn size trực tiếp hoặc nhắn tin cho tiệm để được đo tư vấn chuẩn nhất.',
      ),
    ).toBeTruthy();
  });
});
