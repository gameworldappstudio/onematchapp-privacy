import { Dimensions, PixelRatio } from 'react-native';
const BASE_WIDTH = 390; // 以常見手機寬度作基準（iPhone 12/13/14）

export const scale = (size: number) => {
  const { width } = Dimensions.get('window');
  const scaled = (width / BASE_WIDTH) * size;
  return Math.round(PixelRatio.roundToNearestPixel(scaled));
};

export const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

export const font = (size: number, min = 12, max = 32) => clamp(scale(size), min, max);
