(() => {
  'use strict';

  // Same source as Android app (strings.xml -> table_url)
  const TABLE_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vSUK9uq3eph5xcVw4J4rjVNBi-abYfkSRTv1sJzjz4YNQG3wL8IsQl48uCr4JWmXle9eCZG9gf_CKoI/pub?output=csv';
  // Fallback for browsers where direct CORS fetch is blocked
  const CORS_FALLBACK = 'https://corsproxy.io/?url=';

  const TYPE_MAP = [
    { key: 'CLUB',       label: 'Событие клуба',      color: '#E53935', keywords: ['собрание', 'форум', 'клуб'] },
    { key: 'VODA',       label: 'Водный туризм',      color: '#0277bd', keywords: ['вод', 'протава', 'фото', 'дайв'] },
    { key: 'HIKING',     label: 'Пешеходный туризм',  color: '#2e7d32', keywords: ['пеш', 'поход', 'экспедиц', 'трек'] },
    { key: 'SKI',        label: 'Лыжный туризм',      color: '#0288d1', keywords: ['лыж', 'сноуборд'] },
    { key: 'ATTEST',     label: 'Аттестация',         color: '#C62828', keywords: ['аттест'] },
    { key: 'LEKTSIYA',   label: 'Лекция',             color: '#7B1FA2', keywords: ['лекция', 'лектор'] },
    { key: 'TURSECTION', label: 'Турсекция',          color: '#00897B', keywords: ['турсекц', 'секция'] },
    { key: 'PROCH',      label: 'Прочее',             color: '#424242', keywords: [] },
  ];
  const DEFAULT_TYPE = TYPE_MAP.find(t => t.key === 'CLUB');

  const MONTH_NAMES = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
  const WEEKDAY_MON0 = (d) => (d.getDay() + 6) % 7; // Monday=0

  const state = {
    events: [],
    monthDate: startOfMonth(new Date()),
    selectedDay: null, // Date at 00:00 local
    loading: false,
  };


  // DOM
  const monthTitle = document.getElementById('monthTitle');
  const monthGrid = document.getElementById('monthGrid');
  const eventsTitle = document.getElementById('eventsTitle');
  const eventsMeta = document.getElementById('eventsMeta');
  const eventsList = document.getElementById('eventsList');
  const statusEl = document.getElementById('status');
  const tpl = document.getElementById('eventCardTemplate');

  init();

  function init() {
    document.getElementById('prevMonth').addEventListener('click', () => changeMonth(-1));
    document.getElementById('nextMonth').addEventListener('click', () => changeMonth(1));
    document.getElementById('todayBtn').addEventListener('click', goToday);
    setupSwipe(monthGrid);
    setupAbout();
    renderCalendar();
    renderEvents();
    loadEvents();
    registerSW();
  }

  function setupAbout() {
    const dialog = document.getElementById('aboutDialog');
    document.getElementById('aboutBtn').addEventListener('click', () => {
      if (dialog.showModal) dialog.showModal();
      else dialog.setAttribute('open', '');
    });
    document.getElementById('closeAbout').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  }

  function registerSW() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  async function loadEvents() {
    setStatus('Загрузка событий…');
    state.loading = true;
    try {
      const text = await fetchTable(TABLE_URL);
      const events = parseTable(text);
      if (!events.length) throw new Error('Таблица пуста или формат не распознан.');
      state.events = events.sort((a, b) => (a.startMillis - b.startMillis) || a.title.localeCompare(b.title, 'ru'));
      setStatus('');
    } catch (err) {
      console.error(err);
      setStatus('Не удалось загрузить события. Проверьте интернет. ' + (err && err.message ? err.message : ''), true);
      state.events = [];
    } finally {
      state.loading = false;
      renderCalendar();
      renderEvents();
    }
  }

  async function fetchTable(url) {
    try {
      return await fetchText(url);
    } catch (e1) {
      // CORS fallback
      try {
        return await fetchText(CORS_FALLBACK + encodeURIComponent(url));
      } catch (e2) {
        throw e1;
      }
    }
  }

  async function fetchText(url) {
    const res = await fetch(url, { credentials: 'omit', cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.text();
  }

  // ---- Parsing ----
  function parseTable(text) {
    const t = text.trim();
    if (!t) return [];
    if (t.startsWith('{')) return parseJsonValues(t);
    return parseCsv(t);
  }

  function parseJsonValues(json) {
    try {
      const obj = JSON.parse(json);
      const values = obj.values || [];
      return rowsToEvents(values.map(row => row.map(c => c == null ? '' : String(c))));
    } catch { return []; }
  }

  function parseCsv(text) {
    const rows = [];
    let i = 0, field = '', row = [], inQuotes = false;
    while (i < text.length) {
      const c = text[i];
      if (inQuotes) {
        if (c === '"' && text[i + 1] === '"') { field += '"'; i += 2; }
        else if (c === '"') { inQuotes = false; i++; }
        else { field += c; i++; }
      } else {
        if (c === '"') { inQuotes = true; i++; }
        else if (c === ',') { row.push(field); field = ''; i++; }
        else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; }
        else if (c === '\r') { i++; }
        else { field += c; i++; }
      }
    }
    row.push(field);
    if (row.length > 1 || row[0].trim() !== '') rows.push(row);
    return rowsToEvents(rows);
  }

  function rowsToEvents(rows) {
    if (rows.length <= 1) return [];
    const cols = findColumns(rows[0]);
    const out = [];
    for (let r = 1; r < rows.length; r++) {
      const ev = buildEvent(cols, rows[r], r);
      if (ev) out.push(ev);
    }
    return out;
  }

  function findColumns(headers) {
    const h = headers.map(s => (s || '').trim().toLowerCase());
    const find = (...words) => {
      for (let i = 0; i < h.length; i++) {
        for (const w of words) if (h[i].includes(w)) return i;
      }
      return -1;
    };
    return {
      title: find('название', 'тема', 'заголовок', 'событие'),
      type: find('тип', 'категория', 'вид'),
      date: find('дата', 'начало', 'старт', 'когда'),
      startTime: find('время', 'начало в', 'старт в', 'время начала'),
      endTime: find('конец', 'до ', 'время конца'),
      location: find('место', 'локация', 'где'),
      shortDesc: find('кратко', 'краткое описание'),
      description: find('описание', 'подробности'),
      url: find('ссылка', 'url'),
    };
  }

  function cell(row, idx) { return (idx >= 0 && idx < row.length) ? String(row[idx] || '').trim() : ''; }

  function buildEvent(cols, row, index) {
    const title = cell(row, cols.title);
    if (!title) return null;
    const typeText = cell(row, cols.type);
    const type = detectType(typeText, title);
    const dateText = cell(row, cols.date);
    const timeText = cell(row, cols.startTime);
    const startMillis = computeStartMillis(dateText, timeText);
    const endText = cell(row, cols.endTime);
    const endMillis = endText ? parseDate(endText)?.getTime() ?? null : null;
    return {
      id: 'e' + index + '_' + hash(title + dateText + timeText),
      title,
      type,
      startMillis,
      endMillis,
      location: cell(row, cols.location) || '',
      shortDesc: cell(row, cols.shortDesc) || '',
      description: cell(row, cols.description) || '',
      url: cell(row, cols.url) || '',
    };
  }

  function detectType(typeText, title) {
    const byLabel = TYPE_MAP.find(t => t.label.toLowerCase() === (typeText || '').trim().toLowerCase());
    if (byLabel) return byLabel;
    const t = (title || '').toLowerCase();
    for (const type of TYPE_MAP) {
      for (const kw of type.keywords) if (t.includes(kw)) return type;
    }
    return DEFAULT_TYPE;
  }

  function computeStartMillis(dateText, timeText) {
    const d = parseDate(dateText);
    const minutes = parseTimeOfDay(timeText);
    if (d && minutes != null) return new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(minutes/60), minutes%60, 0, 0).getTime();
    if (d) return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
    if (minutes != null) {
      const now = new Date();
      return new Date(now.getFullYear(), now.getMonth(), now.getDate(), Math.floor(minutes/60), minutes%60, 0, 0).getTime();
    }
    const dt = parseDate((dateText + ' ' + timeText).trim());
    return dt ? dt.getTime() : Date.now();
  }

  function parseTimeOfDay(text) {
    const m = String(text || '').trim().match(/(\d{1,2}):(\d{1,2})/);
    if (!m) return null;
    const h = +m[1], min = +m[2];
    if (h > 23 || min > 59) return null;
    return h * 60 + min;
  }

  function parseDate(text) {
    const t = String(text || '').trim();
    if (!t) return null;
    // ISO-like: yyyy-mm-dd...
    let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
    if (m) return new Date(+m[1], +m[2]-1, +m[3], +(m[4]||0), +(m[5]||0), +(m[6]||0));
    // dd.mm.yyyy or d.m.yyyy with optional time
    m = t.match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}|\d{2}))?(?:[ ,]+(\d{1,2}):(\d{1,2}))?/);
    if (m) {
      let year = m[3] ? +m[3] : new Date().getFullYear();
      if (year < 100) year += 2000;
      return new Date(year, +m[2]-1, +m[1], +(m[4]||0), +(m[5]||0), 0);
    }
    // fallback Date.parse
    const p = Date.parse(t);
    if (!Number.isNaN(p)) return new Date(p);
    return null;
  }

  function hash(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = ((h << 5) - h) + s.charCodeAt(i) | 0;
    return Math.abs(h).toString(36);
  }

  function endOfDay(ms) {
    const d = new Date(ms);
    d.setHours(23, 59, 59, 999);
    return d.getTime();
  }

  function isEventPast(ev, nowMs) {
    const end = ev.endMillis != null ? ev.endMillis : endOfDay(ev.startMillis);
    return end < nowMs;
  }

  // ---- Calendar ----
  function startOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
  function sameDay(a, b) { return a && b && a.getFullYear()===b.getFullYear() && a.getMonth()===b.getMonth() && a.getDate()===b.getDate(); }
  function dayKey(d) { return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); }

  function changeMonth(delta) {
    state.monthDate = new Date(state.monthDate.getFullYear(), state.monthDate.getMonth() + delta, 1);
    state.selectedDay = null;
    renderCalendar();
    renderEvents();
  }
  function goToday() {
    const now = new Date();
    state.monthDate = startOfMonth(now);
    state.selectedDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    renderCalendar();
    renderEvents();
  }

  function renderCalendar() {
    const y = state.monthDate.getFullYear();
    const m = state.monthDate.getMonth();
    monthTitle.textContent = MONTH_NAMES[m] + ' ' + y;

    const first = new Date(y, m, 1);
    const offset = WEEKDAY_MON0(first); // 0..6
    const start = new Date(y, m, 1 - offset);
    const today = new Date(); today.setHours(0,0,0,0);

    const eventsByDay = new Map();
    for (const ev of state.events) {
      const d = new Date(ev.startMillis); d.setHours(0,0,0,0);
      const k = dayKey(d);
      if (!eventsByDay.has(k)) eventsByDay.set(k, []);
      eventsByDay.get(k).push(ev);
    }

    monthGrid.innerHTML = '';
    for (let i = 0; i < 42; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const k = dayKey(d);
      const dayEvents = eventsByDay.get(k) || [];
      const hasEvents = dayEvents.length > 0;
      const hasFuture = dayEvents.some(e => !isEventPast(e, Date.now()));
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'day-cell';
      btn.textContent = String(d.getDate());
      btn.dataset.date = k;
      btn.setAttribute('role', 'gridcell');
      if (d.getMonth() !== m) btn.classList.add('other-month');
      if (d < today) btn.classList.add('past');
      if (sameDay(d, today)) btn.classList.add('today');
      if (hasEvents) btn.classList.add('has-events');
      if (hasFuture) btn.classList.add('has-future-events');
      if (state.selectedDay && sameDay(d, state.selectedDay)) btn.classList.add('selected');
      btn.setAttribute('aria-label', formatAriaDate(d, dayEvents.length));
      if (state.selectedDay && sameDay(d, state.selectedDay)) btn.setAttribute('aria-selected', 'true');
      btn.addEventListener('click', () => onDayClick(d));
      monthGrid.appendChild(btn);
    }
  }

  function formatAriaDate(d, count) {
    const base = d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
    if (!count) return base;
    return base + ', ' + pluralizeEvents(count);
  }

  function onDayClick(d) {
    const clicked = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    if (state.selectedDay && sameDay(clicked, state.selectedDay)) {
      state.selectedDay = null;
    } else {
      state.selectedDay = clicked;
      // if clicked day is in another month, navigate there
      if (clicked.getMonth() !== state.monthDate.getMonth() || clicked.getFullYear() !== state.monthDate.getFullYear()) {
        state.monthDate = startOfMonth(clicked);
      }
    }
    renderCalendar();
    renderEvents();
  }

  function setupSwipe(el) {
    let startX = 0, startY = 0, tracking = false;
    el.addEventListener('touchstart', (e) => {
      if (!e.touches || e.touches.length !== 1) return;
      startX = e.touches[0].clientX; startY = e.touches[0].clientY; tracking = true;
    }, { passive: true });
    el.addEventListener('touchend', (e) => {
      if (!tracking) return; tracking = false;
      const t = e.changedTouches && e.changedTouches[0];
      if (!t) return;
      const dx = t.clientX - startX, dy = t.clientY - startY;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        changeMonth(dx < 0 ? 1 : -1);
      }
    }, { passive: true });
  }

  // ---- Events ----
  function renderEvents() {
    const now = Date.now();
    let list;
    if (state.selectedDay) {
      const sel = state.selectedDay;
      list = state.events.filter(e => sameDay(new Date(e.startMillis), sel));
      eventsTitle.textContent = sel.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
      eventsMeta.textContent = list.length ? pluralizeEvents(list.length) : '';
    } else {
      list = state.events.filter(e => !isEventPast(e, now));
      eventsTitle.textContent = 'Ближайшие события';
      eventsMeta.textContent = list.length ? pluralizeEvents(list.length) : '';
    }

    eventsList.innerHTML = '';
    if (state.loading) {
      eventsList.innerHTML = '<div class="empty-state">Загрузка…</div>';
      return;
    }
    if (!list.length) {
      const msg = state.selectedDay ? 'В этот день событий нет.' : 'Ближайших событий пока нет.';
      eventsList.innerHTML = '<div class="empty-state">' + escapeHtml(msg) + '</div>';
      return;
    }

    for (const ev of list) eventsList.appendChild(renderEventCard(ev, now));
  }

  function renderEventCard(ev, now) {
    const node = tpl.content.firstElementChild.cloneNode(true);
    const isPast = isEventPast(ev, now);
    if (isPast) node.classList.add('is-past');

    const badge = node.querySelector('.type-badge');
    badge.textContent = ev.type.label;
    badge.style.background = ev.type.color;

    const done = node.querySelector('.done-badge');
    done.hidden = !isPast;

    const remindBtn = node.querySelector('.reminder-btn');
    if (isPast) {
      remindBtn.hidden = true;
    } else {
      remindBtn.addEventListener('click', (e) => { e.stopPropagation(); downloadICS(ev); });
    }

    node.querySelector('.event-title').textContent = ev.title;
    node.querySelector('.event-date').textContent = formatDate(ev.startMillis);
    node.querySelector('.event-time').textContent = 'Начало в ' + formatTime(ev.startMillis);
    const loc = node.querySelector('.event-location');
    loc.textContent = ev.location ? ('Место: ' + ev.location) : '';

    const shortDesc = ev.shortDesc || (ev.description ? firstLine(ev.description) : '') || ev.location || '';
    node.querySelector('.event-short').textContent = shortDesc;

    const full = node.querySelector('.event-full');
    const fullText = ev.description || '';
    const expandBtn = node.querySelector('.expand-btn');
    if (fullText.trim()) {
      full.innerHTML = linkifyText(fullText);
      expandBtn.hidden = false;
      expandBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = full.hidden;
        full.hidden = !open;
        expandBtn.textContent = open ? 'Скрыть' : 'Подробнее';
      });
      node.addEventListener('click', (e) => {
        if (e.target.closest('a,button')) return;
        expandBtn.click();
      });
      node.style.cursor = 'pointer';
    }

    // "Открыть ссылку" убрано по запросу: ссылка не показывается как отдельная кнопка

    return node;
  }

  function firstLine(s) { return String(s || '').split(/\r?\n/).map(x => x.trim()).find(Boolean) || ''; }
  function formatDate(ms) { const d = new Date(ms); return String(d.getDate()).padStart(2,'0') + '.' + String(d.getMonth()+1).padStart(2,'0') + '.' + d.getFullYear(); }
  function formatTime(ms) { const d = new Date(ms); return String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0'); }
  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

  function linkifyText(s) {
    const escaped = escapeHtml(s || '');
    const urlRe = /(https?:\/\/[^\s<]+)/g;
    return escaped.replace(urlRe, (url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);
  }

  function pluralizeEvents(n) {
    const abs = Math.abs(n);
    const mod10 = abs % 10;
    const mod100 = abs % 100;
    if (mod10 === 1 && mod100 !== 11) return n + ' событие';
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return n + ' события';
    return n + ' событий';
  }

  function setStatus(msg, isError) {
    statusEl.textContent = msg || '';
    statusEl.className = 'status' + (isError ? ' error' : '');
  }

  // ---- ICS reminder ----
  function downloadICS(ev) {
    const start = new Date(ev.startMillis);
    const end = ev.endMillis ? new Date(ev.endMillis) : new Date(ev.startMillis + 2 * 60 * 60 * 1000);
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TravinCalendar//Web//RU',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      'UID:' + escapeICS(ev.id) + '@travin-calendar',
      'DTSTAMP:' + toICSDate(new Date()),
      'DTSTART:' + toICSDate(start),
      'DTEND:' + toICSDate(end),
      'SUMMARY:' + escapeICS(ev.title),
      'DESCRIPTION:' + escapeICS((ev.description || ev.shortDesc || '').slice(0, 1000)),
      'LOCATION:' + escapeICS(ev.location || ''),
      ev.url ? 'URL:' + escapeICS(ev.url) : null,
      'BEGIN:VALARM',
      'TRIGGER:-PT30M',
      'ACTION:DISPLAY',
      'DESCRIPTION:Напоминание',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR'
    ].filter(Boolean).join('\r\n');

    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = slug(ev.title) + '.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function toICSDate(d) {
    const pad = n => String(n).padStart(2, '0');
    return d.getFullYear() + pad(d.getMonth()+1) + pad(d.getDate()) + 'T' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
  }
  function escapeICS(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;'); }
  function slug(s) { return String(s || 'event').toLowerCase().replace(/[^a-zа-я0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 40) || 'event'; }
})();
