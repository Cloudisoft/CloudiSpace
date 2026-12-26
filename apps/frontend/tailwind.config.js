/** @type {import('tailwindcss').Config} */
// CloudiSpace brand: the colors of the logo. Deep violet night,
// orange to yellow accents, violet for actions.
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Accent. 500 marks active states and highlights.
        gold: {
          DEFAULT: '#FEBD04',
          50: '#FFFAE5',
          100: '#FFF1BF',
          200: '#FFE680',
          300: '#FFE903',
          400: '#FED003',
          500: '#FEBD04',
          600: '#C77700',
          700: '#955000',
          800: '#743C00',
          900: '#4F2800',
        },
        flame: { 400: '#FC7C00', 500: '#FE4D00' },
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
        navy: { 800: '#200A45', 900: '#0F0024', 950: '#090016' },
        royal: { 400: '#C619F8', 500: '#A50DEB', 700: '#7A0AB3' },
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
