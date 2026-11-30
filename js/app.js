import {
  COLORS, DEFAULT_COLOR, DEFAULT_THEME, colorVars, themeVars,
} from './colors.js';
import {
  WEEKDAYS, addDays, addMonths, addYears, daysInMonth, formatMD, formatYM,
  parseYmd, startOfWeek, today, ymd,
} from './dates.js';
import {
  PROXY_URL, canReadPhotos, getApiKey, getInvite, readScheduleImage, setApiKey, setInvite,
} from './ai.js';
import { holidayName } from './holidays.js';
import { parseScheduleText } from './parser.js';
import { pickMonth, watchPickers } from './pickers.js';
import { countWeekly, expandWeekly } from './recurrence.js';
import { isSpanning, lastDay, store } from './store.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// 바텀시트 안의 날짜·시간·색 입력칸을 앱 전용 선택 화면으로 (아이폰·갤럭시 같은 모양)
watchPickers(document.getElementById('sheetRoot'));

// 바텀시트 한 줄 입력칸: 키보드 엔터 = 키보드 닫기 (아이폰·갤럭시 똑같이)
// 아이폰은 엔터로 폼이 바로 제출되고, 갤럭시는 다음 칸으로 넘어가서 서로 달랐음
{
  const root = document.getElementById('sheetRoot');
  const markInputs = () => root.querySelectorAll('input:not([type="hidden"]):not([enterkeyhint])')
    .forEach((el) => el.setAttribute('enterkeyhint', 'done')); // 키보드 엔터 키를 '완료'로 표시
  new MutationObserver(markInputs).observe(root, { childList: true, subtree: true });
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.target.tagName !== 'INPUT') return;
    e.preventDefault(); // 폼 제출 막기
    e.target.blur(); // 키보드 내리기
  });
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const VIEW_KEY = 'haru.view';
const THEME_KEY = 'haru.theme';
const GRAY_KEY = 'haru.gray';
const GRAYS = { cool: '쿨톤', neutral: '뉴트럴', warm: '웜톤' };

// 회색 톤 (기본: 뉴트럴)
function readGray() {
  try {
    const v = localStorage.getItem(GRAY_KEY);
    return v in GRAYS ? v : 'neutral'; // 기본: 뉴트럴
  } catch {
    return 'neutral';
  }
}
function applyGray(g) {
  if (g === 'warm') document.documentElement.removeAttribute('data-gray');
  else document.documentElement.setAttribute('data-gray', g);
}
applyGray(readGray());

// 테마색 적용 (설정에서 고른 색, 없으면 기본 파랑 #637BFF)
function readTheme() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return /^#[0-9a-f]{6}$/i.test(v || '') ? v : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}
function applyTheme(hex) {
  const isDefault = hex.toUpperCase() === DEFAULT_THEME.toUpperCase();
  for (const [k, v] of Object.entries(themeVars(hex))) {
    // 기본 테마색은 styles.css에 맞춰 둔 값을 그대로 씀
    if (isDefault) document.documentElement.style.removeProperty(k);
    else document.documentElement.style.setProperty(k, v);
  }
}
function saveTheme(hex) {
  try {
    if (hex.toUpperCase() === DEFAULT_THEME.toUpperCase()) localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, hex);
  } catch { /* 저장 실패는 무시 */ }
}
applyTheme(readTheme());
const state = {
  view: readView(),
  cursor: today(), // 선택된 날짜
  editing: null, // 순서 편집 중인 날짜 'YYYY-MM-DD' (null이면 편집 아님)
};
const isEditing = () => state.editing === ymd(state.cursor) && state.view !== 'week';

function readView() {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return ['month', 'week'].includes(v) ? v : 'month'; // 예전 '일간'은 월간으로
  } catch {
    return 'month';
  }
}

const HANDLE_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 8h14M5 12h14M5 16h14"/></svg>';
const CHECK_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

/* ───────────────── 렌더링 ───────────────── */

function render() {
  const { view, cursor } = state;
  $('#title').textContent = formatYM(cursor);

  $$('.tabbar [data-view]').forEach((b) => {
    const on = b.dataset.view === view;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on);
  });
  const main = $('#main');
  main.innerHTML = view === 'week' ? renderWeek() : renderMonth();
}

const isTodo = (t) => t.kind === 'todo';
const KIND_LABEL = { event: '일정', todo: '할 일' };

// 일정: 보기만 / 할 일: 오른쪽 끝에 완료 체크
// 연속 일정 기간 표시: "11/14 ~ 11/17"
const shortMD = (ds) => { const d = parseYmd(ds); return `${d.getMonth() + 1}/${d.getDate()}`; };
const rangeText = (t) => `${shortMD(t.date)} ~ ${shortMD(t.endDate)}`;

function renderTaskItem(t, editing = false) {
  const todo = isTodo(t);
  const badges = [];
  if (isSpanning(t)) badges.push(`<span class="badge">${rangeText(t)}</span>`);
  if (t.dateUndecided) badges.push('<span class="badge warn">날짜 미정</span>');
  return `
    <li class="task ${todo ? 'todo' : 'event'} ${todo && t.done ? 'done' : ''}" data-id="${t.id}" style="${colorVars(t.color)}">
      <button class="task-body" type="button" data-action="edit">
        <span class="t-head"><span class="t-title">${esc(t.title)}</span>${t.time ? `<span class="badge time">${esc(t.time)}</span>` : ''}${t.seriesId ? '<span class="badge">반복</span>' : ''}</span>
        <span class="t-meta">${badges.join('')}</span>
        ${t.note ? `<span class="t-note">${esc(t.note)}</span>` : ''}
      </button>
      ${editing ? `<span class="handle" aria-label="끌어서 순서 바꾸기">${HANDLE_SVG}</span>` : ''}
      ${todo && !editing ? `<button class="check" type="button" data-action="toggle" aria-label="${t.done ? '완료 취소' : '완료'}">${CHECK_SVG}</button>` : ''}
    </li>`;
}

function renderTaskList(list, editing = false) {
  return `<ul class="tasks ${editing ? 'editing' : ''}">${list.map((t) => renderTaskItem(t, editing)).join('')}</ul>`;
}

// 하루 목록: 일정 / 할 일 두 묶음으로
const PLUS_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';

// 날짜 목록: '일정' / '할 일' 묶음. 각 제목 줄 오른쪽 끝 + 버튼으로 그 날에 추가
function renderSections(list, ds) {
  const events = list.filter((t) => !isTodo(t));
  const todos = list.filter(isTodo);
  const editing = isEditing();
  const label = (kind, text) => `
    <div class="section-label"><span>${text}</span>${editing ? '' : `<button class="sec-add" type="button" data-action="add" data-kind="${kind}" data-for="${ds}" aria-label="${text} 추가">${PLUS_SVG}</button>`}</div>`;
  return `
    ${label('event', '일정')}${events.length ? renderTaskList(events, editing) : ''}
    ${label('todo', '할 일')}${todos.length ? renderTaskList(todos, editing) : ''}`;
}

// 날짜 목록 머리: 날짜 · 완료 개수 · 편집 버튼(2개 이상일 때)
function panelHead(d, list) {
  const editing = isEditing();
  return `
      <div class="panel-head">
        <h2>${formatMD(d)}${holidayName(ymd(d)) ? `<span class="holiday-name">${holidayName(ymd(d))}</span>` : ''}</h2>
        <div class="panel-right">
          ${list.length > 1 ? `<button class="edit-btn ${editing ? 'on' : ''}" type="button" data-action="edit-order">${editing ? '완료' : '편집'}</button>` : ''}
        </div>
      </div>`;
}

