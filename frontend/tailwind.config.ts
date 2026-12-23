import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        primary: "var(--brand-primary, #1D4ED8)",
        "on-primary": "#FFFFFF",
        "primary-hover": "var(--brand-primary-hover, #1E40AF)",
        "primary-container": "var(--brand-primary-container, #DBEAFE)",
        "on-primary-container": "var(--brand-primary, #1D4ED8)",
        "surface-canvas": "#EAF2FF",
        surface: "#F8FBFF",
        "surface-subtle": "#E2EDFF",
        "on-surface": "#0F172A",
        "on-surface-secondary": "#475569",
        "on-surface-muted": "#506078",
        "border-subtle": "#C7DBFA",
        "border-sidebar": "#C7DBFA",
        "border-footer": "#DCE8FC",
        "border-strong": "#93C5FD",
        "status-live": "#15803D",
        "status-live-bg": "#ECFDF5",
        "status-warning": "#B45309",
        "status-warning-bg": "#FFFBEB",
        "status-danger": "#BE123C",
        "status-danger-bg": "#FFF1F2",
      },
      borderRadius: {
        sm: "6px",
        DEFAULT: "8px",
        md: "10px",
        lg: "12px",
        full: "9999px",
      },
      spacing: {
        "gutter-xs": "4px",
        "gutter-sm": "8px",
        "gutter-md": "12px",
        "gutter-lg": "16px",
        "gutter-xl": "24px",
        section: "28px",
        "page-margin": "32px",
      },
      fontFamily: {
        headline: ["var(--font-plus-jakarta)", '"Plus Jakarta Sans"', "sans-serif"],
        body: ["var(--font-plus-jakarta)", '"Plus Jakarta Sans"', "sans-serif"],
        label: ["var(--font-plus-jakarta)", '"Plus Jakarta Sans"', "sans-serif"],
        mono: ["var(--font-jetbrains-mono)", '"JetBrains Mono"', "monospace"],
      },
      fontSize: {
        "headline-lg": ["24px", { lineHeight: "30px", letterSpacing: "-0.48px", fontWeight: "700" }],
        "headline-md": ["18px", { lineHeight: "24px", letterSpacing: "-0.36px", fontWeight: "600" }],
        "headline-sm": ["16px", { lineHeight: "22px", letterSpacing: "-0.32px", fontWeight: "600" }],
        "body-md": ["14px", { lineHeight: "20px", fontWeight: "400" }],
        "body-sm": ["13px", { lineHeight: "18px", fontWeight: "400" }],
        "label-lg": ["14px", { lineHeight: "20px", fontWeight: "500" }],
        "label-md": ["13px", { lineHeight: "18px", fontWeight: "500" }],
        "label-sm": ["12px", { lineHeight: "16px", fontWeight: "500" }],
        "mono-md": ["13px", { lineHeight: "18px", fontWeight: "500" }],
        "mono-sm": ["12px", { lineHeight: "16px", fontWeight: "500" }],
      },
      transitionDuration: {
        "state-change": "150ms",
      },
      transitionTimingFunction: {
        "state-change": "ease-out",
      },
    },
  },
  plugins: [],
};

export default config;
