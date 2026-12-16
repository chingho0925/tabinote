/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.js'],
  theme: {
    extend: {
      screens: { xs: '420px' },
      // 字級下限：text-xs 由 12px 提高到 13px，戶外與長輩更好讀
      fontSize: { xs: ['0.8125rem', { lineHeight: '1.25rem' }] },
      colors: {
        washi: '#FAF8F5', ivory: '#FFFDF9', paper: '#F3EDE2', sand: '#E8E1D5',
        sumi: '#2C2A29', stone: '#5F5852', akane: '#C85A32', 'akane-ink': '#A8441F',
        matcha: '#3D6B5E', indigo: '#3A546D', amber: '#C68B3C', 'amber-ink': '#8F5F12'
      },
      fontFamily: {
        serif: ['"Noto Serif TC"', 'serif'],
        sans: ['"Noto Sans TC"', 'sans-serif'],
        mono: ['"DM Mono"', 'monospace']
      },
      boxShadow: {
        editorial: '0 4px 20px -2px rgba(44,42,41,0.06)',
        float: '0 14px 36px -6px rgba(44,42,41,0.14)'
      },
      // 圓角層級：按鈕／輸入框(xl) < 卡片(2xl) < 彈窗與底部面板(3xl)
      borderRadius: { xl: '0.625rem', '2xl': '1.125rem', '3xl': '1.75rem' }
    }
  }
};
