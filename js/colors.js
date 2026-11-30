export const COLORS = [
  '#FFCA2A', // 메인 노랑
  '#FF8A5B',
  '#F2668B',
  '#B57BE0',
  '#5B9CF2',
  '#3EBFB0',
  '#7CC46A',
  '#A68A73',
  '#9AA5B1',
];

export const DEFAULT_COLOR = '#5B9CF2'; // 새 일정·할 일·가져오기의 기본 색 (색상표의 파랑)

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

// 배경용 옅은 색
export function tint(hex, alpha = 0.28) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// 색 위에 올릴 글자/체크 색 (밝은 색이면 진한 글자)
export function inkOn(hex) {
  const [r, g, b] = hexToRgb(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? '#3D2F00' : '#FFFFFF';
}

// 테마색: 고른 색 하나로 버튼·강조색 4가지를 만듦
export const DEFAULT_THEME = '#4D69FF'; // 앱 기본 테마색. 흰 글씨 대비 4.39:1이라 글자 버튼은 --primary-solid로 살짝 진하게. 새 일정 기본 색은 따로 DEFAULT_COLOR
const mix = (hex, to, amount) => {
  const t = hexToRgb(to);
  const [r, g, b] = hexToRgb(hex).map((v, i) => Math.round(v + (t[i] - v) * amount));
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
};
// 상대 휘도·대비 (WCAG)
const lum = (hex) => {
  const c = hexToRgb(hex).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
export const contrast = (a, b) => {
  const x = lum(a); const y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
// 흰 글씨가 올라갈 배경: 대비 4.5:1이 될 때까지 조금씩 어둡게
function solidFor(hex) {
  if (inkOn(hex) !== '#FFFFFF') return hex; // 밝은 색은 진한 글씨라 그대로
  for (let k = 0; k <= 0.6; k += 0.02) {
    const c = mix(hex, '#000000', k);
    if (contrast(c, '#FFFFFF') >= 4.5) return c;
  }
  return mix(hex, '#000000', 0.6);
}

export function themeVars(hex) {
  return {
    '--primary-solid': solidFor(hex),
    '--primary': hex,
    '--primary-strong': mix(hex, '#000000', 0.06),
    '--primary-soft': mix(hex, '#FFFFFF', 0.78),
    // 밝은 색이면 같은 색 계열의 아주 진한 글자, 어두운 색이면 흰 글자
    '--primary-ink': inkOn(hex) === '#FFFFFF' ? '#FFFFFF' : mix(hex, '#000000', 0.76),
    // 옅은 배경(--primary-soft) 위 글자: 항상 진한 색
    '--primary-soft-ink': mix(hex, '#000000', 0.7),
  };
}

export function colorVars(hex) {
  return `--c:${hex};--ct:${tint(hex)};--cl:${tint(hex, 0.08)};--ink:${inkOn(hex)}`;
}
