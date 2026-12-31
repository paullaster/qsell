export type { CompanyUiConfig, CompanyUiConfigRaw, PolicyPage, PromoBanner, ProductGridDesktopColumns } from './types';
export {
  BANNER_LIMITS,
  BANNER_MOTIONS,
  BANNER_SIZES,
  BANNER_SPEEDS,
  type BannerMotion,
  type BannerSize,
  type BannerSpeed,
  POLICY_LIMITS,
  PRODUCT_GRID_DESKTOP_COLUMNS,
  SUPPORT_CHANNEL_KINDS,
  SUPPORT_LIMITS,
  SUPPORT_CEILINGS,
  SUPPORT_LIMIT_WORDS,
  type CompanySupportConfig,
  type SupportChannel,
  type SupportChannelKind,
  type SupportFaq,
  type SupportGuarantee,
  type SupportLimits,
} from './types';
export {
  DEFAULT_FEEDBACK_SETTINGS,
  FEEDBACK_DENSITIES,
  FEEDBACK_KINDS,
  FEEDBACK_LIMITS,
  FEEDBACK_POSITIONS,
  resolveFeedbackSettings,
  type FeedbackDensity,
  type FeedbackKind,
  type FeedbackPosition,
  type FeedbackSettings,
  type TimedKind,
} from './feedback';
export { DEFAULT_LOADING_SETTINGS, LOADING_LIMITS, resolveLoadingSettings, type LoadingSettings } from './loading';
export { DEFAULT_COMPANY_SUPPORT_CONFIG } from './defaults';
export { activeBanners, resolveBanners, safeBannerImage } from './banners';
export { bannerColor, contrastRatio, isReadable, MIN_BANNER_CONTRAST, readableTextOn, textColorFor } from './banner-colors';
export { parsePolicyBody, policyAddress, policySlug, resolvePolicies, type PolicyBlock } from './policies';
export { hasSupportContent, resolveSupportConfig, resolveSupportLimits, supportChannelHref, supportOverLimits } from './support';
export { DEFAULT_COMPANY_UI_CONFIG } from './defaults';
export { resolveCompanyUiConfig, sanitizeModuleLabels, toCompanyUiConfigRaw } from './resolve';
export { productGridClassName } from './product-grid';
export {
  buildCompanyThemeCssVars,
  companyThemeStyleAttribute,
  darkenHex,
  lightenHex,
  normalizeHexColor,
  type CompanyThemeColors,
  type CompanyThemeCssVars,
} from './theme';
export {
  applyModuleLabels,
  flattenModuleLabelOptions,
  type ModuleLabelOption,
} from './module-labels';
