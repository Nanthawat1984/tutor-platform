import type { Config } from "tailwindcss";
import typography from "@tailwindcss/typography";

const config: Config = {
  darkMode: ["class"],
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        /* Keep legacy pink utility classes as a restrained coral/rose accent. */
        pink: {
          50: "#fff5f6",
          100: "#ffe6e9",
          200: "#ffcbd3",
          300: "#fda4b2",
          400: "#fb7188",
          500: "#f05276",
          600: "#da365e",
          700: "#b92c4f",
          800: "#98233f",
          900: "#761a32",
        },
        border:      "rgb(var(--border) / <alpha-value>)",
        input:       "rgb(var(--input) / <alpha-value>)",
        ring:        "rgb(var(--ring) / <alpha-value>)",
        background:  "rgb(var(--background) / <alpha-value>)",
        foreground:  "rgb(var(--foreground) / <alpha-value>)",
        primary: {
          DEFAULT:    "rgb(var(--primary) / <alpha-value>)",
          foreground: "rgb(var(--primary-foreground) / <alpha-value>)",
        },
        secondary: {
          DEFAULT:    "rgb(var(--secondary) / <alpha-value>)",
          foreground: "rgb(var(--secondary-foreground) / <alpha-value>)",
        },
        destructive: {
          DEFAULT:    "rgb(var(--destructive) / <alpha-value>)",
          foreground: "rgb(var(--destructive-foreground) / <alpha-value>)",
        },
        muted: {
          DEFAULT:    "rgb(var(--muted) / <alpha-value>)",
          foreground: "rgb(var(--muted-foreground) / <alpha-value>)",
        },
        accent: {
          DEFAULT:    "rgb(var(--accent) / <alpha-value>)",
          foreground: "rgb(var(--accent-foreground) / <alpha-value>)",
        },
        card: {
          DEFAULT:    "rgb(var(--card) / <alpha-value>)",
          foreground: "rgb(var(--card-foreground) / <alpha-value>)",
        },
        /* ── Supporting palette ── */
        candy: {
          pink:   "rgb(var(--candy-pink) / <alpha-value>)",
          mint:   "rgb(var(--candy-mint) / <alpha-value>)",
          sky:    "rgb(var(--candy-sky) / <alpha-value>)",
          sun:    "rgb(var(--candy-sun) / <alpha-value>)",
          lilac:  "rgb(var(--candy-lilac) / <alpha-value>)",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 4px)",
        sm: "calc(var(--radius) - 8px)",
        "4xl": "2rem",
      },
      fontFamily: {
        sans: ["Sarabun", "sans-serif"],
        display: ["Sarabun", "sans-serif"],
      },
      backgroundImage: {
        "edu-gradient": "linear-gradient(115deg, rgb(37,99,235) 0%, rgb(79,70,229) 58%, rgb(124,58,237) 100%)",
        "candy-gradient": "linear-gradient(135deg, rgb(244,90,150) 0%, rgb(255,120,180) 50%, rgb(255,161,205) 100%)",
        "hero-gradient": "linear-gradient(125deg, rgb(30,64,175) 0%, rgb(37,99,235) 38%, rgb(91,75,224) 72%, rgb(8,145,178) 100%)",
        "card-gradient": "linear-gradient(135deg, rgba(191,219,254,0.28), rgba(221,214,254,0.16))",
        "sidebar-gradient": "linear-gradient(180deg, rgba(255,255,255,0.98) 0%, rgba(248,250,252,0.96) 100%)",
      },
      boxShadow: {
        "card":     "0 8px 28px -12px rgba(30,64,175,0.18), 0 2px 8px rgba(15,23,42,0.04)",
        "elevated": "0 18px 42px -18px rgba(30,64,175,0.28), 0 6px 16px rgba(15,23,42,0.08)",
        "button":   "0 8px 18px -8px rgba(37,99,235,0.50)",
        "glow":     "0 0 24px rgba(96,165,250,0.32)",
        "inner-lg": "inset 0 1px 4px rgba(15,23,42,0.05)",
        "sticker":  "0 8px 28px -12px rgba(30,64,175,0.18), 0 2px 8px rgba(15,23,42,0.04)",
      },
      animation: {
        "fadeInUp":     "fadeInUp 0.5s ease both",
        "fadeInLeft":   "fadeInLeft 0.4s ease both",
        "slideInRight": "slideInRight 0.4s ease both",
        "scaleIn":      "scaleIn 0.4s ease both",
        "float":        "float 3.5s ease-in-out infinite",
        "wiggle":       "wiggle 2.5s ease-in-out infinite",
        "bounce-soft":  "bounceSoft 2.2s ease-in-out infinite",
        "pop-in":       "popIn 0.4s cubic-bezier(0.34, 1.56, 0.64, 1) both",
        "pulseGlow":    "pulseGlow 2s ease-in-out infinite",
        "sparkle":      "sparkle 2.5s ease-in-out infinite",
        "gradientShift":"gradientShift 8s ease infinite",
        "spin-slow":    "spin 3s linear infinite",
      },
      keyframes: {
        fadeInUp:    { from: { opacity: "0", transform: "translateY(20px)" }, to: { opacity: "1", transform: "translateY(0)" } },
        fadeInLeft:  { from: { opacity: "0", transform: "translateX(-20px)" }, to: { opacity: "1", transform: "translateX(0)" } },
        slideInRight:{ from: { opacity: "0", transform: "translateX(32px)" }, to: { opacity: "1", transform: "translateX(0)" } },
        scaleIn:     { from: { opacity: "0", transform: "scale(0.90)" }, to: { opacity: "1", transform: "scale(1)" } },
        float:       { "0%,100%": { transform: "translateY(0) rotate(-2deg)" }, "50%": { transform: "translateY(-10px) rotate(2deg)" } },
        wiggle:      { "0%,100%": { transform: "rotate(-4deg)" }, "50%": { transform: "rotate(4deg)" } },
        bounceSoft:  { "0%,100%": { transform: "translateY(0)" }, "40%": { transform: "translateY(-8px)" }, "60%": { transform: "translateY(-4px)" } },
        popIn:       { "0%": { transform: "scale(0)" }, "70%": { transform: "scale(1.15)" }, "100%": { transform: "scale(1)" } },
        pulseGlow:   { "0%,100%": { boxShadow: "0 0 0 0 rgba(37,99,235,0.25)" }, "50%": { boxShadow: "0 0 0 10px rgba(37,99,235,0)" } },
        sparkle:     { "0%,100%": { opacity: "0.4", transform: "scale(0.8) rotate(0deg)" }, "50%": { opacity: "1", transform: "scale(1.15) rotate(20deg)" } },
        gradientShift:{ "0%": { backgroundPosition: "0% 50%" }, "50%": { backgroundPosition: "100% 50%" }, "100%": { backgroundPosition: "0% 50%" } },
      },
    },
  },
  plugins: [typography],
};

export default config;
