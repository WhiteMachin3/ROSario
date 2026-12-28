import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#ecfeff",
          100: "#cffafe",
          200: "#a5f3fc",
          300: "#67e8f9",
          400: "#22d3ee",
          500: "#0891b2",
          600: "#0e7490",
          700: "#155e75",
          800: "#164e63",
          900: "#103849",
        },
        surface: {
          900: "#090e17",
          800: "#111827",
          700: "#182235",
          600: "#263449",
          500: "#40536d",
        },
        gray: { 500: "#99a9bf", 400: "#acbbce" },
      },
      fontFamily: {
        sans: ["Inter Variable", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono Variable", "Fira Code", "monospace"],
      },
      keyframes: {
        shimmer: { "100%": { backgroundPosition: "-200% 0" } },
      },
      animation: {
        shimmer: "shimmer 1.4s ease infinite",
      },
    },
  },
  plugins: [],
} satisfies Config;
