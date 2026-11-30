import { MD3LightTheme } from "react-native-paper";

export const palette = {
  background: "#F6F2EC",
  surface: "#FFFFFF",
  /** Ink · 深咖啡：结构性操作（主按钮、链接、开关、选中态、进度） */
  primary: "#4A3628",
  primaryPressed: "#3A2A1E",
  primarySoft: "#ECE4D9",
  /** Ember · 焦橙：仅用于 AI / 创意相关强调 */
  accent: "#B4551D",
  accentSoft: "#F6E3D7",
  text: "#20242B",
  textSecondary: "#9CA3AF",
  divider: "#ECE5DC",
  danger: "#D93025",
} as const;

export const theme = {
  ...MD3LightTheme,
  colors: {
    ...MD3LightTheme.colors,
    primary: palette.primary,
    onPrimary: "#FFFFFF",
    primaryContainer: palette.primarySoft,
    onPrimaryContainer: palette.primary,
    secondary: palette.accent,
    secondaryContainer: palette.accentSoft,
    background: palette.background,
    onBackground: palette.text,
    surface: palette.surface,
    onSurface: palette.text,
    surfaceVariant: palette.background,
    onSurfaceVariant: palette.textSecondary,
    outline: palette.divider,
    outlineVariant: palette.divider,
    error: palette.danger,
    elevation: {
      ...MD3LightTheme.colors.elevation,
      level3: "#FAF5ED",
      level4: "#FAF5ED",
    },
  },
  fonts: {
    ...MD3LightTheme.fonts,
    headlineLarge: { ...MD3LightTheme.fonts.headlineLarge, fontWeight: "700" as const },
    titleLarge: { ...MD3LightTheme.fonts.titleLarge, fontWeight: "700" as const },
  },
};