// 월 달력 칸(그리드 안쪽)만 그림. cursor = 그 달의 선택 날짜
function monthGridHTML(cursor) {
  const y = cursor.getFullYear();
  const m = cursor.getMonth();
  const first = new Date(y, m, 1);
  const gridStart = startOfWeek(first);
  const rows = Math.ceil((first.getDay() + daysInMonth(y, m)) / 7);
  const gridEnd = addDays(gridStart, rows * 7 - 1);
  const map = store.groupByDate(ymd(gridStart), ymd(gridEnd));
  const todayStr = ymd(today());
  const selStr = ymd(cursor);

  // 주(줄)마다 연속 일정에 줄 번호(lane)를 매김 → 같은 일정은 그 주 안에서 같은 높이
  const MAX_SLOTS = 3;
  const laneOf = []; // 줄별 Map(id → lane)
  let bars = '';
  for (let r = 0; r < rows; r++) {
    const rowStart = ymd(addDays(gridStart, r * 7));
    const rowEnd = ymd(addDays(gridStart, r * 7 + 6));
    const spans = [];
    const seen = new Set();
    for (let c = 0; c < 7; c++) {
      for (const t of map.get(ymd(addDays(gridStart, r * 7 + c))) || []) {
        if (isSpanning(t) && !seen.has(t.id)) { seen.add(t.id); spans.push(t); }
      }
    }
    // 먼저 시작하는 것, 같으면 긴 것부터
    spans.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : lastDay(b) < lastDay(a) ? -1 : 1));
    const used = []; // lane → 마지막으로 차지한 열
    const lanes = new Map();
    for (const t of spans) {
      const c0 = t.date < rowStart ? 0 : parseYmd(t.date).getDay();
      const c1 = lastDay(t) > rowEnd ? 6 : parseYmd(lastDay(t)).getDay();
      let lane = used.findIndex((endCol) => endCol < c0);
      if (lane === -1) { lane = used.length; used.push(c1); } else used[lane] = c1;
      lanes.set(t.id, { lane, c0, c1 });
      if (lane >= MAX_SLOTS) continue; // 3줄 넘으면 +n으로만
      const startsHere = t.date >= rowStart;
      const endsHere = lastDay(t) <= rowEnd;
      bars += `<span class="bar ${startsHere ? 'bar-start' : ''} ${endsHere ? 'bar-end' : ''}" style="grid-row:${r + 1};grid-column:${c0 + 1} / ${c1 + 2};--lane:${lane};${colorVars(t.color)}">${esc(t.title)}</span>`;
    }
    laneOf.push(lanes);
  }

  let cells = '';
  for (let i = 0; i < rows * 7; i++) {
    const d = addDays(gridStart, i);
    const ds = ymd(d);
    const list = map.get(ds) || [];
    const lanes = laneOf[Math.floor(i / 7)];
    const cls = [
      'cell',
      d.getMonth() !== m && 'out',
      d.getDay() === 0 && 'sun',
      holidayName(ds) && 'holiday',
      d.getDay() === 6 && 'sat',
      ds === todayStr && 'today',
      ds === selStr && 'sel',
    ].filter(Boolean).join(' ');
    // 이 날 막대가 차지한 줄만큼 빈자리를 두고, 남은 자리에 하루짜리를 채움
    const spanLanes = list.filter(isSpanning).map((t) => lanes.get(t.id).lane);
    const reserved = Math.min(MAX_SLOTS, spanLanes.length ? Math.max(...spanLanes) + 1 : 0);
    const singles = list.filter((t) => !isSpanning(t));
    const shown = singles.slice(0, MAX_SLOTS - reserved);
    const visibleBars = spanLanes.filter((l) => l < MAX_SLOTS).length;
    const more = list.length - visibleBars - shown.length;
    cells += `
      <button class="${cls}" type="button" data-date="${ds}" style="grid-row:${Math.floor(i / 7) + 1};grid-column:${(i % 7) + 1}" aria-label="${formatMD(d)}, 할 일 ${list.length}개">
        <span class="num">${d.getDate()}</span>
        ${'<span class="lbl lbl-space" aria-hidden="true"></span>'.repeat(reserved)}
        ${shown.map((t) => `<span class="lbl ${isTodo(t) ? 'todo' : ''} ${isTodo(t) && t.done ? 'done' : ''}" style="${colorVars(t.color)}">${esc(t.title)}</span>`).join('')}
        ${more > 0 ? `<span class="more">+${more}</span>` : ''}
      </button>`;
  }

  return cells + bars;
}

function renderMonth() {
  const { cursor } = state;
  const selStr = ymd(cursor);
  const selList = store.byDate(selStr);
  return `
    <section class="month">
      <div class="wk-head">${WEEKDAYS.map((w) => `<span>${w}</span>`).join('')}</div>
      <div class="grid-viewport"><div class="grid">${monthGridHTML(cursor)}</div></div>
    </section>
    <section class="panel">
      ${panelHead(cursor, selList)}
      ${renderSections(selList, selStr)}
    </section>`;
}

function renderWeek() {
  const start = startOfWeek(state.cursor);
  const end = addDays(start, 6);
  const map = store.groupByDate(ymd(start), ymd(end));
  const todayStr = ymd(today());
  let html = '';
  for (let i = 0; i < 7; i++) {
    const d = addDays(start, i);
    const ds = ymd(d);
    const list = map.get(ds) || [];
    const cls = ['wday', d.getDay() === 0 && 'sun', d.getDay() === 6 && 'sat', holidayName(ds) && 'holiday', ds === todayStr && 'today'].filter(Boolean).join(' ');
    html += `
      <section class="${cls}" data-action="add" data-for="${ds}">
        <button class="wday-head" type="button" data-goto-day="${ds}" aria-label="${formatMD(d)} 월간에서 보기">
          <span class="wd">${WEEKDAYS[d.getDay()]}</span>
          <span class="dn">${d.getDate()}</span>
        </button>
        <div class="wday-body">
          ${list.length ? renderTaskList(list) : ''}
        </div>
      </section>`;
  }
  return `<div class="week">${html}</div>`;
}

/* ───────────────── 이동 ───────────────── */

function setView(v) {
  state.view = v;
  try { localStorage.setItem(VIEW_KEY, v); } catch { /* 저장 실패해도 무시 */ }
  render();
  window.scrollTo(0, 0);
}

function step(dir) {
  const { view, cursor } = state;
  if (view === 'month') state.cursor = addMonths(cursor, dir);
  else if (view === 'week') state.cursor = addDays(cursor, 7 * dir);
  else state.cursor = addDays(cursor, dir);
  render();
}

