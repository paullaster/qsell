import type { FeedbackSettings } from './feedback';
import type { LoadingSettings } from './loading';
/** Allowed product-grid density at the ~1140px desktop band. */
export type ProductGridDesktopColumns = 2 | 3 | 4;

export const SUPPORT_CHANNEL_KINDS = [
  'phone',
  'whatsapp',
  'sms',
  'email',
  'location',
  'website',
  'telegram',
  'other',
] as const;
export type SupportChannelKind = (typeof SUPPORT_CHANNEL_KINDS)[number];

/** One way customers can reach the company. Entirely admin-defined. */
export interface SupportChannel {
  id: string;
  kind: SupportChannelKind;
  /** Heading shown to customers, e.g. "Phone & WhatsApp", "Nairobi hub". */
  label: string;
  /** Phone number, email address, street address, handle or URL depending on kind. */
  value: string;
  /** Optional secondary line, e.g. opening hours. */
  detail: string;
  /** Optional http(s) link (e.g. a map pin) for location/website/other channels. */
  url: string;
}

export interface SupportGuarantee {
  id: string;
  text: string;
}
export interface SupportFaq {
  id: string;
  question: string;
  answer: string;
}

/** Storefront help & support content. Every list starts empty — nothing is pre-filled. */
export interface CompanySupportConfig {
  /** Display name of the whole section (modal title, footer heading, menu entries). */
  name: string;
  subtitle: string;
  channels: SupportChannel[];
  guaranteesTitle: string;
  guarantees: SupportGuarantee[];
  faqsTitle: string;
  faqs: SupportFaq[];
  /** How long each text and each list may be; the company's own choice, within SUPPORT_CEILINGS. */
  limits: SupportLimits;
}

/** What a company starts with. A company may change each one (up to SUPPORT_CEILINGS) on the Support screen. */
export const SUPPORT_LIMITS = {
  name: 80,
  subtitle: 200,
  title: 80,
  channels: 20,
  guarantees: 30,
  faqs: 200,
  label: 80,
  value: 300,
  detail: 200,
  url: 500,
  guarantee: 600,
  question: 300,
  answer: 5000,
} as const;

export type SupportLimits = { -readonly [K in keyof typeof SUPPORT_LIMITS]: number };

/** The most a company may set each limit to, so a stored section stays a reasonable size. */
export const SUPPORT_CEILINGS: SupportLimits = {
  name: 200,
  subtitle: 500,
  title: 200,
  channels: 50,
  guarantees: 100,
  faqs: 1000,
  label: 200,
  value: 1000,
  detail: 500,
  url: 2000,
  guarantee: 2000,
  question: 1000,
  answer: 20000,
};

/** Words the screen uses for each limit. */
export const SUPPORT_LIMIT_WORDS: Record<keyof SupportLimits, string> = {
  name: 'Section name (characters)',
  subtitle: 'Subtitle (characters)',
  title: 'Headings (characters)',
  channels: 'Contact channels (how many)',
  guarantees: 'Guarantees (how many)',
  faqs: 'Questions (how many)',
  label: 'Channel heading (characters)',
  value: 'Channel value (characters)',
  detail: 'Channel note (characters)',
  url: 'Channel link (characters)',
  guarantee: 'Each guarantee (characters)',
  question: 'Each question (characters)',
  answer: 'Each answer (characters)',
};

/** A page of the shop's policies (privacy, delivery, returns...), written by the company in plain text. */
export interface PolicyPage {
  id: string;
  /** The page's address: /policies/<slug>. */
  slug: string;
  title: string;
  /** Plain text: blank lines separate paragraphs, "# " starts a heading, "- " starts a list item. */
  body: string;
}

export const POLICY_LIMITS = { pages: 12, title: 80, slug: 60, body: 20000 } as const;

/** A notice shown across the top of the shop's front page for a stretch of days (a sale, a holiday closing...). */
export interface PromoBanner {
  id: string;
  title: string;
  text: string;
  /** Where the button goes: a page of the shop ("/?category=…") or an http(s) address. Empty for no button. */
  href: string;
  /** The button's words. */
  cta: string;
  /** First day shown, `YYYY-MM-DD`; empty for from now. */
  startsOn: string;
  /** Last day shown, `YYYY-MM-DD`; empty for until removed. */
  endsOn: string;
  active: boolean;
  /** The banner's background, `#rrggbb`; empty for the shop's own look (the default). */
  background: string;
  /** The text colour chosen for that background, `#rrggbb`; empty for automatic. Only used with a background, and only when it can be read on it. */
  textColor: string;
  /** A picture for the banner; empty for none. A page of this site or an https address. */
  imageUrl: string;
  /** How the banner draws the eye: still (default), a scrolling marquee, or a pulsing glow. */
  motion: BannerMotion;
  /** How fast a marquee scrolls. */
  speed: BannerSpeed;
  /** Normal, or large type and more room. */
  size: BannerSize;
}

export const BANNER_MOTIONS = ['still', 'marquee', 'pulse'] as const;
export type BannerMotion = (typeof BANNER_MOTIONS)[number];
export const BANNER_SPEEDS = ['slow', 'normal', 'fast'] as const;
export type BannerSpeed = (typeof BANNER_SPEEDS)[number];
export const BANNER_SIZES = ['normal', 'large'] as const;
export type BannerSize = (typeof BANNER_SIZES)[number];

export const BANNER_LIMITS = { banners: 5, title: 80, text: 240, cta: 30, href: 500, image: 500 } as const;

/**
 * Raw / partial UI config as stored in DB (JSONB).
 * All fields optional — missing or invalid values resolve to defaults.
 */
export interface CompanyUiConfigRaw {
  /** How messages are shown: place, density, how long each kind stays. Validated by `resolveFeedbackSettings`. */
  feedback?: unknown;
  /** When the loaders appear and whether they do. Validated by `resolveLoadingSettings`. */
  loading?: unknown;
  /** Company-specific printable document headers, footer notes and placement. Validated at the company settings boundary. */
  documentLayouts?: unknown;
  /** What the heading of a report download carries (see `lib/print-branding`). Validated where it is saved. */
  reportPrint?: unknown;
  /** What the top of a printed record, such as a cash sale receipt, carries. */
  recordPrint?: unknown;
  /** Printer, paper, copies and reprint rule for each kind of document (see `lib/print-profiles`). Validated where it is saved. */
  printProfiles?: unknown;
  productGrid?: {
    /** Columns at ~1140px. Smaller viewports scale down from this. Default: 4 */
    desktopColumns?: number;
  };
  /**
   * Optional display-name overrides keyed by admin nav item `id`.
   * Unknown keys are ignored; empty/whitespace values fall back to the built-in title.
   */
  moduleLabels?: Record<string, string>;
  /** Storefront help & support content; see {@link CompanySupportConfig}. */
  support?: Partial<CompanySupportConfig>;
  /** Policy pages shown under /policies and linked from the footer. */
  policies?: Partial<PolicyPage>[];
  /** Front-page notices; see {@link PromoBanner}. */
  banners?: Partial<PromoBanner>[];
}

/** Fully resolved UI config — safe to consume anywhere without null checks. */
export interface CompanyUiConfig {
  productGrid: {
    desktopColumns: ProductGridDesktopColumns;
  };
  moduleLabels: Record<string, string>;
  support: CompanySupportConfig;
  policies: PolicyPage[];
  banners: PromoBanner[];
  feedback: FeedbackSettings;
  loading: LoadingSettings;
}

export const PRODUCT_GRID_DESKTOP_COLUMNS = [
  2, 3, 4,
] as const satisfies readonly ProductGridDesktopColumns[];
