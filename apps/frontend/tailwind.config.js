/** @type {import('tailwindcss').Config} */
// CloudiSpace brand: near-black and deep purple surfaces, orange-to-gold accents.
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Accent. 500 marks active states and highlights.
        gold: {
          DEFAULT: '#F2A93B',
          50: '#FFF8EB',
          100: '#FEECC9',
          200: '#FCD98E',
          300: '#F9C25A',
          400: '#F5B347',
          500: '#F2A93B',
          600: '#C97A12',
          700: '#97560B',
          800: '#74420D',
          900: '#4F2D09',
        },
        flame: { 400: '#FB8A4A', 500: '#F26B2A' },
        // Purple-tinted neutrals for text, borders and page backgrounds.
        ink: {
          50: '#F7F6FB',
          100: '#EDEBF5',
          200: '#DCD8EA',
          300: '#BDB7D3',
          400: '#8D86A8',
          500: '#655E82',
          600: '#4A4366',
          700: '#352E50',
          800: '#231B3D',
          900: '#150F2A',
        },
        red: {
          50: '#FDF2F3',
          100: '#FCE4E7',
          200: '#F8C3CA',
          500: '#E11D34',
          600: '#C8102E',
          700: '#9A0C22',
          800: '#6D0818',
        },
        navy: { 800: '#1E1642', 900: '#130D2E', 950: '#0A0719' },
        royal: { 500: '#6D45D9', 700: '#4B2AA3' },
      },
      fontFamily: {
        sans: [
          'Mona Sans Variable',
          'Inter',
          'ui-sans-serif',
          'system-ui',
          '-apple-system',
          'Segoe UI',
          'Roboto',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
        ],
      },
    },
  },
  plugins: [],
};