$$('.tabbar [data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
$('#todayBtn').addEventListener('click', () => { state.cursor = today(); render(); });
$('#settingsBtn').addEventListener('click', openSettingsSheet);
$('#shareBtn').addEventListener('click', openShareSheet);
// 스크롤해서 내용이 상단바 밑으로 들어가면 상단바에 옅은 그림자
{
  const bar = $('.topbar');
  const onScroll = () => bar.classList.toggle('scrolled', window.scrollY > 2);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}
// 상단 제목(2026년 11월)을 누르면 연·월 선택 → 그 달로 이동
// (이번 달이면 오늘, 아니면 지금 고른 날짜와 같은 '일'로. 그 달에 없는 날이면 말일)
$('#title').addEventListener('click', () => {
  pickMonth(ymd(state.cursor), (y, m) => {
    const now = today();
    state.cursor = y === now.getFullYear() && m === now.getMonth()
      ? now
      : new Date(y, m, Math.min(state.cursor.getDate(), daysInMonth(y, m)));
    render();
    window.scrollTo(0, 0);
  });
});
$('#addTab').addEventListener('click', openActionSheet);

$('#main').addEventListener('click', (e) => {
  const el = e.target.closest('[data-action], [data-date], [data-goto-day]');
  if (!el) return;
  if (el.dataset.action === 'edit-order') {
    state.editing = isEditing() ? null : ymd(state.cursor);
    render();
    return;
  }
  // 순서 편집 중에는 카드 눌러 수정·체크하지 않음
  if (isEditing() && (el.dataset.action === 'edit' || el.dataset.action === 'toggle')) return;
  if (el.dataset.action === 'toggle') {
    const id = el.closest('[data-id]').dataset.id;
    const t = store.get(id);
    if (t) store.update(id, { done: !t.done });
  } else if (el.dataset.action === 'edit') {
    openTaskSheet(store.get(el.closest('[data-id]').dataset.id));
  } else if (el.dataset.action === 'add') {
    openTaskSheet(null, el.dataset.for, el.dataset.kind || 'event');
  } else if (el.dataset.gotoDay) {
    // 주간에서 날짜를 누르면 월간으로 가서 그 날짜를 선택
    state.cursor = parseYmd(el.dataset.gotoDay);
    setView('month');
    // 달력 마지막 줄이 상단 고정바 바로 아래(윗줄이 18px 살짝 보이게)에 오도록 스크롤
    // → 달력 한 줄 + 그 아래 날짜 목록이 함께 보여서 월간이라는 걸 알 수 있음
    const cells = $$('.grid .cell');
    const panel = $('.panel');
    if (cells.length && panel) {
      const barBottom = $('.topbar').getBoundingClientRect().bottom;
      const lastRowTop = cells[cells.length - 1].getBoundingClientRect().top + window.scrollY;
      const y = Math.max(0, lastRowTop - barBottom - 18);
      // 일정이 적어 페이지가 짧으면 그 위치까지 스크롤할 수 있도록 아래 공간을 늘림
      const maxY = document.documentElement.scrollHeight - window.innerHeight;
      if (y > maxY) panel.style.minHeight = `${panel.offsetHeight + (y - maxY)}px`;
      window.scrollTo(0, y);
    }
  } else if (el.dataset.date) {
    state.cursor = parseYmd(el.dataset.date);
    render();
  }
});

// 스와이프로 이전/다음 기간
// - 월간: 좌우로 넘기기
// - 주간: 위아래로 넘기기. 목록을 읽으며 스크롤하는 것과 겹치지 않게,
//   맨 아래에서 위로 밀면 다음 주 / 맨 위에서 아래로 당기면 지난주
//
// 잘 안 넘어가던 이유와 고친 점
// - 맨 위/맨 아래 판정이 2px로 너무 빡빡했음 (iOS 주소창·튕김으로 몇 px씩 어긋남) → 24px 여유
// - 밀어야 하는 거리 80px, 옆으로 60px만 흔들려도 무시 → 50px, 방향은 비율로 판단
// - 안드로이드 크롬은 화면이 스크롤되기 시작하면 touchend 대신 touchcancel을 보냄 → 둘 다 처리
// - 상단 고정바나 목록 밖 빈 곳에서 시작한 밀기도 인식 (화면 전체에서 받음)
const EDGE = 24; // 맨 위/아래로 볼 여유(px)
const SWIPE = 50; // 넘기기에 필요한 거리(px)
const scrollBottomGap = () => {
  const el = document.scrollingElement || document.documentElement;
  const viewH = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  return el.scrollHeight - (window.scrollY + viewH);
};
let touchStart = null;
let touchLast = null;
const swipeBlocked = (target) => sheetRoot.classList.contains('open')
  || document.querySelector('.picker, .choice')
  || target.closest?.('.handle, .wheel, input, textarea');
document.addEventListener('touchstart', (e) => {
  if (e.touches.length !== 1 || swipeBlocked(e.target)) { touchStart = null; return; }
  const t = e.touches[0];
  touchStart = { x: t.clientX, y: t.clientY, top: window.scrollY <= EDGE, bottom: scrollBottomGap() <= EDGE };
  touchLast = { x: t.clientX, y: t.clientY };
}, { passive: true });
const weekPull = (dy) => {
  const el = $('.week');
  if (!el) return;
  el.style.transition = 'none';
  // 고무줄처럼: 많이 당길수록 덜 따라옴
  const pull = Math.sign(dy) * Math.min(90, Math.abs(dy) * 0.45);
  el.style.transform = `translateY(${pull}px)`;
  el.style.opacity = String(1 - Math.min(0.35, Math.abs(pull) / 260));
};
document.addEventListener('touchmove', (e) => {
  if (!touchStart) return;
  touchLast = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  if (state.view !== 'week' || isEditing()) return;
  const dy = touchLast.y - touchStart.y;
  const dx = touchLast.x - touchStart.x;
  if (Math.abs(dy) < Math.abs(dx)) return;
  if ((dy > 0 && touchStart.top) || (dy < 0 && touchStart.bottom)) weekPull(dy);
}, { passive: true });

// 주 바꾸기 애니메이션: 지금 주는 밀린 방향으로 빠지고, 새 주가 반대쪽에서 들어옴
let weekAnimating = false;
function slideWeek(dir) {
  const old = $('.week');
  if (!old || weekAnimating) { step(dir); return; }
  weekAnimating = true;
  const EASE = 'transform 0.22s cubic-bezier(0.4, 0, 1, 1), opacity 0.22s';
  old.style.transition = EASE;
  old.style.transform = `translateY(${dir > 0 ? -60 : 60}px)`;
  old.style.opacity = '0';
  setTimeout(() => {
    step(dir);
    window.scrollTo(0, 0);
    const fresh = $('.week');
    if (fresh) {
      fresh.style.transition = 'none';
      fresh.style.transform = `translateY(${dir > 0 ? 60 : -60}px)`;
      fresh.style.opacity = '0';
      fresh.getBoundingClientRect(); // 시작 위치 적용
      fresh.style.transition = 'transform 0.32s cubic-bezier(0.22, 0.8, 0.24, 1), opacity 0.32s';
      fresh.style.transform = 'none';
      fresh.style.opacity = '1';
    }
    setTimeout(() => { weekAnimating = false; }, 320);
  }, 200);
}
function weekSpringBack() {
  const el = $('.week');
  if (!el || !el.style.transform) return;
  el.style.transition = 'transform 0.3s cubic-bezier(0.22, 0.8, 0.24, 1), opacity 0.3s';
  el.style.transform = 'none';
  el.style.opacity = '1';
}
const finishSwipe = (e) => {
  if (!touchStart) return;
  const t = e.changedTouches?.[0] || touchLast;
  const end = t ? { x: t.clientX ?? t.x, y: t.clientY ?? t.y } : touchLast;
  const start = touchStart;
  touchStart = null;
  if (!end || isEditing()) { weekSpringBack(); return; } // 편집 중에는 넘기지 않음
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (state.view === 'week') {
    const vertical = Math.abs(dy) >= SWIPE && Math.abs(dy) >= Math.abs(dx) * 1.2;
    if (vertical && dy < 0 && start.bottom) slideWeek(1);
    else if (vertical && dy > 0 && start.top) slideWeek(-1);
    else weekSpringBack();
    return;
  }
};
document.addEventListener('touchend', finishSwipe, { passive: true });
document.addEventListener('touchcancel', finishSwipe, { passive: true });

// 월간: 손가락을 따라 달력이 옆으로 움직이고, 놓으면 다음/이전 달이 밀려 들어옴
// (위쪽 요일 줄과 아래 목록은 그대로, 달력 칸만 움직임)
let mdrag = null; // { x, y, t, dir결정, track, w }
let mAnimating = false;
const MONTH_EASE = 'transform 0.32s cubic-bezier(0.22, 0.8, 0.24, 1)';

function monthDragBegin() {
  const viewport = $('.grid-viewport');
  const grid = $('.grid-viewport > .grid');
  if (!viewport || !grid) return null;
  const w = viewport.clientWidth;
  const prev = addMonths(state.cursor, -1);
  const next = addMonths(state.cursor, 1);
  const track = document.createElement('div');
  track.className = 'mtrack';
  track.style.width = `${w * 3}px`;
  track.innerHTML = `<div class="grid" style="width:${w}px">${monthGridHTML(prev)}</div>`;
  grid.style.width = `${w}px`;
  track.appendChild(grid);
  track.insertAdjacentHTML('beforeend', `<div class="grid" style="width:${w}px">${monthGridHTML(next)}</div>`);
  viewport.appendChild(track);
  track.style.transform = `translateX(${-w}px)`;
  return { track, w };
}

$('#main').addEventListener('touchstart', (e) => {
  if (state.view !== 'month' || mAnimating || e.touches.length !== 1 || swipeBlocked(e.target) || isEditing()) { mdrag = null; return; }
  const t = e.touches[0];
  mdrag = { x: t.clientX, y: t.clientY, t: performance.now(), horiz: null, track: null, w: 0, dx: 0, vx: 0, lastX: t.clientX, lastT: performance.now() };
}, { passive: true });

$('#main').addEventListener('touchmove', (e) => {
  if (!mdrag) return;
  const t = e.touches[0];
  const dx = t.clientX - mdrag.x;
  const dy = t.clientY - mdrag.y;
  if (mdrag.horiz === null) {
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
    mdrag.horiz = Math.abs(dx) > Math.abs(dy);
    if (!mdrag.horiz) { mdrag = null; return; } // 세로면 그냥 스크롤
    const begun = monthDragBegin();
    if (!begun) { mdrag = null; return; }
    Object.assign(mdrag, begun);
  }
  e.preventDefault(); // 옆으로 끄는 동안 화면이 위아래로 흔들리지 않게
  const now = performance.now();
  mdrag.vx = (t.clientX - mdrag.lastX) / Math.max(1, now - mdrag.lastT);
  mdrag.lastX = t.clientX;
  mdrag.lastT = now;
  mdrag.dx = dx;
  mdrag.track.style.transform = `translateX(${-mdrag.w + dx}px)`;
}, { passive: false });

const monthDragEnd = () => {
  const d = mdrag;
  mdrag = null;
  if (!d || !d.track) return;
  // 1/4 이상 끌었거나 빠르게 튕기면 넘김
  const fling = Math.abs(d.vx) > 0.35 && Math.sign(d.vx) === Math.sign(d.dx);
  const dir = Math.abs(d.dx) > d.w / 4 || fling ? (d.dx < 0 ? 1 : -1) : 0;
  mAnimating = true;
  d.track.style.transition = MONTH_EASE;
  d.track.style.transform = `translateX(${-d.w - dir * d.w}px)`;
  if (dir) $('#title').textContent = formatYM(addMonths(state.cursor, dir));
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    mAnimating = false;
    if (dir) state.cursor = addMonths(state.cursor, dir);
    render();
  };
  d.track.addEventListener('transitionend', finish, { once: true });
  setTimeout(finish, 450); // transitionend가 안 올 때 대비
};
$('#main').addEventListener('touchend', monthDragEnd, { passive: true });
$('#main').addEventListener('touchcancel', monthDragEnd, { passive: true });

// 순서 편집: 손잡이(≡)를 잡고 위아래로 끌기 — 같은 묶음(일정/할 일) 안에서만
$('#main').addEventListener('pointerdown', (e) => {
  const handle = e.target.closest('.handle');
  if (!handle) return;
  e.preventDefault();
  const li = handle.closest('.task');
  const ul = li.parentElement;
  const grab = e.clientY - li.getBoundingClientRect().top; // 카드 안에서 잡은 위치
  let offset = 0;
  li.classList.add('dragging');
  handle.setPointerCapture(e.pointerId);

  const move = (ev) => {
    const want = ev.clientY - grab; // 카드 윗변이 있어야 할 위치
    const center = want + li.offsetHeight / 2;
    const prev = li.previousElementSibling;
    const next = li.nextElementSibling;
    if (prev) {
      const r = prev.getBoundingClientRect();
      if (center < r.top + r.height / 2) ul.insertBefore(li, prev);
    }
    if (next) {
      const r = next.getBoundingClientRect();
      if (center > r.top + r.height / 2) ul.insertBefore(next, li);
    }
    const natural = li.getBoundingClientRect().top - offset; // 끌기 전 원래 자리
    offset = want - natural;
    li.style.transform = `translateY(${offset}px)`;
  };
  const end = () => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', end);
    handle.removeEventListener('pointercancel', end);
    li.classList.remove('dragging');
    li.style.transform = '';
    store.reorder($$('.task', ul).map((x) => x.dataset.id));
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
});

store.subscribe(render);

/* ───────────────── 공통: 시트·토스트 ───────────────── */

const sheetRoot = $('#sheetRoot');

function openSheet(title, bodyHTML, onMount) {
  sheetRoot.innerHTML = `
    <div class="backdrop" data-close></div>
    <div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="sheet-grip"></div>
      <div class="sheet-head">
        <span></span>
        <h3>${esc(title)}</h3>
        <button class="link-btn" type="button" data-close>닫기</button>
      </div>
      <div class="sheet-body">${bodyHTML}</div>
    </div>`;
  document.body.classList.add('no-scroll');
  requestAnimationFrame(() => sheetRoot.classList.add('open'));
  const sheet = $('.sheet', sheetRoot);
  $$('[data-close]', sheetRoot).forEach((el) => el.addEventListener('click', closeSheet));
  onMount?.(sheet);
}

function closeSheet() {
  sheetRoot.classList.remove('open');
  document.body.classList.remove('no-scroll');
  setTimeout(() => { if (!sheetRoot.classList.contains('open')) sheetRoot.innerHTML = ''; }, 260);
}

// 선택지 팝업: choose('제목', [{ value, label, danger }]) → 고른 value, 취소하면 null
function choose(title, options) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'choice';
    wrap.innerHTML = `
      <div class="choice-backdrop" data-v=""></div>
      <div class="choice-box" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="choice-group">
          <p class="choice-title">${esc(title)}</p>
          ${options.map((o, i) => `<button type="button" class="choice-btn ${o.danger ? 'danger' : ''}" data-i="${i}">${esc(o.label)}</button>`).join('')}
        </div>
        <button type="button" class="choice-btn choice-cancel" data-v="">취소</button>
      </div>`;
    document.body.appendChild(wrap);
    requestAnimationFrame(() => wrap.classList.add('open'));
    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i], [data-v]');
      if (!b) return;
      wrap.classList.remove('open');
      setTimeout(() => wrap.remove(), 220);
      resolve(b.dataset.i !== undefined ? options[Number(b.dataset.i)].value : null);
    });
  });
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

function paletteHTML(selected) {
  return `<div class="palette" role="radiogroup" aria-label="색상">
    ${COLORS.map((c) => `<button type="button" class="swatch ${c === selected ? 'on' : ''}" data-color="${c}" style="${colorVars(c)}" role="radio" aria-checked="${c === selected}" aria-label="색상 ${c}">${CHECK_SVG}</button>`).join('')}
  </div>`;
}

function bindPalette(root, onChange) {
  $$('.palette', root).forEach((pal) => {
    pal.addEventListener('click', (e) => {
      const sw = e.target.closest('.swatch');
      if (!sw) return;
      $$('.swatch', pal).forEach((s) => {
        const on = s === sw;
        s.classList.toggle('on', on);
        s.setAttribute('aria-checked', on);
      });
      onChange?.(sw.dataset.color);
    });
  });
}

const pickedColor = (root) => $('.swatch.on', root)?.dataset.color || DEFAULT_COLOR;

function timeToggleHTML(time) {
  return `
    <div class="row"><span>시간 설정</span><input type="checkbox" class="switch" data-time-on ${time ? 'checked' : ''} aria-label="시간 설정"></div>
    <div class="row" data-time-row ${time ? '' : 'hidden'}><span>시간</span><input type="time" data-time value="${time || '09:00'}"></div>`;
}

function bindTimeToggle(root, onChange) {
  const sw = $('[data-time-on]', root);
  const row = $('[data-time-row]', root);
  sw.addEventListener('change', () => { row.hidden = !sw.checked; onChange?.(); });
}

const pickedTime = (root) => ($('[data-time-on]', root).checked ? $('[data-time]', root).value || null : null);

// 종료일 (일정만): 기본은 시작일과 같음 → 하루짜리. 뒤로 바꾸면 연속 일정
function spanEndHTML(t) {
  return `<div class="row" data-span-row ${t.kind === 'todo' ? 'hidden' : ''}><span>종료일</span><input type="date" data-span-end value="${t.endDate || t.date}"></div>`;
}

/* ───────────────── + 버튼: 무엇을 추가할지 ───────────────── */

function openActionSheet() {
  openSheet('추가하기', `
    <div class="action-list">
      <button type="button" data-act="photo">
        <span class="action-icon"><svg width="24" height="24" viewBox="0 0 30 30" fill="currentColor" aria-hidden="true"><path d="M 4 5 C 2.895 5 2 5.895 2 7 L 2 23 C 2 24.105 2.895 25 4 25 L 26 25 C 27.105 25 28 24.105 28 23 L 28 7 C 28 5.895 27.105 5 26 5 L 4 5 z M 23 8 C 24.105 8 25 8.895 25 10 C 25 11.105 24.105 12 23 12 C 21.895 12 21 11.105 21 10 C 21 8.895 21.895 8 23 8 z M 9 12.001953 C 9.61925 12.001953 10.238437 12.238437 10.710938 12.710938 L 13.972656 15.972656 L 15 17 L 16.15625 18.15625 C 16.57825 18.57825 17.259641 18.574344 17.681641 18.152344 C 18.104641 17.730344 18.104641 17.044094 17.681641 16.621094 L 16.529297 15.470703 L 17.289062 14.710938 C 18.234063 13.765937 19.765937 13.765937 20.710938 14.710938 L 25 19 L 25 22 L 5 22 L 5 15 L 7.2890625 12.710938 C 7.7615625 12.238437 8.38075 12.001953 9 12.001953 z"/></svg></span>
        <span class="action-text"><strong>사진으로 가져오기</strong></span>
      </button>
      <button type="button" data-act="text">
        <span class="action-icon"><svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21,2H3A1,1,0,0,0,2,3V21a1,1,0,0,0,1,1H21a1,1,0,0,0,1-1V3A1,1,0,0,0,21,2ZM18,8a1,1,0,0,1-2,0H13v8h1a1,1,0,0,1,0,2H10a1,1,0,0,1,0-2h1V8H8A1,1,0,0,1,6,8V7A1,1,0,0,1,7,6H17a1,1,0,0,1,1,1V8Z"/></svg></span>
        <span class="action-text"><strong>텍스트로 추가하기</strong></span>
      </button>
      <button type="button" data-act="event">
        <span class="action-icon"><svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M 7 1 C 6.448 1 6 1.448 6 2 L 6 3 L 5 3 C 3.9 3 3 3.9 3 5 L 3 19 C 3 20.1 3.9 21 5 21 L 19 21 C 20.1 21 21 20.1 21 19 L 21 5 C 21 3.9 20.1 3 19 3 L 18 3 L 18 2 C 18 1.448 17.552 1 17 1 C 16.448 1 16 1.448 16 2 L 16 3 L 8 3 L 8 2 C 8 1.448 7.552 1 7 1 z M 5 8 L 19 8 L 19 19 L 5 19 L 5 8 z M 14 13 C 13.448 13 13 13.448 13 14 L 13 16 C 13 16.552 13.448 17 14 17 L 16 17 C 16.552 17 17 16.552 17 16 L 17 14 C 17 13.448 16.552 13 16 13 L 14 13 z"/></svg></span>
        <span class="action-text"><strong>일정·할 일 추가</strong></span>
      </button>
      <button type="button" data-act="bulk">
        <span class="action-icon"><svg width="24" height="24" viewBox="0 0 72 72" fill="currentColor" aria-hidden="true"><path d="M55 36c1.657 0 3 1.343 3 3v6c0 4.411-3.589 8-8 8H28v4.154c0 1.474-1.654 2.343-2.867 1.506L14.75 51.506c-1.055-.727-1.055-2.286 0-3.013l10.382-7.154C26.346 40.504 28 41.372 28 42.846V47h22c1.103 0 2-.897 2-2v-6C52 37.343 53.343 36 55 36zM57.25 20.494c1.055.727 1.055 2.286 0 3.013L46.867 30.66C45.654 31.496 44 30.628 44 29.154V25H22c-1.103 0-2 .897-2 2v6c0 1.657-1.343 3-3 3s-3-1.343-3-3v-6c0-4.411 3.589-8 8-8h22v-4.154c0-1.474 1.654-2.343 2.867-1.506L57.25 20.494z"/></svg></span>
        <span class="action-text"><strong>반복 일정 등록하기</strong></span>
      </button>
    </div>`, (sheet) => {
    sheet.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      // 일정·할 일 추가: 일정 탭으로 열림 (시트 안에서 할 일로 바꿀 수 있음)
      if (b.dataset.act === 'event') openTaskSheet(null, ymd(state.cursor), 'event');
      if (b.dataset.act === 'bulk') openBulkSheet();
      if (b.dataset.act === 'photo') openImportSheet('photo');
      if (b.dataset.act === 'text') openImportSheet('text');
    });
  });
}

/* ───────────────── 할 일 추가/수정 ───────────────── */

function kindSegHTML(kind) {
  return `<div class="kind-seg" role="radiogroup" aria-label="종류">
    ${['event', 'todo'].map((k) => `<button type="button" data-kind="${k}" class="${k === kind ? 'on' : ''}" role="radio" aria-checked="${k === kind}">${KIND_LABEL[k]}</button>`).join('')}
  </div>`;
}

function bindKindSeg(root, onChange) {
  const seg = $('.kind-seg', root);
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-kind]');
    if (!b) return;
    $$('[data-kind]', seg).forEach((x) => {
      x.classList.toggle('on', x === b);
      x.setAttribute('aria-checked', x === b);
    });
    onChange?.(b.dataset.kind);
  });
}

const pickedKind = (root) => $('.kind-seg .on', root)?.dataset.kind || 'event';

const PLACEHOLDER = { event: '일정 이름을 입력하세요', todo: '할 일을 입력하세요' };

function openTaskSheet(task, dateStr, kind = 'event') {
  const editing = !!task;
  const t = task || { kind, title: '', date: dateStr || ymd(state.cursor), color: DEFAULT_COLOR, time: null, note: '' };
  const seriesCount = editing && t.seriesId ? store.countSeries(t.seriesId, t.date) : 0;
  const sheetTitle = (k) => `${KIND_LABEL[k]} ${editing ? '수정' : '추가'}`;

  openSheet(sheetTitle(t.kind), `
    <form id="taskForm" autocomplete="off">
      ${kindSegHTML(t.kind)}
      <input class="field big" name="title" placeholder="${PLACEHOLDER[t.kind]}" value="${esc(t.title)}" required>
      <div class="row" style="margin-top:6px"><span data-date-label>${t.kind === 'todo' ? '날짜' : '시작일'}</span><input type="date" name="date" value="${t.date}" required></div>
      ${spanEndHTML(t)}
      ${timeToggleHTML(t.time)}
      <p class="field-label">색상</p>
      ${paletteHTML(t.color)}
      <p class="field-label">메모</p>
      <textarea class="field" name="note" rows="3" placeholder="메모 (선택)">${esc(t.note || '')}</textarea>
      <button class="btn primary" type="submit">${editing ? '저장' : '추가'}</button>
      ${editing ? '<button class="btn danger" type="button" data-act="delete">삭제</button>' : ''}
    </form>`, (sheet) => {
    const form = $('#taskForm', sheet);
    bindPalette(sheet);
    bindTimeToggle(sheet);
    const spanEnd = $('[data-span-end]', sheet);
    spanEnd.min = form.date.value; // 종료일 선택 화면에서 시작일 앞 날짜는 못 고르게
    // 시작일을 바꾸면: 하루짜리였거나 종료일이 시작일보다 앞이 되면 종료일도 같이 옮김
    let prevStart = form.date.value;
    form.date.addEventListener('change', () => {
      if (!spanEnd.value || spanEnd.value === prevStart || spanEnd.value < form.date.value) spanEnd.value = form.date.value;
      spanEnd.min = form.date.value;
      prevStart = form.date.value;
    });
    bindKindSeg(sheet, (k) => {
      $('.sheet-head h3', sheet).textContent = sheetTitle(k);
      form.title.placeholder = PLACEHOLDER[k];
      $('[data-span-row]', sheet).hidden = k === 'todo';
      $('[data-date-label]', sheet).textContent = k === 'todo' ? '날짜' : '시작일';
    });
    if (!editing) setTimeout(() => form.title.focus(), 280);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = {
        kind: pickedKind(sheet),
        title: form.title.value.trim(),
        date: form.date.value,
        color: pickedColor(sheet),
        time: pickedTime(sheet),
        note: form.note.value.trim(),
        endDate: null,
      };
      if (!data.title || !data.date) return;
      if (data.kind === 'event' && spanEnd.value) {
        if (spanEnd.value < data.date) {
          toast('종료일이 시작일보다 앞이에요');
          return;
        }
        if (spanEnd.value > data.date) data.endDate = spanEnd.value; // 같으면 하루짜리
      }
      // 반복 일정이면 이 일정만 / 이후 모든 일정 중 고르기
      let allSeries = false;
      if (seriesCount > 1) {
        const pick = await choose('반복 일정 저장', [
          { value: 'one', label: '이 일정만 저장' },
          { value: 'all', label: `이후 모든 일정 저장 (${seriesCount}개)` },
        ]);
        if (!pick) return;
        allSeries = pick === 'all';
      }
      if (editing && allSeries) {
        // 제목·색·시간·메모·종류는 이후 반복 일정 모두에, 날짜는 이 일정에만
        store.updateSeries(t.seriesId, t.date, data);
        if (data.date !== t.date || data.endDate !== (t.endDate || null)) {
          store.update(t.id, { date: data.date, endDate: data.endDate, dateUndecided: false });
        }
        toast(`반복 일정 ${seriesCount}개를 저장했어요`);
      } else if (editing) {
        if (data.date !== t.date) data.dateUndecided = false;
        store.update(t.id, data);
        toast('저장했어요');
      } else {
        store.add(data);
        state.cursor = parseYmd(data.date);
        toast('추가했어요');
      }
      closeSheet();
      render();
    });

    $('[data-act="delete"]', sheet)?.addEventListener('click', async () => {
      if (seriesCount > 1) {
        const pick = await choose('반복 일정 삭제', [
          { value: 'one', label: '이 일정만 삭제', danger: true },
          { value: 'all', label: `이후 모든 일정 삭제 (${seriesCount}개)`, danger: true },
        ]);
        if (!pick) return;
        if (pick === 'all') {
          store.removeSeries(t.seriesId, t.date);
          closeSheet();
          toast(`${seriesCount}개 삭제했어요`);
          return;
        }
      }
      store.remove(t.id);
      closeSheet();
      toast('삭제했어요');
    });
  });
}

/* ───────────────── 반복 일정 등록하기 ───────────────── */

const BULK_PLACEHOLDERS = ['예: 미술학원', '예: 디자인 외주', '예: 운동'];
const BULK_COLORS = ['#5B9CF2', '#7CC46A', '#F2668B', '#B57BE0', '#FF8A5B'];

function bulkRowHTML(i) {
  return `
    <div class="card" data-bulk-row>
      <div class="card-top">
        <input class="field" data-title placeholder="${BULK_PLACEHOLDERS[i % BULK_PLACEHOLDERS.length]}">
        <button class="icon-btn" type="button" data-remove-row aria-label="이 일정 빼기">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </div>
      <div class="wd-chips">
        ${WEEKDAYS.map((w, d) => `<button type="button" class="wd-chip ${d === 0 ? 'sun' : d === 6 ? 'sat' : ''}" data-wd="${d}" aria-pressed="false">${w}</button>`).join('')}
      </div>
      ${timeToggleHTML(null)}
      ${paletteHTML(BULK_COLORS[i % BULK_COLORS.length])}
    </div>`;
}

function openBulkSheet() {
  const start = ymd(today());
  const end = ymd(addDays(addYears(parseYmd(start), 1), -1));

  openSheet('반복 일정 등록하기', `
    <p class="help">요일을 고르면 기간 동안의 날짜에 한꺼번에 등록돼요. 나중에 일정 하나를 눌러 <b>이후 반복 일정 모두 삭제</b>도 할 수 있어요.</p>
    ${kindSegHTML('event')}
    <div class="row"><span>시작일</span><input type="date" id="bStart" value="${start}"></div>
    <div class="row"><span>종료일</span><input type="date" id="bEnd" value="${end}"></div>
    <div class="quick">
      <button type="button" data-months="3">3개월</button>
      <button type="button" data-months="6">6개월</button>
      <button type="button" data-months="12" class="on">1년</button>
    </div>
    <div id="bRows">${bulkRowHTML(0)}${bulkRowHTML(1)}</div>
    <button class="btn ghost" type="button" id="bAddRow">+ 일정 하나 더</button>
    <p class="summary" id="bSummary"></p>
    <button class="btn primary" type="button" id="bSave" disabled>등록하기</button>`, (sheet) => {
    const rowsEl = $('#bRows', sheet);
    const startEl = $('#bStart', sheet);
    const endEl = $('#bEnd', sheet);
    endEl.min = startEl.value; // 종료일은 시작일 이후만
    startEl.addEventListener('change', () => { endEl.min = startEl.value; });
    let rowCount = 2;
    bindKindSeg(sheet);

    const readRows = () => $$('[data-bulk-row]', sheet).map((row) => ({
      row,
      title: $('[data-title]', row).value.trim(),
      weekdays: $$('.wd-chip.on', row).map((c) => Number(c.dataset.wd)),
      color: pickedColor(row),
      time: pickedTime(row),
    }));

    const update = () => {
      const s = startEl.value;
      const e = endEl.value;
      const rows = readRows().filter((r) => r.title && r.weekdays.length);
      const total = rows.reduce((n, r) => n + countWeekly(r.weekdays, s, e), 0);
      const bad = !s || !e || e < s;
      $('#bSummary', sheet).innerHTML = bad
        ? '종료일이 시작일보다 빨라요'
        : rows.length
          ? rows.map((r) => `${esc(r.title)} ${r.weekdays.map((d) => WEEKDAYS[d]).join('·')}`).join(', ') + ` → 총 <b>${total}개</b>`
          : '이름을 쓰고 요일을 골라 주세요';
      $('#bSave', sheet).disabled = bad || total === 0;
      $('#bSave', sheet).textContent = total ? `${total}개 등록하기` : '등록하기';
    };

    const bindRow = (row) => {
      bindPalette(row);
      bindTimeToggle(row, update);
      $('[data-title]', row).addEventListener('input', update);
      $('.wd-chips', row).addEventListener('click', (e) => {
        const chip = e.target.closest('.wd-chip');
        if (!chip) return;
        chip.classList.toggle('on');
        chip.setAttribute('aria-pressed', chip.classList.contains('on'));
        update();
      });
      $('[data-remove-row]', row).addEventListener('click', () => { row.remove(); update(); });
    };
    $$('[data-bulk-row]', sheet).forEach(bindRow);

    $('#bAddRow', sheet).addEventListener('click', () => {
      rowsEl.insertAdjacentHTML('beforeend', bulkRowHTML(rowCount++));
      bindRow(rowsEl.lastElementChild);
      update();
    });

    $('.quick', sheet).addEventListener('click', (e) => {
      const b = e.target.closest('[data-months]');
      if (!b || !startEl.value) return;
      $$('.quick button', sheet).forEach((x) => x.classList.toggle('on', x === b));
      endEl.value = ymd(addDays(addMonths(parseYmd(startEl.value), Number(b.dataset.months)), -1));
      update();
    });
    [startEl, endEl].forEach((el) => el.addEventListener('change', () => {
      $$('.quick button', sheet).forEach((x) => x.classList.remove('on'));
      update();
    }));

    $('#bSave', sheet).addEventListener('click', () => {
      const s = startEl.value;
      const e = endEl.value;
      const kind = pickedKind(sheet);
      const items = readRows()
        .filter((r) => r.title && r.weekdays.length)
        .flatMap((r) => expandWeekly({ kind, title: r.title, weekdays: r.weekdays, start: s, end: e, color: r.color, time: r.time }));
      if (!items.length) return;
      store.add(items);
      closeSheet();
      toast(`${items.length}개 등록했어요`);
    });

    update();
  });
}

/* ───────────────── 사진으로 가져오기 / 텍스트로 추가하기 ───────────────── */

const IMPORT_EXAMPLE = `11월
• 14일 (토) 14:00 치과 예약
• 19일 (목) 친구 생일
• 25일 (수) 팀 회의
12월
• 3일 (목) 월세 내는 날`;

// mode: 'photo' 사진으로 가져오기 / 'text' 텍스트로 추가하기 (미리보기·저장은 같이 씀)
function openImportSheet(mode = 'photo') {
  const photo = mode === 'photo';
  openSheet(photo ? '사진으로 가져오기' : '텍스트로 추가하기', photo ? `
    <p class="help">스케줄이 포함된 사진을 넣으면 날짜별로 일정을 정리해줘요. ${canReadPhotos() ? '' : '<b>설정에서 초대 코드를 먼저 넣어 주세요.</b>'}</p>
    <button class="btn primary" type="button" id="imPhoto">사진 고르기</button>
    <input type="file" id="imFile" accept="image/*" hidden>
    <div id="imResult"></div>` : `
    <p class="help">예시처럼 텍스트를 넣으면 일정을 정리해줘요.</p>
    <textarea class="field" id="imText" rows="8" placeholder="${esc(IMPORT_EXAMPLE)}"></textarea>
    <button class="btn primary" type="button" id="imParse">정리하기</button>
    <div id="imResult"></div>`, (sheet) => {
    const textEl = $('#imText', sheet);
    const fileEl = $('#imFile', sheet);
    const resultEl = $('#imResult', sheet);
    let items = [];
    let lastFile = null;
    let busy = false;

    const refreshSaveBtn = () => {
      const n = $$('.pv input[type="checkbox"]:checked', resultEl).length;
      const btn = $('#imSave', resultEl);
      if (!btn) return;
      btn.disabled = n === 0;
      btn.textContent = n ? `${n}개 저장` : '선택한 항목이 없어요';
    };

    resultEl.addEventListener('change', (e) => {
      if (e.target.matches('.pv input[type="checkbox"]')) {
        e.target.closest('.pv').classList.toggle('off', !e.target.checked);
        refreshSaveBtn();
      }
    });

    const showMessage = (html) => {
      resultEl.innerHTML = html;
      resultEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    // 찾은 항목 미리보기 (fromPhoto면 'Opus로 다시 읽기' 버튼도)
    const showPreview = (fromPhoto, usedStrong) => {
      const warnCount = items.filter((it) => it.reasons.length).length;
      resultEl.innerHTML = `
        <p class="field-label">색상 (전체)</p>
        ${paletteHTML(DEFAULT_COLOR)}
        <p class="field-label">${items.length}개를 찾았어요${warnCount ? ` · 확인 필요 ${warnCount}개` : ''}</p>
        <ul class="preview">
          ${items.map((it, i) => `
            <li class="pv ${it.reasons.length ? 'warn' : ''}" data-i="${i}">
              <input type="checkbox" checked aria-label="저장할 항목">
              <div class="pv-main">
                <div class="pv-when">
                  <input type="date" value="${it.date}" data-pv-date>
                  ${it.time ? `<input type="time" value="${it.time}" data-pv-time>` : ''}
                  ${it.kind === 'todo' ? '<span class="badge">할 일</span>' : ''}
                  ${it.endDate ? `<span class="badge">~ ${shortMD(it.endDate)}</span>` : ''}
                </div>
                <input class="field" value="${esc(it.title)}" data-pv-title>
                ${it.reasons.map((r) => `<p class="warn-text">⚠︎ ${esc(r)}</p>`).join('')}
              </div>
            </li>`).join('')}
        </ul>
        <button class="btn primary" type="button" id="imSave"></button>
        ${fromPhoto && !usedStrong ? '<button class="btn soft" type="button" id="imRetry">결과가 이상하면: 더 정확한 모델(Opus)로 다시 읽기</button>' : ''}`;
      bindPalette(resultEl);
      refreshSaveBtn();
      resultEl.querySelector('.field-label').scrollIntoView({ behavior: 'smooth', block: 'start' });
      $('#imRetry', resultEl)?.addEventListener('click', () => readPhoto(lastFile, true));

      $('#imSave', resultEl).addEventListener('click', () => {
        const color = pickedColor(resultEl);
        const toSave = $$('.pv', resultEl)
          .filter((li) => $('input[type="checkbox"]', li).checked)
          .map((li) => {
            const it = items[Number(li.dataset.i)];
            const date = $('[data-pv-date]', li).value;
            const timeEl = $('[data-pv-time]', li);
            return {
              kind: it.kind === 'todo' ? 'todo' : 'event', // [할일] 표시가 있던 항목만 할 일
              title: $('[data-pv-title]', li).value.trim(),
              date,
              time: timeEl && timeEl.value ? timeEl.value : null,
              color,
              dateUndecided: it.dateUndecided && date === it.date,
              endDate: it.endDate && it.endDate > date ? it.endDate : null,
            };
          })
          .filter((t) => t.title && t.date);
        if (!toSave.length) return;
        store.add(toSave);
        state.cursor = parseYmd(toSave[0].date);
        closeSheet();
        render();
        toast(`${toSave.length}개 저장했어요`);
      });
    };

    const readPhoto = async (file, strong = false) => {
      if (!file || busy) return;
      busy = true;
      lastFile = file;
      showMessage(`<div class="im-loading"><span class="spinner"></span>${strong ? 'Opus로 다시 읽는 중… (조금 더 걸려요)' : '사진을 읽는 중…'}</div>`);
      try {
        items = await readScheduleImage(file, { strong });
        if (!items.length) {
          showMessage(`<p class="empty">사진에서 일정을 찾지 못했어요.</p>${strong ? '' : '<button class="btn soft" type="button" id="imRetry">더 정확한 모델(Opus)로 다시 읽기</button>'}`);
          $('#imRetry', resultEl)?.addEventListener('click', () => readPhoto(lastFile, true));
        } else {
          showPreview(true, strong);
        }
      } catch (err) {
        showMessage(`<p class="empty im-error">${esc(err.message)}</p>`);
      } finally {
        busy = false;
      }
    };

    $('#imPhoto', sheet)?.addEventListener('click', () => {
      if (!canReadPhotos()) {
        toast('설정에서 초대 코드를 먼저 넣어 주세요');
        return;
      }
      fileEl.click();
    });
    fileEl?.addEventListener('change', () => {
      const f = fileEl.files[0];
      fileEl.value = '';
      readPhoto(f);
    });

    $('#imParse', sheet)?.addEventListener('click', () => {
      items = parseScheduleText(textEl.value).map((it) => ({ time: null, ...it }));
      if (!items.length) {
        showMessage('<p class="empty">날짜를 찾지 못했어요. "11월", "14일 (토) 제목" 같은 형식인지 확인해 주세요.</p>');
        return;
      }
      showPreview(false);
    });
  });
}

/* ───────────────── 이번 달 일정 공유 (텍스트) ───────────────── */

// 받은 사람이 '텍스트로 추가하기'에 그대로 붙여넣을 수 있는 형식
const TODO_TAG = '[할일]';

// 공유 범위: 월간이면 이번 달, 주간이면 이번 주
function shareRange() {
  const c = state.cursor;
  if (state.view === 'week') {
    const start = startOfWeek(c);
    const end = addDays(start, 6);
    const endLabel = start.getMonth() === end.getMonth() ? `${end.getDate()}일` : `${end.getMonth() + 1}월 ${end.getDate()}일`;
    const label = `${start.getMonth() + 1}월 ${start.getDate()}일 ~ ${endLabel}`;
    return { week: true, start, end, label, title: `${label} 일정 공유`, header: `📅 ${label} 주간 일정`, unit: '이번 주' };
  }
  const y = c.getFullYear();
  const m = c.getMonth();
  return {
    week: false,
    start: new Date(y, m, 1),
    end: new Date(y, m, daysInMonth(y, m)),
    title: `${formatYM(c)} 일정 공유`,
    header: `📅 ${y}년 ${m + 1}월 일정`,
    unit: '이번 달',
  };
}

// 받은 사람이 '텍스트로 추가하기'에 그대로 붙여넣을 수 있는 형식
// - 월간: "• 14일 (토) ..." (머리글의 연·월을 따름)
// - 주간: 달이 바뀔 수 있어서 "• 11월 14일 (토) ..."처럼 월까지 적음
function shareText(range, { withSeries = true, withTodos = false } = {}) {
  const map = store.groupByDate(ymd(range.start), ymd(range.end));
  const dated = [];
  const undecided = new Map(); // 월 → 줄들
  let events = 0;
  let todos = 0;
  const seen = new Set();
  const rangeMonth = range.start.getMonth();
  const dayLabel = (dd, withMonth) => `${withMonth ? `${dd.getMonth() + 1}월 ` : ''}${dd.getDate()}일 (${WEEKDAYS[dd.getDay()]})`;
  for (const [ds, list] of [...map.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const d = parseYmd(ds);
    for (const t of list) {
      if ((isTodo(t) && !withTodos) || (!withSeries && t.seriesId)) continue;
      if (seen.has(t.id)) continue; // 연속 일정은 한 번만
      seen.add(t.id);
      if (isSpanning(t)) {
        events += 1;
        const s0 = parseYmd(t.date);
        const s1 = parseYmd(t.endDate);
        const startWithMonth = range.week || s0.getMonth() !== rangeMonth || s0.getFullYear() !== range.start.getFullYear();
        const endWithMonth = range.week || s1.getMonth() !== s0.getMonth();
        dated.push({ key: t.date, line: `• ${dayLabel(s0, startWithMonth)} ~ ${dayLabel(s1, endWithMonth)}${t.time ? ` ${t.time}` : ''} ${t.title}` });
        continue;
      }
      if (isTodo(t)) todos += 1;
      else events += 1;
      const tag = isTodo(t) ? ` ${TODO_TAG}` : '';
      if (t.dateUndecided) {
        const mo = d.getMonth() + 1;
        if (!undecided.has(mo)) undecided.set(mo, []);
        undecided.get(mo).push(`• 날짜 미정 ·${tag} ${t.title}`);
        continue;
      }
      dated.push({ key: ds, line: `• ${dayLabel(d, range.week)}${tag}${t.time ? ` ${t.time}` : ''} ${t.title}` });
    }
  }
  // 이전 달에 시작한 연속 일정은 맨 앞으로 (시작일 순)
  const lines = dated.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).map((x) => x.line);
  for (const [mo, list] of undecided) {
    if (range.week) lines.push(`${mo}월`); // 주간: 날짜 미정 항목이 몇 월인지 알 수 있게
    lines.push(...list);
  }
  return { events, todos, text: lines.length ? `${range.header}\n${lines.join('\n')}` : '' };
}

function openShareSheet() {
  const range = shareRange();
  const all = [...store.groupByDate(ymd(range.start), ymd(range.end)).values()].flat();
  const hasSeries = all.some((t) => t.seriesId);
  const hasTodos = all.some(isTodo);
  openSheet(range.title, `
    <p class="help">${range.unit} 일정을 글로 만들어 보내요. 받은 사람도 이 앱을 쓰면 글을 복사해서 <b>텍스트로 추가하기</b>에 붙여넣으면 자기 달력에 넣을 수 있어요.</p>
    ${hasSeries ? `
    <label class="row share-opt">
      <span>반복 일정 포함</span>
      <input class="switch" type="checkbox" id="shareSeries" checked>
    </label>` : ''}
    ${hasTodos ? `
    <label class="row share-opt">
      <span>할 일 포함 <small class="share-hint">${TODO_TAG} 표시</small></span>
      <input class="switch" type="checkbox" id="shareTodos">
    </label>` : ''}
    <p class="field-label" id="shareCount"></p>
    <pre class="share-preview" id="sharePreview"></pre>
    <button class="btn primary" type="button" id="shareGo">공유하기</button>
    <button class="btn soft" type="button" id="shareCopy">복사하기</button>`, (sheet) => {
    const seriesEl = $('#shareSeries', sheet);
    const todosEl = $('#shareTodos', sheet);
    let current = '';
    const update = () => {
      const { events, todos, text } = shareText(range, {
        withSeries: seriesEl ? seriesEl.checked : true,
        withTodos: todosEl ? todosEl.checked : false,
      });
      const count = events + todos;
      current = text;
      $('#shareCount', sheet).textContent = [events && `일정 ${events}개`, todos && `할 일 ${todos}개`].filter(Boolean).join(' · ');
      $('#sharePreview', sheet).textContent = count ? text : `${range.unit}에 공유할 일정이 없어요.`;
      $('#shareGo', sheet).disabled = !count;
      $('#shareCopy', sheet).disabled = !count;
    };
    seriesEl?.addEventListener('change', update);
    todosEl?.addEventListener('change', update);
    update();

    const copy = async () => {
      try {
        await navigator.clipboard.writeText(current);
        toast('복사했어요');
      } catch {
        toast('복사하지 못했어요');
      }
    };
    $('#shareCopy', sheet).addEventListener('click', copy);
    $('#shareGo', sheet).addEventListener('click', async () => {
      if (!navigator.share) {
        copy();
        return;
      }
      try {
        await navigator.share({ text: current });
      } catch (err) {
        if (err && err.name !== 'AbortError') copy();
      }
    });
  });
}

/* ───────────────── 설정: 백업 ───────────────── */

function openSettingsSheet() {
  const hasKey = !!getApiKey();
  const invite = getInvite();
  openSheet('설정', `
    ${PROXY_URL ? `
    <p class="field-label">사진 읽기 (초대 코드)</p>
    <p class="help">앱을 알려준 사람에게 받은 초대 코드를 넣으면 사진으로 일정을 가져올 수 있어요. ${invite ? '<b>초대 코드가 저장돼 있어요.</b>' : ''}</p>
    <input class="field" id="inviteInput" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="초대 코드" value="${esc(invite)}">
    <button class="btn primary" type="button" id="inviteSave">초대 코드 저장</button>
    <details class="key-more" ${hasKey ? 'open' : ''}>
      <summary>내 Claude API 키로 쓰기</summary>` : ''}
    <p class="field-label">사진 읽기 (Claude API 키)</p>
    <p class="help">키는 이 기기에만 저장되고 백업 파일에는 들어가지 않아요. ${hasKey ? '<b>저장된 키가 있어요.</b>' : ''}</p>
    <input class="field" id="apiKeyInput" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${hasKey ? '새 키로 바꾸려면 붙여넣기' : 'sk-ant-로 시작하는 키 붙여넣기'}">
    <button class="btn primary" type="button" id="apiKeySave">키 저장</button>
    ${hasKey ? '<button class="btn danger" type="button" id="apiKeyDelete">저장된 키 지우기</button>' : ''}
    ${PROXY_URL ? '</details>' : ''}
    <p class="field-label im-gap">테마색</p>
    <div class="theme-row">
      <label class="theme-pick">
        <input type="color" id="themeInput" value="${readTheme()}">
        <span>색 고르기</span>
      </label>
      <button class="btn soft theme-reset" type="button" id="themeReset">기본색으로</button>
    </div>
    <p class="field-label im-gap">회색</p>
    <div class="kind-seg gray-seg" role="radiogroup" aria-label="회색">
      ${Object.entries(GRAYS).map(([g, label]) => `<button type="button" data-gray="${g}" class="${g === readGray() ? 'on' : ''}" role="radio" aria-checked="${g === readGray()}">${label}</button>`).join('')}
    </div>
    <p class="field-label im-gap">백업</p>
    <p class="help">할 일은 이 기기의 브라우저에만 저장돼요. 가끔 백업 파일을 내보내 두면 앱을 옮기거나 데이터가 지워졌을 때 되살릴 수 있어요.</p>
    <button class="btn primary" type="button" id="exportBtn">백업 파일 내보내기</button>
    <button class="btn soft" type="button" id="importBtn">백업 파일 불러오기</button>
    <input type="file" id="importFile" accept="application/json,.json" hidden>`, (sheet) => {
    $('.gray-seg', sheet).addEventListener('click', (e) => {
      const b = e.target.closest('[data-gray]');
      if (!b) return;
      const g = b.dataset.gray;
      applyGray(g);
      try {
        if (g === 'neutral') localStorage.removeItem(GRAY_KEY);
        else localStorage.setItem(GRAY_KEY, g);
      } catch { /* 저장 실패는 무시 */ }
      $$('.gray-seg button', sheet).forEach((x) => {
        x.classList.toggle('on', x === b);
        x.setAttribute('aria-checked', x === b);
      });
    });
    const themeEl = $('#themeInput', sheet);
    themeEl.addEventListener('input', () => applyTheme(themeEl.value)); // 고르는 동안 바로 보기
    themeEl.addEventListener('change', () => { applyTheme(themeEl.value); saveTheme(themeEl.value); });
    $('#themeReset', sheet).addEventListener('click', () => {
      themeEl.value = DEFAULT_THEME.toLowerCase();
      applyTheme(DEFAULT_THEME);
      saveTheme(DEFAULT_THEME);
      toast('기본색으로 바꿨어요');
    });
    $('#inviteSave', sheet)?.addEventListener('click', () => {
      const v = $('#inviteInput', sheet).value.trim();
      setInvite(v);
      closeSheet();
      toast(v ? '초대 코드를 저장했어요' : '초대 코드를 지웠어요');
    });
    $('#apiKeySave', sheet).addEventListener('click', () => {
      const v = $('#apiKeyInput', sheet).value.trim();
      if (!v.startsWith('sk-ant-')) {
        toast('sk-ant-로 시작하는 키를 넣어 주세요');
        return;
      }
      setApiKey(v);
      closeSheet();
      toast('API 키를 저장했어요');
    });
    $('#apiKeyDelete', sheet)?.addEventListener('click', () => {
      if (!confirm('저장된 API 키를 지울까요?')) return;
      setApiKey('');
      closeSheet();
      toast('API 키를 지웠어요');
    });

    $('#exportBtn', sheet).addEventListener('click', async () => {
      const name = `haru-backup-${ymd(today())}.json`;
      const blob = new Blob([store.exportJSON()], { type: 'application/json' });
      const file = new File([blob], name, { type: 'application/json' });
      try {
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: name });
          return;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });

    const fileEl = $('#importFile', sheet);
    $('#importBtn', sheet).addEventListener('click', () => fileEl.click());
    fileEl.addEventListener('change', async () => {
      const f = fileEl.files[0];
      if (!f) return;
      try {
        const n = store.importJSON(await f.text());
        closeSheet();
        toast(n ? `${n}개 불러왔어요` : '새로 불러올 항목이 없어요');
      } catch (err) {
        toast(err.message || '파일을 읽지 못했어요');
      }
    });
  });
}

/* ───────────────── 시작 ───────────────── */

render();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // 새 버전이 설치되어 이 화면을 넘겨받으면 한 번 새로고침해서 바로 새 버전으로 보여줌
  const hadController = !!navigator.serviceWorker.controller;
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || refreshing) return;
    refreshing = true;
    location.reload();
  });

  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then((reg) => {
      // 홈 화면 앱은 닫아도 백그라운드에 남아 있을 때가 많아서, 다시 볼 때마다 업데이트 확인
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    })
    .catch(() => {});
}
